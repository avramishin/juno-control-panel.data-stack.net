const assert = require("node:assert/strict");
const { createHmac } = require("node:crypto");
const test = require("node:test");
const { parse } = require("graphql");
const { ExchangeService, exchangeUrl } = require("../dist/exchange/exchange.service");
const { AESUtils } = require("../dist/common/aes-utils");
const { operationResponse, SUBMISSION } = require("../dist/exchange/admin/commands/submit-operation.command");
const documents = require("../dist/exchange/documents");

const url = "https://vakotrade.cryptosrvc-dev.com/graphql";
const key = Buffer.alloc(32, 8);

/** Shapes a response from the mocked GraphQL service. */
function result(data) {
  return new Response(JSON.stringify({ data }), { headers: { "Content-Type": "application/json" } });
}

test("all server-owned GraphQL documents parse", () => {
  for (const document of [...Object.values(documents.LISTS), ...Object.entries(documents)
    .filter(([name]) => name !== "LISTS").map(([, document]) => document)]) {
    assert.doesNotThrow(() => parse(document));
  }
});

test("wallet creation validates the trader wallet type and records confirmed creation once", async () => {
  const { CreateWalletCommand } = require("../dist/exchange/admin/commands/create-wallet.command");
  const { CreateWalletDto } = require("../dist/exchange/admin/dto/create-wallet.dto");
  const { ValidationPipe } = require("@nestjs/common");
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const operation_id = "123e4567-e89b-42d3-a456-000000000001";
  /** Applies the same body validation as the wallet endpoint. */
  const validate = (body) => pipe.transform(body, { type: "body", metatype: CreateWalletDto });
  const input = await validate({ operation_id, name: " New wallet " });
  assert.equal(input.name, "New wallet");
  assert.equal(input.type, "PERSONAL");
  await assert.rejects(validate({ operation_id, name: "New wallet", type: "INTERNAL" }), { status: 400 });
  await assert.rejects(validate({ operation_id, name: " x " }), { status: 400 });
  await assert.rejects(validate({ operation_id, name: "New wallet", user_id: "another-user" }), { status: 400 });

  const actor = { id: 8, email: "operator@example.test", session_id: 1, ip_address: "127.0.0.1" };
  const connection = { revision: 1 };
  const operations = new Map();
  const requests = [];
  const events = [];
  /** Models the existing exchange operation and the authorization reads within its transaction. */
  function transaction(table) {
    let id;
    const query = {
      /** Tracks the operation selected by the command. */
      where(filter) { id = filter.id; return query; },
      /** Allows the authorization row to be read under lock. */
      forUpdate() { return query; },
      /** Allows the connection revision to be read under lock. */
      forShare() { return query; },
      /** Returns the requested role, revision, or stored operation. */
      async first() {
        return { administrators: { role: 2 }, exchange_connections: connection }[table] ?? operations.get(id);
      },
      /** Records the operation before the first exchange call. */
      async insert(row) { operations.set(row.id, row); },
      /** Stores the confirmed operation outcome. */
      async update(values) { Object.assign(operations.get(id), values); },
    };
    return query;
  }
  const audit = {
    /** Runs the command's audited changes with the simulated transaction. */
    recordChange: (run) => run(transaction),
    /** Records the verified operator, action, summary, and event details. */
    append: async (...entry) => events.push(entry),
  };
  const exchange = {
    /** Returns the current exchange revision. */
    connection: async () => connection,
    /** Confirms the session is available for this exchange. */
    credential: async () => "fixture-session",
    /** Confirms a single server-owned create_wallet operation. */
    request: async (...request) => { requests.push(request); return { wallet_id: "new-id" }; },
  };
  const command = new CreateWalletCommand(audit, exchange, actor, input);
  const expected = { operation_id, status: "submitted", exchange_id: "new-id" };
  assert.deepEqual(await command.exec(), expected);
  assert.deepEqual(await command.exec(), expected);
  assert.deepEqual(requests, [[connection, "create_wallet", documents.CREATE_WALLET,
    { name: "New wallet", type: "PERSONAL" }, operation_id]]);
  assert.equal(events.length, 2);
  assert.deepEqual(events[1].slice(0, 3), [transaction, actor, "wallet_created"]);
  assert.match(events[1][3], /personal wallet “New wallet” was accepted/);
  assert.equal(events[1][4].exchange_id, "new-id");
});

test("wallet changes protect MAIN and preserve a confirmed deactivation on retry", async () => {
  const { AUDIT } = require("../dist/audit/admin/audit.service");
  const { DeactivateWalletCommand } = require("../dist/exchange/admin/commands/deactivate-wallet.command");
  const { RenameWalletCommand } = require("../dist/exchange/admin/commands/rename-wallet.command");
  const actor = { id: 8 };
  const operation_id = "123e4567-e89b-42d3-a456-000000000001";
  const requests = [];
  let operation;
  /** Returns a matching stored operation when a request is replayed. */
  const database = () => ({ where: () => ({ first: async () => operation }) });
  const exchange = {
    /** Supplies the current connection for eligibility checks. */
    connection: async () => ({ revision: 1 }),
    /** Returns the requested derivatives wallet without applying a mutation. */
    request: async (_row, field, document, variables) => {
      requests.push({ field, document, variables });
      return { wallets: [{ wallet_id: "wallet", name: "Derivatives", type: "DERIVATIVES" }] };
    },
  };
  const rename = (id) => new RenameWalletCommand(database, {}, exchange, actor, id, { operation_id, name: "New name" }).exec();
  await assert.rejects(rename("MAIN"), { status: 400 });
  await assert.rejects(new DeactivateWalletCommand(database, {}, exchange, actor, "MAIN", operation_id).exec(), { status: 400 });
  assert.equal(requests.length, 0);
  await assert.rejects(rename("wallet"), /personal wallets only/);
  assert.deepEqual(requests, [{ field: "wallets", document: documents.WALLETS, variables: { wallet: "wallet" } }]);

  operation = { id: operation_id, admin_id: actor.id, action: AUDIT.wallet_deactivated,
    status: SUBMISSION.submitted, exchange_id: "wallet" };
  assert.deepEqual(await new DeactivateWalletCommand(database, {}, exchange, actor, "wallet", operation_id).exec(),
    { operation_id, status: "submitted", exchange_id: "wallet" });
  assert.equal(requests.length, 1);
});

test("withdrawal fee estimates use the active route and quote the amount left after fees", async () => {
  const { EstimateWithdrawalFeeCommand } = require("../dist/exchange/admin/commands/estimate-withdrawal-fee.command");
  const calls = [];
  const row = { id: 1 };
  const exchange = {
    /** Returns the same exchange revision for every request in the estimate. */
    connection: async () => row,
    /** Supplies a fixed fee with decimals that require exact subtraction. */
    request: async (connection, field, document, variables) => {
      assert.equal(connection, row);
      if (field === "payments_routes") {
        assert.deepEqual(variables, { kind: "crypto", route: "route" });
        return [{ payment_route_id: "route", currency_id: "BTC", crypto_address_tag_type: "memo_id", is_active: "on" }];
      }
      assert.equal(field, "estimate_payment_fee");
      assert.equal(document, documents.WITHDRAWAL_FEE);
      calls.push(variables);
      return 0.1;
    },
  };
  const input = { kind: "crypto", payment_route_id: "route", amount: 0.3,
    crypto_address: " address ", crypto_address_tag_value: "000123" };
  assert.deepEqual(await new EstimateWithdrawalFeeCommand(exchange, input).exec(),
    { amount: 0.3, fee_amount: 0.1, fee_currency_id: "BTC", total_debit: 0.4 });
  assert.deepEqual(await new EstimateWithdrawalFeeCommand(exchange, { ...input, maximum: true }).exec(),
    { amount: 0.2, fee_amount: 0.1, fee_currency_id: "BTC", total_debit: 0.3 });
  /** Checks the exact destination and amount sent for each non-submitting quote. */
  assert.deepEqual(calls, [0.3, 0.3, 0.2].map((amount) =>
    ({ route: "route", amount, address: "address", tag_type: "memo_id", tag: "000123" })));
});

test("withdrawal MAX re-estimates a progressive fee and returns an amount that fits the balance", async () => {
  const { EstimateWithdrawalFeeCommand } = require("../dist/exchange/admin/commands/estimate-withdrawal-fee.command");
  const exchange = {
    /** Returns the configured exchange used to quote the route. */
    connection: async () => ({}),
    /** Models a fiat fee of 1% rounded to cents. */
    request: async (_row, field, _document, { amount }) => field === "payments_routes"
      ? [{ payment_route_id: "route", currency_id: "USD", is_active: "on" }]
      : Math.round(amount) / 100,
  };
  const estimate = await new EstimateWithdrawalFeeCommand(exchange, {
    kind: "fiat", payment_route_id: "route", amount: 100, maximum: true,
  }).exec();
  assert.deepEqual(estimate, { amount: 99.01, fee_amount: 0.99, fee_currency_id: "USD", total_debit: 100 });
});

test("exchange proxy rejects credential destinations other than the configured HTTPS host", () => {
  assert.equal(exchangeUrl(url), url);
  assert.throws(() => exchangeUrl(url.replace("https:", "http:")), /EXCHANGE_URL_NOT_ALLOWED/);
  assert.throws(() => exchangeUrl("https://vakotrade.cryptosrvc-dev.com.evil.test/graphql"), /EXCHANGE_URL_NOT_ALLOWED/);
  assert.throws(() => exchangeUrl(url.replace("://", "://user:secret@")), /EXCHANGE_URL_NOT_ALLOWED/);
});

test("exchange configuration accepts only preset identifiers and recognizes persisted endpoints", async () => {
  const { ValidationPipe } = require("@nestjs/common");
  const { ExchangeDto } = require("../dist/exchange/admin/dto/exchange.dto");
  const { EXCHANGE_ENVIRONMENTS, exchangeEnvironmentForUrl } = require("../dist/exchange/environments");
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const credentials = { api_key: "fixture-key", api_secret: "fixture-secret" };
  /** Applies the REST body validation shared by both connection forms. */
  const validate = (input) => pipe.transform({ ...credentials, ...input }, { type: "body", metatype: ExchangeDto });
  for (const { id, url: endpoint } of EXCHANGE_ENVIRONMENTS) {
    assert.equal((await validate({ environment: id })).environment, id);
    assert.equal(exchangeUrl(endpoint), endpoint);
    assert.equal(exchangeEnvironmentForUrl(endpoint), id);
  }
  assert.equal(exchangeEnvironmentForUrl("https://legacy.example.test/graphql"), null);
  await assert.rejects(validate({ graphql_url: url }), { status: 400 });
  await assert.rejects(validate({ environment: "unknown" }), { status: 400 });
  await assert.rejects(validate({ environment: "dev", graphql_url: url }), { status: 400 });
  await assert.rejects(validate({ environment: "dev", name: "Custom name" }), { status: 400 });
});

test("checks the trader account and signs the actual GraphQL body for financial submissions", async (t) => {
  const service = new ExchangeService({}, key, {});
  const seen = [];
  t.mock.method(globalThis, "fetch", async (destination, init) => {
    const body = JSON.parse(init.body);
    seen.push({ destination, init, body });
    if (body.query.includes("service_signin_v2")) {
      assert.deepEqual(body.variables, { key: "trader-key", secret: "trader-secret" });
      return result({ service_signin_v2: { session_token: "trader-session", expires_at: Date.now() / 1000 + 300 } });
    }
    assert.equal(init.headers.get("authorization"), "Bearer trader-session");
    if (body.query.includes("whoami")) {
      return result({ whoami: { user_id: "one-trader", role: "trader" } });
    }
    if (body.query.includes("wallets")) {
      return result({ wallets: { wallets: [{ wallet_id: "MAIN" }] } });
    }
    if (body.query.includes("api_keys")) {
      return result({ api_keys: [{ api_key_id: "trader-key", require_mfa_for_payments: "on" }] });
    }
    return result({ create_withdrawal_crypto: { payment_id: "p1" } });
  });
  const verified = await service.validate({ environment: "nexus_uat", api_key: "trader-key", api_secret: "trader-secret" });
  assert.equal(verified.graphql_url, "https://vakotrade-nexus-uat.cryptosrvc.com/graphql");
  assert.equal(String(seen[0].destination), verified.graphql_url);
  assert.equal(verified.name, "NEXUS UAT");
  assert.equal(verified.trader_id, "one-trader");
  assert.equal(verified.payments_mfa, 1);
  assert.notEqual(verified.api_key_encrypted, "trader-key");
  assert.equal(AESUtils.decrypt(key, verified.api_key_encrypted), "trader-key");
  const input = { route: "r1", wallet: "MAIN", amount: 1, address: "fixture", totp: "123456" };
  const response = await service.request({ ...verified, revision: 1 }, "create_withdrawal_crypto", documents.CRYPTO_WITHDRAWAL, input, "operation");
  assert.equal(response.payment_id, "p1");
  const request = seen.at(-1);
  assert.equal(request.body.variables.totp, "123456");
  assert.equal(request.init.headers.get("x-idempotency-key"), "operation");
  const nonce = request.init.headers.get("x-nonce");
  const signingKey = createHmac("sha256", "trader-key").update("trader-secret").digest("hex");
  const signature = createHmac("sha256", signingKey).update(request.init.body + nonce).digest("hex");
  assert.equal(request.init.headers.get("x-signature"), signature);
  assert.equal(request.init.redirect, "error");
});

test("a stale pending submission is marked uncertain instead of reissued", () => {
  const row = { id: "request-id", exchange_id: null, status: SUBMISSION.pending };
  assert.equal(operationResponse({ ...row, created_at: new Date() }).status, "pending");
  assert.equal(operationResponse({ ...row, created_at: new Date(Date.now() - 60_000) }).status, "unknown");
});

test("connection checks give the operator a safe reason and matching log reference", async (t) => {
  const { Logger } = require("@nestjs/common");
  const logged = t.mock.method(Logger.prototype, "error", () => {});
  const warn = t.mock.method(Logger.prototype, "warn", () => {});
  const fixture = { environment: "dev", api_key: "fixture-private-key", api_secret: "fixture-private-secret" };
  const secretToken = "fixture-private-session";
  let scenario = "invalid_secret";
  t.mock.method(globalThis, "fetch", async (_destination, init) => {
    const { query } = JSON.parse(init.body);
    /** Returns a fixture error which deliberately includes sensitive upstream text. */
    const graphqlError = (message) => new Response(JSON.stringify({ errors: [{ message }] }),
      { headers: { "Content-Type": "application/json" } });
    if (query.includes("service_signin_v2")) {
      if (scenario === "invalid_secret") {
        return graphqlError("API_KEY_ERROR: INVALID_SECRET " + fixture.api_secret);
      }
      if (scenario === "missing_operation") {
        return graphqlError('Cannot query field "service_signin_v2" on type "Mutation".');
      }
      if (scenario === "upstream_http") {
        return new Response("Proxy error " + fixture.api_key, { status: 403, headers: { "Content-Type": "text/plain" } });
      }
      if (scenario === "dns") {
        throw new TypeError("fetch failed", { cause: Object.assign(new Error(fixture.api_key), { code: "ENOTFOUND" }) });
      }
      return result({ service_signin_v2: { session_token: secretToken, expires_at: Date.now() / 1000 + 300 } });
    }
    if (query.includes("whoami")) {
      if (scenario === "ip") {
        return graphqlError("AUTH_GUARD_API_KEY_IP_RESTRICTION " + secretToken);
      }
      return result({ whoami: { user_id: "fixture-trader", role: "trader" } });
    }
    if (query.includes("wallets") && scenario !== "optional_permission") {
      return graphqlError("PERMS_GUARD_RESTRICT_ABSENT wallets");
    }
    if (query.includes("wallets")) {
      return result({ wallets: { wallets: [{ wallet_id: "MAIN" }] } });
    }
    return graphqlError("PERMS_GUARD_RESTRICT_ABSENT api_keys");
  });

  for (const [mode, step, reason, status] of [
    ["invalid_secret", "service_signin_v2", "API_KEY_INVALID_SECRET", 200],
    ["missing_operation", "service_signin_v2", "GRAPHQL_VALIDATION_FAILED", 200],
    ["upstream_http", "service_signin_v2", "HTTP_ERROR", 403],
    ["dns", "service_signin_v2", "DNS_FAILED", undefined],
    ["ip", "whoami", "IP_RESTRICTED", 200],
    ["permission", "wallets", "PERMISSION_DENIED", 200],
  ]) {
    scenario = mode;
    const service = new ExchangeService({}, key, {});
    await assert.rejects(service.validate(fixture), (error) => {
      const response = error.getResponse();
      const entry = logged.mock.calls.at(-1).arguments[0];
      assert.equal(entry.event, "exchange.connection_check_failed");
      assert.equal(entry.step, step);
      assert.equal(entry.reason, reason);
      assert.equal(entry.upstream_status, status);
      assert.equal(response.check_id, entry.check_id);
      assert.equal(response.reason, reason);
      assert.ok(response.message.includes(step));
      const output = JSON.stringify({ response, entry });
      assert.doesNotMatch(output, /fixture-private-/);
      assert.doesNotMatch(JSON.stringify(entry), /PERMS_GUARD_RESTRICT_ABSENT/);
      if (mode === "permission") {
        assert.match(response.message, /PERMS_GUARD_RESTRICT_ABSENT wallets/);
      }
      return true;
    });
  }
  scenario = "optional_permission";
  const service = new ExchangeService({}, key, {});
  const verified = await service.validate(fixture);
  assert.equal(verified.payments_mfa, 0);
  assert.equal(warn.mock.calls.at(-1).arguments[0].reason, "PERMISSION_DENIED");
});

test("the proxy exposes the current GraphQL messages without credentials, extensions, or signed input", async (t) => {
  const { ExchangeAdminController } = require("../dist/exchange/admin/exchange.admin.controller");
  const service = new ExchangeService({}, key, {});
  const row = {
    graphql_url: url, revision: 1,
    api_key_encrypted: AESUtils.encrypt(key, "fixture-api-key"),
    api_secret_encrypted: AESUtils.encrypt(key, "fixture-secret"),
  };
  t.mock.method(service, "connection", async () => row);
  t.mock.method(globalThis, "fetch", async (_destination, init) => {
    const { query, variables } = JSON.parse(init.body);
    if (query.includes("service_signin_v2")) {
      return result({ service_signin_v2: { session_token: "fixture-token", expires_at: Date.now() / 1000 + 300 } });
    }
    const errors = variables.totp ? [{
      message: `invalid TOTP provided: ${variables.totp} (${init.headers.get("x-signature")})`,
    }] : [
      { message: "The maximum accessible date range is 90 days.", extensions: { stacktrace: ["private trace"] } },
      { message: "Rejected fixture-api-key, fixture-secret and fixture-token" },
    ];
    return new Response(JSON.stringify({ errors }), { headers: { "Content-Type": "application/json" } });
  });
  const controller = new ExchangeAdminController(service);
  await assert.rejects(controller.conversions({ page: 1, limit: 10 }), (error) => {
    assert.equal(error.getStatus(), 502);
    assert.deepEqual(error.getResponse(), {
      code: "EXCHANGE_REQUEST_REJECTED",
      message: "The maximum accessible date range is 90 days. · Rejected [redacted], [redacted] and [redacted]",
    });
    return true;
  });
  await assert.rejects(service.request(row, "create_withdrawal_crypto", documents.CRYPTO_WITHDRAWAL,
    { totp: "123456" }, "fixture-operation"), (error) => {
    assert.equal(error.uncertain, false);
    assert.deepEqual(error.getResponse(), {
      code: "TRADER_AUTHENTICATOR_REQUIRED",
      message: "invalid TOTP provided: [redacted] ([redacted])",
    });
    return true;
  });
});

test("a margin-blocked withdrawal is rejected while ambiguous submissions stay unknown", async (t) => {
  const service = new ExchangeService({}, key, {});
  const row = {
    graphql_url: url, revision: 1,
    api_key_encrypted: AESUtils.encrypt(key, "fixture-api-key"),
    api_secret_encrypted: AESUtils.encrypt(key, "fixture-secret"),
  };
  const marginMessage = "Withdrawal blocked: unsettled margin balance exists on one or more wallets (A2B3D535)";
  let errors;
  t.mock.method(globalThis, "fetch", async (_destination, init) => {
    const { query } = JSON.parse(init.body);
    if (query.includes("service_signin_v2")) {
      return result({ service_signin_v2: { session_token: "fixture-token", expires_at: Date.now() / 1000 + 300 } });
    }
    if (!errors) {
      throw new DOMException("request timed out", "TimeoutError");
    }
    return new Response(JSON.stringify({ errors }), { headers: { "Content-Type": "application/json" } });
  });
  const scenarios = [
    { field: "create_withdrawal_crypto", document: documents.CRYPTO_WITHDRAWAL,
      errors: [{ message: marginMessage }], code: "EXCHANGE_REQUEST_REJECTED", message: marginMessage },
    { field: "create_withdrawal_fiat", document: documents.FIAT_WITHDRAWAL,
      errors: [{ message: "Outstanding margin debt", extensions: { code: "GQL_ERR.PAYMENTS.UNSETTLED_MARGIN_DEBT" } }],
      code: "EXCHANGE_REQUEST_REJECTED", message: "Outstanding margin debt" },
    { field: "create_withdrawal_crypto", document: documents.CRYPTO_WITHDRAWAL,
      errors: [{ message: "ERR_DUPLICATE_REQUEST" }, { message: marginMessage }], code: "EXCHANGE_OUTCOME_UNKNOWN" },
    { field: "create_withdrawal_crypto", document: documents.CRYPTO_WITHDRAWAL,
      errors: [{ message: "An unexpected error occurred", extensions: { code: "INTERNAL_SERVER_ERROR" } }],
      code: "EXCHANGE_OUTCOME_UNKNOWN" },
    { field: "create_withdrawal_crypto", document: documents.CRYPTO_WITHDRAWAL, code: "EXCHANGE_OUTCOME_UNKNOWN" },
  ];
  for (const scenario of scenarios) {
    errors = scenario.errors;
    await assert.rejects(service.request(row, scenario.field, scenario.document, {}, "fixture-operation"), (error) => {
      assert.equal(error.code, scenario.code);
      assert.equal(error.uncertain, scenario.code === "EXCHANGE_OUTCOME_UNKNOWN");
      if (scenario.message) {
        assert.equal(error.message, scenario.message);
      }
      return true;
    });
  }
});

test("conversion history forwards UTC bounds and search together with pagination", async () => {
  const { ExchangeAdminController } = require("../dist/exchange/admin/exchange.admin.controller");
  const calls = [];
  const connection = { id: 1 };
  const exchange = {
    connection: async () => connection,
    request: async (...args) => {
      calls.push(args);
      return [{ conversion_id: "one", price: 2 }, { conversion_id: "two" }];
    },
  };
  const controller = new ExchangeAdminController(exchange);
  const from = "2026-11-12T10:00:00.000Z";
  const to = "2026-12-13T10:00:00.000Z";
  assert.deepEqual(await controller.conversions({ page: 2, limit: 1, search: "  BTC  ", from, to }),
    { items: [{ conversion_id: "one", price: 2 }], has_more: true });
  assert.deepEqual(calls, [[connection, "conversions", documents.LISTS.conversions, {
    pager: { offset: 1, limit: 2 }, search: "BTC", dateRange: { time_from: from, time_to: to },
  }]]);
  assert.throws(() => controller.conversions({ page: 1, limit: 10, from: to, to: from }), /From must be earlier/);
  assert.equal(calls.length, 1);
});

test("payment filters are validated and sent together with exchange pagination", async () => {
  const { ExchangeAdminController } = require("../dist/exchange/admin/exchange.admin.controller");
  const { PaymentListDto } = require("../dist/exchange/admin/dto/exchange.dto");
  const { ValidationPipe } = require("@nestjs/common");
  const row = { id: 1 };
  const calls = [];
  const controller = new ExchangeAdminController({
    connection: async () => row,
    request: async (...args) => {
      calls.push(args);
      return [{ payment_id: "one" }, { payment_id: "two" }];
    },
  });
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });
  const from = "2026-11-12T10:00:00.000Z";
  const to = "2026-12-13T10:00:00.000Z";
  /** Applies the REST validation used before the controller receives a query. */
  const resolve = (data) => pipe.transform(data, { type: "query", metatype: PaymentListDto });
  const query = await resolve({ page: "3", limit: "1", type: "withdrawal", currency_id: " btc ",
    wallet_id: "operations-wallet", search: " reference ", from, to });
  assert.deepEqual(await controller.payments(query), { items: [{ payment_id: "one" }], has_more: true });
  assert.deepEqual(calls, [[row, "payments", documents.LISTS.payments, {
    pager: { offset: 2, limit: 2 }, type: "withdrawal", currency_id: "BTC", wallet_id: "operations-wallet",
    search: "reference", dateRange: { time_from: from, time_to: to },
  }]]);
  await assert.rejects(resolve({ type: "unrecognized" }), { status: 400 });
  await assert.rejects(resolve({ from: "2026-11-12 10:00:00" }), { status: 400 });
  assert.throws(() => controller.payments({ ...query, from: to, to: from }), /From must be earlier/);
  assert.equal(calls.length, 1);
});

test("conversion quotes forward exactly one positive amount to the exchange", async () => {
  const { ExchangeAdminController } = require("../dist/exchange/admin/exchange.admin.controller");
  const { ConversionQuoteDto } = require("../dist/exchange/admin/dto/exchange.dto");
  const { ValidationPipe } = require("@nestjs/common");
  const calls = [];
  const summaries = [];
  const savedQuotes = [];
  const exchange = {
    connection: async () => ({ revision: 1 }),
    request: async (_row, _field, _document, variables) => {
      calls.push(variables);
      return {
        conversion_quote_id: "fixture-quote", expires_at_iso: new Date(Date.now() + 60_000).toISOString(),
        source_currency_id: "BTC", source_currency_amount: 0.125,
        target_currency_id: "XRP", target_currency_amount: 100, price: 800, fee_currency_id: "XRP", fee_currency_amount: 0,
      };
    },
  };
  const audit = {
    recordChange: async (run) => run(() => ({ insert: async (row) => savedQuotes.push(row) })),
    append: async (_trx, _actor, _action, summary) => summaries.push(summary),
  };
  const controller = new ExchangeAdminController(exchange, audit);
  const base = { source_currency_id: " btc ", target_currency_id: "xrp" };
  const pipe = new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true });

  /** Validates the HTTP body before exercising the controller. */
  async function quote(amounts) {
    const body = await pipe.transform({ ...base, ...amounts }, { type: "body", metatype: ConversionQuoteDto });
    return controller.quote({ actor: { id: 1 } }, body);
  }

  await quote({ source_currency_amount: 0.125 });
  await quote({ target_currency_amount: 100 });
  assert.equal(savedQuotes[0].audit_terms, "0.125 BTC → 100 XRP at quoted price 800, fee 0 XRP");
  assert.equal(summaries[0], "Requested a conversion quote for 0.125 BTC → 100 XRP at quoted price 800, fee 0 XRP.");
  assert.deepEqual(calls.map(({ reference, ...variables }) => variables), [
    { source: "BTC", target: "XRP", sellAmount: 0.125 },
    { source: "BTC", target: "XRP", buyAmount: 100 },
  ]);
  await assert.rejects(quote({}), /either a sell amount or a buy amount/);
  await assert.rejects(quote({ source_currency_amount: 1, target_currency_amount: 100 }), /either a sell amount or a buy amount/);
  await assert.rejects(quote({ target_currency_amount: 0 }), { status: 400 });
  await assert.rejects(quote({ target_currency_amount: null }), { status: 400 });
  assert.equal(calls.length, 2);
});

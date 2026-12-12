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

test("exchange proxy rejects credential destinations other than the configured HTTPS host", () => {
  assert.equal(exchangeUrl(url), url);
  assert.throws(() => exchangeUrl(url.replace("https:", "http:")), /EXCHANGE_URL_NOT_ALLOWED/);
  assert.throws(() => exchangeUrl("https://vakotrade.cryptosrvc-dev.com.evil.test/graphql"), /EXCHANGE_URL_NOT_ALLOWED/);
  assert.throws(() => exchangeUrl(url.replace("://", "://user:secret@")), /EXCHANGE_URL_NOT_ALLOWED/);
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
  const verified = await service.validate({ name: " Exchange ", graphql_url: url, api_key: "trader-key", api_secret: "trader-secret" });
  assert.equal(verified.name, "Exchange");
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
  const fixture = { name: "Exchange", graphql_url: url, api_key: "fixture-private-key", api_secret: "fixture-private-secret" };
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
      assert.doesNotMatch(output, /fixture-private-|PERMS_GUARD_RESTRICT_ABSENT/);
      return true;
    });
  }
  scenario = "optional_permission";
  const service = new ExchangeService({}, key, {});
  const verified = await service.validate(fixture);
  assert.equal(verified.payments_mfa, 0);
  assert.equal(warn.mock.calls.at(-1).arguments[0].reason, "PERMISSION_DENIED");
});

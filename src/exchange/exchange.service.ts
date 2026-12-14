import { BadGatewayException, BadRequestException, ConflictException, Inject, Injectable, Logger, ServiceUnavailableException } from "@nestjs/common";
import { GraphQLClient, ClientError } from "graphql-request";
import { createHmac, randomUUID } from "node:crypto";
import type { Knex } from "knex";
import { AESUtils } from "../common/aes-utils";
import { DATA_ENCRYPTION_KEY } from "../common/data-encryption-key";
import { DATABASE } from "../database/database.module";
import { AuditService } from "../audit/admin/audit.service";
import type { Actor } from "../auth/admin/admin-session.service";
import type { ExchangeDto } from "./admin/dto/exchange.dto";
import { EXCHANGE_ENVIRONMENTS, exchangeEnvironmentForUrl } from "./environments";
import { connectionDiagnostic, describeConnectionFailure, exchangeMessages, type ConnectionDiagnostic } from "./connection-diagnostics";

export interface ConnectionRow {
  id: number;
  name: string;
  graphql_url: string;
  api_key_encrypted: string;
  api_secret_encrypted: string;
  trader_id: string;
  payments_mfa: number;
  revision: number;
}
interface Credential {
  token: string;
  expires: number;
}
export class ExchangeError extends BadGatewayException {
  /** Carries the exchange's redacted message and a stable code for workflow decisions. */
  constructor(readonly code: string, readonly uncertain: boolean, readonly diagnostic?: ConnectionDiagnostic,
    readonly upstreamMessage?: string) {
    super({ code, message: upstreamMessage || (diagnostic ? describeConnectionFailure(diagnostic) : code) });
  }
}
type Variables = Record<string, unknown>;

/** Validates the configured destination before forwarding any trader credentials. */
export function exchangeUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new BadRequestException("INVALID_EXCHANGE_URL");
  }
  if (exchangeEnvironmentForUrl(parsed.href)) {
    return parsed.href;
  }
  const hosts = (process.env.EXCHANGE_ALLOWED_HOSTS ?? "vakotrade.cryptosrvc-dev.com").split(",")
    .map((host) => host.trim().toLowerCase());
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash ||
      !hosts.includes(parsed.host) || parsed.pathname === "/") {
    throw new BadRequestException("EXCHANGE_URL_NOT_ALLOWED");
  }
  return parsed.href;
}

@Injectable()
export class ExchangeService {
  private readonly logger = new Logger(ExchangeService.name);
  private cached?: { revision: number; credential: Promise<Credential> };

  /** Uses one encrypted exchange connection and a per-process credential cache. */
  constructor(
    @Inject(DATABASE) private readonly database: Knex,
    @Inject(DATA_ENCRYPTION_KEY) private readonly key: Buffer,
    private readonly audit: AuditService,
  ) {}

  /** Verifies credentials and reads the exchange identity and withdrawal MFA setting. */
  async validate(input: ExchangeDto): Promise<Omit<ConnectionRow, "id" | "revision">> {
    /** Resolves the selected environment to a fixed server-owned endpoint. */
    const environment = EXCHANGE_ENVIRONMENTS.find(({ id }) => id === input.environment);
    if (!environment) {
      throw new BadRequestException("INVALID_EXCHANGE_ENVIRONMENT");
    }
    const graphql_url = environment.url;
    const name = environment.label;
    const check = { check_id: randomUUID(), exchange_origin: new URL(graphql_url).origin };
    /** Redacts candidate credentials from errors after sign-in as well. */
    const credentials = () => [input.api_key, input.api_secret];
    let step = "service_signin_v2";
    try {
      const session = await this.signIn(graphql_url, input.api_key, input.api_secret);
      step = "whoami";
      const identity = await this.send<{ user_id: string; role: string }>(graphql_url, "whoami", "query { whoami { user_id role } }",
        {}, session.token, {}, undefined, credentials);
      if (identity.role !== "trader" || !identity.user_id) {
        throw new ExchangeError("TRADER_KEY_REQUIRED", false, { reason: "TRADER_KEY_REQUIRED" });
      }
      step = "wallets";
      const wallets = await this.send<{ wallets: Array<{ wallet_id: string }> }>(graphql_url, "wallets",
        "query { wallets(pager: {limit: 1}) { wallets { wallet_id } } }", {}, session.token, {}, undefined, credentials);
      if (!wallets.wallets.some(({ wallet_id }) => wallet_id === "MAIN")) {
        throw new ExchangeError("MAIN_WALLET_UNAVAILABLE", false, { reason: "MAIN_WALLET_UNAVAILABLE" });
      }
      let payments_mfa = 0;
      try {
        const keys = await this.send<Array<{ api_key_id: string; require_mfa_for_payments: string }>>(graphql_url, "api_keys",
          "query Key { api_keys(pager: {limit: 50}) { api_key_id require_mfa_for_payments } }",
          {}, session.token);
        payments_mfa = keys.some((key) => key.api_key_id === input.api_key && key.require_mfa_for_payments === "on") ? 1 : 0;
      } catch (error) {
        // The metadata permission is optional. The withdrawal form also accepts a code on demand.
        const diagnostic = error instanceof ExchangeError ? error.diagnostic : undefined;
        this.logger.warn({ event: "exchange.key_metadata_unavailable", ...check, step: "api_keys",
          ...(diagnostic ?? { reason: "UNEXPECTED_ERROR" }) });
      }
      step = "encrypt_credentials";
      return {
        graphql_url, name, trader_id: identity.user_id, payments_mfa,
        api_key_encrypted: AESUtils.encrypt(this.key, input.api_key),
        api_secret_encrypted: AESUtils.encrypt(this.key, input.api_secret),
      };
    } catch (error) {
      const diagnostic = (error instanceof ExchangeError && error.diagnostic) || { reason: "UNEXPECTED_ERROR" as const };
      this.logger.error({ event: "exchange.connection_check_failed", ...check, step, ...diagnostic });
      const response = {
        code: "EXCHANGE_CONNECTION_CHECK_FAILED",
        check_id: check.check_id,
        step,
        reason: diagnostic.reason,
        message: `${(error instanceof ExchangeError && error.upstreamMessage) ||
          describeConnectionFailure(diagnostic)} Step: ${step}. Reference: ${check.check_id}.`,
      };
      if (diagnostic.reason === "TRADER_KEY_REQUIRED" || diagnostic.reason === "MAIN_WALLET_UNAVAILABLE") {
        throw new BadRequestException(response);
      }
      throw new BadGatewayException(response);
    }
  }

  /** Updates verified connection settings and invalidates subscriptions by revision. */
  async update(input: ExchangeDto, actor: Actor) {
    const current = await this.connection();
    const verified = await this.validate(input);
    if (verified.trader_id !== current.trader_id) {
      throw new ConflictException("SAME_TRADER_ACCOUNT_REQUIRED");
    }
    return this.audit.recordChange(async (trx) => {
      const changed = await trx("exchange_connections").where({ id: 1, revision: current.revision })
        .update({ ...verified, revision: current.revision + 1 });
      if (!changed) {
        throw new ConflictException("EXCHANGE_CONFIGURATION_CHANGED");
      }
      const summary = current.graphql_url === verified.graphql_url
        ? `Verified and replaced the connection settings for ${verified.name}.`
        : `Verified and switched the exchange connection to ${verified.name}.`;
      await this.audit.append(trx, actor, "exchange_changed", summary, {
        before: { name: current.name, graphql_url: current.graphql_url },
        after: { name: verified.name, graphql_url: verified.graphql_url },
      });
      return { name: verified.name, graphql_url: verified.graphql_url, environment: input.environment,
        environment_label: verified.name, payments_mfa: !!verified.payments_mfa };
    });
  }

  /** Loads the active connection snapshot. */
  async connection(): Promise<ConnectionRow> {
    const row = await this.database<ConnectionRow>("exchange_connections").where({ id: 1 }).first();
    if (!row) {
      throw new ServiceUnavailableException("EXCHANGE_NOT_CONFIGURED");
    }
    return row;
  }

  /** Executes a server-owned operation using a known connection revision. */
  async request<T>(row: ConnectionRow, field: string, document: string, variables: Variables, operationId?: string): Promise<T> {
    const authorization = await this.credential(row);
    const headers: Record<string, string> = {};
    let signed: { nonce: string; key: string } | undefined;
    if (operationId) {
      headers["x-idempotency-key"] = operationId;
      signed = {
        nonce: randomUUID(),
        key: createHmac("sha256", AESUtils.decrypt(this.key, row.api_key_encrypted))
          .update(AESUtils.decrypt(this.key, row.api_secret_encrypted)).digest("hex"),
      };
    }
    return this.send<T>(row.graphql_url, field, document, variables, authorization, headers, signed,
      () => [AESUtils.decrypt(this.key, row.api_key_encrypted), AESUtils.decrypt(this.key, row.api_secret_encrypted)]);
  }

  /** Returns a reusable exchange bearer token for this connection revision. */
  async credential(row: ConnectionRow): Promise<string> {
    const previous = this.cached;
    if (previous?.revision === row.revision) {
      const current = await previous.credential;
      if (Date.now() < current.expires - 30_000) {
        return current.token;
      }
    }
    if (this.cached !== previous && this.cached?.revision === row.revision) {
      return (await this.cached.credential).token;
    }
    const next = {
      revision: row.revision,
      credential: this.signIn(row.graphql_url, AESUtils.decrypt(this.key, row.api_key_encrypted), AESUtils.decrypt(this.key, row.api_secret_encrypted)),
    };
    this.cached = next;
    try {
      return (await next.credential).token;
    } catch (error) {
      if (this.cached === next) {
        this.cached = undefined;
      }
      throw error;
    }
  }

  /** Issues a bounded exchange API session. */
  private async signIn(url: string, key: string, secret: string): Promise<Credential> {
    const result = await this.send<{ session_token: string; expires_at: number }>(url, "service_signin_v2",
      "mutation SignIn($key: String!, $secret: String!) { service_signin_v2(service_api_key: $key, service_api_secret: $secret, expires_in: 900) { session_token expires_at } }",
      { key, secret });
    if (typeof result.session_token !== "string" || !result.session_token || !Number.isFinite(result.expires_at)) {
      throw new ExchangeError("EXCHANGE_EMPTY_RESPONSE", false, { reason: "EMPTY_RESPONSE" });
    }
    return { token: result.session_token, expires: result.expires_at * 1000 };
  }

  /** Signs the exact outbound JSON bytes and strips sensitive upstream error payloads. */
  private async send<T>(url: string, field: string, document: string, variables: Variables, bearer?: string,
    headers: Record<string, string> = {}, signed?: { nonce: string; key: string }, credentials?: () => string[]): Promise<T> {
    const destination = exchangeUrl(url);
    let signature: string | undefined;
    const client = new GraphQLClient(destination, {
      headers: { ...headers, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}) },
      signal: AbortSignal.timeout(15_000),
      /** Signs graphql-request's serialized payload and disallows redirects. */
      fetch: async (target, init) => {
        const requestHeaders = new Headers(init?.headers);
        if (signed) {
          requestHeaders.set("X-Nonce", signed.nonce);
          signature = createHmac("sha256", signed.key).update(String(init?.body) + signed.nonce).digest("hex");
          requestHeaders.set("X-Signature", signature);
        }
        return fetch(target, { ...init, headers: requestHeaders, redirect: "error" });
      },
    });
    try {
      const response = await client.request<Record<string, T>>(document, variables);
      if (response[field] == null) {
        throw new ExchangeError("EXCHANGE_EMPTY_RESPONSE", true, { reason: "EMPTY_RESPONSE" });
      }
      return response[field];
    } catch (error) {
      if (error instanceof ExchangeError) {
        throw error;
      }
      const diagnostic = connectionDiagnostic(error);
      if (error instanceof ClientError) {
        const errors = error.response.errors ?? [];
        const message = errors.map(({ message }) => message).join(" ");
        const privateInputs = [variables.key, variables.secret, variables.totp, variables.address, variables.tag,
          ...(Array.isArray(variables.properties) ? variables.properties.map((property) => property.value) : [])];
        const upstreamMessage = errors.length ? exchangeMessages(errors, [
          bearer, signature, ...(credentials?.() ?? []), ...privateInputs.filter((value) => typeof value === "string"),
        ]) : undefined;
        if (/Missing MFA token|invalid MFA token|invalid TOTP|MFA token is invalid|MFA.*incorrect/i.test(message)) {
          throw new ExchangeError("TRADER_AUTHENTICATOR_REQUIRED", false, diagnostic, upstreamMessage);
        }
        if (/ERR_DUPLICATE_REQUEST/i.test(message)) {
          throw new ExchangeError("EXCHANGE_OUTCOME_UNKNOWN", true, diagnostic, upstreamMessage);
        }
        // The exchange checks unsettled margin before it creates a withdrawal payment.
        const withdrawalBlocked = (field === "create_withdrawal_crypto" || field === "create_withdrawal_fiat") &&
          errors.some(({ message, extensions }) => extensions?.code === "GQL_ERR.PAYMENTS.UNSETTLED_MARGIN_DEBT" ||
            /^Withdrawal blocked: unsettled margin balance exists on one or more wallets(?: \([0-9a-f]+\))?$/i.test(message.trim()));
        /** Recognizes known wallet rejections that happen before any wallet is created or reactivated. */
        const walletRejected = ["create_wallet", "update_wallet", "deactivate_wallet"].includes(field) && errors.some(({ message, extensions }) =>
          extensions?.code === "GQL_ERR.WALLETS.WALLET_TYPE_DISABLED" ||
          /^(?:WALLET_NAME_ALREADY_(?:EXISTS|IN_USE)|(?:A )?wallet (?:with this name|name) already exists)$/i.test(message.trim()) ||
          /^(?:(?:PERSONAL|DERIVATIVES) wallets are disabled|You cannot have more than \d+ (?:personal|derivatives) active wallets)$/i.test(message.trim()) ||
          /^PERMS_GUARD_RESTRICT_(?:EMPTY|ABSENT (?:create|update|deactivate)_wallet)$/.test(message.trim()) ||
          /^(?:WALLET_HAS_NON_ZERO_BALANCE|WALLET_ALREADY_DEACTIVATED|WALLET_NOT_FOUND|Wallet has non-zero balance\. Transfer all funds out before deactivating\.|Wallet is already deactivated|Wallet not found)$/i.test(message.trim()));
        if (!signed || withdrawalBlocked || walletRejected || /graphql validation|cannot query field|unknown argument/i.test(message)) {
          throw new ExchangeError("EXCHANGE_REQUEST_REJECTED", false, diagnostic, upstreamMessage);
        }
        throw new ExchangeError("EXCHANGE_OUTCOME_UNKNOWN", true, diagnostic, upstreamMessage);
      }
      throw new ExchangeError("EXCHANGE_OUTCOME_UNKNOWN", true, diagnostic);
    }
  }
}

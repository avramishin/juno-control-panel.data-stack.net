import { ClientError } from "graphql-request";

const descriptions = {
  API_KEY_NOT_FOUND: "The exchange did not find this API key.",
  API_KEY_INVALID_SECRET: "The exchange rejected the secret for this API key.",
  API_KEY_EXPIRED: "The exchange API key has expired.",
  API_KEY_DISABLED: "The exchange disabled this API key or trader API access.",
  IP_RESTRICTED: "The exchange rejected this server's IP address. Check the trader key's IP allowlist.",
  PERMISSION_DENIED: "The trader key lacks the permission required for this request.",
  GRAPHQL_VALIDATION_FAILED: "The GraphQL endpoint does not support this request. Check the exchange API version and URL.",
  GRAPHQL_ERROR: "The exchange returned a GraphQL error without a recognized reason.",
  HTTP_ERROR: "The exchange returned an unexpected HTTP response.",
  TIMEOUT: "The exchange did not respond within 15 seconds.",
  DNS_FAILED: "This server could not resolve the exchange hostname.",
  TLS_FAILED: "This server could not validate the exchange's TLS connection.",
  NETWORK_FAILED: "This server could not reach the exchange endpoint.",
  EMPTY_RESPONSE: "The exchange response did not contain the expected data.",
  TRADER_KEY_REQUIRED: "The exchange authenticated a different account type. Use a trader API key.",
  MAIN_WALLET_UNAVAILABLE: "The exchange did not return the trader's MAIN wallet.",
  UNEXPECTED_ERROR: "The server could not complete the exchange check.",
} as const;

export interface ConnectionDiagnostic {
  reason: keyof typeof descriptions;
  upstream_status?: number;
  upstream_code?: string;
  transport_code?: string;
}

const knownGraphqlCodes = new Set(["BAD_REQUEST", "BAD_USER_INPUT", "FORBIDDEN", "INTERNAL_SERVER_ERROR", "UNAUTHENTICATED"]);

/** Returns the exchange's GraphQL messages with credentials and sensitive input removed. */
export function exchangeMessages(errors: ReadonlyArray<{ message: unknown }>,
  sensitive: ReadonlyArray<string | undefined>): string {
  const values = sensitive.filter((value): value is string => !!value);
  const redactions = [...new Set(values.flatMap((value) => [value, JSON.stringify(value).slice(1, -1)]))]
    .sort((a, b) => b.length - a.length);
  const messages = new Set<string>();
  for (const { message } of errors) {
    if (typeof message !== "string") {
      continue;
    }
    let safe = message;
    for (const value of redactions) {
      safe = safe.replaceAll(value, "[redacted]");
    }
    safe = safe.replace(/[\u0000-\u001f\u007f]+/g, " ").trim();
    if (safe) {
      messages.add(safe);
    }
  }
  return [...messages].join(" · ").slice(0, 1000);
}

/** Classifies an upstream failure without retaining the request or the raw response. */
export function connectionDiagnostic(error: unknown): ConnectionDiagnostic {
  if (error instanceof ClientError) {
    const status = error.response.status;
    const upstream_status = Number.isInteger(status) && status >= 100 && status <= 599 ? status : undefined;
    let upstream_code: string | undefined;
    for (const upstream of error.response.errors ?? []) {
      const message = upstream.message;
      const code = upstream.extensions?.code;
      if (typeof code === "string" && knownGraphqlCodes.has(code)) {
        upstream_code ??= code;
      }
      const knownKeyError = /\bAPI_KEY_ERROR:\s*(NOT_FOUND|INVALID_SECRET|EXPIRED|DISABLED)\b/i.exec(message);
      if (knownKeyError) {
        const reason = `API_KEY_${knownKeyError[1].toUpperCase()}` as ConnectionDiagnostic["reason"];
        return { reason, upstream_status };
      }
      if (/AUTH_GUARD_API_KEY_IP_RESTRICTION|AUTH_GUARD_IP_NOT_TRUSTED|AUTH_GUARD_WL_ACCESS_DENIED/i.test(message)) {
        return { reason: "IP_RESTRICTED", upstream_status };
      }
      if (/PERMS_GUARD_RESTRICT|PERMISSION_ERROR|AUTH_GUARD_NO_PERMISSIONS/i.test(message)) {
        return { reason: "PERMISSION_DENIED", upstream_status };
      }
      if (/AUTH_GUARD_TRADER_API_KEYS_DISABLED/i.test(message)) {
        return { reason: "API_KEY_DISABLED", upstream_status };
      }
      if (code === "GRAPHQL_VALIDATION_FAILED" ||
          /Cannot query field|Unknown argument|GraphQL validation/i.test(message)) {
        return { reason: "GRAPHQL_VALIDATION_FAILED", upstream_status };
      }
    }
    return { reason: error.response.errors?.length ? "GRAPHQL_ERROR" : "HTTP_ERROR", upstream_status, upstream_code };
  }
  if (error instanceof Error) {
    const cause = error.cause as { code?: unknown } | undefined;
    const code = cause?.code ?? (error as Error & { code?: unknown }).code;
    if (error.name === "TimeoutError" || error.name === "AbortError" ||
        code === "ETIMEDOUT" || code === "UND_ERR_CONNECT_TIMEOUT") {
      return { reason: "TIMEOUT" };
    }
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") {
      return { reason: "DNS_FAILED", transport_code: code };
    }
    if (code === "CERT_HAS_EXPIRED" || code === "ERR_TLS_CERT_ALTNAME_INVALID" ||
        code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" || code === "DEPTH_ZERO_SELF_SIGNED_CERT" ||
        code === "SELF_SIGNED_CERT_IN_CHAIN") {
      return { reason: "TLS_FAILED", transport_code: code };
    }
    if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "ENETUNREACH" ||
        code === "EHOSTUNREACH" || code === "UND_ERR_SOCKET") {
      return { reason: "NETWORK_FAILED", transport_code: code };
    }
    if (error instanceof TypeError && error.message === "fetch failed") {
      return { reason: "NETWORK_FAILED" };
    }
  }
  return { reason: "UNEXPECTED_ERROR" };
}

/** Formats a safe operator-facing explanation for the classified failure. */
export function describeConnectionFailure(diagnostic: ConnectionDiagnostic): string {
  if (diagnostic.reason === "HTTP_ERROR" || diagnostic.reason === "GRAPHQL_ERROR") {
    const detail = [
      diagnostic.upstream_status ? `HTTP ${diagnostic.upstream_status}` : undefined,
      diagnostic.upstream_code,
    ].filter(Boolean).join(", ");
    return detail ? `${descriptions[diagnostic.reason]} (${detail}).` : descriptions[diagnostic.reason];
  }
  return descriptions[diagnostic.reason];
}

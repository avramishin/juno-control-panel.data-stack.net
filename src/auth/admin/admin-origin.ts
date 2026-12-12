import { ForbiddenException } from "@nestjs/common";
import type { IncomingHttpHeaders } from "node:http";

/** Checks the browser Origin against the host of the request. */
export function isAdminOriginAllowed(headers: IncomingHttpHeaders): boolean {
  const { origin, host } = headers;
  if (!origin) {
    return true;
  }
  try {
    const supplied = new URL(origin);
    return (supplied.protocol === "https:" || supplied.protocol === "http:") &&
      supplied.host === host;
  } catch {
    return false;
  }
}

/** Enforces same-origin browser requests for administrator session changes. */
export function assertAdminOrigin(request: { headers: IncomingHttpHeaders }): void {
  if (!isAdminOriginAllowed(request.headers)) {
    throw new ForbiddenException("ADMIN_ORIGIN_DENIED");
  }
}

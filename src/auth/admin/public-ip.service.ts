import { Injectable } from "@nestjs/common";
import type { IncomingMessage } from "node:http";
import { get } from "node:https";
import { isIP } from "node:net";

const PUBLIC_IP_URL = "https://ifconfig.me/ip";
const CACHE_DURATION_MS = 60_000;
const REQUEST_TIMEOUT_MS = 5_000;

export interface PublicIpAddresses {
  ipv4: string | null;
  ipv6: string | null;
}

/** Resolves the server's public egress addresses during initial setup. */
@Injectable()
export class PublicIpService {
  private lookup?: Promise<PublicIpAddresses>;
  private nextLookupAt = 0;

  /** Shares the current lookup and caches its result, including failures. */
  resolve(): Promise<PublicIpAddresses> {
    const now = Date.now();
    if (!this.lookup || now >= this.nextLookupAt) {
      this.nextLookupAt = now + CACHE_DURATION_MS;
      this.lookup = this.fetchAddresses();
    }
    return this.lookup;
  }

  /** Checks both families in parallel so either can succeed independently. */
  private async fetchAddresses(): Promise<PublicIpAddresses> {
    const [ipv4, ipv6] = await Promise.all([this.fetchAddress(4), this.fetchAddress(6)]);
    return { ipv4, ipv6 };
  }

  /** Queries the resolver over the requested address family and validates its reply. */
  private async fetchAddress(family: 4 | 6): Promise<string | null> {
    try {
      /** Resolves with the HTTP response and forwards request errors. */
      const response = await new Promise<IncomingMessage>((resolve, reject) => {
        get(PUBLIC_IP_URL, {
          family,
          headers: { accept: "text/plain", "user-agent": "juno-control-panel" },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }, resolve).once("error", reject);
      });
      if (response.statusCode !== 200) {
        response.destroy();
        return null;
      }
      let body = "";
      for await (const chunk of response.setEncoding("utf8")) {
        body += chunk;
        if (body.length > 128) {
          return null;
        }
      }
      const address = body.trim();
      return isIP(address) === family ? address : null;
    } catch {
      return null;
    }
  }
}

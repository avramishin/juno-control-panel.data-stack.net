import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Creates an opaque token suitable for a URL or cookie. */
export function token(): string {
  return randomBytes(32).toString("base64url");
}

/** Derives a lookup hash from an opaque high-entropy token. */
export function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Compares secrets without a content-dependent early exit. */
export function equalSecret(left: string, right: string): boolean {
  return timingSafeEqual(Buffer.from(digest(left), "hex"), Buffer.from(digest(right), "hex"));
}

/** Hashes a password using scrypt with an individual random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + ((await derive(password, salt, 64)) as Buffer).toString("hex");
}

/** Performs password verification even for a missing account. */
export async function verifyPassword(password: string, hash?: string): Promise<boolean> {
  const [salt, expected] = (hash ?? "00000000000000000000000000000000:" + "00".repeat(64)).split(":");
  const actual = (await derive(password, salt, 64)) as Buffer;
  return !!hash && timingSafeEqual(actual, Buffer.from(expected, "hex"));
}

/** Encodes a 160-bit authenticator seed as unpadded Base32. */
export function totpSecret(): string {
  const bytes = randomBytes(20);
  let result = "";
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      result += alphabet[(value >>> bits) & 31];
    }
  }
  return result;
}

/** Returns the matching unconsumed TOTP step, allowing two steps of clock skew. */
export function verifyTotp(secret: string, code: string, after = -1, now = Date.now()): number | undefined {
  const bytes: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of secret) {
    value = (value << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 255);
    }
  }
  const current = Math.floor(now / 30_000);
  for (const step of [current, current - 1, current + 1, current - 2, current + 2]) {
    if (step < 0 || step <= after) {
      continue;
    }
    const input = Buffer.alloc(8);
    input.writeBigUInt64BE(BigInt(step));
    const hash = createHmac("sha1", Buffer.from(bytes)).update(input).digest();
    const offset = hash[hash.length - 1] & 15;
    const candidate = String((hash.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, "0");
    if (equalSecret(candidate, code)) {
      return step;
    }
  }
  return undefined;
}

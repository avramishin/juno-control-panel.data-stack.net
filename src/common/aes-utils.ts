import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const IV_LENGTH = 12;
const TAG_LENGTH = 16;

/**
 * 1. Generate a key once:
 *
 *    node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
 *
 * 2. Store the generated value in your secrets manager and inject it
 *    into the application as the DATA_ENCRYPTION_KEY environment variable.
 *    Keep the key out of source control and application logs.
 *
 * 3. At startup, decode the key and validate its length:
 *
 *    const key = Buffer.from(process.env.DATA_ENCRYPTION_KEY ?? '', 'base64');
 *    if (key.length !== 32) {
 *      throw new Error('DATA_ENCRYPTION_KEY must decode to 32 bytes');
 *    }
 *
 * 4. Use the same key to encrypt and decrypt:
 *
 *    const encrypted = AESUtils.encrypt(key, 'my secret');
 *    const plaintext = AESUtils.decrypt(key, encrypted);
 *
 * Keep the key across restarts so you can decrypt existing data.
 * Each call to encrypt generates a fresh IV. The returned Base64URL
 * string contains the IV, authentication tag, and ciphertext.
 */
export class AESUtils {
  /** Encrypts a secret with a fresh IV and authenticates the ciphertext. */
  static encrypt(key: Buffer, plaintext: string): string {
    const iv = randomBytes(IV_LENGTH);
    const cipher = createCipheriv("aes-256-gcm", key, iv, {
      authTagLength: TAG_LENGTH,
    });
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, "utf8"),
      cipher.final(),
    ]);

    return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString(
      "base64url",
    );
  }

  /** Authenticates and decrypts a stored secret. */
  static decrypt(key: Buffer, encrypted: string): string {
    const data = Buffer.from(encrypted, "base64url");
    const headerLength = IV_LENGTH + TAG_LENGTH;
    if (data.length < headerLength) {
      throw new Error("Invalid encrypted payload");
    }

    const iv = data.subarray(0, IV_LENGTH);
    const tag = data.subarray(IV_LENGTH, headerLength);
    const ciphertext = data.subarray(headerLength);

    const decipher = createDecipheriv("aes-256-gcm", key, iv, {
      authTagLength: TAG_LENGTH,
    });
    decipher.setAuthTag(tag);

    return Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]).toString("utf8");
  }
}

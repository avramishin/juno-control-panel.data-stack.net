export const DATA_ENCRYPTION_KEY = Symbol("DATA_ENCRYPTION_KEY");

/** Validates the effective encryption key after local and SSM configuration are loaded. */
export function readDataEncryptionKey(): Buffer {
  const encoded = process.env.DATA_ENCRYPTION_KEY?.trim() ?? "";
  if (!encoded) {
    throw new Error("DATA_ENCRYPTION_KEY is missing");
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64").replace(/=+$/, "") !== encoded.replace(/=$/, "")) {
    throw new Error("DATA_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  }
  return key;
}

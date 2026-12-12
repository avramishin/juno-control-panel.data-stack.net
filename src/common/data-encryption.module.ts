import { Module } from "@nestjs/common";
import { DATA_ENCRYPTION_KEY, readDataEncryptionKey } from "./data-encryption-key";

/** Provides the encryption key loaded during application startup. */
@Module({
  providers: [{ provide: DATA_ENCRYPTION_KEY, useFactory: readDataEncryptionKey }],
  exports: [DATA_ENCRYPTION_KEY],
})
export class DataEncryptionModule {}

import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { DataEncryptionModule } from "../../common/data-encryption.module";
import { AdminSessionGuard } from "./admin-session.guard";
import { AdminSessionService } from "./admin-session.service";

/** Provides the shared administrator session and default-deny HTTP guard. */
@Module({
  imports: [DataEncryptionModule],
  providers: [AdminSessionService, { provide: APP_GUARD, useClass: AdminSessionGuard }],
  exports: [AdminSessionService],
})
export class AdminSessionModule {}

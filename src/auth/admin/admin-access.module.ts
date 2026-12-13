import { Module } from "@nestjs/common";
import { AuditModule } from "../../audit/audit.module";
import { DataEncryptionModule } from "../../common/data-encryption.module";
import { ExchangeModule } from "../../exchange/exchange.module";
import { AdminSessionModule } from "./admin-session.module";
import { AdminsAdminController } from "./admins.admin.controller";
import { AuthAdminController, InviteAdminController, SetupAdminController } from "./auth.admin.controller";
import { PublicIpService } from "./public-ip.service";

/** Owns bootstrap, enrollment, login, and administrator membership routes. */
@Module({
  imports: [AdminSessionModule, AuditModule, DataEncryptionModule, ExchangeModule],
  controllers: [AuthAdminController, SetupAdminController, InviteAdminController, AdminsAdminController],
  providers: [PublicIpService],
})
export class AdminAccessModule {}

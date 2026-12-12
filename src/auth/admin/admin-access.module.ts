import { Module } from "@nestjs/common";
import { AuditModule } from "../../audit/audit.module";
import { ExchangeModule } from "../../exchange/exchange.module";
import { AdminSessionModule } from "./admin-session.module";
import { AdminsAdminController } from "./admins.admin.controller";
import { AuthAdminController, InviteAdminController, SetupAdminController } from "./auth.admin.controller";

/** Owns bootstrap, enrollment, login, and administrator membership routes. */
@Module({
  imports: [AdminSessionModule, AuditModule, ExchangeModule],
  controllers: [AuthAdminController, SetupAdminController, InviteAdminController, AdminsAdminController],
})
export class AdminAccessModule {}

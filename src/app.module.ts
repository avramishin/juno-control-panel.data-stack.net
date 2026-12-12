import { Controller, Get, Module } from "@nestjs/common";
import { DatabaseModule } from "./database/database.module";
import { AdminAccessModule } from "./auth/admin/admin-access.module";
import { AuditModule } from "./audit/audit.module";
import { ExchangeModule } from "./exchange/exchange.module";
import { DashboardModule } from "./dashboard/dashboard.module";
import { Access } from "./auth/admin/roles";

@Access("public")
@Controller("health")
class HealthController {
  /** Reports that application startup and migrations completed. */
  @Get() check() {
    return { status: "ok" };
  }
}

/** Composes infrastructure and administrator-facing features. */
@Module({
  imports: [DatabaseModule, AdminAccessModule, AuditModule, ExchangeModule, DashboardModule],
  controllers: [HealthController],
})
export class AppModule {}

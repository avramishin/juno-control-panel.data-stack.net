import { Module } from "@nestjs/common";
import { AuditModule } from "../audit/audit.module";
import { AdminSessionModule } from "../auth/admin/admin-session.module";
import { DataEncryptionModule } from "../common/data-encryption.module";
import { ExchangeAdminController } from "./admin/exchange.admin.controller";
import { TickersAdminGateway } from "./admin/tickers.admin.gateway";
import { ExchangeService } from "./exchange.service";

/** Owns the one trader connection, trading routes, and shared ticker gateway. */
@Module({
  imports: [AuditModule, AdminSessionModule, DataEncryptionModule],
  controllers: [ExchangeAdminController],
  providers: [ExchangeService, TickersAdminGateway],
  exports: [ExchangeService],
})
export class ExchangeModule {}

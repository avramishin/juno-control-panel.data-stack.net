import { Module } from "@nestjs/common";
import { AuditAdminController } from "./admin/audit.admin.controller";
import { AuditService } from "./admin/audit.service";

/** Owns the audit log and its protected read endpoints. */
@Module({ controllers: [AuditAdminController], providers: [AuditService], exports: [AuditService] })
export class AuditModule {}

import { Controller, Get, Inject, Query } from "@nestjs/common";
import type { Knex } from "knex";
import { DATABASE } from "../../database/database.module";
import { Access } from "../../auth/admin/roles";
import { AuditQueryDto } from "../../exchange/admin/dto/exchange.dto";
import { ListAuditCommand } from "./commands/list-audit.command";
import { AUDIT } from "./audit.service";

@Access("read")
@Controller("admin/v1/audit")
export class AuditAdminController {
  /** Injects the database for audit reads. */
  constructor(@Inject(DATABASE) private readonly database: Knex) {}

  /** Lists audit records with the requested filters. */
  @Get()
  list(@Query() input: AuditQueryDto) {
    return new ListAuditCommand(this.database, input).exec();
  }

  /** Lists stable action names available to the filter. */
  @Get("actions")
  actions() {
    return { items: Object.keys(AUDIT) };
  }
}

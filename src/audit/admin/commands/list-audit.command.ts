import { BadRequestException } from "@nestjs/common";
import type { Knex } from "knex";
import type { AuditQueryDto } from "../../../exchange/admin/dto/exchange.dto";
import { AUDIT, type AuditAction } from "../audit.service";

export class ListAuditCommand {
  /** Captures the filtered audit page request. */
  constructor(private readonly database: Knex, private readonly input: AuditQueryDto) {}

  /** Returns a deterministic page and total with the same filters. */
  async exec() {
    const { email, action, page, limit, from, to } = this.input;
    const query = this.database("admin_audit_log");
    if (email) {
      query.where("admin_email", email.trim().toLowerCase());
    }
    if (action) {
      if (!Object.hasOwn(AUDIT, action)) {
        throw new BadRequestException("UNKNOWN_AUDIT_ACTION");
      }
      query.where("action", AUDIT[action as AuditAction]);
    }
    for (const [value, operator] of [[from, ">="], [to, "<="]] as const) {
      if (value) {
        const date = new Date(value);
        if (!Number.isFinite(date.getTime())) {
          throw new BadRequestException("INVALID_AUDIT_DATE");
        }
        query.where("occurred_at", operator, date);
      }
    }
    const [rows, count] = await Promise.all([
      query.clone().orderBy([{ column: "occurred_at", order: "desc" }, { column: "id", order: "desc" }])
        .offset((page - 1) * limit).limit(limit),
      query.clone().count({ total: "*" }).first(),
    ]);
    const items = rows.map((row) => ({
      ...row, action: Object.entries(AUDIT).find(([, code]) => row.action === code)?.[0],
      details: typeof row.details === "string" ? JSON.parse(row.details) : row.details,
    }));
    return { items, total: Number(count?.total ?? 0) };
  }
}

import type { Knex } from "knex";

export const auditChangeContext = {
  name: "003-audit-change-context",
  /** Stores readable audit context across the quote, submission, and reconciliation stages. */
  async up(database: Knex): Promise<void> {
    await database.schema.alterTable("admin_audit_log", (table) => {
      table.text("summary").notNullable().comment("Human-readable action and affected subject").alter();
    });
    if (!(await database.schema.hasColumn("exchange_quotes", "audit_terms"))) {
      await database.schema.alterTable("exchange_quotes", (table) => {
        table.text("audit_terms").nullable().comment("Quoted currencies, amounts, price, and fee for the audit history");
      });
    }
    if (!(await database.schema.hasColumn("exchange_operations", "audit_subject"))) {
      await database.schema.alterTable("exchange_operations", (table) => {
        table.text("audit_subject").nullable().comment("Readable operation subject for later status changes");
      });
    }
  },
};

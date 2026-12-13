import { Inject, Injectable } from "@nestjs/common";
import type { Knex } from "knex";
import { DATABASE } from "../../database/database.module";
import type { Actor } from "../../auth/admin/admin-session.service";

export const AUDIT = {
  setup: 1, invite_created: 2, invite_accepted: 3, invite_revoked: 4, role_changed: 5,
  access_changed: 6, mfa_reset: 7, exchange_changed: 8, withdrawal: 9, transfer: 10, conversion: 11,
  exchange_submission: 12, conversion_quote: 13, wallet_created: 14, wallet_renamed: 15, wallet_deactivated: 16,
} as const;
export type AuditAction = keyof typeof AUDIT;

@Injectable()
export class AuditService {
  /** Shares the transaction boundary with the audited change. */
  constructor(@Inject(DATABASE) private readonly database: Knex) {}

  /** Writes an audited change in a single transaction. */
  recordChange<T>(change: (trx: Knex.Transaction) => Promise<T>): Promise<T> {
    return this.database.transaction(change);
  }

  /** Appends only explicitly selected details supplied by the owning command. */
  async append(trx: Knex.Transaction, actor: Actor, action: AuditAction, summary: string, details?: Record<string, unknown>): Promise<void> {
    await trx("admin_audit_log").insert({
      admin_id: actor.id, admin_email: actor.email, session_id: actor.session_id,
      ip_address: actor.ip_address || "unknown", action: AUDIT[action], summary,
      details: details ? JSON.stringify(details) : null, occurred_at: new Date(),
    });
  }
}

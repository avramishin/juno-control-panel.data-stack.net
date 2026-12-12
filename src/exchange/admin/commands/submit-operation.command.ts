import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { Knex } from "knex";
import { AuditService, AUDIT } from "../../../audit/admin/audit.service";
import type { Actor } from "../../../auth/admin/admin-session.service";
import { adminRole, canAccess } from "../../../auth/admin/roles";
import { ExchangeError, ExchangeService, type ConnectionRow } from "../../exchange.service";

export const SUBMISSION = { pending: 1, submitted: 2, rejected: 3, unknown: 4, trader_authenticator_required: 5 } as const;
type Action = "withdrawal" | "transfer" | "conversion";
export interface OperationRow {
  id: string;
  admin_id: number;
  action: number;
  status: number;
  exchange_id: string | null;
  created_at: Date;
  connection_revision: number;
}

/** Maps persisted operation state to an API-safe response. */
export function operationResponse(row: OperationRow) {
  const match = Object.keys(SUBMISSION).find((key) => SUBMISSION[key as keyof typeof SUBMISSION] === row.status);
  const status = match === "pending" && Date.now() - new Date(row.created_at).getTime() > 35_000 ? "unknown" : match;
  return { operation_id: row.id, status, exchange_id: row.exchange_id };
}

export class SubmitOperationCommand {
  /** Captures the transport-independent operation specification. */
  constructor(private readonly audit: AuditService, private readonly exchange: ExchangeService,
    private readonly row: ConnectionRow, private readonly actor: Actor, private readonly id: string,
    private readonly action: Action, private readonly field: string, private readonly document: string,
    private readonly variables: Record<string, unknown>, private readonly identifier: string,
    private readonly details: Record<string, unknown>, private readonly quote?: string) {}

  /** Persists intent before submitting once and records the confirmed or uncertain outcome. */
  async exec() {
    await this.exchange.credential(this.row);
    const started = await this.audit.recordChange(async (trx) => {
      const current = await trx("administrators").where({ id: this.actor.id, active: 1 }).forUpdate().first("role");
      if (!current || !canAccess(adminRole(current.role), "trade")) {
        throw new ForbiddenException("ROLE_DENIED");
      }
      const existing = await trx<OperationRow>("exchange_operations").where({ id: this.id }).first();
      if (existing) {
        if (existing.admin_id !== this.actor.id || existing.action !== AUDIT[this.action]) {
          throw new ConflictException("OPERATION_ID_IN_USE");
        }
        return { existing };
      }
      const currentConnection = await trx("exchange_connections").where({ id: 1 }).forShare().first("revision");
      if (currentConnection?.revision !== this.row.revision) {
        throw new ConflictException("EXCHANGE_CONFIGURATION_CHANGED");
      }
      if (this.quote) {
        const updated = await trx("exchange_quotes").where({
          id: this.quote, admin_id: this.actor.id, connection_revision: this.row.revision,
        }).whereNull("operation_id").andWhere("expires_at", ">", new Date()).update({ operation_id: this.id });
        if (!updated) {
          throw new ConflictException("CONVERSION_QUOTE_UNAVAILABLE");
        }
      }
      await trx("exchange_operations").insert({
        id: this.id, admin_id: this.actor.id, action: AUDIT[this.action], status: SUBMISSION.pending,
        connection_revision: this.row.revision, created_at: new Date(),
      });
      await this.audit.append(trx, this.actor, "exchange_submission", "Submitted exchange operation",
        { operation_id: this.id, type: this.action, ...this.details });
      return { existing: undefined };
    });
    if (started.existing) {
      return operationResponse(started.existing);
    }

    let status: number = SUBMISSION.unknown;
    let exchangeId: string | null = null;
    let failure: ExchangeError | undefined;
    try {
      const result = await this.exchange.request<Record<string, string>>(this.row, this.field, this.document, this.variables, this.id);
      if (typeof result[this.identifier] === "string" && result[this.identifier]) {
        exchangeId = result[this.identifier];
        status = SUBMISSION.submitted;
      }
    } catch (error) {
      if (error instanceof ExchangeError) {
        failure = error;
        if (!error.uncertain) {
          status = error.code === "TRADER_AUTHENTICATOR_REQUIRED" ? SUBMISSION.trader_authenticator_required : SUBMISSION.rejected;
        }
      }
    }
    const result = await this.audit.recordChange(async (trx) => {
      await trx("exchange_operations").where({ id: this.id }).update({ status, exchange_id: exchangeId });
      const operation = await trx<OperationRow>("exchange_operations").where({ id: this.id }).first();
      const response = operationResponse(operation!);
      await this.audit.append(trx, this.actor, this.action, `Exchange operation: ${response.status}`,
        { ...response, ...this.details });
      return response;
    });
    return failure ? { ...result, failure: failure.getResponse() } : result;
  }
}

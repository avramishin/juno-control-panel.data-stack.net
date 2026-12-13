import { NotFoundException } from "@nestjs/common";
import type { Knex } from "knex";
import { AUDIT, AuditService } from "../../../audit/admin/audit.service";
import type { Actor } from "../../../auth/admin/admin-session.service";
import { RECONCILE_CONVERSION, RECONCILE_PAYMENT } from "../../documents";
import { ExchangeService } from "../../exchange.service";
import { operationResponse, SUBMISSION, type OperationRow } from "./submit-operation.command";

export class ReconcileOperationCommand {
  /** Captures the operation identifier and its verified operator. */
  constructor(private readonly database: Knex, private readonly audit: AuditService, private readonly exchange: ExchangeService,
    private readonly actor: Actor, private readonly id: string) {}

  /** Resolves uncertain outcomes using a unique reference when the exchange supports one. */
  async exec() {
    const row = await this.database<OperationRow>("exchange_operations").where({ id: this.id, admin_id: this.actor.id }).first();
    if (!row) {
      throw new NotFoundException("OPERATION_NOT_FOUND");
    }
    const response = operationResponse(row);
    if (response.status !== "unknown" || (row.action !== AUDIT.withdrawal && row.action !== AUDIT.conversion)) {
      return response;
    }
    const withdrawal = row.action === AUDIT.withdrawal;
    const connection = await this.exchange.connection();
    const matches = await this.exchange.request<Array<Record<string, string>>>(connection, withdrawal ? "payments" : "conversions",
      withdrawal ? RECONCILE_PAYMENT : RECONCILE_CONVERSION, { reference: row.id });
    const exchange_id = matches[0]?.[withdrawal ? "payment_id" : "conversion_id"];
    if (matches.length !== 1 || typeof exchange_id !== "string" || !exchange_id) {
      return response;
    }
    return this.audit.recordChange(async (trx) => {
      const current = await trx<OperationRow>("exchange_operations").where({ id: row.id }).forUpdate().first();
      if (!current) {
        throw new NotFoundException("OPERATION_NOT_FOUND");
      }
      if (operationResponse(current).status !== "unknown") {
        return operationResponse(current);
      }
      const updated = { ...current, status: SUBMISSION.submitted, exchange_id };
      await trx("exchange_operations").where({ id: row.id }).update({ status: updated.status, exchange_id });
      const subject = current.audit_subject ?? (withdrawal ? "withdrawal" : "conversion");
      await this.audit.append(trx, this.actor, withdrawal ? "withdrawal" : "conversion",
        `Confirmed exchange acceptance of ${subject}.`,
        { operation_id: row.id, exchange_id });
      return operationResponse(updated);
    });
  }
}

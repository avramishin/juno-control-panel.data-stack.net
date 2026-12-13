import type { Knex } from "knex";
import { AUDIT, type AuditService } from "../../../audit/admin/audit.service";
import type { Actor } from "../../../auth/admin/admin-session.service";
import { DEACTIVATE_WALLET } from "../../documents";
import type { ExchangeService } from "../../exchange.service";
import { editableWallet, findWalletOperation } from "../wallet-change";
import { operationResponse, SubmitOperationCommand } from "./submit-operation.command";

export class DeactivateWalletCommand {
  /** Captures the operator and the confirmed wallet deactivation request. */
  constructor(private readonly database: Knex, private readonly audit: AuditService, private readonly exchange: ExchangeService,
    private readonly actor: Actor, private readonly id: string, private readonly operationId: string) {}

  /** Deactivates an eligible wallet once while the exchange enforces its balance rules. */
  async exec() {
    const existing = await findWalletOperation(this.database, this.operationId, this.actor.id, AUDIT.wallet_deactivated);
    if (existing) {
      return operationResponse(existing);
    }
    const row = await this.exchange.connection();
    const wallet = await editableWallet(this.exchange, row, this.id);
    return new SubmitOperationCommand(this.audit, this.exchange, row, this.actor, this.operationId, "wallet_deactivated",
      "deactivate_wallet", DEACTIVATE_WALLET, { wallet: this.id }, "wallet_id", `deactivation of wallet “${wallet.name}”`,
      { wallet_id: this.id, wallet_name: wallet.name }).exec();
  }
}

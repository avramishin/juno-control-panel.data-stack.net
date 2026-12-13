import { BadRequestException } from "@nestjs/common";
import type { Knex } from "knex";
import { AUDIT, type AuditService } from "../../../audit/admin/audit.service";
import type { Actor } from "../../../auth/admin/admin-session.service";
import { RENAME_WALLET } from "../../documents";
import type { ExchangeService } from "../../exchange.service";
import type { RenameWalletDto } from "../dto/wallet-change.dto";
import { editableWallet, findWalletOperation } from "../wallet-change";
import { operationResponse, SubmitOperationCommand } from "./submit-operation.command";

export class RenameWalletCommand {
  /** Captures the operator, wallet identifier, and new name. */
  constructor(private readonly database: Knex, private readonly audit: AuditService, private readonly exchange: ExchangeService,
    private readonly actor: Actor, private readonly id: string, private readonly input: RenameWalletDto) {}

  /** Renames an active personal wallet once and records both names in the audit history. */
  async exec() {
    const { operation_id, name } = this.input;
    const existing = await findWalletOperation(this.database, operation_id, this.actor.id, AUDIT.wallet_renamed);
    if (existing) {
      return operationResponse(existing);
    }
    const row = await this.exchange.connection();
    const wallet = await editableWallet(this.exchange, row, this.id);
    if (wallet.type && wallet.type !== "PERSONAL") {
      throw new BadRequestException("Vakotrade allows renaming personal wallets only.");
    }
    if (name.toUpperCase() === "MAIN") {
      throw new BadRequestException("MAIN is a reserved wallet name.");
    }
    if (name === wallet.name) {
      return { operation_id, status: "submitted", exchange_id: this.id };
    }
    return new SubmitOperationCommand(this.audit, this.exchange, row, this.actor, operation_id, "wallet_renamed",
      "update_wallet", RENAME_WALLET, { wallet: this.id, name }, "wallet_id", `rename of wallet “${wallet.name}” to “${name}”`,
      { wallet_id: this.id, previous_name: wallet.name, wallet_name: name }).exec();
  }
}

import type { AuditService } from "../../../audit/admin/audit.service";
import type { Actor } from "../../../auth/admin/admin-session.service";
import { CREATE_WALLET } from "../../documents";
import type { ExchangeService } from "../../exchange.service";
import type { CreateWalletDto } from "../dto/create-wallet.dto";
import { SubmitOperationCommand } from "./submit-operation.command";

export class CreateWalletCommand {
  /** Captures the verified operator and the requested trader wallet. */
  constructor(private readonly audit: AuditService, private readonly exchange: ExchangeService,
    private readonly actor: Actor, private readonly input: CreateWalletDto) {}

  /** Submits the wallet name and type once and audits the exchange outcome. */
  async exec() {
    const { operation_id, name, type } = this.input;
    return new SubmitOperationCommand(this.audit, this.exchange, await this.exchange.connection(), this.actor,
      operation_id, "wallet_created", "create_wallet", CREATE_WALLET, { name, type }, "wallet_id",
      `creation of ${type.toLowerCase()} wallet “${name}”`, { wallet_name: name, wallet_type: type }).exec();
  }
}

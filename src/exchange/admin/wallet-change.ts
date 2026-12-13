import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import type { Knex } from "knex";
import { WALLETS } from "../documents";
import type { ConnectionRow, ExchangeService } from "../exchange.service";
import type { OperationRow } from "./commands/submit-operation.command";

export interface Wallet {
  wallet_id: string;
  name: string;
  type: string | null;
}

/** Returns the original outcome on retries, even when the wallet has since been deactivated. */
export async function findWalletOperation(database: Knex, id: string, adminId: number, action: number) {
  const operation = await database<OperationRow>("exchange_operations").where({ id }).first();
  if (operation && (operation.admin_id !== adminId || operation.action !== action)) {
    throw new ConflictException("OPERATION_ID_IN_USE");
  }
  return operation;
}

/** Reads the current wallet from the configured trader's active wallet list. */
export async function editableWallet(exchange: ExchangeService, row: ConnectionRow, id: string): Promise<Wallet> {
  if (id.toUpperCase() === "MAIN") {
    throw new BadRequestException("MAIN wallet cannot be changed.");
  }
  const result = await exchange.request<{ wallets: Wallet[] }>(row, "wallets", WALLETS, { wallet: id });
  /** Matches the requested identifier exactly. */
  const wallet = result.wallets.find((item) => item.wallet_id === id);
  if (!wallet) {
    throw new NotFoundException("Wallet not found.");
  }
  if (wallet.type === "MAIN" || wallet.type === "INTERNAL") {
    throw new BadRequestException("This wallet cannot be changed.");
  }
  return wallet;
}

import { ACCOUNT_TRANSACTIONS } from "../../documents";
import type { ExchangeService } from "../../exchange.service";
import { exchangeDateRange } from "../exchange-date-range";

interface AccountTransactionQuery {
  page: number;
  limit: number;
  search?: string;
  currency_id?: string;
  wallet_id?: string;
  from?: string;
  to?: string;
}

interface AccountTransaction {
  account_transaction_id: string;
  created_at_iso: string;
  wallet_id: string | null;
  currency_id: string;
  transaction_class: string;
  type: string;
  amount: number;
  post_balance: number;
  comment: string | null;
}

export interface AccountTransactionsPage {
  items: AccountTransaction[];
  has_more: boolean;
}

export class ListAccountTransactionsCommand {
  /** Captures the configured trader connection and the requested filters. */
  constructor(private readonly exchange: ExchangeService, private readonly input: AccountTransactionQuery) {}

  /** Reads a page of ledger entries and uses one extra row to detect the next page. */
  async exec(): Promise<AccountTransactionsPage> {
    const { page, limit, search, currency_id, wallet_id } = this.input;
    const dateRange = exchangeDateRange(this.input);
    const connection = await this.exchange.connection();
    const items = await this.exchange.request<AccountTransaction[]>(connection, "account_transactions", ACCOUNT_TRANSACTIONS, {
      pager: { offset: (page - 1) * limit, limit: limit + 1 },
      search: search?.trim() || undefined,
      currency_id: currency_id?.trim().toUpperCase() || undefined,
      wallet_id,
      dateRange,
    });
    return { items: items.slice(0, limit), has_more: items.length > limit };
  }
}

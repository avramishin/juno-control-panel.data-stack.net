import { BadGatewayException, BadRequestException, Body, Controller, Get, Inject, NotFoundException, Param, ParseUUIDPipe, Post, Put, Query, Req } from "@nestjs/common";
import type { Knex } from "knex";
import { randomUUID } from "node:crypto";
import { DATABASE } from "../../database/database.module";
import { Access } from "../../auth/admin/roles";
import type { AdminRequest } from "../../auth/admin/admin-session.guard";
import { AuditService } from "../../audit/admin/audit.service";
import { ExchangeService } from "../exchange.service";
import { exchangeEnvironmentChoices, exchangeEnvironmentForUrl } from "../environments";
import { BALANCES, CONVERSION, CRYPTO_WITHDRAWAL, FIAT_WITHDRAWAL, LISTS, QUOTE, ROUTES, TRANSFER, WALLETS } from "../documents";
import { BalanceDto, ConversionDto, ConversionQuoteDto, DateRangeListDto, ExchangeDto, ListDto, PaymentListDto, TransferDto, WithdrawalDto } from "./dto/exchange.dto";
import { AccountTransactionListDto } from "./dto/account-transaction-list.dto";
import { ListAccountTransactionsCommand, type AccountTransactionsPage } from "./commands/list-account-transactions.command";
import { ReconcileOperationCommand } from "./commands/reconcile-operation.command";
import { operationResponse, SubmitOperationCommand, type OperationRow } from "./commands/submit-operation.command";
import { exchangeDateRange } from "./exchange-date-range";
import { EstimateWithdrawalFeeCommand, type WithdrawalFeeEstimate } from "./commands/estimate-withdrawal-fee.command";
import { WithdrawalFeeDto } from "./dto/withdrawal-fee.dto";
import { requireWithdrawalRoute, type WithdrawalRoute } from "./withdrawal-route";
import { CreateWalletCommand } from "./commands/create-wallet.command";
import { CreateWalletDto } from "./dto/create-wallet.dto";
import { DeactivateWalletCommand } from "./commands/deactivate-wallet.command";
import { RenameWalletCommand } from "./commands/rename-wallet.command";
import { DeactivateWalletDto, RenameWalletDto, WalletIdDto } from "./dto/wallet-change.dto";
import type { Wallet } from "./wallet-change";
interface Quote {
  conversion_quote_id: string;
  source_currency_id: string;
  source_currency_amount: number;
  target_currency_id: string;
  target_currency_amount: number;
  price: number;
  fee_currency_id: string | null;
  fee_currency_amount: number | null;
  expires_at_iso: string;
}

/** Describes the quote with the amounts and price supplied by the exchange. */
function quoteTerms(quote: Quote): string {
  const amounts = `${quote.source_currency_amount} ${quote.source_currency_id} → ${quote.target_currency_amount} ${quote.target_currency_id}`;
  const fee = quote.fee_currency_amount == null || !quote.fee_currency_id ? "" :
    `, fee ${quote.fee_currency_amount} ${quote.fee_currency_id}`;
  return `${amounts} at quoted price ${quote.price}${fee}`;
}

@Access("read")
@Controller("admin/v1")
export class ExchangeAdminController {
  /** Injects the fixed-operation exchange adapter. */
  constructor(private readonly exchange: ExchangeService, private readonly audit: AuditService,
    @Inject(DATABASE) private readonly database: Knex) {}

  /** Returns exchange metadata used by the dashboard. */
  @Get("exchange")
  async settings() {
    const { name, graphql_url, payments_mfa } = await this.exchange.connection();
    const environment = exchangeEnvironmentForUrl(graphql_url);
    const environments = exchangeEnvironmentChoices();
    /** Displays the server host for legacy connections outside the preset list. */
    const environment_label = environments.find(({ id }) => id === environment)?.label ?? new URL(graphql_url).host;
    return { name, graphql_url, payments_mfa: !!payments_mfa,
      environment, environment_label, environments };
  }

  /** Validates and rotates trader credentials. */
  @Access("manage") @Put("exchange")
  update(@Body() input: ExchangeDto, @Req() req: AdminRequest) {
    return this.exchange.update(input, req.actor);
  }

  /** Reads a page of recent payments. */
  @Get("payments")
  payments(@Query() input: PaymentListDto) {
    return this.list("payments", input, {
      search: input.search?.trim() || undefined,
      type: input.type,
      currency_id: input.currency_id?.trim().toUpperCase() || undefined,
      wallet_id: input.wallet_id,
      dateRange: exchangeDateRange(input),
    });
  }

  /** Reads a page of recent conversions. */
  @Get("conversions")
  conversions(@Query() input: DateRangeListDto) {
    return this.list("conversions", input, {
      search: input.search?.trim() || undefined,
      dateRange: exchangeDateRange(input),
    });
  }

  /** Reads a page of closed orders for the requested creation date range. */
  @Get("closed-orders")
  closedOrders(@Query() input: DateRangeListDto) {
    return this.list("closed_orders", input, { dateRange: exchangeDateRange(input) });
  }

  /** Returns the available trader wallets, including MAIN. */
  @Get("wallets")
  async wallets() {
    const row = await this.exchange.connection();
    const items: Wallet[] = [];
    for (let offset = 0; offset < 1000; offset += 50) {
      const result = await this.exchange.request<{ wallets: Wallet[] }>(row, "wallets", WALLETS, { pager: { offset, limit: 50 } });
      items.push(...result.wallets);
      // The exchange prepends its synthesized MAIN wallet to the first database page.
      if (result.wallets.filter((wallet) => wallet.wallet_id !== "MAIN").length < 50) {
        break;
      }
    }
    return { items };
  }

  /** Creates a wallet for the configured trader account. */
  @Access("trade") @Post("wallets")
  createWallet(@Req() req: AdminRequest, @Body() input: CreateWalletDto) {
    return new CreateWalletCommand(this.audit, this.exchange, req.actor, input).exec();
  }

  /** Renames an existing personal wallet on the configured trader account. */
  @Access("trade") @Post("wallets/:wallet_id/rename")
  renameWallet(@Req() req: AdminRequest, @Param() { wallet_id }: WalletIdDto, @Body() input: RenameWalletDto) {
    return new RenameWalletCommand(this.database, this.audit, this.exchange, req.actor, wallet_id, input).exec();
  }

  /** Deactivates an existing wallet on the configured trader account. */
  @Access("trade") @Post("wallets/:wallet_id/deactivate")
  deactivateWallet(@Req() req: AdminRequest, @Param() { wallet_id }: WalletIdDto, @Body() input: DeactivateWalletDto) {
    return new DeactivateWalletCommand(this.database, this.audit, this.exchange, req.actor, wallet_id, input.operation_id).exec();
  }

  /** Reads the selected wallet's available and total balance. */
  @Get("balances")
  async balances(@Query() input: BalanceDto) {
    const row = await this.exchange.connection();
    return { items: await this.exchange.request(row, "accounts_balances", BALANCES, { wallet: input.wallet_id }) };
  }

  /** Reads the configured trader's account transaction history. */
  @Get("account-transactions")
  accountTransactions(@Query() input: AccountTransactionListDto): Promise<AccountTransactionsPage> {
    return new ListAccountTransactionsCommand(this.exchange, input).exec();
  }

  /** Returns active routes for both withdrawal types. */
  @Access("trade") @Get("withdrawal-routes")
  async routes() {
    const row = await this.exchange.connection();
    const items = [];
    for (const kind of ["crypto", "fiat"]) {
      for (let offset = 0; offset < 1000; offset += 50) {
        const routes = await this.exchange.request<WithdrawalRoute[]>(row, "payments_routes", ROUTES, { kind, pager: { limit: 50, offset } });
        items.push(...routes.filter((route) => route.is_active === "on" && route.withdrawal_enabled !== "off")
          .map((route) => ({ ...route, kind })));
        if (routes.length < 50) {
          break;
        }
      }
    }
    return { items, payments_mfa: !!row.payments_mfa };
  }

  /** Estimates a withdrawal fee without submitting a payment. */
  @Access("trade") @Post("withdrawal-fees")
  withdrawalFee(@Body() input: WithdrawalFeeDto): Promise<WithdrawalFeeEstimate> {
    return new EstimateWithdrawalFeeCommand(this.exchange, input).exec();
  }

  /** Creates a quote the current operator can confirm before its exchange expiration. */
  @Access("trade") @Post("conversion-quotes")
  async quote(@Req() req: AdminRequest, @Body() input: ConversionQuoteDto) {
    const source = input.source_currency_id.trim().toUpperCase();
    const target = input.target_currency_id.trim().toUpperCase();
    if (!source || !target || source === target) {
      throw new BadRequestException("DISTINCT_CURRENCIES_REQUIRED");
    }
    const hasSellAmount = input.source_currency_amount !== undefined;
    const hasBuyAmount = input.target_currency_amount !== undefined;
    if (hasSellAmount === hasBuyAmount) {
      throw new BadRequestException("Specify either a sell amount or a buy amount.");
    }
    const amount = hasSellAmount
      ? { sellAmount: input.source_currency_amount }
      : { buyAmount: input.target_currency_amount };
    const row = await this.exchange.connection();
    const result = await this.exchange.request<Quote>(row, "create_conversion_quote", QUOTE,
      { source, target, ...amount, reference: randomUUID() });
    const expires_at = new Date(result.expires_at_iso);
    if (!Number.isFinite(expires_at.getTime()) || expires_at.getTime() <= Date.now()) {
      throw new BadGatewayException("EXCHANGE_QUOTE_EXPIRED");
    }
    const audit_terms = quoteTerms(result);
    await this.audit.recordChange(async (trx) => {
      await trx("exchange_quotes").insert({
        id: result.conversion_quote_id, admin_id: req.actor.id, connection_revision: row.revision, expires_at, audit_terms,
      });
      await this.audit.append(trx, req.actor, "conversion_quote", `Requested a conversion quote for ${audit_terms}.`,
        { quote_id: result.conversion_quote_id, source, target, amount: amount.sellAmount ?? amount.buyAmount,
          amount_side: hasSellAmount ? "sell" : "buy", source_amount: result.source_currency_amount,
          target_amount: result.target_currency_amount, price: result.price,
          fee_amount: result.fee_currency_amount, fee_currency_id: result.fee_currency_id });
    });
    return result;
  }

  /** Consumes the current operator's live quote. */
  @Access("trade") @Post("conversions")
  async convert(@Req() req: AdminRequest, @Body() input: ConversionDto) {
    return new SubmitOperationCommand(this.audit, this.exchange, await this.exchange.connection(), req.actor, input.operation_id,
      "conversion", "create_conversion_order", CONVERSION,
      { quote: input.conversion_quote_id, wallet: input.wallet_id, reference: input.operation_id }, "conversion_id",
      `conversion in wallet ${input.wallet_id}`,
      { wallet_id: input.wallet_id, quote_id: input.conversion_quote_id }, input.conversion_quote_id).exec();
  }

  /** Submits an internal transfer between two different trader wallets. */
  @Access("trade") @Post("transfers")
  async transfer(@Req() req: AdminRequest, @Body() input: TransferDto) {
    if (input.from_wallet_id === input.to_wallet_id) {
      throw new BadRequestException("DISTINCT_WALLETS_REQUIRED");
    }
    return new SubmitOperationCommand(this.audit, this.exchange, await this.exchange.connection(), req.actor, input.operation_id,
      "transfer", "create_wallet_transfer", TRANSFER,
      { from: input.from_wallet_id, to: input.to_wallet_id, currency: input.currency_id, amount: input.amount }, "transfer_id",
      `transfer of ${input.amount} ${input.currency_id} from wallet ${input.from_wallet_id} to wallet ${input.to_wallet_id}`,
      { from_wallet_id: input.from_wallet_id, to_wallet_id: input.to_wallet_id, currency_id: input.currency_id, amount: input.amount }).exec();
  }

  /** Submits a crypto or fiat withdrawal using a route currently enabled on the exchange. */
  @Access("trade") @Post("withdrawals")
  async withdraw(@Req() req: AdminRequest, @Body() input: WithdrawalDto) {
    const row = await this.exchange.connection();
    if (row.payments_mfa && !input.trader_totp) {
      throw new BadRequestException("TRADER_AUTHENTICATOR_REQUIRED");
    }
    const route = await requireWithdrawalRoute(this.exchange, row, input.kind, input.payment_route_id);
    const variables: Record<string, unknown> = {
      route: route.payment_route_id, wallet: input.wallet_id, amount: input.amount,
      totp: input.trader_totp, reference: input.operation_id,
      fees_included: input.fees_included,
    };
    if (input.kind === "crypto") {
      if (!input.crypto_address?.trim() || (route.crypto_address_tag_type && !input.crypto_address_tag_value?.trim())) {
        throw new BadRequestException("CRYPTO_DESTINATION_REQUIRED");
      }
      Object.assign(variables, { address: input.crypto_address, tag_type: route.crypto_address_tag_type, tag: input.crypto_address_tag_value });
    } else {
      if (!input.properties?.some(({ name }) => name === "fiat_beneficiary_name") ||
          !input.properties?.some(({ name }) => name === "fiat_bank_iban" || name === "fiat_beneficiary_account_number")) {
        throw new BadRequestException("FIAT_DESTINATION_REQUIRED");
      }
      variables.properties = input.properties;
    }
    return new SubmitOperationCommand(this.audit, this.exchange, row, req.actor, input.operation_id,
      "withdrawal", `create_withdrawal_${input.kind}`, input.kind === "crypto" ? CRYPTO_WITHDRAWAL : FIAT_WITHDRAWAL, variables,
      "payment_id", `${input.kind} withdrawal of ${input.amount} ${route.currency_id} from wallet ${input.wallet_id} via ${route.name}`,
      { kind: input.kind, wallet_id: input.wallet_id, currency_id: route.currency_id, amount: input.amount,
        route_id: route.payment_route_id }).exec();
  }

  /** Returns an operator's submission status for checking after a lost response. */
  @Access("trade") @Get("operations/:id")
  async operation(@Req() req: AdminRequest, @Param("id", new ParseUUIDPipe({ version: "4" })) id: string) {
    const row = await this.database<OperationRow>("exchange_operations").where({ id, admin_id: req.actor.id }).first();
    if (!row) {
      throw new NotFoundException("OPERATION_NOT_FOUND");
    }
    return operationResponse(row);
  }

  /** Checks the exchange by reference after an uncertain withdrawal or conversion. */
  @Access("trade") @Post("operations/:id/reconcile")
  reconcile(@Req() req: AdminRequest, @Param("id", new ParseUUIDPipe({ version: "4" })) id: string) {
    return new ReconcileOperationCommand(this.database, this.audit, this.exchange, req.actor, id).exec();
  }

  /** Maps one-based UI paging onto array-only exchange results. */
  private async list(field: keyof typeof LISTS, input: ListDto, filters: Record<string, unknown> = {}) {
    const row = await this.exchange.connection();
    const result = await this.exchange.request<unknown[]>(row, field, LISTS[field], {
      pager: { offset: (input.page - 1) * input.limit, limit: input.limit + 1 },
      ...filters,
    });
    return { items: result.slice(0, input.limit), has_more: result.length > input.limit };
  }
}

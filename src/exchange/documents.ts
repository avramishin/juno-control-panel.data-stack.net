export const LISTS = {
  payments: `query Payments($pager: PagerInput, $search: String, $type: PaymentType, $currency_id: String,
    $wallet_id: String, $dateRange: DateRangeInput) {
    payments(pager: $pager, search: $search, type: $type, currency_id: $currency_id, wallet_id: $wallet_id, dateRange: $dateRange) {
      payment_id type currency_id amount body_amount fee_amount fees_included status wallet_id created_at_iso updated_at_iso
      payment_route { name }
      crypto_network crypto_address deposit_address crypto_transaction_id remote_txid reference message error_message
    }
  }`,
  conversions: `query Conversions($pager: PagerInput, $search: String, $dateRange: DateRangeInput) {
    conversions(pager: $pager, search: $search, dateRange: $dateRange) {
      conversion_id conversion_quote_id reference source_currency_id source_currency_amount
      target_currency_id target_currency_amount status wallet_id created_at_iso updated_at_iso
      instrument_id price fee_currency_id fee_currency_amount message error_message
    }
  }`,
  closed_orders: `query ClosedOrders($pager: PagerInput, $dateRange: DateRangeInput) {
    closed_orders(pager: $pager, dateRange: $dateRange) {
      order_id client_order_id instrument_id wallet_id side type time_in_force status
      quantity quantity_mode executed_quantity remaining_quantity price stop_price
      created_at_iso updated_at_iso expires_at_iso message
    }
  }`,
} as const;

export const WALLETS = `query Wallets($pager: PagerInput, $wallet: String) {
  wallets(pager: $pager, wallet_id: $wallet) { wallets { wallet_id name type } }
}`;
export const CREATE_WALLET = `mutation CreateWallet($name: String!, $type: WalletType!) {
  create_wallet(name: $name, type: $type) { wallet_id }
}`;
export const RENAME_WALLET = `mutation RenameWallet($wallet: String!, $name: String!) {
  update_wallet(wallet_id: $wallet, name: $name) { wallet_id }
}`;
export const DEACTIVATE_WALLET = `mutation DeactivateWallet($wallet: String!) {
  deactivate_wallet(wallet_id: $wallet) { wallet_id }
}`;
export const BALANCES = `query Balances($wallet: String!) {
  accounts_balances(wallet_id: $wallet) { currency_id free_balance exposed_balance total_balance }
}`;
export const ACCOUNT_TRANSACTIONS = `query AccountTransactions($pager: PagerInput!, $search: String, $currency_id: String,
  $wallet_id: String, $dateRange: DateRangeInput) {
  account_transactions(pager: $pager, search: $search, currency_id: $currency_id, wallet_id: $wallet_id, dateRange: $dateRange) {
    account_transaction_id created_at_iso wallet_id currency_id transaction_class type amount post_balance comment
  }
}`;
export const INSTRUMENTS = `query Instruments($page: Int, $limit: Int!) {
  instruments(page: $page, limit: $limit) { instrument_id name }
}`;
export const TICKERS = `subscription Tickers($ids: [String!]) {
  instrument_price(instrument_ids: $ids, throttle_ms: 1000) { instrument_id ask bid price_24h_change ts }
}`;
export const ROUTES = `query Routes($pager: PagerInput, $kind: CurrencyType, $route: String, $include_meta: Boolean! = false) {
  payments_routes(pager: $pager, currency_type: $kind, payment_route_id: $route) {
    payment_route_id name currency_id crypto_network crypto_address_tag_type is_active withdrawal_enabled
    meta @include(if: $include_meta)
  }
}`;
export const WITHDRAWAL_FEE = `mutation WithdrawalFee($route: String!, $amount: Float!, $address: String, $tag_type: CryptoAddressTagType, $tag: String) {
  estimate_payment_fee(payment_route_id: $route, type: withdrawal, amount: $amount, crypto_address: $address,
    crypto_address_tag_type: $tag_type, crypto_address_tag_value: $tag)
}`;
export const QUOTE = `mutation Quote($source: String!, $target: String!, $sellAmount: Float, $buyAmount: Float, $reference: String) {
  create_conversion_quote(source_currency_id: $source, target_currency_id: $target,
    source_currency_amount: $sellAmount, target_currency_amount: $buyAmount, reference: $reference) {
    conversion_quote_id source_currency_id source_currency_amount target_currency_id target_currency_amount
    price fee_currency_id fee_currency_amount expires_at_iso
  }
}`;
export const CONVERSION = `mutation Conversion($quote: String!, $wallet: String, $reference: String) {
  create_conversion_order(conversion_quote_id: $quote, wallet_id: $wallet, reference: $reference, return_on_complete: false) { conversion_id }
}`;
export const TRANSFER = `mutation Transfer($from: String!, $to: String!, $currency: String!, $amount: Float!) {
  create_wallet_transfer(from_wallet_id: $from, to_wallet_id: $to, currency_id: $currency, amount: $amount) { transfer_id }
}`;
export const CRYPTO_WITHDRAWAL = `mutation Crypto($route: String, $wallet: String!, $amount: Float!, $address: String!, $tag_type: CryptoAddressTagType, $tag: String, $totp: String, $reference: String, $fees_included: ToggleSwitch = on) {
  create_withdrawal_crypto(payment_route_id: $route, wallet_id: $wallet, amount: $amount, crypto_address: $address,
    crypto_address_tag_type: $tag_type, crypto_address_tag_value: $tag, mfa_token: $totp, reference: $reference, fees_included: $fees_included) { payment_id }
}`;
export const FIAT_WITHDRAWAL = `mutation Fiat($route: String, $wallet: String!, $amount: Float!, $properties: [FiatDepositPropertyInput!]!, $totp: String, $reference: String, $fees_included: ToggleSwitch = on) {
  create_withdrawal_fiat(payment_route_id: $route, wallet_id: $wallet, amount: $amount,
    properties: $properties, mfa_token: $totp, reference: $reference, fees_included: $fees_included) { payment_id }
}`;
export const RECONCILE_PAYMENT = `query FindWithdrawal($reference: String) {
  payments(reference: $reference, pager: {limit: 2}) { payment_id }
}`;
export const RECONCILE_CONVERSION = `query FindConversion($reference: String) {
  conversions(reference: $reference, pager: {limit: 2}) { conversion_id }
}`;

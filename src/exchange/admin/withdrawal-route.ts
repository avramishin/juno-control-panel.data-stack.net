import { BadRequestException } from "@nestjs/common";
import { ROUTES } from "../documents";
import type { ConnectionRow, ExchangeService } from "../exchange.service";
import type { WithdrawalFeeDto } from "./dto/withdrawal-fee.dto";

export interface WithdrawalRoute {
  payment_route_id: string;
  name: string;
  currency_id: string;
  crypto_network?: string;
  crypto_address_tag_type?: string;
  is_active: string;
  withdrawal_enabled: string;
  meta?: string;
}

/** Reads the current enabled route for the requested type and identifier. */
export async function requireWithdrawalRoute(exchange: ExchangeService, row: ConnectionRow,
  kind: WithdrawalFeeDto["kind"], id: string, includeMeta = false): Promise<WithdrawalRoute> {
  const routes = await exchange.request<WithdrawalRoute[]>(row, "payments_routes", ROUTES,
    { kind, route: id, ...(includeMeta ? { include_meta: true } : {}) });
  /** Selects the exact route when the exchange returns multiple results. */
  const route = routes.find((option) => option.payment_route_id === id &&
    option.is_active === "on" && option.withdrawal_enabled !== "off");
  if (!route) {
    throw new BadRequestException("WITHDRAWAL_ROUTE_UNAVAILABLE");
  }
  return route;
}

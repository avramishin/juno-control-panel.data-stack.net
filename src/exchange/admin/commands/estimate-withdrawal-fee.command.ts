import { BadGatewayException } from "@nestjs/common";
import { WITHDRAWAL_FEE } from "../../documents";
import type { ExchangeService } from "../../exchange.service";
import type { WithdrawalFeeDto } from "../dto/withdrawal-fee.dto";
import { requireWithdrawalRoute } from "../withdrawal-route";

export interface WithdrawalFeeEstimate {
  fee_amount: number;
  fee_currency_id: string;
  amount: number | null;
  total_debit: number | null;
}

/** Adds decimal representations exactly before returning the exchange's numeric amount. */
function addAmounts(...amounts: number[]): number {
  /** Separates each number into an integer coefficient and a power of ten. */
  const decimals = amounts.map((value) => {
    const [digits, exponent] = value.toExponential().split("e");
    const fractionLength = digits.split(".")[1]?.length ?? 0;
    return { coefficient: BigInt(digits.replace(".", "")), power: Number(exponent) - fractionLength };
  });
  const power = Math.min(...decimals.map((decimal) => decimal.power));
  /** Aligns the decimal places before summing the integer coefficients. */
  const total = decimals.reduce((sum, decimal) => sum + decimal.coefficient * 10n ** BigInt(decimal.power - power), 0n);
  return Number(`${total}e${power}`);
}

/** Reads the optional precision Vakotrade applies to fiat withdrawal fees. */
function fiatPrecision(meta: string | undefined): number | undefined {
  if (!meta) {
    return undefined;
  }
  try {
    const config: unknown = JSON.parse(meta);
    /** Finds the first configured precision in either supported metadata shape. */
    const entry = (Array.isArray(config) ? config : [config]).find((item) => item?.fiat_withdrawal_precision !== undefined);
    const precision = entry?.fiat_withdrawal_precision;
    return Number.isInteger(precision) && precision >= 0 && precision <= 2 ? precision : undefined;
  } catch {
    return undefined;
  }
}

export class EstimateWithdrawalFeeCommand {
  /** Captures the configured exchange and request for a route fee or maximum amount. */
  constructor(private readonly exchange: ExchangeService, private readonly input: WithdrawalFeeDto) {}

  /** Quotes the entered amount or finds a quoted amount that fits the balance including its fee. */
  async exec(): Promise<WithdrawalFeeEstimate> {
    const { kind, payment_route_id, maximum, amount } = this.input;
    const row = await this.exchange.connection();
    const route = await requireWithdrawalRoute(this.exchange, row, kind, payment_route_id, kind === "fiat");
    const precision = kind === "fiat" ? fiatPrecision(route.meta) : undefined;
    const scale = precision === undefined ? undefined : 10 ** precision;
    /** Keeps a maximum amount at or below the candidate at the route's allowed precision. */
    const roundDown = (candidate: number): number => {
      if (precision === undefined || scale === undefined) {
        return candidate;
      }
      const rounded = Number(candidate.toFixed(precision));
      return rounded > candidate ? addAmounts(rounded, -1 / scale) : rounded;
    };
    const destination = kind === "crypto" ? {
      address: this.input.crypto_address?.trim() || undefined,
      tag_type: route.crypto_address_tag_type,
      tag: route.crypto_address_tag_type ? this.input.crypto_address_tag_value : undefined,
    } : {};
    /** Vakotrade quotes the fee in the route currency, including any network fee it passes through. */
    const quote = async (amount: number): Promise<number> => {
      const fee = await this.exchange.request<number>(row, "estimate_payment_fee", WITHDRAWAL_FEE,
        { route: payment_route_id, amount, ...destination });
      if (!Number.isFinite(fee) || fee < 0) {
        throw new BadGatewayException("The exchange did not return a valid withdrawal fee.");
      }
      return scale === undefined ? fee : Math.round(fee * scale) / scale;
    };

    const fee = await quote(amount);
    /** Combines the quoted amount and separately charged fee in the route currency. */
    const estimate = (quotedAmount: number | null, feeAmount: number): WithdrawalFeeEstimate => ({
      amount: quotedAmount,
      fee_amount: feeAmount,
      fee_currency_id: route.currency_id,
      total_debit: quotedAmount === null ? null : addAmounts(quotedAmount, feeAmount),
    });
    if (!maximum) {
      return estimate(amount, fee);
    }

    const limit = roundDown(amount);
    if (limit === amount && fee === 0) {
      return estimate(amount, fee);
    }

    let best = estimate(null, fee);
    let ceiling = amount;
    let candidate = roundDown(addAmounts(amount, -fee));
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const confirmed = best.amount ?? 0;
      if (candidate <= confirmed || candidate >= ceiling) {
        candidate = roundDown(confirmed + (ceiling - confirmed) / 2);
      }
      if (candidate <= confirmed || candidate >= ceiling) {
        break;
      }
      const nextFee = await quote(candidate);
      const remaining = addAmounts(amount, -candidate, -nextFee);
      if (remaining >= 0) {
        best = estimate(candidate, nextFee);
        if (remaining === 0) {
          break;
        }
      } else {
        ceiling = candidate;
      }
      candidate = roundDown(addAmounts(amount, -nextFee));
    }
    return best;
  }
}

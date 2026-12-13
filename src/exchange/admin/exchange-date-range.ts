import { BadRequestException } from "@nestjs/common";

/** Validates the ordered UTC bounds and leaves the exchange default in effect when both are empty. */
export function exchangeDateRange({ from, to }: { from?: string; to?: string }) {
  if (from && to && Date.parse(from) > Date.parse(to)) {
    throw new BadRequestException("From must be earlier than or equal to To.");
  }
  return from || to ? { time_from: from, time_to: to } : undefined;
}

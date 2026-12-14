import { Type } from "class-transformer";
import { EXCHANGE_ENVIRONMENTS, type ExchangeEnvironment } from "../../environments";
import {
  IsDateString, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateIf, ValidateNested, ArrayMaxSize,
} from "class-validator";

export class ExchangeDto {
  @IsIn(EXCHANGE_ENVIRONMENTS.map(({ id }) => id)) environment!: ExchangeEnvironment;
  @IsString() @Length(1, 512) api_key!: string;
  @IsString() @Length(1, 512) api_secret!: string;
}
export class PageDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(10000) page = 1;
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
export class ListDto extends PageDto {
  @IsOptional() @IsString() @MaxLength(100) search?: string;
}
export class DateRangeListDto extends ListDto {
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/)
  from?: string;
  @IsOptional() @IsDateString({ strict: true }) @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/)
  to?: string;
}
export class PaymentListDto extends DateRangeListDto {
  @IsOptional() @IsIn(["deposit", "withdrawal"]) type?: "deposit" | "withdrawal";
  @IsOptional() @IsString() @Length(1, 32) currency_id?: string;
  @IsOptional() @IsString() @Length(1, 100) wallet_id?: string;
}
export class BalanceDto {
  @IsString() @Length(1, 100) wallet_id = "MAIN";
}
class OperationDto {
  @IsUUID("4") operation_id!: string;
}
export class TransferDto extends OperationDto {
  @IsString() @Length(1, 100) from_wallet_id!: string;
  @IsString() @Length(1, 100) to_wallet_id!: string;
  @IsString() @Length(1, 32) currency_id!: string;
  @IsNumber() @Min(Number.MIN_VALUE) amount!: number;
}
export class ConversionQuoteDto {
  @IsString() @Length(1, 32) source_currency_id!: string;
  @IsString() @Length(1, 32) target_currency_id!: string;
  /** Validates the exact sell amount whenever the caller supplies it. */
  @ValidateIf((_quote, amount) => amount !== undefined)
  @IsNumber() @Min(Number.MIN_VALUE) source_currency_amount?: number;
  /** Validates the exact buy amount whenever the caller supplies it. */
  @ValidateIf((_quote, amount) => amount !== undefined)
  @IsNumber() @Min(Number.MIN_VALUE) target_currency_amount?: number;
}
export class ConversionDto extends OperationDto {
  @IsString() @Length(1, 128) conversion_quote_id!: string;
  @IsString() @Length(1, 100) wallet_id!: string;
}
class FiatPropertyDto {
  @Matches(/^[a-zA-Z0-9_]{1,80}$/) name!: string;
  @IsString() @Length(1, 500) value!: string;
}
export class WithdrawalDto extends OperationDto {
  @IsIn(["crypto", "fiat"]) kind!: "crypto" | "fiat";
  @IsString() @Length(1, 128) payment_route_id!: string;
  @IsString() @Length(1, 100) wallet_id!: string;
  @IsNumber() @Min(Number.MIN_VALUE) amount!: number;
  @IsOptional() @IsIn(["on", "off"]) fees_included?: "on" | "off";
  @IsOptional() @Matches(/^\d{6}$/) trader_totp?: string;
  @IsOptional() @IsString() @Length(1, 512) crypto_address?: string;
  @IsOptional() @IsString() @Length(1, 128) crypto_address_tag_value?: string;
  @IsOptional() @ValidateNested({ each: true }) @Type(() => FiatPropertyDto) @ArrayMaxSize(40)
  properties?: FiatPropertyDto[];
}
export class AuditQueryDto extends PageDto {
  @IsOptional() @IsString() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @MaxLength(50) action?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/) from?: string;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/) to?: string;
}

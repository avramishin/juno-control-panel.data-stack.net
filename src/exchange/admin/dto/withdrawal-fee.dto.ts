import { IsBoolean, IsIn, IsNumber, IsOptional, IsString, Length, Min } from "class-validator";

export class WithdrawalFeeDto {
  @IsIn(["crypto", "fiat"]) kind!: "crypto" | "fiat";
  @IsString() @Length(1, 128) payment_route_id!: string;
  @IsNumber() @Min(Number.MIN_VALUE) amount!: number;
  @IsOptional() @IsBoolean() maximum?: boolean;
  @IsOptional() @IsString() @Length(1, 512) crypto_address?: string;
  @IsOptional() @IsString() @Length(1, 128) crypto_address_tag_value?: string;
}

import { IsOptional, IsString, Length } from "class-validator";
import { DateRangeListDto } from "./exchange.dto";

export class AccountTransactionListDto extends DateRangeListDto {
  @IsOptional() @IsString() @Length(1, 32) currency_id?: string;
  @IsOptional() @IsString() @Length(1, 100) wallet_id?: string;
}

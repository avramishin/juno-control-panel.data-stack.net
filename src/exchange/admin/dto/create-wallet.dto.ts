import { Transform } from "class-transformer";
import { IsIn, IsString, IsUUID, Length } from "class-validator";

const walletTypes = ["PERSONAL", "DERIVATIVES"] as const;
type WalletType = typeof walletTypes[number];

export class CreateWalletDto {
  @IsUUID("4") operation_id!: string;
  /** Applies the exchange's name rules to the trimmed value. */
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString() @Length(2, 20) name!: string;
  @IsIn(walletTypes) type: WalletType = "PERSONAL";
}

import { Transform } from "class-transformer";
import { IsString, IsUUID, Length } from "class-validator";

export class WalletIdDto {
  @IsString() @Length(1, 128) wallet_id!: string;
}

export class DeactivateWalletDto {
  @IsUUID("4") operation_id!: string;
}

export class RenameWalletDto extends DeactivateWalletDto {
  /** Applies the exchange's name rules to the trimmed value. */
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString() @Length(2, 20) name!: string;
}

import { Transform } from "class-transformer";
import { IsBoolean, IsEmail, IsIn, IsString, Matches, MaxLength, MinLength } from "class-validator";
import { ROLES, type AdminRole } from "../roles";

export class EmailDto {
  @Transform(({ value }) => typeof value === "string" ? value.trim().toLowerCase() : value)
  @IsEmail() @MaxLength(254) email!: string;
}
export class LoginDto extends EmailDto {
  @IsString() @MaxLength(256) password!: string;
}
export class NewAdminDto extends EmailDto {
  @IsString() @MinLength(12) @MaxLength(256) password!: string;
  @IsString() @MaxLength(256) password_confirmation!: string;
}
export class InviteEmailDto extends EmailDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/) code!: string;
}
export class InviteEnrollmentDto extends NewAdminDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/) code!: string;
}
export class TotpDto {
  @Matches(/^\d{6}$/) totp!: string;
}
export class FinishEnrollmentDto extends TotpDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/) enrollment!: string;
}
export class FinishInviteDto extends FinishEnrollmentDto {
  @Matches(/^[A-Za-z0-9_-]{43}$/) code!: string;
}
export class InviteDto extends EmailDto {
  @IsIn(ROLES) role!: AdminRole;
}
export class RoleDto {
  @IsIn(ROLES) role!: AdminRole;
}
export class ActiveDto {
  @IsBoolean() active!: boolean;
}

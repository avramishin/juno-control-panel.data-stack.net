import { Body, Controller, Get, Header, HttpCode, Inject, NotFoundException, Post, Req, Res } from "@nestjs/common";
import { Type } from "class-transformer";
import { IsDefined, ValidateNested } from "class-validator";
import type { Knex } from "knex";
import { DATABASE } from "../../database/database.module";
import { AuditService } from "../../audit/admin/audit.service";
import { ExchangeService } from "../../exchange/exchange.service";
import { ExchangeDto } from "../../exchange/admin/dto/exchange.dto";
import { exchangeEnvironmentChoices } from "../../exchange/environments";
import { AdminSessionService, ENROLLMENT } from "./admin-session.service";
import type { AdminRequest } from "./admin-session.guard";
import { Access } from "./roles";
import { digest } from "./credentials";
import { hasAdministrators, SETUP_ENROLLMENT_BINDING } from "./admin-setup-state";
import { PublicIpService, type PublicIpAddresses } from "./public-ip.service";
import { AcceptAdminInviteCommand, CompleteSetupCommand, EnrollInvitedAdminCommand, loadInvite } from "./commands/admin-access.commands";
import { FinishEnrollmentDto, FinishInviteDto, InviteEmailDto, InviteEnrollmentDto, LoginDto, NewAdminDto, TotpDto } from "./dto/access.dto";

class CompleteSetupDto extends FinishEnrollmentDto {
  @IsDefined() @ValidateNested() @Type(() => ExchangeDto) exchange!: ExchangeDto;
}
type CookieResponse = { setHeader(name: string, value: string): void };

@Access("public")
@Controller("admin/auth")
export class AuthAdminController {
  /** Injects the administrator session service. */
  constructor(private readonly sessions: AdminSessionService) {}

  /** Starts a password-authenticated MFA challenge. */
  @Post("password") @HttpCode(200)
  async password(@Body() input: LoginDto, @Req() req: AdminRequest, @Res({ passthrough: true }) res: CookieResponse) {
    const result = await this.sessions.password(input.email, input.password, req.ip);
    res.setHeader("Set-Cookie", this.sessions.cookie(result.cookie, 600));
    return { enrollment_required: result.enrollment_required };
  }

  /** Exchanges the MFA challenge for a browser session. */
  @Post("totp") @HttpCode(204)
  async totp(@Body() input: TotpDto, @Req() req: AdminRequest, @Res({ passthrough: true }) res: CookieResponse) {
    const cookie = await this.sessions.loginTotp(req.headers.cookie, input.totp, req.ip);
    res.setHeader("Set-Cookie", this.sessions.cookie(cookie, 28_800));
  }

  /** Starts re-enrollment after a manager-approved MFA reset. */
  @Post("enrollment") @HttpCode(200)
  enrollment(@Req() req: AdminRequest) {
    return this.sessions.beginReset(req.headers.cookie);
  }

  /** Verifies re-enrollment and grants a fully authenticated session. */
  @Post("enrollment/complete") @HttpCode(204)
  async finish(@Body() input: FinishEnrollmentDto, @Req() req: AdminRequest, @Res({ passthrough: true }) res: CookieResponse) {
    const cookie = await this.sessions.finishReset(req.headers.cookie, input.enrollment, input.totp);
    res.setHeader("Set-Cookie", this.sessions.cookie(cookie, 28_800));
  }

  /** Returns the current session identity and role. */
  @Access("read") @Get("session")
  session(@Req() req: AdminRequest) {
    const { id, email, role } = req.actor;
    return { id, email, role };
  }

  /** Terminates a full session or pending challenge. */
  @Post("logout") @HttpCode(204)
  async logout(@Req() req: AdminRequest, @Res({ passthrough: true }) res: CookieResponse) {
    await this.sessions.signOut(req.headers.cookie);
    res.setHeader("Set-Cookie", this.sessions.cookie("", 0));
  }
}

@Access("public")
@Controller("admin/setup")
export class SetupAdminController {
  /** Injects the dependencies for the initial setup wizard. */
  constructor(@Inject(DATABASE) private readonly database: Knex, private readonly audit: AuditService,
    private readonly exchange: ExchangeService, private readonly sessions: AdminSessionService,
    private readonly publicIp: PublicIpService) {}

  /** Shows the public server addresses only before an administrator exists. */
  @Get("public-ip") @Header("Cache-Control", "no-store")
  async getPublicIp(): Promise<PublicIpAddresses> {
    if (await hasAdministrators(this.database)) {
      throw new NotFoundException();
    }
    return this.publicIp.resolve();
  }

  /** Lists the exchange environments available during initial setup. */
  @Get("environments") @Header("Cache-Control", "no-store")
  async environments() {
    if (await hasAdministrators(this.database)) {
      throw new NotFoundException();
    }
    return { items: exchangeEnvironmentChoices() };
  }

  /** Checks the trader key before the user proceeds to enrollment. */
  @Post("exchange") @HttpCode(204)
  async check(@Req() req: AdminRequest, @Body() input: ExchangeDto) {
    await this.requireEmptyInstallation(req.ip);
    await this.exchange.validate(input);
  }

  /** Creates the first administrator's password and TOTP enrollment. */
  @Post("enrollment") @HttpCode(200)
  async enroll(@Req() req: AdminRequest, @Body() input: NewAdminDto) {
    await this.requireEmptyInstallation(req.ip);
    return this.sessions.enrollNew(ENROLLMENT.setup, SETUP_ENROLLMENT_BINDING, input);
  }

  /** Completes bootstrap by creating the first administrator. */
  @Post("complete") @HttpCode(204)
  async complete(@Req() req: AdminRequest, @Body() input: CompleteSetupDto) {
    await this.requireEmptyInstallation(req.ip);
    await new CompleteSetupCommand(this.audit, this.exchange, this.sessions, { ...input, ...input.exchange }, req.ip).exec();
  }

  /** Makes setup available only while the administrator table is empty. */
  private async requireEmptyInstallation(ip: string): Promise<void> {
    if (await hasAdministrators(this.database)) {
      throw new NotFoundException();
    }
    await this.sessions.limit("setup", ip, 20, 600);
  }
}

@Access("public")
@Controller("admin/invite")
export class InviteAdminController {
  /** Injects the enrollment and audit services for invitation acceptance. */
  constructor(@Inject(DATABASE) private readonly database: Knex, private readonly audit: AuditService,
    private readonly sessions: AdminSessionService) {}

  /** Confirms the user supplied the invited mailbox. */
  @Post("email") @HttpCode(204)
  async check(@Body() input: InviteEmailDto, @Req() req: AdminRequest) {
    await this.sessions.limit("invite", req.ip, 30, 600);
    const invite = await loadInvite(this.database, input.code);
    if (invite.email !== input.email) {
      throw new NotFoundException("INVITE_UNAVAILABLE");
    }
  }

  /** Creates an MFA enrollment after verifying the invitation and password confirmation. */
  @Post("enrollment") @HttpCode(200)
  async enroll(@Body() input: InviteEnrollmentDto, @Req() req: AdminRequest) {
    await this.sessions.limit("invite", req.ip, 30, 600);
    return new EnrollInvitedAdminCommand(this.database, this.sessions, input).exec();
  }

  /** Requires a valid invitation and verified authenticator before creating an account. */
  @Post("complete") @HttpCode(204)
  async complete(@Body() input: FinishInviteDto, @Req() req: AdminRequest) {
    await this.sessions.limit("invite", req.ip, 30, 600);
    await this.sessions.limit("invite-totp", digest(input.code), 8, 600);
    await new AcceptAdminInviteCommand(this.audit, this.sessions, input, req.ip).exec();
  }
}

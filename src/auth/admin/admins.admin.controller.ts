import { Body, Controller, Delete, Get, Header, HttpCode, Inject, Param, ParseIntPipe, Patch, Post, Query, Req } from "@nestjs/common";
import type { Knex } from "knex";
import { DATABASE } from "../../database/database.module";
import { AuditService } from "../../audit/admin/audit.service";
import { DATA_ENCRYPTION_KEY } from "../../common/data-encryption-key";
import { PageDto } from "../../exchange/admin/dto/exchange.dto";
import type { AdminRequest } from "./admin-session.guard";
import { Access, adminRole } from "./roles";
import { ActiveDto, InviteDto, RoleDto } from "./dto/access.dto";
import { CreateAdminInviteCommand, GetAdminInviteLinkCommand, RevokeAdminInviteCommand, UpdateAdminAccessCommand,
  type AdminInviteLink } from "./commands/admin-access.commands";

@Access("manage")
@Controller("admin/v1")
export class AdminsAdminController {
  /** Connects role-protected endpoints to administrator membership commands. */
  constructor(@Inject(DATABASE) private readonly database: Knex, private readonly audit: AuditService,
    @Inject(DATA_ENCRYPTION_KEY) private readonly key: Buffer) {}

  /** Lists administrator identities and current access state. */
  @Get("administrators")
  async administrators(@Query() page: PageDto) {
    const query = this.database("administrators");
    const [rows, count] = await Promise.all([
      query.clone().select("id", "email", "role", "active", "created_at").orderBy("id", "desc").limit(page.limit).offset((page.page - 1) * page.limit),
      query.clone().count({ total: "*" }).first(),
    ]);
    return { items: rows.map((row) => ({ ...row, role: adminRole(row.role), active: !!row.active })), total: Number(count?.total ?? 0) };
  }

  /** Lists current invitations without their bearer codes. */
  @Get("invites")
  async invites(@Query() page: PageDto) {
    const query = this.database("admin_invites").where("expires_at", ">", new Date());
    const [rows, count] = await Promise.all([
      query.clone().select("id", "email", "role", "expires_at", this.database.raw("?? IS NOT NULL AS ??", ["code_encrypted", "can_copy"]))
        .orderBy("id", "desc").limit(page.limit).offset((page.page - 1) * page.limit),
      query.clone().count({ total: "*" }).first(),
    ]);
    return { items: rows.map((row) => ({ ...row, role: adminRole(row.role), can_copy: !!row.can_copy })), total: Number(count?.total ?? 0) };
  }

  /** Creates an invitation for manual delivery by its issuer. */
  @Post("invites")
  invite(@Req() req: AdminRequest, @Body() input: InviteDto): Promise<AdminInviteLink> {
    return new CreateAdminInviteCommand(this.audit, this.key, req.actor, input).exec();
  }

  /** Retrieves the link for one current invitation on explicit request. */
  @Get("invites/:id/link") @Header("Cache-Control", "no-store")
  inviteLink(@Req() req: AdminRequest, @Param("id", ParseIntPipe) id: number): Promise<AdminInviteLink> {
    return new GetAdminInviteLinkCommand(this.database, this.key, req.actor, id).exec();
  }

  /** Cancels an invitation immediately. */
  @Delete("invites/:id") @HttpCode(204)
  revoke(@Req() req: AdminRequest, @Param("id", ParseIntPipe) id: number) {
    return new RevokeAdminInviteCommand(this.audit, req.actor, id).exec();
  }

  /** Changes an administrator's role. */
  @Patch("administrators/:id/role") @HttpCode(204)
  role(@Req() req: AdminRequest, @Param("id", ParseIntPipe) id: number, @Body() input: RoleDto) {
    return new UpdateAdminAccessCommand(this.audit, req.actor, id, input).exec();
  }

  /** Deactivates or reactivates an administrator. */
  @Patch("administrators/:id/status") @HttpCode(204)
  status(@Req() req: AdminRequest, @Param("id", ParseIntPipe) id: number, @Body() input: ActiveDto) {
    return new UpdateAdminAccessCommand(this.audit, req.actor, id, input).exec();
  }

  /** Revokes existing sessions and requires TOTP re-enrollment at next sign-in. */
  @Post("administrators/:id/reset-mfa") @HttpCode(204)
  reset(@Req() req: AdminRequest, @Param("id", ParseIntPipe) id: number) {
    return new UpdateAdminAccessCommand(this.audit, req.actor, id, { reset: true }).exec();
  }
}

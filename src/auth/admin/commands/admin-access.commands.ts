import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { Knex } from "knex";
import { AuditService } from "../../../audit/admin/audit.service";
import { AESUtils } from "../../../common/aes-utils";
import { ExchangeService } from "../../../exchange/exchange.service";
import type { ExchangeDto } from "../../../exchange/admin/dto/exchange.dto";
import { AdminSessionService, ENROLLMENT, type Actor, type AdministratorRow } from "../admin-session.service";
import { hasAdministrators, SETUP_ENROLLMENT_BINDING } from "../admin-setup-state";
import { digest, token } from "../credentials";
import { adminRole, canAccess, ROLE_CODES, type AdminRole } from "../roles";
import type { FinishEnrollmentDto, FinishInviteDto, InviteDto, InviteEnrollmentDto } from "../dto/access.dto";

interface InviteRow {
  id: number;
  code_hash: string;
  code_encrypted: string | null;
  email: string;
  role: number;
  expires_at: Date;
}

export interface AdminInviteLink {
  id: number;
  path: string;
  expires_at: string;
}

/** Uses the operator-facing role name in readable audit descriptions. */
function roleLabel(role: AdminRole): string {
  return role.replaceAll("_", " ");
}

/** Serializes membership and bootstrap writes around the installation record. */
async function lockInstallation(trx: Knex.Transaction): Promise<void> {
  await trx("installation").where({ id: 1 }).forUpdate().first("id");
}

export class CompleteSetupCommand {
  /** Captures the pending enrollment and the submitted exchange configuration. */
  constructor(private readonly audit: AuditService, private readonly exchange: ExchangeService,
    private readonly sessions: AdminSessionService, private readonly input: FinishEnrollmentDto & ExchangeDto,
    private readonly ip: string) {}

  /** Saves the sole connection and first administrator atomically after MFA verification. */
  async exec(): Promise<void> {
    const verified = await this.exchange.validate(this.input);
    await this.audit.recordChange(async (trx) => {
      await lockInstallation(trx);
      if (await hasAdministrators(trx)) {
        throw new ConflictException("SETUP_ALREADY_COMPLETED");
      }
      const { row, step } = await this.sessions.verifyEnrollment(trx, ENROLLMENT.setup, SETUP_ENROLLMENT_BINDING, this.input.enrollment, this.input.totp);
      const [id] = await trx("administrators").insert({
        email: row.email, role: ROLE_CODES.super_admin, active: 1, password_hash: row.password_hash,
        totp_secret_encrypted: row.totp_secret_encrypted, totp_step: step, created_at: new Date(),
      });
      const previous = await trx("exchange_connections").where({ id: 1 }).forUpdate().first("revision");
      if (previous) {
        await trx("exchange_connections").where({ id: 1 }).update({ revision: previous.revision + 1, ...verified });
      } else {
        await trx("exchange_connections").insert({ id: 1, revision: 1, ...verified });
      }
      await trx("admin_sessions").delete();
      await trx("admin_invites").delete();
      await trx("admin_enrollments").delete();
      await this.audit.append(trx, { id, email: row.email, role: "super_admin", session_id: null, ip_address: this.ip },
        "setup", `Created the first super admin ${row.email} and configured the ${verified.name} exchange.`,
        { exchange: verified.name });
    });
  }
}

export class CreateAdminInviteCommand {
  /** Captures the invitation and its issuer. */
  constructor(private readonly audit: AuditService, private readonly key: Buffer,
    private readonly actor: Actor, private readonly input: InviteDto) {}

  /** Creates an expiring invitation and returns its copyable link. */
  async exec(): Promise<AdminInviteLink> {
    const code = token();
    const expires_at = new Date(Date.now() + 48 * 60 * 60 * 1000);
    return this.audit.recordChange(async (trx) => {
      await lockInstallation(trx);
      await assertManager(trx, this.actor);
      if (await trx("administrators").where({ email: this.input.email }).first("id")) {
        throw new ConflictException("ADMIN_EMAIL_ALREADY_EXISTS");
      }
      await trx("admin_invites").where({ email: this.input.email }).andWhere("expires_at", "<=", new Date()).delete();
      if (await trx("admin_invites").where({ email: this.input.email }).first("id")) {
        throw new ConflictException("ACTIVE_INVITE_ALREADY_EXISTS");
      }
      const [id] = await trx("admin_invites").insert({
        code_hash: digest(code), code_encrypted: AESUtils.encrypt(this.key, code),
        email: this.input.email, role: ROLE_CODES[this.input.role],
        inviter_id: this.actor.id, expires_at,
      });
      await this.audit.append(trx, this.actor, "invite_created",
        `Invited ${this.input.email} to join as ${roleLabel(this.input.role)}.`,
        { invite_id: id, email: this.input.email, role: this.input.role });
      return { id, path: `/invite#${code}`, expires_at: expires_at.toISOString() };
    });
  }
}

export class GetAdminInviteLinkCommand {
  /** Captures the verified manager and invitation to copy. */
  constructor(private readonly database: Knex, private readonly key: Buffer,
    private readonly actor: Actor, private readonly id: number) {}

  /** Reads a single active invitation and reconstructs its link. */
  async exec(): Promise<AdminInviteLink> {
    if (!canAccess(this.actor.role, "manage")) {
      throw new ForbiddenException("ROLE_DENIED");
    }
    const invite = await this.database<InviteRow>("admin_invites")
      .where({ id: this.id }).andWhere("expires_at", ">", new Date()).first("id", "code_encrypted", "expires_at");
    if (!invite?.code_encrypted) {
      throw new NotFoundException("INVITE_UNAVAILABLE");
    }
    const code = AESUtils.decrypt(this.key, invite.code_encrypted);
    return { id: invite.id, path: `/invite#${code}`, expires_at: new Date(invite.expires_at).toISOString() };
  }
}

export class EnrollInvitedAdminCommand {
  /** Captures the invitation and enrollment details validated by the transport. */
  constructor(private readonly database: Knex, private readonly sessions: AdminSessionService, private readonly input: InviteEnrollmentDto) {}

  /** Confirms the invited email before starting MFA enrollment. */
  async exec() {
    const invite = await loadInvite(this.database, this.input.code);
    if (invite.email !== this.input.email) {
      throw new BadRequestException("INVITED_EMAIL_DOES_NOT_MATCH");
    }
    return this.sessions.enrollNew(ENROLLMENT.invite, invite.code_hash, this.input);
  }
}

export class AcceptAdminInviteCommand {
  /** Captures the expiring enrollment and request context. */
  constructor(private readonly audit: AuditService, private readonly sessions: AdminSessionService,
    private readonly input: FinishInviteDto, private readonly ip: string) {}

  /** Consumes the matching invitation and creates a single verified administrator. */
  async exec(): Promise<void> {
    await this.audit.recordChange(async (trx) => {
      await lockInstallation(trx);
      if (!await hasAdministrators(trx)) {
        throw new NotFoundException("INVITE_UNAVAILABLE");
      }
      const invite = await loadInvite(trx, this.input.code);
      const { row, step } = await this.sessions.verifyEnrollment(trx, ENROLLMENT.invite, invite.code_hash, this.input.enrollment, this.input.totp);
      if (row.email !== invite.email || await trx("administrators").where({ email: invite.email }).first("id")) {
        throw new ConflictException("INVITE_CANNOT_BE_ACCEPTED");
      }
      const [id] = await trx("administrators").insert({
        email: invite.email, role: invite.role, active: 1, password_hash: row.password_hash,
        totp_secret_encrypted: row.totp_secret_encrypted, totp_step: step, created_at: new Date(),
      });
      await trx("admin_invites").where({ id: invite.id }).delete();
      await trx("admin_enrollments").where({ purpose: ENROLLMENT.invite, binding: invite.code_hash }).delete();
      await this.audit.append(trx, { id, email: invite.email, role: adminRole(invite.role), session_id: null, ip_address: this.ip },
        "invite_accepted", `Accepted the invitation and created administrator ${invite.email} as ${roleLabel(adminRole(invite.role))}.`,
        { invite_id: invite.id, role: adminRole(invite.role) });
    });
  }
}

export class RevokeAdminInviteCommand {
  /** Captures the manager and invitation identifier. */
  constructor(private readonly audit: AuditService, private readonly actor: Actor, private readonly id: number) {}

  /** Invalidates the invitation and any authenticator enrollment it started. */
  async exec(): Promise<void> {
    await this.audit.recordChange(async (trx) => {
      await lockInstallation(trx);
      await assertManager(trx, this.actor);
      const invite = await trx<InviteRow>("admin_invites").where({ id: this.id }).first();
      if (!invite) {
        throw new NotFoundException("INVITE_UNAVAILABLE");
      }
      await trx("admin_invites").where({ id: invite.id }).delete();
      await trx("admin_enrollments").where({ purpose: ENROLLMENT.invite, binding: invite.code_hash }).delete();
      await this.audit.append(trx, this.actor, "invite_revoked",
        `Revoked the ${roleLabel(adminRole(invite.role))} invitation for ${invite.email}.`,
        { invite_id: invite.id, email: invite.email, role: adminRole(invite.role) });
    });
  }
}

type AdminChange = { role: AdminRole } | { active: boolean } | { reset: true };

export class UpdateAdminAccessCommand {
  /** Captures the manager and the requested membership change. */
  constructor(private readonly audit: AuditService, private readonly actor: Actor, private readonly id: number, private readonly change: AdminChange) {}

  /** Applies a membership change while preserving an active super administrator. */
  async exec(): Promise<void> {
    await this.audit.recordChange(async (trx) => {
      await lockInstallation(trx);
      await assertManager(trx, this.actor);
      const row = await trx<AdministratorRow>("administrators").where({ id: this.id }).forUpdate().first();
      if (!row) {
        throw new NotFoundException("ADMINISTRATOR_NOT_FOUND");
      }
      const oldRole = adminRole(row.role);
      const role = "role" in this.change ? this.change.role : oldRole;
      const active = "active" in this.change ? this.change.active : !!row.active;
      const reset = "reset" in this.change;
      if (!reset && role === oldRole && active === !!row.active) {
        return;
      }
      if (row.active && oldRole === "super_admin" && (!active || role !== "super_admin")) {
        const other = await trx("administrators").where({ active: 1, role: ROLE_CODES.super_admin }).whereNot({ id: row.id }).first("id");
        if (!other) {
          throw new ConflictException("LAST_ACTIVE_SUPER_ADMIN");
        }
      }
      await trx("administrators").where({ id: row.id }).update({
        role: ROLE_CODES[role], active, ...(reset ? { totp_secret_encrypted: null, totp_step: null } : {}),
      });
      await trx("admin_sessions").where({ admin_id: row.id }).delete();
      const action = reset ? "mfa_reset" : "role" in this.change ? "role_changed" : "access_changed";
      const summary = reset ? `Reset MFA for ${row.email} and ended their active sessions.` :
        action === "role_changed" ? `Changed ${row.email}'s role from ${roleLabel(oldRole)} to ${roleLabel(role)}.` :
        `${active ? "Reactivated" : "Deactivated"} administrator ${row.email} (${roleLabel(role)}).`;
      await this.audit.append(trx, this.actor, action, summary,
        { id: row.id, email: row.email, before: { role: oldRole, active: !!row.active }, after: { role, active } });
    });
  }
}

/** Ensures a concurrent demotion cannot leave a manager write authorized. */
async function assertManager(trx: Knex.Transaction, actor: Actor): Promise<void> {
  const row = await trx("administrators").where({ id: actor.id, active: 1, role: ROLE_CODES.super_admin }).first("id");
  if (!row) {
    throw new ForbiddenException("ROLE_DENIED");
  }
}

/** Reads an active invitation without disclosing the invited email by itself. */
export async function loadInvite(db: Knex, code: string): Promise<Omit<InviteRow, "code_encrypted">> {
  const invite = await db<InviteRow>("admin_invites").where({ code_hash: digest(code) }).andWhere("expires_at", ">", new Date())
    .first("id", "code_hash", "email", "role", "expires_at");
  if (!invite) {
    throw new NotFoundException("INVITE_UNAVAILABLE");
  }
  return invite;
}

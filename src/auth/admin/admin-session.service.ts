import { BadRequestException, HttpException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import type { Knex } from "knex";
import { AESUtils } from "../../common/aes-utils";
import { DATA_ENCRYPTION_KEY } from "../../common/data-encryption-key";
import { DATABASE } from "../../database/database.module";
import { digest, equalSecret, hashPassword, token, totpSecret, verifyPassword, verifyTotp } from "./credentials";
import { adminRole, type AdminRole } from "./roles";
import type { NewAdminDto } from "./dto/access.dto";

const qr = require("qrcode") as { toDataURL(text: string): Promise<string> };
const COOKIE = "juno_admin";
export const ENROLLMENT = { setup: 1, invite: 2, reset: 3 } as const;

export interface AdministratorRow {
  id: number;
  email: string;
  role: number;
  active: number;
  password_hash: string;
  totp_secret_encrypted: string | null;
  totp_step: number | string | null;
  created_at: Date;
}
interface SessionRow {
  token_hash: string;
  admin_id: number;
  verified: number;
  expires_at: Date;
}
export interface EnrollmentRow {
  token_hash: string;
  binding: string;
  purpose: number;
  email: string;
  password_hash: string | null;
  totp_secret_encrypted: string;
  expires_at: Date;
}
export interface Actor {
  id: number;
  email: string;
  role: AdminRole;
  session_id: string | null;
  ip_address: string;
}

@Injectable()
export class AdminSessionService {
  /** Uses the shared database and startup encryption key. */
  constructor(
    @Inject(DATABASE) private readonly database: Knex,
    @Inject(DATA_ENCRYPTION_KEY) private readonly key: Buffer,
  ) {}

  /** Resolves a fully authenticated, live session. */
  async authenticate(cookie: string | undefined, ip: string): Promise<Actor | null> {
    const hash = this.cookieHash(cookie);
    if (!hash) {
      return null;
    }
    const row = await this.database<AdministratorRow>("administrators as a")
      .join("admin_sessions as s", "a.id", "s.admin_id")
      .where({ "s.token_hash": hash, "s.verified": 1, "a.active": 1 })
      .andWhere("s.expires_at", ">", new Date())
      .select("a.id", "a.email", "a.role").first();
    return row ? { id: row.id, email: row.email, role: adminRole(row.role), session_id: digest(hash), ip_address: ip } : null;
  }

  /** Validates the password and creates a short-lived MFA challenge. */
  async password(email: string, password: string, ip: string): Promise<{ cookie: string; enrollment_required: boolean }> {
    await this.limit("login-ip", ip, 30, 600);
    await this.limit("login-email", email, 10, 600);
    const admin = await this.database<AdministratorRow>("administrators").where({ email }).first();
    const valid = await verifyPassword(password, admin?.password_hash);
    if (!admin?.active || !valid) {
      throw new UnauthorizedException("INVALID_CREDENTIALS");
    }
    return this.database.transaction(async (trx) => {
      const current = await trx<AdministratorRow>("administrators").where({ id: admin.id, active: 1 }).forUpdate().first();
      if (!current || current.password_hash !== admin.password_hash) {
        throw new UnauthorizedException("INVALID_CREDENTIALS");
      }
      const cookie = await this.issue(trx, admin.id, false);
      return { cookie, enrollment_required: !current.totp_secret_encrypted };
    });
  }

  /** Redeems the challenge and rotates it into an authenticated session. */
  async loginTotp(cookie: string | undefined, code: string, ip: string): Promise<string> {
    const pending = await this.pending(cookie);
    await this.limit("mfa-ip", ip, 40, 600);
    await this.limit("mfa-admin", String(pending.admin_id), 8, 600);
    return this.database.transaction(async (trx) => {
      const admin = await this.activeAdmin(trx, pending.admin_id);
      await this.assertPending(trx, pending.token_hash);
      const step = admin.totp_secret_encrypted
        ? verifyTotp(AESUtils.decrypt(this.key, admin.totp_secret_encrypted), code, Number(admin.totp_step ?? -1))
        : undefined;
      if (step === undefined) {
        throw new UnauthorizedException("INVALID_AUTHENTICATOR_CODE");
      }
      await trx("administrators").where({ id: admin.id }).update({ totp_step: step });
      return this.redeem(trx, pending);
    });
  }

  /** Creates an authenticator enrollment after the existing password challenge. */
  async beginReset(cookie: string | undefined) {
    const pending = await this.pending(cookie);
    const admin = await this.database<AdministratorRow>("administrators").where({ id: pending.admin_id, active: 1 }).first();
    if (!admin || admin.totp_secret_encrypted) {
      throw new UnauthorizedException("ENROLLMENT_UNAVAILABLE");
    }
    await this.limit("reset-enrollment", String(admin.id), 8, 600);
    return this.createEnrollment(ENROLLMENT.reset, pending.token_hash, admin.email);
  }

  /** Establishes a session after verifying the newly enrolled factor. */
  async finishReset(cookie: string | undefined, enrollment: string, code: string): Promise<string> {
    const pending = await this.pending(cookie);
    await this.limit("mfa-admin", String(pending.admin_id), 8, 600);
    return this.database.transaction(async (trx) => {
      const admin = await this.activeAdmin(trx, pending.admin_id);
      await this.assertPending(trx, pending.token_hash);
      if (admin.totp_secret_encrypted) {
        throw new UnauthorizedException("ENROLLMENT_UNAVAILABLE");
      }
      const { row, step } = await this.verifyEnrollment(trx, ENROLLMENT.reset, pending.token_hash, enrollment, code);
      await trx("administrators").where({ id: admin.id }).update({ totp_secret_encrypted: row.totp_secret_encrypted, totp_step: step });
      await trx("admin_enrollments").where({ token_hash: row.token_hash }).delete();
      return this.redeem(trx, pending);
    });
  }

  /** Creates a pending enrollment with a confirmed password. */
  async enrollNew(purpose: number, binding: string, input: NewAdminDto) {
    if (!equalSecret(input.password, input.password_confirmation)) {
      throw new BadRequestException("PASSWORDS_DO_NOT_MATCH");
    }
    return this.createEnrollment(purpose, binding, input.email, await hashPassword(input.password));
  }

  /** Validates an enrollment inside its final write transaction. */
  async verifyEnrollment(trx: Knex.Transaction, purpose: number, binding: string, key: string, code: string) {
    const row = await trx<EnrollmentRow>("admin_enrollments")
      .where({ token_hash: digest(key), purpose, binding }).andWhere("expires_at", ">", new Date()).forUpdate().first();
    if (!row) {
      throw new UnauthorizedException("ENROLLMENT_EXPIRED");
    }
    const step = verifyTotp(AESUtils.decrypt(this.key, row.totp_secret_encrypted), code);
    if (step === undefined) {
      throw new UnauthorizedException("INVALID_AUTHENTICATOR_CODE");
    }
    return { row, step };
  }

  /** Records and enforces a shared fixed-window limit. */
  async limit(scope: string, value: string, max: number, seconds: number): Promise<void> {
    const bucket = digest(scope + ":" + value);
    const expiry = new Date(Date.now() + seconds * 1000);
    const attempts = await this.database.transaction(async (trx) => {
      // Take an exclusive lock on an existing bucket before reading its counter.
      await trx("admin_rate_limits").insert({ bucket, attempts: 0, expires_at: expiry }).onConflict("bucket").merge({ bucket });
      const row = await trx("admin_rate_limits").where({ bucket }).forUpdate().first();
      const count = new Date(row.expires_at) <= new Date() ? 1 : Number(row.attempts) + 1;
      if (count <= max) {
        await trx("admin_rate_limits").where({ bucket }).update({ attempts: count, expires_at: count === 1 ? expiry : row.expires_at });
      }
      return count;
    });
    if (attempts > max) {
      throw new HttpException("TOO_MANY_ATTEMPTS", 429);
    }
  }

  /** Returns a cookie containing no identity data and usable only over HTTPS in production. */
  cookie(value: string, maxAge: number): string {
    const secure = process.env.COOKIE_SECURE === "false" && process.env.NODE_ENV !== "production" ? "" : "; Secure";
    return `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
  }

  /** Removes the current session on sign-out. */
  async signOut(cookie: string | undefined): Promise<void> {
    const hash = this.cookieHash(cookie);
    if (hash) {
      await this.database("admin_sessions").where({ token_hash: hash }).delete();
    }
  }

  /** Stores an encrypted enrollment and returns the locally generated QR. */
  private async createEnrollment(purpose: number, binding: string, email: string, password_hash: string | null = null) {
    const enrollment = token();
    const secret = totpSecret();
    const label = encodeURIComponent("Juno Control Panel:" + email);
    const qr_code = await qr.toDataURL(`otpauth://totp/${label}?secret=${secret}&issuer=Juno%20Control%20Panel`);
    await this.database("admin_enrollments").insert({
      token_hash: digest(enrollment), binding, purpose, email, password_hash,
      totp_secret_encrypted: AESUtils.encrypt(this.key, secret),
      expires_at: new Date(Date.now() + 600_000),
    });
    return { enrollment, qr_code };
  }

  /** Reads the opaque session cookie and returns its database lookup hash. */
  private cookieHash(cookie: string | undefined): string | undefined {
    const match = cookie?.match(/(?:^|;\s*)juno_admin=([A-Za-z0-9_-]{43})(?:;|$)/);
    return match ? digest(match[1]) : undefined;
  }

  /** Loads an outstanding password challenge. */
  private async pending(cookie: string | undefined): Promise<SessionRow> {
    const hash = this.cookieHash(cookie);
    if (!hash) {
      throw new UnauthorizedException("MFA_CHALLENGE_EXPIRED");
    }
    return this.assertPending(this.database, hash);
  }

  /** Checks the challenge against its current database state. */
  private async assertPending(db: Knex, hash: string): Promise<SessionRow> {
    const row = await db<SessionRow>("admin_sessions").where({ token_hash: hash, verified: 0 })
      .andWhere("expires_at", ">", new Date()).first();
    if (!row) {
      throw new UnauthorizedException("MFA_CHALLENGE_EXPIRED");
    }
    return row;
  }

  /** Serializes login and membership updates on the administrator row. */
  private async activeAdmin(trx: Knex.Transaction, id: number): Promise<AdministratorRow> {
    const admin = await trx<AdministratorRow>("administrators").where({ id, active: 1 }).forUpdate().first();
    if (!admin) {
      throw new UnauthorizedException("INVALID_CREDENTIALS");
    }
    return admin;
  }

  /** Replaces a consumed challenge with a fresh session. */
  private async redeem(trx: Knex.Transaction, previous: SessionRow): Promise<string> {
    await trx("admin_sessions").where({ token_hash: previous.token_hash }).delete();
    await trx("admin_enrollments").where({ purpose: ENROLLMENT.reset, binding: previous.token_hash }).delete();
    return this.issue(trx, previous.admin_id, true);
  }

  /** Issues a random session and persists only its hash. */
  private async issue(trx: Knex.Transaction, adminId: number, verified: boolean): Promise<string> {
    const value = token();
    await trx("admin_sessions").insert({
      admin_id: adminId, token_hash: digest(value), verified,
      expires_at: new Date(Date.now() + (verified ? 28_800_000 : 600_000)),
    });
    return value;
  }
}

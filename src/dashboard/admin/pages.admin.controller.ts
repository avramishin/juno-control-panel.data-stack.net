import { Controller, ForbiddenException, Get, Inject, NotFoundException, Param, Req, Res } from "@nestjs/common";
import type { Knex } from "knex";
import { resolve } from "node:path";
import { DATABASE } from "../../database/database.module";
import { hasAdministrators } from "../../auth/admin/admin-setup-state";
import { Access, canAccess } from "../../auth/admin/roles";
import { AdminSessionService } from "../../auth/admin/admin-session.service";
import type { AdminRequest } from "../../auth/admin/admin-session.guard";

const windows = {
  payments: "read", balances: "read", "account-transactions": "read", conversions: "read", "closed-orders": "read", tickers: "read",
  administrators: "manage", invites: "manage", exchange: "manage", audit: "read",
} as const;
interface PageResponse {
  redirect(status: number, location: string): void;
  sendFile(path: string): void;
}

@Access("public")
@Controller()
export class PagesAdminController {
  /** Serves account pages and session-gated workspace documents. */
  constructor(@Inject(DATABASE) private readonly database: Knex, private readonly sessions: AdminSessionService) {}

  /** Redirects the login entry to bootstrap while the system is uninitialized. */
  @Get("login")
  async login(@Res() res: PageResponse): Promise<void> {
    if (!await hasAdministrators(this.database)) {
      res.redirect(302, "/setup");
      return;
    }
    this.send(res, "login");
  }

  /** Serves the dedicated installation wizard only before bootstrap. */
  @Get("setup")
  async setup(@Res() res: PageResponse): Promise<void> {
    if (await hasAdministrators(this.database)) {
      throw new NotFoundException();
    }
    this.send(res, "setup");
  }

  /** Serves the invitation wizard with the code retained in the URL fragment. */
  @Get("invite")
  invite(@Res() res: PageResponse): void {
    this.send(res, "invite");
  }

  /** Serves the workspace home only to a fully authenticated operator. */
  @Get()
  async home(@Req() req: AdminRequest, @Res() res: PageResponse): Promise<void> {
    if (!await this.sessions.authenticate(req.headers.cookie, req.ip)) {
      res.redirect(302, "/login");
      return;
    }
    this.send(res, "home");
  }

  /** Checks standalone page access before providing its window markup. */
  @Get("dashboard/:window")
  async window(@Param("window") name: string, @Req() req: AdminRequest, @Res() res: PageResponse): Promise<void> {
    if (!Object.hasOwn(windows, name)) {
      throw new NotFoundException();
    }
    const actor = await this.sessions.authenticate(req.headers.cookie, req.ip);
    if (!actor) {
      res.redirect(302, `/login?returnTo=${encodeURIComponent(`/dashboard/${name}`)}`);
      return;
    }
    if (!canAccess(actor.role, windows[name as keyof typeof windows])) {
      throw new ForbiddenException("ROLE_DENIED");
    }
    this.send(res, name);
  }

  /** Resolves a fixed dashboard filename outside the static asset directory. */
  private send(res: PageResponse, file: string): void {
    res.sendFile(resolve(__dirname, "../../../dashboard", file + ".html"));
  }
}

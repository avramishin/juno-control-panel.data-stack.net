import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { IncomingHttpHeaders } from "node:http";
import { assertAdminOrigin } from "./admin-origin";
import { AdminSessionService, type Actor } from "./admin-session.service";
import { ADMIN_ACCESS, type AdminAccess, canAccess } from "./roles";

export interface AdminRequest {
  headers: IncomingHttpHeaders;
  ip: string;
  method: string;
  actor: Actor;
}

@Injectable()
export class AdminSessionGuard implements CanActivate {
  /** Resolves route metadata and validates a server-side session. */
  constructor(private readonly reflector: Reflector, private readonly sessions: AdminSessionService) {}

  /** Denies routes without an explicit access declaration. */
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const access = this.reflector.getAllAndOverride<AdminAccess>(ADMIN_ACCESS, [context.getHandler(), context.getClass()]);
    const request = context.switchToHttp().getRequest<AdminRequest>();
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      assertAdminOrigin(request);
    }
    if (!access) {
      throw new ForbiddenException("ACCESS_UNDECLARED");
    }
    if (access === "public") {
      return true;
    }
    const actor = await this.sessions.authenticate(request.headers.cookie, request.ip);
    if (!actor) {
      throw new UnauthorizedException("ADMIN_SESSION_REQUIRED");
    }
    if (!canAccess(actor.role, access)) {
      throw new ForbiddenException("ROLE_DENIED");
    }
    request.actor = actor;
    return true;
  }
}

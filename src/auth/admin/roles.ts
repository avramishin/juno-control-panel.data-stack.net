import { InternalServerErrorException, SetMetadata } from "@nestjs/common";

export const ROLES = ["viewer", "treasurer", "super_admin"] as const;
export type AdminRole = typeof ROLES[number];
export const ROLE_CODES: Record<AdminRole, number> = { viewer: 1, treasurer: 2, super_admin: 3 };
export const ADMIN_ACCESS = Symbol("admin-access");
export type AdminAccess = "read" | "trade" | "manage" | "public";

/** Declares the access requirement for an HTTP route. */
export const Access = (access: AdminAccess) => SetMetadata(ADMIN_ACCESS, access);

/** Decodes a database role and fails closed on unknown codes. */
export function adminRole(code: number): AdminRole {
  for (const role of ROLES) {
    if (ROLE_CODES[role] === code) {
      return role;
    }
  }
  throw new InternalServerErrorException("INVALID_STORED_ROLE");
}

/** Checks a role against an application permission. */
export function canAccess(role: AdminRole, access: AdminAccess): boolean {
  return access === "read" || access === "public" || role === "super_admin" ||
    (role === "treasurer" && access === "trade");
}

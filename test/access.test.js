const assert = require("node:assert/strict");
const test = require("node:test");
require("reflect-metadata");
const { plainToInstance } = require("class-transformer");
const { validate } = require("class-validator");
const { canAccess, adminRole } = require("../dist/auth/admin/roles");
const { AdminSessionGuard } = require("../dist/auth/admin/admin-session.guard");
const { LoginDto, InviteDto } = require("../dist/auth/admin/dto/access.dto");
const { digest, token, hashPassword, verifyPassword, verifyTotp } = require("../dist/auth/admin/credentials");

test("database roles authorize only the expected capabilities", () => {
  assert.equal(adminRole(1), "viewer");
  assert.equal(adminRole(2), "treasurer");
  assert.equal(adminRole(3), "super_admin");
  assert.throws(() => adminRole(99));
  for (const [role, trade, manage] of [["viewer", false, false], ["treasurer", true, false], ["super_admin", true, true]]) {
    assert.equal(canAccess(role, "read"), true);
    assert.equal(canAccess(role, "trade"), trade);
    assert.equal(canAccess(role, "manage"), manage);
  }
});

test("global guard fails closed on undeclared access, revoked sessions and inappropriate roles", async () => {
  const request = { method: "POST", ip: "127.0.0.1", headers: { host: "juno.test" } };
  const ctx = { getHandler() {}, getClass() {}, switchToHttp: () => ({ getRequest: () => request }) };
  let capability;
  let actor;
  const guard = new AdminSessionGuard({ getAllAndOverride: () => capability }, { authenticate: async () => actor });
  await assert.rejects(guard.canActivate(ctx), /ACCESS_UNDECLARED/);
  capability = "trade";
  await assert.rejects(guard.canActivate(ctx), /ADMIN_SESSION_REQUIRED/);
  actor = { role: "viewer" };
  await assert.rejects(guard.canActivate(ctx), /ROLE_DENIED/);
  actor = { role: "treasurer" };
  assert.equal(await guard.canActivate(ctx), true);
  request.headers.origin = "https://juno.test";
  assert.equal(await guard.canActivate(ctx), true);
  request.headers.origin = "https://unrelated.test";
  await assert.rejects(guard.canActivate(ctx), /ADMIN_ORIGIN_DENIED/);
});

test("access DTOs normalize email and reject unsupported roles", async () => {
  const input = plainToInstance(InviteDto, { email: "  Operator@Example.com ", role: "treasurer" });
  assert.equal(input.email, "operator@example.com");
  assert.deepEqual(await validate(input), []);
  const invalid = plainToInstance(InviteDto, { email: "operator@example.com", role: 3 });
  assert.ok((await validate(invalid)).some(({ property }) => property === "role"));
  const login = plainToInstance(LoginDto, { email: "operator@example.com", password: "value", role: "super_admin" });
  assert.ok((await validate(login, { whitelist: true, forbidNonWhitelisted: true })).some(({ property }) => property === "role"));
});

test("password digests are salted and invitation tokens are URL safe", async () => {
  const secret = "a local test password";
  const first = await hashPassword(secret);
  const second = await hashPassword(secret);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword(secret, first), true);
  assert.equal(await verifyPassword("other", first), false);
  assert.equal(await verifyPassword(secret), false);
  const value = token();
  assert.match(value, /^[A-Za-z0-9_-]{43}$/);
  assert.match(digest(value), /^[a-f0-9]{64}$/);
});

test("TOTP accepts the RFC test vector and refuses a consumed time step", () => {
  const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(verifyTotp(seed, "287082", -1, 59_000), 1);
  assert.equal(verifyTotp(seed, "287082", 1, 59_000), undefined);
  assert.equal(verifyTotp(seed, "287082", -1, 130_000), undefined);
});

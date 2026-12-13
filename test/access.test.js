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

/** Exercises copying an active invitation without rotating it or auditing a read. */
test("new invitations can be copied by managers using their original encrypted code", async () => {
  const { CreateAdminInviteCommand, GetAdminInviteLinkCommand } = require("../dist/auth/admin/commands/admin-access.commands");
  const key = Buffer.alloc(32, 7);
  const actor = { id: 1, role: "super_admin" };
  const input = { email: "operator@example.com", role: "viewer" };
  let stored;
  const events = [];
  /** Simulates the audited creation queries and the active invite lookup. */
  function database(table) {
    let criteria;
    let operator;
    let timestamp;
    return {
      /** Captures the selected row identity. */
      where(values) { criteria = values; return this; },
      /** Captures the invitation expiration condition. */
      andWhere(column, comparison, value) { assert.equal(column, "expires_at"); operator = comparison; timestamp = value; return this; },
      /** Supports locking the installation row during creation. */
      forUpdate() { return this; },
      /** Returns only the active invite or the administrator authorizing creation. */
      async first() {
        if (table === "administrators") { return criteria.id === actor.id ? actor : undefined; }
        if (table === "admin_invites" && criteria.id === stored?.id && operator === ">" && stored.expires_at > timestamp) {
          return stored;
        }
      },
      /** Leaves the fixture empty before creation. */
      async delete() {},
      /** Captures the inserted record for the subsequent copy. */
      async insert(row) { stored = { ...row, id: 9 }; return [stored.id]; },
    };
  }
  const audit = {
    /** Runs the command against the fixture transaction. */
    recordChange: (run) => run(database),
    /** Captures the persistent audit entry. */
    append: async (...args) => { events.push(args.slice(2)); },
  };
  const created = await new CreateAdminInviteCommand(audit, key, actor, input).exec();
  const code = created.path.split("#")[1];
  assert.equal(stored.code_hash, digest(code));
  assert.notEqual(stored.code_encrypted, code);
  assert.deepEqual(await new GetAdminInviteLinkCommand(database, key, actor, stored.id).exec(), created);
  assert.deepEqual(events, [["invite_created", "Invited operator@example.com to join as viewer.",
    { invite_id: stored.id, email: input.email, role: input.role }]]);
  await assert.rejects(new GetAdminInviteLinkCommand(database, key, { role: "viewer" }, stored.id).exec(), { status: 403 });
  stored.expires_at = new Date(0);
  await assert.rejects(new GetAdminInviteLinkCommand(database, key, actor, stored.id).exec(), { status: 404 });
});

test("TOTP accepts the RFC test vector and refuses a consumed time step", () => {
  const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  assert.equal(verifyTotp(seed, "287082", -1, 59_000), 1);
  assert.equal(verifyTotp(seed, "287082", 1, 59_000), undefined);
  assert.equal(verifyTotp(seed, "287082", -1, 150_000), undefined);
});

test("TOTP accepts two steps of clock skew in either direction and rejects a third", () => {
  const seed = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
  const time = 1_234_567_890_000;
  const step = Math.floor(time / 30_000);
  for (const direction of [-1, 1]) {
    assert.equal(verifyTotp(seed, "005924", -1, time + direction * 60_000), step);
    assert.equal(verifyTotp(seed, "005924", step, time + direction * 60_000), undefined);
    assert.equal(verifyTotp(seed, "005924", -1, time + direction * 90_000), undefined);
  }
});

import type { Knex } from "knex";

export const initializeDatabaseMigration = {
  name: "001-initialize-database",
  /** Creates the singleton, access, audit, and exchange operation tables. */
  async up(database: Knex): Promise<void> {
    const tables: Record<string, (table: Knex.CreateTableBuilder) => void> = {
      /** Locks bootstrap and administrator membership changes across replicas. */
      installation(table) {
        table.integer("id").primary().comment("Singleton identifier");
        table.dateTime("completed_at", { precision: 3 }).nullable().comment("Bootstrap completion in UTC");
      },
      /** Stores the one configured trader connection. */
      exchange_connections(table) {
        table.integer("id").primary().comment("Singleton identifier");
        table.string("name", 100).notNullable().comment("Exchange display name");
        table.string("graphql_url", 1024).notNullable().comment("Exchange HTTPS GraphQL endpoint");
        table.text("api_key_encrypted").notNullable().comment("Encrypted trader API key");
        table.text("api_secret_encrypted").notNullable().comment("Encrypted trader API secret");
        table.string("trader_id", 128).notNullable().comment("Verified exchange trader identity");
        table.boolean("payments_mfa").notNullable().comment("Trader key requires MFA for withdrawals");
        table.integer("revision").notNullable().comment("Connection configuration revision");
      },
      /** Stores operator credentials and access state. */
      administrators(table) {
        table.increments("id").comment("Administrator identifier");
        table.string("email", 254).notNullable().unique().comment("Normalized login email");
        table.integer("role").unsigned().notNullable().comment("Stable administrator role code");
        table.boolean("active").notNullable().comment("Whether the administrator can sign in");
        table.string("password_hash", 255).notNullable().comment("Salted password hash");
        table.text("totp_secret_encrypted").nullable().comment("Encrypted TOTP seed, or null until enrollment");
        table.bigInteger("totp_step").nullable().comment("Last accepted TOTP time step");
        table.dateTime("created_at", { precision: 3 }).notNullable().comment("Account creation in UTC");
        table.index(["active", "role"]);
      },
      /** Stores short-lived or fully authenticated opaque sessions. */
      admin_sessions(table) {
        table.string("token_hash", 64).primary().comment("SHA-256 of the opaque cookie token");
        table.integer("admin_id").unsigned().notNullable().index().comment("Owning administrator");
        table.boolean("verified").notNullable().comment("Whether MFA was verified");
        table.dateTime("expires_at", { precision: 3 }).notNullable().index().comment("Expiration in UTC");
      },
      /** Stores one active invitation per email. */
      admin_invites(table) {
        table.increments("id").comment("Invitation identifier");
        table.string("code_hash", 64).notNullable().unique().comment("SHA-256 of the opaque invitation code");
        table.string("email", 254).notNullable().unique().comment("Invited normalized email");
        table.integer("role").unsigned().notNullable().comment("Granted role code");
        table.integer("inviter_id").unsigned().notNullable().comment("Administrator who issued the invitation");
        table.dateTime("expires_at", { precision: 3 }).notNullable().index().comment("Expiration in UTC");
      },
      /** Binds a server-side MFA enrollment to its installation, invite or login. */
      admin_enrollments(table) {
        table.string("token_hash", 64).primary().comment("SHA-256 of the enrollment token");
        table.integer("purpose").unsigned().notNullable().comment("Enrollment purpose code");
        table.string("binding", 64).notNullable().index().comment("Hash of the authorized enrollment context");
        table.string("email", 254).notNullable().comment("Normalized enrollment email");
        table.string("password_hash", 255).nullable().comment("Salted password hash for new accounts");
        table.text("totp_secret_encrypted").notNullable().comment("Encrypted pending MFA seed");
        table.dateTime("expires_at", { precision: 3 }).notNullable().index().comment("Expiration in UTC");
      },
      /** Persists rate limits across workers. */
      admin_rate_limits(table) {
        table.string("bucket", 64).primary().comment("Hash of action and normalized requester");
        table.integer("attempts").unsigned().notNullable().comment("Attempts in current window");
        table.dateTime("expires_at", { precision: 3 }).notNullable().index().comment("End of window in UTC");
      },
      /** Stores append-only, sanitized administrator audit entries. */
      admin_audit_log(table) {
        table.increments("id").comment("Audit entry identifier");
        table.integer("admin_id").unsigned().notNullable().comment("Verified administrator identifier");
        table.string("admin_email", 254).notNullable().comment("Verified administrator email");
        table.string("session_id", 64).nullable().comment("Non-authenticating session fingerprint");
        table.string("ip_address", 45).notNullable().comment("Observed requester address");
        table.integer("action").unsigned().notNullable().comment("Stable audited action code");
        table.string("summary", 255).notNullable().comment("Human-readable change summary");
        table.json("details").nullable().comment("Explicitly selected non-sensitive details");
        table.dateTime("occurred_at", { precision: 3 }).notNullable().comment("Action time in UTC");
        table.index(["occurred_at", "id"]);
        table.index(["admin_email", "occurred_at", "id"]);
        table.index(["action", "occurred_at", "id"]);
      },
      /** Binds a server-created quote to an operator and a connection revision. */
      exchange_quotes(table) {
        table.string("id", 128).primary().comment("Exchange quote identifier");
        table.integer("admin_id").unsigned().notNullable().comment("Administrator who requested the quote");
        table.integer("connection_revision").notNullable().comment("Exchange connection revision for the quote");
        table.dateTime("expires_at", { precision: 3 }).notNullable().index().comment("Quote expiration in UTC");
        table.string("operation_id", 36).nullable().comment("Local conversion operation that consumed the quote");
      },
      /** Tracks submissions across upstream timeouts and client retries. */
      exchange_operations(table) {
        table.string("id", 36).primary().comment("Client-generated operation identifier");
        table.integer("admin_id").unsigned().notNullable().comment("Initiating administrator");
        table.integer("connection_revision").notNullable().comment("Connection revision used for submission");
        table.integer("action").unsigned().notNullable().comment("Stable operation action code");
        table.integer("status").unsigned().notNullable().comment("Stable submission status code");
        table.string("exchange_id", 128).nullable().comment("Confirmed exchange identifier");
        table.dateTime("created_at", { precision: 3 }).notNullable().comment("Submission time in UTC");
        table.index(["admin_id", "created_at"]);
      },
    };
    for (const [name, define] of Object.entries(tables)) {
      if (!(await database.schema.hasTable(name))) {
        await database.schema.createTable(name, define);
      }
    }
    await database("installation").insert({ id: 1 }).onConflict("id").ignore();
  },
};

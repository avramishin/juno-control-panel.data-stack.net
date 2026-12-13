import { createHash } from "node:crypto";
import {
  Global,
  Inject,
  Logger,
  Module,
  OnApplicationShutdown,
} from "@nestjs/common";
import knex, { type Knex } from "knex";
import { logError } from "../common/logging";
import { initializeDatabaseMigration } from "./migrations/001-initialize-database";

import { removeInstallationCompletionMarker } from "./migrations/002-remove-installation-completion-marker";
import { auditChangeContext } from "./migrations/003-audit-change-context";
import { copyableInvitationLinks } from "./migrations/004-copyable-invitation-links";

export const DATABASE = "database";

const MIGRATIONS = [initializeDatabaseMigration, removeInstallationCompletionMarker, auditChangeContext, copyableInvitationLinks] as const;
const logger = new Logger("DatabaseModule");

@Global()
@Module({
  providers: [
    {
      provide: DATABASE,
      useFactory: createDatabase,
    },
  ],
  exports: [DATABASE],
})
/** Owns the MySQL pool and applies ordered migrations during startup. */
export class DatabaseModule implements OnApplicationShutdown {
  /** Keeps the shared pool available for application shutdown. */
  constructor(@Inject(DATABASE) private readonly database: Knex) {}

  /** Closes the MySQL pool during a graceful shutdown. */
  async onApplicationShutdown(): Promise<void> {
    try {
      await this.database.destroy();
      logger.log({ event: "database.pool_closed" });
    } catch (error) {
      logError(logger, "database.pool_close_failed", {}, error);
      throw error;
    }
  }
}

/** Applies every pending schema migration in order. */
export async function migrateDatabase(database: Knex): Promise<void> {
  await ensureMigrationTable(database);

  for (const migration of MIGRATIONS) {
    const applied = await database("schema_migrations")
      .where({ name: migration.name })
      .first();
    if (applied) {
      continue;
    }

    try {
      await migration.up(database);
      await database("schema_migrations").insert({ name: migration.name });
      logger.log({
        event: "database.migration_applied",
        migration: migration.name,
      });
    } catch (error) {
      logError(
        logger,
        "database.migration_failed",
        { migration: migration.name },
        error,
      );
      throw error;
    }
  }
}

/** Creates the migration ledger before the first migration run. */
async function ensureMigrationTable(database: Knex): Promise<void> {
  if (await database.schema.hasTable("schema_migrations")) {
    return;
  }
  await database.schema.createTable("schema_migrations", defineMigrationTable);

  /** Defines the migration identifier and the time it was applied. */
  function defineMigrationTable(table: Knex.CreateTableBuilder): void {
    table
      .string("name", 128)
      .comment("Unique applied migration name")
      .primary();
    table
      .timestamp("applied_at")
      .comment("Time when the migration was applied")
      .notNullable()
      .defaultTo(database.fn.now());
  }
}

/** Creates, verifies, and migrates the shared MySQL connection pool. */
async function createDatabase(): Promise<Knex> {
  const database = knex({
    client: "mysql2",
    connection: mysqlConnection(),
    pool: mysqlPool(),
  });
  try {
    await database.raw("SELECT 1");
    logger.log({ event: "database.connection_verified" });
    await migrateWithLock(database);
    return database;
  } catch (error) {
    logError(logger, "database.initialization_failed", {}, error);
    await database.destroy();
    throw error;
  }
}

/** Builds MySQL connection options from infrastructure environment values. */
function mysqlConnection() {
  return {
    host: process.env.MYSQL_HOST ?? "127.0.0.1",
    port: integerEnvironment("MYSQL_PORT", 3306, 1),
    user: process.env.MYSQL_USER ?? "juno_control_panel",
    password: process.env.MYSQL_PASSWORD ?? "",
    database: process.env.MYSQL_DATABASE ?? "juno_control_panel",
    charset: "utf8mb4",
    timezone: "Z",
    supportBigNumbers: true,
    bigNumberStrings: true,
  };
}

/** Builds and validates MySQL pool limits. */
function mysqlPool(): { min: number; max: number } {
  const min = integerEnvironment("MYSQL_POOL_MIN", 0, 0);
  const max = integerEnvironment("MYSQL_POOL_MAX", 10, 2);
  if (min > max) {
    throw new Error("MYSQL_POOL_MIN must not exceed MYSQL_POOL_MAX");
  }
  return { min, max };
}

/** Reads an integer environment setting with a fallback and lower bound. */
function integerEnvironment(
  name: string,
  fallback: number,
  minimum: number,
): number {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(
      `${name} must be an integer greater than or equal to ${minimum}`,
    );
  }
  return value;
}

/** Serializes migration execution across service instances with a MySQL lock. */
async function migrateWithLock(database: Knex): Promise<void> {
  const lock = `juno_control_panel:${createHash("sha256").update(mysqlConnection().database).digest("hex").slice(0, 44)}`;
  const connection = await database.client.acquireConnection();
  let acquired = false;
  try {
    const [rows] = await connection
      .promise()
      .query(
        "SELECT GET_LOCK(?, 30) AS acquired",
        [lock],
      );
    acquired = Number((rows as Array<{ acquired: number }>)[0]?.acquired) === 1;
    if (!acquired) {
      throw new Error(
        "Timed out waiting for the Juno Control Panel migration lock",
      );
    }
    await migrateDatabase(database);
  } finally {
    try {
      if (acquired) {
        await connection.promise().query("SELECT RELEASE_LOCK(?)", [lock]);
      }
    } finally {
      await database.client.releaseConnection(connection);
    }
  }
}

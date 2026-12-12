import type { Knex } from "knex";

export const removeInstallationCompletionMarker = {
  name: "002-remove-installation-completion-marker",
  /** Keeps the singleton lock row and removes the obsolete setup state. */
  async up(database: Knex): Promise<void> {
    if (await database.schema.hasColumn("installation", "completed_at")) {
      await database.schema.alterTable("installation", (table) => table.dropColumn("completed_at"));
    }
  },
};

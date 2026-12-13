import type { Knex } from "knex";

export const copyableInvitationLinks = {
  name: "004-copyable-invitation-links",
  /** Adds encrypted storage for the codes of newly created invitations. */
  async up(database: Knex): Promise<void> {
    if (!(await database.schema.hasColumn("admin_invites", "code_encrypted"))) {
      await database.schema.alterTable("admin_invites", (table) => {
        table.string("code_encrypted", 128).nullable().comment("Encrypted invitation code for copying the original link");
      });
    }
  },
};

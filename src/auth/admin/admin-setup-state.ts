import type { Knex } from "knex";

export const SETUP_ENROLLMENT_BINDING = "installation";

/** Treats any administrator row, including an inactive account, as an initialized service. */
export async function hasAdministrators(database: Knex): Promise<boolean> {
  return !!await database("administrators").first("id");
}

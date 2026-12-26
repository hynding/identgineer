// While this project declared the change of address as a content type of its own, Strapi gave its
// Editor and Author their usual rights on it as it made their roles: a list of everyone's new
// addresses, with the hashes beside them, and a delete. camis keeps the type from those roles in a
// new database, and takes nothing back in an earlier one. So this does, once: a right given to them
// later is an owner's own decision and stays, as does one of any other role.

const CORE_STORE = "strapi::core-store";
const PERMISSION = "admin::permission";
const EMAIL_CHANGE = "api::email-change.email-change";
const SEEDED_ROLES = ["strapi-editor", "strapi-author"];
/** The row of Strapi's core store that says it is done. */
const DONE = "plugin_upgrades_email-change-rights";

type Row = Record<string, unknown>;

/** The parts of Strapi 5 this uses. Restated, as Strapi is not installed here. */
export interface EmailChangeRightsStrapiLike {
  readonly db: {
    query(uid: string): {
      findMany(params: { where: Row }): Promise<Row[]>;
      findOne(params: { where: Row }): Promise<Row | null>;
      create(params: { data: Row }): Promise<unknown>;
      delete(params: { where: Row }): Promise<unknown>;
    };
    transaction<T>(work: () => Promise<T>): Promise<T>;
  };
}

export const takeBackEmailChangeRights = (strapi: EmailChangeRightsStrapiLike): Promise<void> =>
  strapi.db.transaction(async () => {
    const store = strapi.db.query(CORE_STORE);
    if ((await store.findOne({ where: { key: DONE } })) !== null) return;
    const permissions = strapi.db.query(PERMISSION);
    const seeded = await permissions.findMany({
      where: { subject: EMAIL_CHANGE, role: { code: { $in: SEEDED_ROLES } } },
    });
    // One at a time, as Strapi deletes them: a right's link to its role goes with it.
    for (const { id } of seeded) await permissions.delete({ where: { id } });
    await store.create({ data: { key: DONE, value: "true", type: "boolean" } });
  });

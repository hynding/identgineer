import { describe, expect, it } from "vitest";
import emailExtension from "../protected/src/extensions/email/strapi-server";
import { replaceOldAccountStamps } from "../protected/src/upgrades/account-stamps";

// What Strapi's boot does with the generations this project kept before camis kept a stamp, against
// two in-memory tables; tests/strapi runs it on the generated project.

type Row = Record<string, unknown>;

const STORE = "strapi::core-store";
const STAMP = "camis::account-stamp";
const PERMISSION = "admin::permission";
const changed = (id: number) => `plugin_credential-changes_${String(id)}`;

const fakeStrapi = (keys: string[], stamps: Row[] = []) => {
  const tables: Record<string, Row[]> = {
    [STORE]: keys.map((key) => ({ key })),
    [STAMP]: stamps,
    [PERMISSION]: [],
  };
  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([name, wanted]) =>
      typeof wanted === "object" && wanted !== null
        ? String(row[name]).startsWith((wanted as { $startsWith: string }).$startsWith)
        : row[name] === wanted,
    );
  let transactions = 0;
  const strapi = {
    documents: { use: () => undefined },
    db: {
      lifecycles: { subscribe: () => undefined },
      query: (uid: string) => {
        const rows = tables[uid];
        if (rows === undefined) throw new Error(`no table ${uid}`);
        return {
          findMany: ({ where }: { where: Row }) =>
            Promise.resolve(rows.filter((row) => matches(row, where))),
          findOne: ({ where }: { where: Row }) =>
            Promise.resolve(rows.find((row) => matches(row, where)) ?? null),
          create: ({ data }: { data: Row }) => Promise.resolve(rows.push(data)),
          deleteMany: ({ where }: { where: Row }) => {
            rows.splice(0, rows.length, ...rows.filter((row) => !matches(row, where)));
            return Promise.resolve();
          },
          delete: () => Promise.resolve(null),
        };
      },
      transaction: <T>(work: () => Promise<T>) => {
        transactions += 1;
        return work();
      },
    },
  };
  return {
    strapi,
    kept: () => (tables[STORE] ?? []).map(({ key }) => key),
    stamps: () => tables[STAMP] ?? [],
    transactions: () => transactions,
  };
};

describe("the generations this project kept before camis' stamps, on Strapi", () => {
  it("give each account that had one a stamp of its own, and are gone in the same transaction", async () => {
    const fake = fakeStrapi([changed(7), changed(12), "plugin_password-stamps_7"]);
    await replaceOldAccountStamps(fake.strapi);
    expect(fake.stamps().map(({ account }) => account)).toEqual([7, 12]);
    const [first, second] = fake.stamps().map(({ stamp }) => String(stamp));
    expect(first).toMatch(/^[\w-]{22}$/);
    expect(second).not.toBe(first);
    expect(fake.kept()).toEqual([]);
    expect(fake.transactions()).toBe(1);
  });

  it("leave a stamp camis has given since, and every other key of the store", async () => {
    const others = ["plugin_users-permissions_grant", "plugin_i18n_default_locale"];
    const fake = fakeStrapi([changed(7), ...others], [{ account: 7, stamp: "camis' own" }]);
    await replaceOldAccountStamps(fake.strapi);
    expect(fake.stamps()).toEqual([{ account: 7, stamp: "camis' own" }]);
    expect(fake.kept()).toEqual(others);
  });

  it("are left to another Strapi that boots at once and gives the stamp first", async () => {
    const fake = fakeStrapi([changed(7)]);
    const { query } = fake.strapi.db;
    let refusals = 0;
    fake.strapi.db.query = (uid) => ({
      ...query(uid),
      create: async () => {
        // The other's transaction has ended: its stamp is there, and the old rows are gone.
        refusals += 1;
        await query(STAMP).create({ data: { account: 7, stamp: "the other's" } });
        await query(STORE).deleteMany({ where: { key: { $startsWith: "plugin_" } } });
        throw new Error("duplicate key value violates unique constraint");
      },
    });
    await replaceOldAccountStamps(fake.strapi);
    expect(refusals).toBe(1);
    expect(fake.stamps()).toEqual([{ account: 7, stamp: "the other's" }]);
    expect(fake.kept()).toEqual([]);
  });

  it("stop the boot when they cannot be replaced: an old token would be taken again", async () => {
    const fake = fakeStrapi([changed(7)]);
    fake.strapi.db.transaction = () => Promise.reject(new Error("no such table"));
    await expect(replaceOldAccountStamps(fake.strapi)).rejects.toThrow("no such table");
  });

  it("are replaced as the email plugin boots, after its own bootstrap", async () => {
    const fake = fakeStrapi([changed(7)]);
    let found: unknown;
    const plugin = emailExtension({
      bootstrap: () => {
        found = fake.kept();
      },
    });
    await plugin.bootstrap?.({ strapi: fake.strapi });
    expect(found).toEqual([changed(7)]);
    expect(fake.stamps()).toHaveLength(1);
    expect(fake.kept()).toEqual(["plugin_upgrades_email-change-rights"]);
  });
});

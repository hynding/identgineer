// This project ended an account's tokens itself before camis did, by rows of Strapi's core store:
// one an account whose password or address had changed. camis keeps a stamp in a table of its own
// (src/accounts/sessions.ts of the generated project) and takes a token that carries none while the
// account has none, so without this a token from before such a change, refused until now, would be
// taken again. Each of those accounts gets a stamp, once: its tokens so far are refused, and
// everyone else stays signed in.

import { randomBytes } from "node:crypto";

const CORE_STORE = "strapi::core-store";
const ACCOUNT_STAMP = "camis::account-stamp";
const CREDENTIAL_CHANGES = "plugin_credential-changes_";
const PASSWORD_STAMPS = "plugin_password-stamps_";

type Row = Record<string, unknown>;

/** The parts of Strapi 5 this uses. Restated, as Strapi is not installed here. */
export interface AccountStampsStrapiLike {
  readonly db: {
    query(uid: string): {
      findMany(params: { where: Row }): Promise<Row[]>;
      findOne(params: { where: Row }): Promise<Row | null>;
      create(params: { data: Row }): Promise<unknown>;
      deleteMany(params: { where: Row }): Promise<unknown>;
    };
    transaction<T>(work: () => Promise<T>): Promise<T>;
  };
}

const replaceThem = (strapi: AccountStampsStrapiLike): Promise<void> =>
  strapi.db.transaction(async () => {
    const store = strapi.db.query(CORE_STORE);
    const stamps = strapi.db.query(ACCOUNT_STAMP);
    for (const { key } of await store.findMany({
      where: { key: { $startsWith: CREDENTIAL_CHANGES } },
    })) {
      const account = Number(String(key).slice(CREDENTIAL_CHANGES.length));
      if ((await stamps.findOne({ where: { account } })) === null) {
        await stamps.create({ data: { account, stamp: randomBytes(16).toString("base64url") } });
      }
    }
    for (const prefix of [CREDENTIAL_CHANGES, PASSWORD_STAMPS]) {
      await store.deleteMany({ where: { key: { $startsWith: prefix } } });
    }
  });

/**
 * Once more when it fails: of two Strapis that boot at once, the second to give an account its stamp
 * is refused by the stamps' unique index, and finds nothing left to do the next time.
 */
export const replaceOldAccountStamps = (strapi: AccountStampsStrapiLike): Promise<void> =>
  replaceThem(strapi).catch(() => replaceThem(strapi));

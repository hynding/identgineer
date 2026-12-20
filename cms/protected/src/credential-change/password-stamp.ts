// Each account's password stamp: a random value renewed whenever its password is written (a
// change, a reset or an edit in the admin panel), so whatever recorded it can tell later that the
// password has changed since, without keeping anything derived from the password itself. Kept in
// Strapi's core store (no API reads or writes it) by the users' lifecycle in credential-change.ts,
// twice for each write: before it, a new stamp marked unsettled, so a password does not change
// without its stamp and nothing compared with it is confirmed while the write is under way; after
// it, a new settled one, so nothing recorded during the write stays valid. A reader takes the stamp
// before the account's row: a stamp read after the second renewal comes with the new hash. Writes
// past the query engine (SQL, a data transfer or import) renew nothing.
//
// The renewals go through the query engine as the write does, so a write in a transaction (the
// document service's) has both in it: another connection sees the old stamp and hash, or the new
// ones, and nothing between.

import { randomBytes } from "node:crypto";

/** Strapi's core store namespace that keeps each account's password stamp. */
export const PASSWORD_STAMPS = { type: "plugin", name: "password-stamps" } as const;

/** The stamp of an account whose password has not been written since stamps were kept. */
export const INITIAL_PASSWORD_STAMP = "0".repeat(64);

const STAMP = /^[0-9a-f]{64}$/;

/** One namespace of Strapi's core store, as far as the stamps use it. */
export interface PasswordStampStore {
  get(params: { key: string }): Promise<unknown>;
  set(params: { key: string; value: unknown }): Promise<unknown>;
  delete(params: { key: string }): Promise<unknown>;
}

export interface PasswordStampStrapiLike {
  store(params: typeof PASSWORD_STAMPS): PasswordStampStore;
}

/** An account's password stamp, and whether no write of its password is under way. */
export interface PasswordStamp {
  readonly value: string;
  readonly settled: boolean;
}

const INITIAL: PasswordStamp = { value: INITIAL_PASSWORD_STAMP, settled: true };

const isStamp = (stored: unknown): stored is PasswordStamp => {
  const { value, settled } = (stored ?? {}) as { value?: unknown; settled?: unknown };
  return typeof value === "string" && STAMP.test(value) && typeof settled === "boolean";
};

/**
 * The account's stamp. Only read: nothing is stored for an account until its password is written.
 * Anything else stored is taken for a write under way, so nothing compared with it is confirmed.
 */
export const passwordStampOf = async (
  strapi: PasswordStampStrapiLike,
  account: string,
): Promise<PasswordStamp> => {
  const stored = await strapi.store(PASSWORD_STAMPS).get({ key: account });
  if (stored === null || stored === undefined) return INITIAL;
  return isStamp(stored)
    ? { value: stored.value, settled: stored.settled }
    : { value: INITIAL_PASSWORD_STAMP, settled: false };
};

const writeStamp = async (
  strapi: PasswordStampStrapiLike,
  account: string,
  settled: boolean,
): Promise<void> => {
  const stamp: PasswordStamp = { value: randomBytes(32).toString("hex"), settled };
  await strapi.store(PASSWORD_STAMPS).set({ key: account, value: stamp });
};

/** Before a password is written: a new stamp, unsettled until the write is done. */
export const unsettlePasswordStamp = (
  strapi: PasswordStampStrapiLike,
  account: string,
): Promise<void> => writeStamp(strapi, account, false);

/** Once a password is written: a new stamp again, settled. */
export const renewPasswordStamp = (
  strapi: PasswordStampStrapiLike,
  account: string,
): Promise<void> => writeStamp(strapi, account, true);

export const forgetPasswordStamp = async (
  strapi: PasswordStampStrapiLike,
  account: string,
): Promise<void> => {
  await strapi.store(PASSWORD_STAMPS).delete({ key: account });
};

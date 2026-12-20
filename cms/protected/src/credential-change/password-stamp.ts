// Each account's password stamp: a random value renewed whenever its password is written (a
// change, a reset or an edit in the admin panel), so whatever recorded it can tell later that the
// password has changed since, without keeping anything derived from the password itself. Kept in
// Strapi's core store (no API reads or writes it) and renewed by the users' lifecycle in
// credential-change.ts before the write, so a password does not change without its stamp.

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

/** The account's stamp. Only read: nothing is stored for an account until its password is written. */
export const passwordStampOf = async (
  strapi: PasswordStampStrapiLike,
  account: string,
): Promise<PasswordStamp> => {
  const stamp = await strapi.store(PASSWORD_STAMPS).get({ key: account });
  return {
    value: typeof stamp === "string" && STAMP.test(stamp) ? stamp : INITIAL_PASSWORD_STAMP,
    settled: true,
  };
};

export const unsettlePasswordStamp = (
  strapi: PasswordStampStrapiLike,
  account: string,
): Promise<void> => renewPasswordStamp(strapi, account);

export const renewPasswordStamp = async (
  strapi: PasswordStampStrapiLike,
  account: string,
): Promise<void> => {
  await strapi.store(PASSWORD_STAMPS).set({ key: account, value: randomBytes(32).toString("hex") });
};

export const forgetPasswordStamp = async (
  strapi: PasswordStampStrapiLike,
  account: string,
): Promise<void> => {
  await strapi.store(PASSWORD_STAMPS).delete({ key: account });
};

/** Strapi's core store namespace that keeps each account's password stamp. */
export const PASSWORD_STAMPS = { type: "plugin", name: "password-stamps" } as const;

/** The stamp of an account whose password has not been written since stamps were kept. */
export const INITIAL_PASSWORD_STAMP = "0".repeat(64);

/** One namespace of Strapi's core store, as far as the stamps use it. */
export interface PasswordStampStore {
  get(params: { key: string }): Promise<unknown>;
  set(params: { key: string; value: unknown }): Promise<unknown>;
  delete(params: { key: string }): Promise<unknown>;
}

export interface PasswordStampStrapiLike {
  store(params: typeof PASSWORD_STAMPS): PasswordStampStore;
}

export const passwordStampOf = (
  _strapi: PasswordStampStrapiLike,
  _account: string,
): Promise<string> => Promise.resolve(INITIAL_PASSWORD_STAMP);

export const renewPasswordStamp = (
  _strapi: PasswordStampStrapiLike,
  _account: string,
): Promise<void> => Promise.resolve();

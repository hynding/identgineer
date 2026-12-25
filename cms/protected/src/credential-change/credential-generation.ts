// Each account's credential generation: a random value renewed whenever its password or its address
// is written, before the write and again after it, by the users' lifecycle in credential-change.ts.
// Whatever recorded it can tell later that the credentials have changed since. Kept in Strapi's core
// store (no API reads or writes it); an account whose credentials never changed has none.

import { randomBytes } from "node:crypto";

/** Strapi's core store namespace that keeps each account's generation. */
export const CREDENTIAL_GENERATIONS = { type: "plugin", name: "credential-changes" } as const;

/** One namespace of Strapi's core store, as far as the generations use it. */
export interface CredentialGenerationStore {
  get(params: { key: string }): Promise<unknown>;
  set(params: { key: string; value: unknown }): Promise<unknown>;
  delete(params: { key: string }): Promise<unknown>;
}

export interface CredentialGenerationStrapiLike {
  store(params: typeof CREDENTIAL_GENERATIONS): CredentialGenerationStore;
}

/** The account's generation, or undefined while its credentials have never changed. */
export const generationOf = async (
  strapi: CredentialGenerationStrapiLike,
  account: string,
): Promise<string | undefined> => {
  const stored = await strapi.store(CREDENTIAL_GENERATIONS).get({ key: account });
  // An earlier version kept the second of the change here: no token carries it, so every token
  // from before is refused, and a sign-in now carries it as any other value.
  if (stored === null || stored === undefined) return undefined;
  return typeof stored === "string" ? stored : JSON.stringify(stored);
};

export const renewGeneration = async (
  strapi: CredentialGenerationStrapiLike,
  account: string,
): Promise<string> => {
  const generation = randomBytes(16).toString("hex");
  await strapi.store(CREDENTIAL_GENERATIONS).set({ key: account, value: generation });
  return generation;
};

export const forgetGeneration = async (
  strapi: CredentialGenerationStrapiLike,
  account: string,
): Promise<void> => {
  await strapi.store(CREDENTIAL_GENERATIONS).delete({ key: account });
};

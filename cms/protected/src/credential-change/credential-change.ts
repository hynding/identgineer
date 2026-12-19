// Strapi's users-permissions tokens are stateless: one issued before a password change, a reset or
// a change of address would work until it expires (30 days in legacy-support, the access token's
// lifetime in refresh mode). strapi-php ends every session then. Here the server keeps, for each
// account, the second its credentials last changed, in Strapi's core store (no API reads or writes
// it), and refuses a token issued in or before that second as an invalid one, so Strapi answers as
// strapi-php does. Set up from the email plugin's extension (src/extensions/email/strapi-server.ts),
// as camis writes src/index.ts and users-permissions' own extension.

const USER = "plugin::users-permissions.user";
const JWT = "plugin::users-permissions.jwt";
const STORE = { type: "plugin", name: "credential-changes" } as const;
const INVALID = "Invalid token.";

type Row = Record<string, unknown>;

/** The part of Koa's context users-permissions reads a token from. */
export interface CredentialContext {
  readonly request?: { readonly header?: { readonly authorization?: string } };
}

/** users-permissions' jwt service, as Strapi 5 has it. */
export interface CredentialJwtService {
  getToken(this: CredentialJwtService, context: CredentialContext): Promise<Row | null> | null;
  verify(token: string): Promise<Row>;
  issue(payload: Row): unknown;
}

/** A database lifecycle event of an update or a delete, as Strapi's query engine passes it. */
export interface CredentialEvent {
  readonly params: { readonly where?: unknown; data?: Row };
  readonly state: Row;
  readonly result?: unknown;
}

export interface CredentialSubscriber {
  readonly models: readonly string[];
  beforeUpdate?(event: CredentialEvent): Promise<void>;
  afterUpdate?(event: CredentialEvent): Promise<void>;
  afterDelete?(event: CredentialEvent): Promise<void>;
}

/** One namespace of Strapi's core store. */
export interface CredentialStore {
  get(params: { key: string }): Promise<unknown>;
  set(params: { key: string; value: unknown }): Promise<unknown>;
  delete(params: { key: string }): Promise<unknown>;
}

/** The parts of Strapi 5 the check uses. Restated, as Strapi is not installed here. */
export interface CredentialStrapiLike {
  readonly db: {
    readonly lifecycles: { subscribe(subscriber: CredentialSubscriber): unknown };
    query(uid: string): { findOne(params: Row): Promise<Row | null> };
  };
  store(params: typeof STORE): CredentialStore;
  get(name: "services"): {
    extend(uid: string, extend: (service: CredentialJwtService) => CredentialJwtService): unknown;
  };
}

export interface CredentialClock {
  now(): number;
  /** Resolves once the clock reads `time` (milliseconds since the epoch) or later. */
  until(time: number): Promise<void>;
}

const systemClock: CredentialClock = {
  now: () => Date.now(),
  until: (time) =>
    new Promise((resolve) => {
      setTimeout(resolve, Math.max(0, time - Date.now()));
    }),
};

const secondOf = (time: number): number => Math.floor(time / 1000);

const lower = (value: unknown): string => String(value).toLowerCase();

const idOf = (value: unknown): string | undefined => {
  const id = (value as { id?: unknown } | null | undefined)?.id;
  return typeof id === "number" || typeof id === "string" ? String(id) : undefined;
};

/** The bearer token of a request, read as users-permissions' getToken reads it. */
const bearerOf = (context: CredentialContext): string | undefined => {
  const parts = context.request?.header?.authorization?.split(/\s+/) ?? [];
  return parts.length === 2 && parts[0]?.toLowerCase() === "bearer" ? parts[1] : undefined;
};

/** The `iat` of a token whose signature users-permissions has just verified. */
const issuedAtOf = (token: string | undefined): number | undefined => {
  const payload = token?.split(".")[1];
  if (payload === undefined) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as Row;
    return typeof claims.iat === "number" && Number.isFinite(claims.iat) ? claims.iat : undefined;
  } catch {
    return undefined;
  }
};

/** The account an update changes the credentials of, its password or its address, if any. */
const credentialsChangedBy = async (
  strapi: CredentialStrapiLike,
  event: CredentialEvent,
): Promise<string | undefined> => {
  const data = event.params.data ?? {};
  const password = typeof data.password === "string" && data.password !== "";
  if (!password && typeof data.email !== "string") return undefined;
  const current = await strapi.db
    .query(USER)
    .findOne({ where: event.params.where, select: ["id", "email"] });
  if (current === null) return undefined;
  return password || lower(current.email) !== lower(data.email) ? idOf(current) : undefined;
};

/**
 * Keeps the second each account's credentials change, and refuses every users-permissions token
 * issued in or before it. A change answers only once its second is over, so the token that a
 * password change or a reset answers with, issued after, is taken.
 */
export const refuseTokensFromBeforeCredentialChanges = (
  strapi: CredentialStrapiLike,
  clock: CredentialClock = systemClock,
): void => {
  const store = () => strapi.store(STORE);

  strapi.db.lifecycles.subscribe({
    models: [USER],
    // Kept before the write: should keeping it fail, the credentials do not change either.
    async beforeUpdate(event) {
      const account = await credentialsChangedBy(strapi, event);
      if (account === undefined) return;
      const second = secondOf(clock.now());
      await store().set({ key: account, value: second });
      event.state.credentialsChangedIn = second;
    },
    async afterUpdate(event) {
      const second = event.state.credentialsChangedIn;
      if (typeof second === "number") await clock.until((second + 1) * 1000);
    },
    async afterDelete(event) {
      const account = idOf(event.result);
      if (account !== undefined) await store().delete({ key: account });
    },
  });

  strapi.get("services").extend(JWT, (jwt) => ({
    ...jwt,
    async getToken(context) {
      const payload = await jwt.getToken(context);
      // No token, or one users-permissions refused: answered as it answers, reading nothing.
      if (payload === null) return null;
      const account = idOf(payload);
      if (account === undefined) return payload;
      const changed = await store().get({ key: account });
      if (changed === null || changed === undefined) return payload;
      const issued = issuedAtOf(bearerOf(context));
      if (typeof changed !== "number" || issued === undefined || issued <= changed) {
        throw new Error(INVALID);
      }
      return payload;
    },
  }));
};

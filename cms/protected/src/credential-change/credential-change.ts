// Strapi's users-permissions tokens are stateless: one issued before a password change, a reset or
// a change of address would work until it expires (30 days in legacy-support, the access token's
// lifetime in refresh mode). strapi-php ends every session then. Here the server keeps, for each
// account, the second its credentials last changed, in Strapi's core store (no API reads or writes
// it), and refuses a token issued in or before that second as an invalid one, so Strapi answers as
// strapi-php does. In refresh mode it also ends the account's sessions once the change is written,
// wherever it is made: users-permissions' controllers end them on a change of password, but a
// password or an address set in the admin panel would leave every refresh token working.
//
// The token the change answers with is told apart without waiting: in legacy-support the request
// that made the change (Strapi runs each request in an async context) issues the account's tokens
// of that second for the second after; every other token of that second keeps its own issue time
// and is refused. In refresh mode users-permissions opens a session for it after ending the
// others, so a token of that second is taken while its session is open. Set up from the email
// plugin's extension (src/extensions/email/strapi-server.ts), as camis writes src/index.ts and
// users-permissions' own extension.
//
// Issue times are whole seconds from each process's clock: processes whose clocks differ by more
// than the change's second may take a token issued just before it (a clock ahead) or refuse one
// issued just after it (a clock behind, until it reaches the second after). An authenticated
// request reads the account's stamp once from the core store; a request without a token, or with
// one users-permissions refuses, reads nothing.

import {
  forgetPasswordStamp,
  PASSWORD_STAMPS,
  type PasswordStampStore,
  renewPasswordStamp,
  unsettlePasswordStamp,
} from "./password-stamp";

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
  issue(payload: Row, options?: Row): unknown;
}

/**
 * A database lifecycle event of an update or a delete, as Strapi's query engine passes it. The
 * state is the subscriber's own, shared by the events before and after one write.
 */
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

/** Strapi's session manager for users-permissions, in refresh mode. */
export interface CredentialSessions {
  isSessionActive(sessionId: string): Promise<boolean>;
  invalidateRefreshToken(userId: string): Promise<unknown>;
}

/** The parts of Strapi 5 the check uses. Restated, as Strapi is not installed here. */
export interface CredentialStrapiLike {
  readonly config: { get(key: string, fallback: string): unknown };
  sessionManager?(origin: string): CredentialSessions;
  /** The async context Strapi runs each request in; its store is the request's Koa context. */
  readonly requestContext?: { get(): unknown };
  readonly log: { error(message: string): void };
  readonly db: {
    readonly lifecycles: { subscribe(subscriber: CredentialSubscriber): unknown };
    query(uid: string): { findOne(params: Row): Promise<Row | null> };
  };
  store(params: typeof STORE): CredentialStore;
  store(params: typeof PASSWORD_STAMPS): PasswordStampStore;
  get(name: "services"): {
    extend(uid: string, extend: (service: CredentialJwtService) => CredentialJwtService): unknown;
  };
}

export interface CredentialClock {
  now(): number;
}

const systemClock: CredentialClock = { now: () => Date.now() };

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

/** The claims of a token whose signature users-permissions has just verified. */
const claimsOf = (token: string | undefined): Row => {
  const payload = token?.split(".")[1];
  if (payload === undefined) return {};
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    return typeof claims === "object" && claims !== null ? (claims as Row) : {};
  } catch {
    return {};
  }
};

const issuedAtOf = (claims: Row): number | undefined =>
  typeof claims.iat === "number" && Number.isFinite(claims.iat) ? claims.iat : undefined;

const isRefreshMode = (strapi: CredentialStrapiLike): boolean =>
  strapi.config.get("plugin::users-permissions.jwtManagement", "legacy-support") === "refresh";

/** Whether a refresh-mode token's session is still open: Strapi ends them all on a change. */
const sessionIsOpen = async (strapi: CredentialStrapiLike, claims: Row): Promise<boolean> => {
  const sessions = strapi.sessionManager?.("users-permissions");
  return (
    sessions !== undefined &&
    typeof claims.sessionId === "string" &&
    (await sessions.isSessionActive(claims.sessionId))
  );
};

/** Whether an update writes a password: users-permissions hashes a non-empty one before writing. */
const passwordWrittenBy = (event: CredentialEvent): boolean => {
  const password = event.params.data?.password;
  return typeof password === "string" && password !== "";
};

/** The account an update changes the credentials of, its password or its address, if any. */
const credentialsChangedBy = async (
  strapi: CredentialStrapiLike,
  event: CredentialEvent,
): Promise<string | undefined> => {
  const data = event.params.data ?? {};
  const password = passwordWrittenBy(event);
  if (!password && typeof data.email !== "string") return undefined;
  const current = await strapi.db
    .query(USER)
    .findOne({ where: event.params.where, select: ["id", "email"] });
  if (current === null) return undefined;
  return password || lower(current.email) !== lower(data.email) ? idOf(current) : undefined;
};

/** The request this code runs in, if any: the key its changes are kept under. */
const requestOf = (strapi: CredentialStrapiLike): object | undefined => {
  const request = strapi.requestContext?.get();
  return typeof request === "object" && request !== null ? request : undefined;
};

/**
 * Keeps the second each account's credentials change, and refuses every users-permissions token
 * issued in or before it, but the change's own (see the top of this file).
 */
export const refuseTokensFromBeforeCredentialChanges = (
  strapi: CredentialStrapiLike,
  clock: CredentialClock = systemClock,
): void => {
  const store = () => strapi.store(STORE);
  // For each request that changed credentials, the second of each account's change: a token that
  // request issues for the account within that second is issued for the second after. Gone with
  // the request.
  const changesOf = new WeakMap<object, Map<string, number>>();

  /**
   * The second a change made now is stamped with. In legacy-support, a change in the second after
   * which an earlier change's own token was issued is stamped with that second, so that token is
   * refused too; refresh mode tells a token of the change's second by its session instead.
   */
  const stampOf = async (account: string): Promise<number> => {
    const now = secondOf(clock.now());
    if (isRefreshMode(strapi)) return now;
    const earlier = await store().get({ key: account });
    return typeof earlier === "number" ? Math.max(now, earlier + 1) : now;
  };

  const remember = (account: string, second: number): void => {
    const request = requestOf(strapi);
    if (request === undefined) return;
    const changes = changesOf.get(request) ?? new Map<string, number>();
    changes.set(account, second);
    changesOf.set(request, changes);
  };

  // Thrown on as before, so the update fails as it would have; the stamp stays unsettled.
  const renewAfterWrite = async (account: string): Promise<void> => {
    try {
      await renewPasswordStamp(strapi, account);
    } catch (error) {
      const name = error instanceof Error ? error.name : typeof error;
      strapi.log.error(
        `The password stamp of account ${account} could not be renewed after its password was ` +
          `written (${name}): its changes of address cannot be confirmed until its password is ` +
          "written again",
      );
      throw error;
    }
  };

  strapi.db.lifecycles.subscribe({
    models: [USER],
    // Kept before the write: should keeping it fail, the credentials do not change either.
    async beforeUpdate(event) {
      const account = await credentialsChangedBy(strapi, event);
      if (account === undefined) return;
      if (passwordWrittenBy(event)) {
        await unsettlePasswordStamp(strapi, account);
        event.state.passwordWrittenFor = account;
      }
      const second = await stampOf(account);
      await store().set({ key: account, value: second });
      remember(account, second);
      event.state.changedCredentialsOf = account;
    },
    // Ended after the write, so no session opens between the two; users-permissions opens the
    // change's own session after this.
    async afterUpdate(event) {
      const written = event.state.passwordWrittenFor;
      if (typeof written === "string") await renewAfterWrite(written);
      const account = event.state.changedCredentialsOf;
      if (typeof account !== "string" || !isRefreshMode(strapi)) return;
      await strapi.sessionManager?.("users-permissions").invalidateRefreshToken(account);
    },
    async afterDelete(event) {
      const account = idOf(event.result);
      if (account === undefined) return;
      await store().delete({ key: account });
      await forgetPasswordStamp(strapi, account);
    },
  });

  strapi.get("services").extend(JWT, (jwt) => ({
    ...jwt,
    // Synchronous, as users-permissions' controllers do not wait for a legacy-support token.
    issue(payload, options) {
      const account = idOf(payload);
      const request = requestOf(strapi);
      const changed =
        account === undefined || request === undefined
          ? undefined
          : changesOf.get(request)?.get(account);
      if (changed === undefined || isRefreshMode(strapi) || secondOf(clock.now()) > changed) {
        return jwt.issue(payload, options);
      }
      const toJSON = (payload as { toJSON?: unknown }).toJSON;
      const plain = typeof toJSON === "function" ? (toJSON.call(payload) as Row) : payload;
      return jwt.issue({ ...plain, iat: changed + 1 }, options);
    },
    async getToken(context) {
      const payload = await jwt.getToken(context);
      // No token, or one users-permissions refused: answered as it answers, reading nothing.
      if (payload === null) return null;
      const account = idOf(payload);
      if (account === undefined) return payload;
      const changed = await store().get({ key: account });
      if (changed === null || changed === undefined) return payload;
      const claims = claimsOf(bearerOf(context));
      const issued = issuedAtOf(claims);
      if (typeof changed !== "number" || issued === undefined || issued < changed) {
        throw new Error(INVALID);
      }
      if (issued === changed && !(isRefreshMode(strapi) && (await sessionIsOpen(strapi, claims)))) {
        throw new Error(INVALID);
      }
      return payload;
    },
  }));
};

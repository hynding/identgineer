// No users-permissions token outlives a change of its account's credentials: a password change, a
// reset, a change of address, or either set in the admin panel. strapi-php keeps each token on the
// server and ends them all; Strapi's are stateless, so one issued before a change would work until
// it expires (30 days in legacy-support, the access token's lifetime in refresh mode), and one issued
// after it to a sign-in that had checked the old password just before would too.
//
// Each account has a credential generation (credential-generation.ts), renewed before its
// credentials are written, so they do not change without it, and again after. A sign-in reads it
// once the password is checked and then reads the account again: were the credentials written since
// the row the password was checked with, the sign-in is refused; if not, the generation read is
// from before the write, and the renewal after the write ends whatever holds it. So:
//
// - legacy-support: a token carries the generation its sign-in read, and is taken only while that
//   is the account's. When it was issued, and by which process's clock, does not matter.
// - refresh mode: a token is taken only while its session is open. The sessions of an account are
//   opened, rotated and ended one at a time, each holding the account's row lock: a sign-in opens
//   one only while the generation it read is the account's, and the change, once written, ends them
//   all. A refresh finds its session ended, or its successor is ended with the rest.
//
// A write in a transaction (the document service's, a confirmed change of address) holds that lock
// until it commits, with both renewals and the end of the sessions in it: what waits for the lock
// sees all of it.
//
// The request that makes a change holds the generation renewed after it, so the token it answers
// with works at once. A password change is refused when the credentials have changed since it
// checked the current password: users-permissions' own writes are each in a transaction here. Set
// up from the email plugin's extension (src/extensions/email/strapi-server.ts), as camis writes
// src/index.ts and users-permissions' own extension. Held to every order of steps by
// cms/tests/credential-change-interleavings.test.ts.
//
// An authenticated request costs one query more: the account's generation, or its session. A
// request without a token, or with one users-permissions refuses, reads nothing.

import {
  type CREDENTIAL_GENERATIONS,
  forgetGeneration,
  generationOf,
  renewGeneration,
  type CredentialGenerationStore,
} from "./credential-generation";
import {
  forgetPasswordStamp,
  type PASSWORD_STAMPS,
  type PasswordStampStore,
  renewPasswordStamp,
  unsettlePasswordStamp,
} from "./password-stamp";

const USER = "plugin::users-permissions.user";
const JWT = "plugin::users-permissions.jwt";
const PROVIDERS = "plugin::users-permissions.providers";
const ORIGIN = "users-permissions";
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

/** The part of users-permissions' user service that checks a password and writes an account. */
export interface CredentialUserService {
  validatePassword(password: string, hash: string): Promise<boolean>;
  edit(id: unknown, data?: Row): Promise<unknown>;
}

/** The part of users-permissions' providers service a provider's sign-in finds its account with. */
export interface CredentialProvidersService {
  connect(provider: string, query: unknown): Promise<Row>;
}

/**
 * A database lifecycle event of a look-up, an update or a delete, as Strapi's query engine passes
 * it. The state is the subscriber's own, shared by the events before and after one write.
 */
export interface CredentialEvent {
  readonly params: { readonly where?: unknown; data?: Row };
  readonly state: Row;
  readonly result?: unknown;
}

export interface CredentialSubscriber {
  readonly models: readonly string[];
  afterFindOne?(event: CredentialEvent): void;
  beforeUpdate?(event: CredentialEvent): Promise<void>;
  afterUpdate?(event: CredentialEvent): Promise<void>;
  afterDelete?(event: CredentialEvent): Promise<void>;
}

interface OpenedSession {
  readonly token: string;
  readonly sessionId: string;
  readonly absoluteExpiresAt: string;
}

/** Strapi's session manager for one origin, in refresh mode. */
export interface CredentialSessions {
  generateRefreshToken(
    userId: string,
    deviceId: string | undefined,
    options?: Row,
  ): Promise<OpenedSession>;
  rotateRefreshToken(refreshToken: string): Promise<unknown>;
  invalidateRefreshToken(userId: string, deviceId?: string): Promise<unknown>;
  isSessionActive(sessionId: string): Promise<boolean>;
}

type SessionManager = (origin: string) => CredentialSessions;

/** The query builder's locking read of an account's row. */
interface LockingRead {
  select(fields: string[]): LockingRead;
  where(where: Row): LockingRead;
  forUpdate(): LockingRead;
  execute(options: { mapResults: boolean }): Promise<unknown>;
}

/** The parts of Strapi 5 the check uses. Restated, as Strapi is not installed here. */
export interface CredentialStrapiLike {
  readonly config: { get(key: string, fallback: string): unknown };
  readonly sessionManager?: SessionManager;
  /** The async context Strapi runs each request in; its store is the request's Koa context. */
  readonly requestContext?: { get(): unknown };
  readonly log: { error(message: string): void };
  readonly db: {
    readonly lifecycles: { subscribe(subscriber: CredentialSubscriber): unknown };
    query(uid: string): { findOne(params: Row): Promise<Row | null> };
    queryBuilder(uid: string): LockingRead;
    transaction<T>(work: () => Promise<T>): Promise<T>;
  };
  store(params: typeof CREDENTIAL_GENERATIONS): CredentialGenerationStore;
  store(params: typeof PASSWORD_STAMPS): PasswordStampStore;
  get(name: "services"): {
    extend<Service>(uid: string, extend: (service: Service) => Service): unknown;
  };
}

/** What one request read and checked of the accounts it met, by account. Gone with the request. */
interface RequestRecord {
  readonly read: Map<string, { readonly password: string; readonly email: string }>;
  /** The generation of the credentials it checked or wrote: undefined where there was none. */
  readonly holds: Map<string, string | undefined>;
}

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

/** The claims of a token, read without checking its signature. */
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

const isRefreshMode = (strapi: CredentialStrapiLike): boolean =>
  strapi.config.get("plugin::users-permissions.jwtManagement", "legacy-support") === "refresh";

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

/** The refusal of a change whose request checked credentials that have changed since. */
const overtaken = (): Error =>
  Object.assign(new Error("The account's password or address has just been changed"), {
    // As Strapi's error middleware answers an error with a 4xx status of its own.
    name: "ApplicationError",
    status: 400,
    statusCode: 400,
    expose: true,
    details: {},
  });

/** Answered in place of a session: users-permissions opens nothing with it and refuses the sign-in. */
const NO_SESSION: OpenedSession = {
  token: "",
  sessionId: "",
  absoluteExpiresAt: new Date(0).toISOString(),
};

/**
 * Renews each account's generation around every change of its credentials, and refuses every
 * users-permissions token from before it (see the top of this file).
 */
export const refuseTokensFromBeforeCredentialChanges = (strapi: CredentialStrapiLike): void => {
  const records = new WeakMap<object, RequestRecord>();

  /** This request's record; none outside a request. */
  const recordOf = (): RequestRecord | undefined => {
    const request = strapi.requestContext?.get();
    if (typeof request !== "object" || request === null) return undefined;
    let record = records.get(request);
    if (record === undefined) {
      record = { read: new Map(), holds: new Map() };
      records.set(request, record);
    }
    return record;
  };

  /** Runs `work` in a transaction holding the lock of the account's row, one at a time. */
  const inTurn = <T>(account: string, work: () => Promise<T>): Promise<T> =>
    strapi.db.transaction(async () => {
      // The first query, so that whatever `work` reads was committed before its turn. SQLite has no
      // row locks: its one connection holds one transaction at a time.
      await strapi.db
        .queryBuilder(USER)
        .select(["id"])
        .where({ id: account })
        .forUpdate()
        .execute({ mapResults: false });
      return work();
    });

  /**
   * Whether the account's credentials are still those of the row read before. If so, the request
   * holds their generation. That is read first: one from after a write comes with the row after it.
   */
  const stillHolds = async (
    account: string,
    row: { readonly password: unknown; readonly email: unknown },
  ): Promise<boolean> => {
    const generation = await generationOf(strapi, account);
    const current = await strapi.db
      .query(USER)
      .findOne({ where: { id: account }, select: ["id", "email", "password"] });
    if (current === null) return false;
    // Null for a provider's account, which has no password.
    if ((current.password ?? null) !== (row.password ?? null)) return false;
    if (lower(current.email) !== lower(row.email)) return false;
    recordOf()?.holds.set(account, generation);
    return true;
  };

  const renewAfterWrite = async (account: string, password: boolean): Promise<void> => {
    try {
      const generation = await inTurn(account, async () => {
        if (password) await renewPasswordStamp(strapi, account);
        return renewGeneration(strapi, account);
      });
      recordOf()?.holds.set(account, generation);
    } catch (error) {
      // Thrown on, so the update fails as it would have.
      const name = error instanceof Error ? error.name : typeof error;
      strapi.log.error(
        `The credentials of account ${account} were written, but could not be marked as changed ` +
          `after it (${name}): a sign-in checked during the write may keep its token` +
          `${password ? ", and its changes of address cannot be confirmed," : ""} until its ` +
          "password is written again",
      );
      throw error;
    }
  };

  strapi.db.lifecycles.subscribe({
    models: [USER],
    afterFindOne(event) {
      const account = idOf(event.result);
      const { password, email } = (event.result ?? {}) as Row;
      if (account === undefined || typeof password !== "string") return;
      recordOf()?.read.set(account, { password, email: String(email) });
    },
    // Before the write: should this fail, the credentials do not change either.
    async beforeUpdate(event) {
      const account = await credentialsChangedBy(strapi, event);
      if (account === undefined) return;
      const holds = recordOf()?.holds;
      await inTurn(account, async () => {
        if (holds?.has(account) && holds.get(account) !== (await generationOf(strapi, account))) {
          throw overtaken();
        }
        if (passwordWrittenBy(event)) await unsettlePasswordStamp(strapi, account);
        // Held by this request at once: no other change passes the check above from here on.
        const generation = await renewGeneration(strapi, account);
        holds?.set(account, generation);
      });
      event.state.changedCredentialsOf = account;
    },
    async afterUpdate(event) {
      const account = event.state.changedCredentialsOf;
      if (typeof account !== "string") return;
      try {
        await renewAfterWrite(account, passwordWrittenBy(event));
      } finally {
        // users-permissions ends them on a change of password, but not on one the admin panel
        // makes, nor on a change of address; it opens the change's own session after this.
        if (isRefreshMode(strapi)) {
          await strapi.sessionManager?.(ORIGIN).invalidateRefreshToken(account);
        }
      }
    },
    async afterDelete(event) {
      const account = idOf(event.result);
      if (account === undefined) return;
      await forgetGeneration(strapi, account);
      await forgetPasswordStamp(strapi, account);
    },
  });

  const services = strapi.get("services");

  services.extend<CredentialUserService>(USER, (user) => ({
    ...user,
    async validatePassword(password, hash) {
      if (!(await user.validatePassword(password, hash))) return false;
      // The account whose hash this is, as this request read it.
      const read = [...(recordOf()?.read ?? [])].find(([, row]) => row.password === hash);
      return read === undefined || stillHolds(...read);
    },
    // A password change and a reset write here: whole in one turn, so that of two made with the
    // same password, the second finds the first one done.
    edit: (id, data) => inTurn(String(id), () => user.edit(id, data)),
  }));

  services.extend<CredentialProvidersService>(PROVIDERS, (providers) => ({
    ...providers,
    async connect(provider, query) {
      const user = await providers.connect(provider, query);
      const account = idOf(user);
      if (account !== undefined && !(await stillHolds(account, user as never))) throw overtaken();
      return user;
    },
  }));

  services.extend<CredentialJwtService>(JWT, (jwt) => ({
    ...jwt,
    // Synchronous, as users-permissions' controllers do not wait for a legacy-support token.
    issue(payload, options) {
      const account = idOf(payload);
      const generation = account === undefined ? undefined : recordOf()?.holds.get(account);
      if (generation === undefined || isRefreshMode(strapi)) return jwt.issue(payload, options);
      const toJSON = (payload as { toJSON?: unknown }).toJSON;
      const plain = typeof toJSON === "function" ? (toJSON.call(payload) as Row) : payload;
      return jwt.issue({ ...plain, generation }, options);
    },
    async getToken(context) {
      const payload = await jwt.getToken(context);
      // No token, or one users-permissions refused: answered as it answers, reading nothing.
      if (payload === null) return null;
      const account = idOf(payload);
      if (account === undefined) return payload;
      if (isRefreshMode(strapi)) {
        const { sessionId } = claimsOf(bearerOf(context));
        const sessions = strapi.sessionManager?.(ORIGIN);
        if (typeof sessionId !== "string" || !(await sessions?.isSessionActive(sessionId))) {
          throw new Error(INVALID);
        }
      } else if (payload.generation !== (await generationOf(strapi, account))) {
        throw new Error(INVALID);
      }
      return payload;
    },
  }));

  const manager = strapi.sessionManager;
  if (manager === undefined) return;

  /** An origin's sessions, those of one account opened, rotated and ended one at a time. */
  const takingTurns = (sessions: CredentialSessions): CredentialSessions =>
    Object.assign(Object.create(sessions) as CredentialSessions, {
      generateRefreshToken: (userId, deviceId, options) =>
        inTurn(userId, async () => {
          // Without a record of the account (a registration's), its credentials never changed.
          const held = recordOf()?.holds.get(userId);
          return held === (await generationOf(strapi, userId))
            ? sessions.generateRefreshToken(userId, deviceId, options)
            : NO_SESSION;
        }),
      rotateRefreshToken: (refreshToken) => {
        // Read unchecked, for its lock alone: Strapi checks the token before it reads its session.
        const { userId } = claimsOf(refreshToken);
        const rotate = () => sessions.rotateRefreshToken(refreshToken);
        return typeof userId === "string" ? inTurn(userId, rotate) : rotate();
      },
      invalidateRefreshToken: (userId, deviceId) =>
        inTurn(userId, () => sessions.invalidateRefreshToken(userId, deviceId)),
    } satisfies Partial<CredentialSessions>);

  // Over the getter Strapi's class has; every other property is the manager's own.
  Object.defineProperty(strapi, "sessionManager", {
    configurable: true,
    enumerable: true,
    value: new Proxy(manager, {
      apply: (target, _this, [origin]: [string]) =>
        origin === ORIGIN ? takingTurns(target(origin)) : target(origin),
    }),
  });
};

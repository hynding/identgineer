import { AsyncLocalStorage } from "node:async_hooks";
import type {
  CredentialEvent,
  CredentialJwtService,
  CredentialProvidersService,
  CredentialStrapiLike,
  CredentialSubscriber,
  CredentialUserService,
} from "../protected/src/credential-change/credential-change";
import type { Interleaving } from "./interleaving";

// The accounts of a Strapi 5.48 in memory: its query engine's lifecycles, transactions and row
// locks, its core store and sessions, and users-permissions' sign-in, password change, reset and
// refresh, each query a step of the interleaving. A transaction's writes are seen by others once
// it commits, a write or a locking read waits for the row's lock, and a delete finds the committed
// rows alone (read committed, as PostgreSQL and a locking read of MySQL have it).

type Row = Record<string, unknown>;
export type Mode = "legacy-support" | "refresh";

export const USER = "plugin::users-permissions.user";
const JWT = "plugin::users-permissions.jwt";
const PROVIDERS = "plugin::users-permissions.providers";

interface Transaction {
  /** Rows written and not committed yet, by key; null for a deleted one. */
  readonly writes: Map<string, Row | null>;
  readonly locks: Set<string>;
}

// One of each for every Strapi: each AsyncLocalStorage a process has used slows every promise.
const transactions = new AsyncLocalStorage<Transaction>();
// Strapi runs every request in an async context whose store is the request's Koa context.
const requests = new AsyncLocalStorage<object>();

const base64url = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

export const claimsOf = (token: string): Row =>
  JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as Row;

/** A token as Strapi signs one: its payload readable, its signature checked when it is verified. */
export const tokenOf = (payload: Row, signature = "signed"): string =>
  `${base64url({ alg: "HS256", typ: "JWT" })}.${base64url(payload)}.${signature}`;

const verified = (token: string): Row => {
  if (token.split(".")[2] !== "signed") throw new Error("Invalid token.");
  return claimsOf(token);
};

export const strapiAccounts = (
  mode: Mode = "legacy-support",
  interleaving?: Interleaving,
  onStep?: () => void,
) => {
  const committed = new Map<string, Row>();
  const owners = new Map<string, Transaction>();
  let waiting: (() => void)[] = [];
  let subscriber: CredentialSubscriber | undefined;
  let nextSession = 1;
  let nextHash = 1;
  let queries: string[] = [];
  const errors: string[] = [];
  // Set, the next write of a key it matches fails, as a database that drops out does.
  let failing: ((key: string, value: Row | null) => boolean) | undefined;

  const step = async (query: string): Promise<void> => {
    queries.push(query);
    await interleaving?.step();
    onStep?.();
  };

  const lock = async (key: string, holder: Transaction | undefined): Promise<void> => {
    while (owners.has(key) && owners.get(key) !== holder) {
      await new Promise<void>((resume) => waiting.push(resume));
      await interleaving?.step();
    }
    if (holder === undefined) return;
    owners.set(key, holder);
    holder.locks.add(key);
  };

  const release = (transaction: Transaction): void => {
    for (const key of transaction.locks) owners.delete(key);
    const resumed = waiting;
    waiting = [];
    for (const resume of resumed) resume();
  };

  const read = (key: string): Row | null => {
    const own = transactions.getStore()?.writes.get(key);
    const row = own === undefined ? (committed.get(key) ?? null) : own;
    return row === null ? null : { ...row };
  };

  const rowsOf = (prefix: string): Row[] => {
    const own = transactions.getStore()?.writes;
    const keys = new Set([...committed.keys(), ...(own?.keys() ?? [])]);
    return [...keys]
      .filter((key) => key.startsWith(prefix))
      .map(read)
      .filter((row) => row !== null);
  };

  const put = (key: string, row: Row | null): void => {
    if (failing?.(key, row) === true) {
      failing = undefined;
      throw new TypeError("SQLITE_BUSY: update strapi_core_store_settings");
    }
    const transaction = transactions.getStore();
    if (transaction !== undefined) transaction.writes.set(key, row);
    else if (row === null) committed.delete(key);
    else committed.set(key, row);
  };

  const transaction = async <T>(work: () => Promise<T>): Promise<T> => {
    if (transactions.getStore() !== undefined) return work();
    const own: Transaction = { writes: new Map(), locks: new Set() };
    return transactions.run(own, async () => {
      try {
        const result = await work();
        await step("commit");
        for (const [key, row] of own.writes) {
          if (row === null) committed.delete(key);
          else committed.set(key, row);
        }
        return result;
      } finally {
        release(own);
      }
    });
  };

  const userKey = (id: unknown): string => `user:${String(id)}`;

  const select = (row: Row, fields?: string[]): Row =>
    fields === undefined
      ? row
      : Object.fromEntries(fields.map((field) => [field, row[field] ?? null]));

  const findUser = async (where: Row, fields?: string[]): Promise<Row | null> => {
    await step("read user");
    const found = rowsOf("user:").find((row) =>
      Object.entries(where).every(([field, value]) => String(row[field]) === String(value)),
    );
    const result = found === undefined ? null : select(found, fields);
    subscriber?.afterFindOne?.({ params: { where }, state: {}, result });
    return result;
  };

  /** An update as Strapi's query engine runs it: the lifecycles around the write. */
  const updateUser = async (id: number, data: Row): Promise<Row | null> => {
    const params: CredentialEvent["params"] = { where: { id }, data: { ...data } };
    const state: Row = {};
    await subscriber?.beforeUpdate?.({ params, state });
    await step("write user");
    await lock(userKey(id), transactions.getStore());
    const row = read(userKey(id));
    if (row !== null) put(userKey(id), { ...row, ...params.data });
    const result = read(userKey(id));
    await subscriber?.afterUpdate?.({ params, state, result });
    return result;
  };

  /** A delete as Strapi's query engine runs it: the row gone, then its lifecycle. */
  const removeUser = async (id: number): Promise<void> => {
    const result = read(userKey(id));
    put(userKey(id), null);
    await subscriber?.afterDelete?.({ params: { where: { id } }, state: {}, result });
  };

  /** A salted hash: the same password hashed again is another. */
  const hashOf = (password: string): string => `hashed:${password}:${String(nextHash++)}`;

  const store = ({ type, name }: { type: string; name: string }) => {
    const keyOf = (key: string): string => `store:${type}_${name}_${key}`;
    return {
      async get({ key }: { key: string }): Promise<unknown> {
        await step(`get ${name}`);
        return read(keyOf(key))?.value ?? null;
      },
      async set({ key, value }: { key: string; value: unknown }): Promise<void> {
        await step(`set ${name}`);
        await lock(keyOf(key), transactions.getStore());
        put(keyOf(key), { value });
      },
      async delete({ key }: { key: string }): Promise<void> {
        await step(`delete ${name}`);
        put(keyOf(key), null);
      },
    };
  };

  const createSession = async (userId: string): Promise<string> => {
    const sessionId = `session-${String(nextSession++)}`;
    await step("create session");
    put(`session:${sessionId}`, { sessionId, userId, status: "active" });
    return sessionId;
  };

  const findSession = async (sessionId: unknown): Promise<Row | null> => {
    await step("read session");
    return read(`session:${String(sessionId)}`);
  };

  const refreshTokenOf = (userId: unknown, sessionId: unknown): string =>
    tokenOf({ userId, sessionId, type: "refresh" });

  /** Strapi's session manager, for users-permissions (core's services/session-manager.js). */
  const sessions = {
    async generateRefreshToken(userId: string) {
      const sessionId = await createSession(userId);
      return { token: refreshTokenOf(userId, sessionId), sessionId };
    },
    async generateAccessToken(refreshToken: string) {
      if (refreshToken === "") return { error: "invalid_refresh_token" };
      const { userId, sessionId } = verified(refreshToken);
      const session = await findSession(sessionId);
      if (session?.status !== "active") return { error: "invalid_refresh_token" };
      return { token: tokenOf({ userId, sessionId, type: "access" }) };
    },
    async rotateRefreshToken(refreshToken: string) {
      const { sessionId } = verified(refreshToken);
      const current = await findSession(sessionId);
      if (current === null) return { error: "invalid_refresh_token" };
      const child = await createSession(String(current.userId));
      await step("rotate session");
      const key = `session:${String(sessionId)}`;
      await lock(key, transactions.getStore());
      if (read(key) !== null) put(key, { ...current, status: "rotated", childId: child });
      return { token: refreshTokenOf(current.userId, child), sessionId: child };
    },
    async invalidateRefreshToken(userId: string) {
      await step("delete sessions");
      for (const session of rowsOf("session:")) {
        if (session.userId !== userId) continue;
        const key = `session:${String(session.sessionId)}`;
        await lock(key, transactions.getStore());
        put(key, null);
      }
    },
    async isSessionActive(sessionId: string) {
      return (await findSession(sessionId)) !== null;
    },
  };

  const adminSessions = { ...sessions };

  const services = new Map<string, unknown>([
    [
      JWT,
      {
        getToken(context) {
          const token = context.request?.header?.authorization?.replace(/^Bearer /, "");
          return token === undefined ? null : this.verify(token);
        },
        async verify(token) {
          const claims = verified(token);
          if (mode === "legacy-support") return claims;
          // In refresh mode users-permissions answers the account's id alone.
          const user = await findUser({ id: claims.userId });
          if (claims.type !== "access" || user === null) throw new Error("Invalid token.");
          return { id: user.id };
        },
        // As jsonwebtoken signs: an issue time the payload holds is kept.
        issue: (payload) => tokenOf({ iat: Math.floor(Date.now() / 1000), ...payload }),
      } satisfies CredentialJwtService,
    ],
    [
      USER,
      {
        async validatePassword(password: string, hash: string) {
          await step("check password");
          return hash.startsWith(`hashed:${password}:`);
        },
        async edit(id, { password, ...data } = {}) {
          return updateUser(Number(id), { ...data, password: hashOf(String(password)) });
        },
      } satisfies CredentialUserService,
    ],
    [
      PROVIDERS,
      {
        /** A provider's sign-in: the account of the address the provider tells. */
        async connect(_provider, query) {
          const user = await findUser({ email: (query as { email: string }).email });
          if (user === null) throw new Error("Register action is actually not available.");
          return user;
        },
      } satisfies CredentialProvidersService,
    ],
  ]);

  const strapi = {
    config: {
      get: (key: string, fallback: string) =>
        key === "plugin::users-permissions.jwtManagement" ? mode : fallback,
    },
    sessionManager: Object.assign(
      (origin: string) => (origin === "users-permissions" ? sessions : adminSessions),
      { hasOrigin: () => true },
    ),
    requestContext: { get: () => requests.getStore() },
    log: { error: (message: string) => void errors.push(message) },
    db: {
      lifecycles: {
        subscribe(given: CredentialSubscriber) {
          // The extension also subscribes to properties' writes (property-name-strapi.test.ts).
          if (given.models.includes(USER)) subscriber = given;
        },
      },
      transaction,
      query: () => ({
        findOne: ({ where, select: fields }: { where: Row; select?: string[] }) =>
          findUser(where, fields),
      }),
      /** The query builder's locking read of one account. */
      queryBuilder: () => {
        let id: unknown;
        const builder = {
          select: () => builder,
          where: (where: Row) => {
            id = where.id;
            return builder;
          },
          forUpdate: () => builder,
          async execute() {
            await step("lock user");
            await lock(userKey(id), transactions.getStore());
            return [];
          },
        };
        return builder;
      },
    },
    store,
    get: () => ({
      extend(uid: string, extend: (service: unknown) => unknown) {
        services.set(uid, extend(services.get(uid)));
      },
    }),
  };

  const jwt = () => services.get(JWT) as CredentialJwtService;
  const users = () => services.get(USER) as CredentialUserService;
  const providers = () => services.get(PROVIDERS) as CredentialProvidersService;
  const passwordMatches = (password: string, hash: unknown): Promise<boolean> =>
    users().validatePassword(password, String(hash));

  interface Tokens {
    readonly jwt: string;
    readonly refreshToken?: string;
  }

  /** The tokens users-permissions' controllers answer an account with (controllers/auth.js). */
  const answer = async (id: unknown): Promise<Tokens> => {
    if (mode === "legacy-support") {
      return { jwt: String(jwt().issue({ id })) };
    }
    const manager = strapi.sessionManager("users-permissions");
    const refresh = await manager.generateRefreshToken(String(id));
    const access = await manager.generateAccessToken(refresh.token);
    if (access.token === undefined) throw new Error("Invalid credentials");
    return { jwt: access.token, refreshToken: refresh.token };
  };

  const asRequest = <T>(work: () => Promise<T>): Promise<T> => requests.run({}, work);

  /** What a request answers, or undefined for one refused. */
  const answered = async <T>(work: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await asRequest(work);
    } catch (error) {
      if (error instanceof Error && !(error instanceof TypeError)) return undefined;
      throw error;
    }
  };

  const signIn = (email: string, password: string): Promise<Tokens | undefined> =>
    answered(async () => {
      const user = await findUser({ email });
      if (user === null || !(await passwordMatches(password, user.password))) {
        throw new Error("Invalid identifier or password");
      }
      return answer(user.id);
    });

  const connect = (email: string): Promise<Tokens | undefined> =>
    answered(async () => {
      const user = await providers().connect("google", { email });
      return answer(user.id);
    });

  /** A password written straight through the query engine, past users-permissions' services. */
  const writePassword = (id: number, password: string): Promise<Row | null> =>
    updateUser(id, { password: hashOf(password) });

  const edit = (id: number, data: Row): Promise<unknown> => users().edit(id, data);

  const changePassword = (
    id: number,
    currentPassword: string,
    password: string,
  ): Promise<Tokens | undefined> =>
    answered(async () => {
      const user = await findUser({ id });
      if (user === null || !(await passwordMatches(currentPassword, user.password))) {
        throw new Error("The provided current password is invalid");
      }
      await edit(id, { password });
      if (mode === "refresh") {
        await strapi.sessionManager("users-permissions").invalidateRefreshToken(String(id));
      }
      return answer(id);
    });

  const refresh = (refreshToken: string): Promise<Tokens | undefined> =>
    answered(async () => {
      const manager = strapi.sessionManager("users-permissions");
      const rotation = await manager.rotateRefreshToken(refreshToken);
      if (rotation.token === undefined) throw new Error("Invalid refresh token");
      const access = await manager.generateAccessToken(rotation.token);
      if (access.token === undefined) throw new Error("Invalid refresh token");
      return { jwt: access.token, refreshToken: rotation.token };
    });

  const ask = (token?: string): Promise<Row | null> =>
    Promise.resolve(
      jwt().getToken({
        request: { header: token === undefined ? {} : { authorization: `Bearer ${token}` } },
      }),
    );

  /** Whether a request with these tokens is still answered, by the access token or a refresh. */
  const works = async (tokens: Tokens): Promise<boolean> => {
    const accepted = await ask(tokens.jwt).then(
      () => true,
      () => false,
    );
    if (accepted || tokens.refreshToken === undefined) return accepted;
    return (await refresh(tokens.refreshToken)) !== undefined;
  };

  const account = (id: number, email = `user${String(id)}@example.com`): void => {
    committed.set(userKey(id), { id, email, password: "hashed:old:0" });
  };

  return {
    strapi: strapi as unknown as CredentialStrapiLike,
    subscriber: () => subscriber,
    errors,
    /** What was asked of the database since the last call. */
    queries: (): string[] => {
      const asked = queries;
      queries = [];
      return asked;
    },
    failNextWrite: (matches: NonNullable<typeof failing>) => {
      failing = matches;
    },
    transaction,
    account,
    user: (id: number) => committed.get(userKey(id)),
    stored: (name: string, id: number) =>
      committed.get(`store:plugin_${name}_${String(id)}`)?.value,
    /** Core store rows set as another version, or by hand. */
    store: (name: string, id: number, value: unknown) =>
      committed.set(`store:plugin_${name}_${String(id)}`, { value }),
    sessions: () => rowsOf("session:"),
    updateUser,
    removeUser,
    asRequest,
    issue: (payload: Row) => String(jwt().issue(payload)),
    signIn,
    connect,
    writePassword,
    edit,
    changePassword,
    refresh,
    ask,
    works,
  };
};

export type StrapiAccounts = ReturnType<typeof strapiAccounts>;

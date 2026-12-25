import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

import { askedMail, changedMail, linkMail, takenMail, type Mail } from "./mail";

// An account's change of address on Strapi, behind the RequestEmailChange, ResendEmailChange and
// ConfirmEmailChange controllers: the same rules and answers as strapi-php's
// App\Accounts\EmailChanges, which describes them. The code leaves a request only in the link
// mailed to an address no account holds; the row keeps its SHA-256.
//
// camis gives an account a random stamp with every change of its password or address, whoever makes
// it (src/accounts/sessions.ts of the generated project), and a change keeps a digest of the
// account's id and of the stamp it was asked for under. The id, as an account whose credentials have
// never changed has no stamp: without it such a change moved to another account would be as good
// there. The address is written through users-permissions' user service, which camis wraps to end
// every session of the account and take back a reset code mailed to the old address.

export const LIFETIME_MINUTES = 30;
export const PER_HOUR = 5;
export const MAX_ADDRESS_CHARACTERS = 254;
export const WRONG_PASSWORD = "The provided current password is invalid";
export const REFUSED_LINK = "This link is not valid, or has expired";

const CHANGE = "api::email-change.email-change";
const USER = "plugin::users-permissions.user";
// camis' table of the stamps, one row an account whose password or address has changed.
const ACCOUNT_STAMP = "camis::account-stamp";
// 32 random bytes in base64url, without padding.
const CODE = /^[A-Za-z0-9_-]{43}$/;
const MAX_CHECKED_PASSWORD_BYTES = 4096;
const HOUR_MS = 3_600_000;

type Row = Record<string, unknown>;

interface Query {
  findOne(params: { where: Row; select?: string[]; populate?: string[] }): Promise<Row | null>;
  count(params: { where: Row }): Promise<number>;
  deleteMany(params: { where: Row }): Promise<{ count: number }>;
}

/** The query builder's locking read of an account's row. */
interface LockingRead {
  select(columns: string[]): LockingRead;
  where(where: Row): LockingRead;
  forUpdate(): LockingRead;
  execute(): Promise<readonly unknown[]>;
}

/** The parts of Strapi 5 an address change uses. Restated, as Strapi is not installed here. */
export interface EmailChangeStrapiLike {
  db: {
    query(uid: string): Query;
    queryBuilder(uid: string): LockingRead;
    transaction<T>(
      work: (scope: { trx: { raw(sql: string): PromiseLike<unknown> } }) => Promise<T>,
    ): Promise<T>;
    readonly dialect: { readonly client: string };
  };
  documents(uid: string): { create(params: { data: Row }): Promise<Row> };
  plugin(name: "users-permissions"): {
    service(name: "user"): {
      validatePassword(password: string, hash: string): Promise<boolean>;
      edit(id: unknown, data: Row): Promise<unknown>;
    };
  };
  plugin(name: "email"): {
    service(name: "email"): {
      send(mail: { to: string; subject: string; text: string }): Promise<unknown>;
    };
  };
  readonly log: { error(message: string): void };
}

export interface EmailChangeContext {
  readonly state: { readonly user?: { readonly id?: unknown } | null };
  readonly request: { readonly body?: unknown };
  status: number;
  body: unknown;
  set(field: string, value: string): void;
}

export interface EmailChangeOptions {
  readonly strapi: EmailChangeStrapiLike;
  /** IDG_EMAIL_CHANGE_URL: the site's page a link opens. */
  readonly linkUrl: string | undefined;
  readonly now?: () => number;
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const sameSecret = (left: string, right: string): boolean => {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
};

const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : typeof error;

export const MAX_LOCAL_PART_CHARACTERS = 64;

/** The refusal of a value that is not a plain ASCII address, naming the form to write one in. */
export const ASCII_ADDRESS =
  "email must be a valid email in ASCII, an international domain in its xn-- form";

// ASCII alone, as registration on strapi-php takes it: a mailer sends such an address as it is,
// where it folds a look-alike (fullwidth or mathematical letters, a Kelvin sign) to another address
// under UTS-46, so an address in use is compared exactly as it is mailed.
const PRINTABLE_ASCII = /^[\x21-\x7e]*$/;
// RFC 5322's atext: a dot-atom local part with no quotes, brackets, commas, controls or whitespace,
// so no mailer reads it as anything else.
const ATOM = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+";
const LOCAL_PART = new RegExp(String.raw`^${ATOM}(?:\.${ATOM})*$`);
// Letters and digits with inner hyphens, at most 63 characters (an xn-- label among them): no
// address literal.
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DIGITS = /^[0-9]+$/;

const isPlainAddress = (address: string): boolean => {
  if (address.length > MAX_ADDRESS_CHARACTERS) return false;
  const at = address.indexOf("@");
  if (at === -1 || at !== address.lastIndexOf("@")) return false;
  const local = address.slice(0, at);
  const labels = address.slice(at + 1).split(".");
  const last = labels[labels.length - 1] ?? "";
  return (
    local.length <= MAX_LOCAL_PART_CHARACTERS &&
    LOCAL_PART.test(local) &&
    labels.length >= 2 &&
    labels.every((label) => LABEL.test(label)) &&
    !DIGITS.test(last)
  );
};

/**
 * The address as kept and compared, in lower case, or undefined when the value is not a plain
 * ASCII addr-spec (cms/tests/fixtures/email-address-vectors.json, which strapi-php shares).
 */
export const normalAddress = (value: unknown): string | undefined => {
  // Checked before lower-casing, which maps some letters outside ASCII (a Kelvin sign) into it.
  if (typeof value !== "string" || !PRINTABLE_ASCII.test(value)) return undefined;
  const address = value.toLowerCase();
  return isPlainAddress(address) ? address : undefined;
};

// The hosts a plain http link may name: this machine, for local development alone. Anywhere else a
// code in a plain http link could be read on its way.
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * The confirming page's address, or undefined when it is not one to link to: https, or http to a
 * loopback host, with no query, fragment or credentials.
 */
export const linkBase = (url: string | undefined): string | undefined => {
  if (url === undefined) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const plain =
    (parsed.protocol === "https:" ||
      (parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname))) &&
    parsed.hostname !== "" &&
    parsed.username === "" &&
    parsed.password === "" &&
    !url.includes("?") &&
    !url.includes("#");
  return plain ? url : undefined;
};

const lower = (text: string): string => text.toLowerCase();

/** The signed-in user's id; an API token or a guest has none. */
const userIdOf = (context: EmailChangeContext): number | undefined => {
  const id = context.state.user?.id;
  return typeof id === "number" && Number.isSafeInteger(id) ? id : undefined;
};

interface Answer {
  readonly status: number;
  readonly body: unknown;
  readonly headers?: Record<string, string>;
}

const refusal = (
  status: number,
  name: string,
  message: string,
  details: Row = {},
  headers: Record<string, string> = {},
): Answer => ({ status, body: { data: null, error: { status, name, message, details } }, headers });

const fieldRefusal = (message: string): Answer =>
  refusal(400, "ValidationError", message, {
    errors: [{ path: ["email"], message, name: "ValidationError" }],
  });

const FORBIDDEN = refusal(403, "ForbiddenError", "Forbidden");
const REFUSED = refusal(400, "ValidationError", REFUSED_LINK);

export const createEmailChanges = ({ strapi, linkUrl, now = Date.now }: EmailChangeOptions) => {
  // Each account's attempts in the last hour, in this process's memory (cms/protected/README.md).
  const attempts = new Map<string, number[]>();

  const unavailable = (why: string): Answer => {
    // The reason alone: never the address, the code or a query's bindings.
    strapi.log.error(`EmailChanges: ${why}; answered 503`);
    return refusal(503, "ServiceUnavailableError", "Service Unavailable");
  };

  const countAttempt = (userId: string): Answer | undefined => {
    const at = now();
    const recent = (attempts.get(userId) ?? []).filter((time) => time > at - HOUR_MS);
    recent.push(at);
    attempts.set(userId, recent);
    if (recent.length <= PER_HOUR) return undefined;
    const [oldest = at] = recent;
    const retryAfter = Math.max(1, Math.ceil((oldest + HOUR_MS - at) / 1000));
    return refusal(
      429,
      "RateLimitError",
      "Too many requests, please try again later.",
      {},
      {
        "Retry-After": String(retryAfter),
      },
    );
  };

  const userRow = (id: unknown): Promise<Row | null> =>
    strapi.db.query(USER).findOne({ where: { id } });

  // The account and a digest of its stamp, which is read first, so the stamp from after a change
  // never comes with the row from before it.
  const userAndStampOf = async (id: unknown): Promise<[Row, string] | null> => {
    const row = await strapi.db.query(ACCOUNT_STAMP).findOne({ where: { account: id } });
    const user = await userRow(id);
    return user === null
      ? null
      : [user, sha256(`${String(id)}:${row === null ? "" : String(row.stamp)}`)];
  };

  const passwordMatches = async (user: Row, password: unknown): Promise<boolean> =>
    typeof password === "string" &&
    password !== "" &&
    Buffer.byteLength(password) <= MAX_CHECKED_PASSWORD_BYTES &&
    typeof user.password === "string" &&
    (await strapi
      .plugin("users-permissions")
      .service("user")
      .validatePassword(password, user.password));

  // An address another account has as its address or username: either signs in as it. Counted, not
  // looked up: a look-up stops at the first match, and tells by its time whether there is one.
  const heldByAnother = async (email: string, userId: unknown): Promise<boolean> =>
    (await strapi.db.query(USER).count({
      where: {
        $or: [{ email: { $eqi: email } }, { username: { $eqi: email } }],
        id: { $ne: userId },
      },
    })) > 0;

  // Work in a transaction that holds the account's row until it ends, as whatever changes or deletes
  // the account takes it, or undefined with no such account. The row comes before anything else:
  // MySQL reads the rest as it was at the transaction's first read, and a transaction that held a
  // change first would deadlock with the account's deletion. SQLite has no row locks: it runs one
  // transaction at a time.
  const holding = <T>(id: unknown, work: () => Promise<T>): Promise<T | undefined> =>
    strapi.db.transaction(async ({ trx }) => {
      // At a default of repeatable read PostgreSQL would refuse one that waited for another change
      // of the account, so it runs at the level camis' own transactions do.
      if (strapi.db.dialect.client === "postgres")
        await trx.raw("SET TRANSACTION ISOLATION LEVEL READ COMMITTED");
      const rows = await strapi.db
        .queryBuilder(USER)
        .select(["id"])
        .where({ id })
        .forUpdate()
        .execute();
      return rows.length === 0 ? undefined : work();
    });

  const stillValid = (change: Row, stamp: string): boolean =>
    Date.parse(String(change.expiresAt)) > now() && sameSecret(String(change.passwordStamp), stamp);

  const send = async ({ to, subject, text }: Mail): Promise<void> => {
    await strapi.plugin("email").service("email").send({ to, subject, text });
  };

  const issue = async (
    user: Row,
    stamp: string,
    email: string,
    link: string,
    notifyOldAddress: boolean,
  ): Promise<Answer> => {
    const code = randomBytes(32).toString("base64url");
    const expiresAt = new Date(now() + LIFETIME_MINUTES * 60_000).toISOString();
    let change: Row | undefined;
    let taken: boolean;
    try {
      taken = await heldByAnother(email, user.id);
      change = await holding(user.id, async () => {
        // One change at a time: a newer one replaces the account's older one and its code.
        await strapi.db.query(CHANGE).deleteMany({ where: { owner: user.id } });
        return asking.run(true, () =>
          strapi.documents(CHANGE).create({
            data: {
              owner: user.id,
              newEmail: email,
              tokenHash: sha256(code),
              passwordStamp: stamp,
              expiresAt,
            },
          }),
        );
      });
    } catch (error) {
      return unavailable(`the database failed (${errorName(error)})`);
    }
    // The account was deleted meanwhile.
    if (change === undefined) return FORBIDDEN;
    try {
      await send(
        taken ? takenMail(email) : linkMail(email, `${link}?code=${code}`, LIFETIME_MINUTES),
      );
      if (notifyOldAddress) await send(askedMail(String(user.email), email, LIFETIME_MINUTES));
    } catch (error) {
      await strapi.db.query(CHANGE).deleteMany({ where: { id: change.id } });
      return unavailable(`the mail could not be sent (${errorName(error)})`);
    }
    return { status: 200, body: { data: { email, expiresAt } } };
  };

  const request = async (context: EmailChangeContext): Promise<Answer> => {
    const userId = userIdOf(context);
    if (userId === undefined) return FORBIDDEN;
    const body = (context.request.body ?? {}) as Row;
    // Refused before anything is kept, counted or sent.
    const address = normalAddress(body.email);
    if (address === undefined) return fieldRefusal(ASCII_ADDRESS);
    // Counted from here: every request that checks the password or sends mail.
    const limited = countAttempt(String(userId));
    if (limited !== undefined) return limited;
    let found: [Row, string] | null;
    try {
      found = await userAndStampOf(userId);
    } catch (error) {
      return unavailable(`the database failed (${errorName(error)})`);
    }
    if (found === null || !(await passwordMatches(found[0], body.password))) {
      return refusal(400, "ValidationError", WRONG_PASSWORD);
    }
    const [user, stamp] = found;
    const current = String(user.email);
    if (address === (normalAddress(current) ?? lower(current))) {
      return fieldRefusal("email is the account's address already");
    }
    const link = linkBase(linkUrl);
    if (link === undefined) {
      return unavailable(
        "IDG_EMAIL_CHANGE_URL is not an https address (or http on this machine) without a query or fragment",
      );
    }
    return issue(user, stamp, address, link, true);
  };

  const resend = async (context: EmailChangeContext): Promise<Answer> => {
    const userId = userIdOf(context);
    if (userId === undefined) return FORBIDDEN;
    const limited = countAttempt(String(userId));
    if (limited !== undefined) return limited;
    const link = linkBase(linkUrl);
    if (link === undefined) {
      return unavailable(
        "IDG_EMAIL_CHANGE_URL is not an https address (or http on this machine) without a query or fragment",
      );
    }
    let found: [Row, string] | null;
    let change: Row | null;
    try {
      found = await userAndStampOf(userId);
      change = await strapi.db.query(CHANGE).findOne({ where: { owner: userId } });
    } catch (error) {
      return unavailable(`the database failed (${errorName(error)})`);
    }
    if (found === null || change === null || !stillValid(change, found[1])) {
      return refusal(404, "NotFoundError", "No change of address is waiting");
    }
    const [user, stamp] = found;
    return issue(user, stamp, String(change.newEmail), link, false);
  };

  /** The old and new address once changed, or undefined for a refused code; the row is held. */
  const apply = async (hash: string, ownerId: unknown): Promise<[string, string] | undefined> => {
    const changes = strapi.db.query(CHANGE);
    const change = await changes.findOne({ where: { tokenHash: hash } });
    // The lookup is by the hash, which no caller chooses; this compares it as a secret anyway.
    if (change === null || !sameSecret(String(change.tokenHash), hash)) return undefined;
    const found = await userAndStampOf(ownerId);
    const newAddress = String(change.newEmail);
    if (
      found === null ||
      !stillValid(change, found[1]) ||
      (await heldByAnother(newAddress, found[0].id))
    ) {
      await changes.deleteMany({ where: { id: change.id } });
      return undefined;
    }
    const [user] = found;
    // Single use: of two requests with one code, one deletes the change and the other finds none.
    if ((await changes.deleteMany({ where: { id: change.id, tokenHash: hash } })).count !== 1) {
      return undefined;
    }
    const oldAddress = String(user.email);
    const data: Row = { email: newAddress, confirmed: true };
    // A username that is the old address would still sign in as it.
    if (lower(String(user.username)) === lower(oldAddress)) data.username = newAddress;
    await strapi.plugin("users-permissions").service("user").edit(user.id, data);
    return [oldAddress, newAddress];
  };

  // Strapi keeps no unique index on users' addresses, so the confirmations of one address are made
  // one at a time, each checking whether another account holds it after the one before has written.
  // In this process only (cms/protected/README.md).
  const confirming = new Map<string, Promise<unknown>>();
  const oneAtATime = async <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const before = confirming.get(key) ?? Promise.resolve();
    const turn = before.catch(() => undefined).then(work);
    confirming.set(key, turn);
    try {
      return await turn;
    } finally {
      if (confirming.get(key) === turn) confirming.delete(key);
    }
  };

  const confirm = async (context: EmailChangeContext): Promise<Answer> => {
    const code = ((context.request.body ?? {}) as Row).token;
    if (typeof code !== "string" || !CODE.test(code)) return REFUSED;
    const hash = sha256(code);
    let done: [string, string] | undefined;
    try {
      const change = await strapi.db
        .query(CHANGE)
        .findOne({ where: { tokenHash: hash }, populate: ["owner"] });
      if (change === null) return REFUSED;
      const ownerId = (change.owner as Row | null | undefined)?.id;
      if (ownerId === undefined) {
        await strapi.db.query(CHANGE).deleteMany({ where: { id: change.id } });
        return REFUSED;
      }
      // Keyed by the address's hash, so the map holds no address.
      done = await oneAtATime(sha256(String(change.newEmail)), () =>
        holding(ownerId, () => apply(hash, ownerId)),
      );
    } catch (error) {
      return unavailable(`the database failed (${errorName(error)})`);
    }
    if (done === undefined) return REFUSED;
    const [oldAddress, newAddress] = done;
    try {
      await send(changedMail(oldAddress, newAddress));
    } catch (error) {
      // A notice about a change already made: logged, and the change stands.
      strapi.log.error(
        `EmailChanges: the notice of a change could not be sent (${errorName(error)})`,
      );
    }
    return { status: 200, body: { data: { email: newAddress } } };
  };

  const answering =
    (handler: (context: EmailChangeContext) => Promise<Answer>) =>
    async (context: EmailChangeContext): Promise<void> => {
      // Every answer, refusals too: none is for a cache.
      context.set("Cache-Control", "no-store");
      const answer = await handler(context);
      for (const [field, value] of Object.entries(answer.headers ?? {})) context.set(field, value);
      context.status = answer.status;
      context.body = answer.body;
    };

  return {
    request: answering(request),
    resend: answering(resend),
    confirm: answering(confirm),
  };
};

/** Set while a request of an account's own makes its change. */
const asking = new AsyncLocalStorage<boolean>();

/** A call of the document service, by which Strapi's Content Manager and its MCP tools write too. */
export interface ChangeWrite {
  readonly uid: string;
  readonly action: string;
}

export interface GuardedChangesStrapiLike {
  documents: {
    use(
      middleware: (write: ChangeWrite, next: () => Promise<unknown>) => Promise<unknown>,
    ): unknown;
  };
  readonly db: {
    readonly lifecycles: {
      subscribe(subscriber: {
        models: string[];
        afterDelete(): Promise<void>;
        afterDeleteMany(): Promise<void>;
      }): unknown;
    };
    query(uid: string): { deleteMany(params: { where: Row }): Promise<unknown> };
  };
}

export const SERVER_ALONE = "A change of address is written by the server alone";
const WRITES = ["create", "update", "clone"];

/**
 * Refuses a change of address that any other writes, or gives another owner: whoever could would
 * move the change of an account of their own to another's. Answered as Strapi's error middleware
 * answers an error with a 4xx status. Reading and cancelling one stay the roles'. An account that is
 * deleted, whoever deletes it, leaves none behind.
 */
export const guardEmailChanges = (strapi: GuardedChangesStrapiLike): void => {
  strapi.documents.use(async ({ uid, action }, next) => {
    if (uid === CHANGE && WRITES.includes(action) && asking.getStore() !== true) {
      throw Object.assign(new Error(SERVER_ALONE), {
        name: "ValidationError",
        status: 400,
        statusCode: 400,
        expose: true,
        details: {},
      });
    }
    return next();
  });
  // In the deletion's transaction, whose account's row it holds.
  const forget = async (): Promise<void> => {
    await strapi.db.query(CHANGE).deleteMany({ where: { owner: { id: { $null: true } } } });
  };
  strapi.db.lifecycles.subscribe({ models: [USER], afterDelete: forget, afterDeleteMany: forget });
};

const instances = new WeakMap<EmailChangeStrapiLike, ReturnType<typeof createEmailChanges>>();

/**
 * The handlers of one Strapi, made once so its three controllers share each account's hourly
 * count; IDG_EMAIL_CHANGE_URL is read then.
 */
export const emailChangesFor = (strapi: EmailChangeStrapiLike) => {
  let changes = instances.get(strapi);
  if (changes === undefined) {
    changes = createEmailChanges({ strapi, linkUrl: process.env.IDG_EMAIL_CHANGE_URL });
    instances.set(strapi, changes);
  }
  return changes;
};

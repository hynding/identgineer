import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import confirmController from "../protected/src/api/email-change/controllers/confirm-email-change";
import requestController from "../protected/src/api/email-change/controllers/request-email-change";
import resendController from "../protected/src/api/email-change/controllers/resend-email-change";
import {
  createEmailChanges,
  normalAddress,
  LIFETIME_MINUTES,
  linkBase,
  PER_HOUR,
  REFUSED_LINK,
  WRONG_PASSWORD,
  type EmailChangeContext,
  type EmailChangeStrapiLike,
} from "../protected/src/email-change/email-changes";
import { askedMail, changedMail, linkMail, takenMail } from "../protected/src/email-change/mail";

// The Strapi handlers of an account's change of address, against an in-memory Strapi: the same
// rules and answers as strapi-php's (protected/tests/Feature/Accounts/EmailChangeTest.php), which
// pnpm contract:live runs; the mails' words are held to strapi-php's below, and the whole flow runs on a
// real Strapi in pnpm contract:strapi (cms/tests/strapi/accounts.ts).

const file = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const VECTORS = file("./fixtures/email-address-vectors.json");
const LINK = "https://site.example/account/email/";
const CHANGE = "api::email-change.email-change";
const USER = "plugin::users-permissions.user";
const ACCOUNT_STAMP = "camis::account-stamp";
const MINUTE = 60_000;
const ASCII_ADDRESS =
  "email must be a valid email in ASCII, an international domain in its xn-- form";

type Row = Record<string, unknown>;

interface Account {
  id: number;
  email: string;
  username: string;
  password: string;
  resetPasswordToken: string | null;
  confirmed: boolean;
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");
const hashOf = (password: string): string => `hashed:${password}`;

/** An in-memory Strapi with the queries the handlers make, what they sent, and how they wrote an account. */
const fakeStrapi = () => {
  let clock = Date.parse("2026-12-19T10:00:00.000Z");
  let nextId = 1;
  const users = new Map<number, Account>();
  const changes: Row[] = [];
  const mails: { to: string; subject: string; text: string }[] = [];
  // The accounts written through the user service, which camis has end their sessions.
  const edited: number[] = [];
  const locked: unknown[] = [];
  // What each transaction asks the database, in order: whatever is asked outside one is not here.
  const transactions: string[][] = [];
  let transaction: string[] | undefined;
  const dialect = { client: "sqlite" };
  const logs: string[] = [];
  // camis' stamps: a row an account whose password or address has changed.
  const stamps = new Map<number, string>();
  let failing: "database" | "mail" | undefined;
  // Run once, as the next look-up of an account by its id is answered, after the row is read.
  let beforeNextLock: (() => void) | undefined;
  let afterNextAccountRead: (() => Promise<void>) | undefined;

  const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([key, condition]) => {
      if (key === "$or") return (condition as Row[]).some((either) => matches(row, either));
      const value = key === "owner" ? ((row.owner as Row | undefined)?.id ?? row.owner) : row[key];
      if (condition !== null && typeof condition === "object") {
        const { $eqi, $ne } = condition as { $eqi?: string; $ne?: unknown };
        if ($eqi !== undefined) return String(value).toLowerCase() === $eqi.toLowerCase();
        return value !== $ne;
      }
      return value === condition;
    });

  const guard = () => {
    if (failing === "database")
      throw new TypeError("SQLITE_BUSY: select * from users where email = 'secret@example.com'");
  };

  // A promise of what work returns, or of what it throws, as an async database or mailer gives.
  const settled = <T>(work: () => T): Promise<T> => {
    try {
      return Promise.resolve(work());
    } catch (error) {
      return Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
  };

  const asked = (what: string) => transaction?.push(what);

  const query = (uid: string) => {
    const rows = (): Row[] => {
      if (uid === USER) return [...users.values()] as unknown as Row[];
      if (uid === ACCOUNT_STAMP) return [...stamps].map(([account, stamp]) => ({ account, stamp }));
      return changes;
    };
    return {
      findOne: async ({ where, populate }: { where: Row; populate?: string[] }) => {
        if (uid === USER && "$or" in where) throw new Error("a look-up that stops at the first");
        const found = await settled(() => {
          guard();
          asked(`read ${uid}`);
          const row = rows().find((r) => matches(r, where));
          if (row === undefined) return null;
          if (uid === CHANGE && populate?.includes("owner")) {
            return { ...row, owner: users.get(row.owner as number) ?? null };
          }
          return { ...row };
        });
        const after = afterNextAccountRead;
        if (uid === USER && "id" in where && after !== undefined) {
          afterNextAccountRead = undefined;
          await after();
        }
        return found;
      },
      // Every account the condition finds, however many: a look-up that stops at the first one tells
      // by its time whether an address is taken.
      count: ({ where }: { where: Row }) =>
        settled(() => {
          guard();
          asked(`count ${uid}`);
          return rows().filter((r) => matches(r, where)).length;
        }),
      deleteMany: ({ where }: { where: Row }) =>
        settled(() => {
          guard();
          asked(`delete ${uid}`);
          const doomed = rows().filter((r) => matches(r, where));
          for (const row of doomed) changes.splice(changes.indexOf(row), 1);
          return { count: doomed.length };
        }),
    };
  };

  /** A write of an account as camis makes one: a new credential renews its stamp and drops codes. */
  const write = (user: Account, data: Partial<Account>): void => {
    Object.assign(user, { resetPasswordToken: null }, data);
    stamps.set(user.id, `stamp-${String(nextId++)}`);
  };

  const plugin = (name: string) => ({
    service: () =>
      name === "users-permissions"
        ? {
            validatePassword: (password: string, hash: string) =>
              settled(() => hashOf(password) === hash),
            edit: (id: number, data: Partial<Account>) =>
              settled(() => {
                guard();
                asked(`write ${USER}`);
                const user = users.get(id);
                if (user === undefined) throw new Error(`no account ${String(id)}`);
                write(user, data);
                edited.push(id);
              }),
          }
        : {
            send: (mail: { to: string; subject: string; text: string }) =>
              settled(() => {
                if (failing === "mail") throw new RangeError("SMTP refused secret@example.com");
                mails.push(mail);
              }),
          },
  });

  const lockingRead = (uid: string) => {
    let id: unknown;
    let locks = false;
    const read = {
      select: () => read,
      where: (where: Row) => {
        id = where.id;
        return read;
      },
      forUpdate: () => {
        locks = true;
        return read;
      },
      execute: () =>
        settled(() => {
          asked(`${locks ? "lock" : "read"} ${uid}`);
          if (locks) locked.push([uid, id]);
          beforeNextLock?.();
          beforeNextLock = undefined;
          return users.has(id as number) ? [{ id }] : [];
        }),
    };
    return read;
  };

  const strapi: EmailChangeStrapiLike = {
    db: {
      dialect,
      query,
      queryBuilder: lockingRead,
      transaction: async (work) => {
        transactions.push((transaction = []));
        try {
          return await work({ trx: { raw: (sql) => settled(() => void locked.push(sql)) } });
        } finally {
          transaction = undefined;
        }
      },
    },
    documents: (uid: string) => ({
      create: ({ data }: { data: Row }) =>
        settled(() => {
          guard();
          asked(`create ${uid}`);
          expect(uid).toBe(CHANGE);
          const row = { id: nextId++, documentId: `doc${String(nextId)}`, ...data };
          changes.push(row);
          return { ...row };
        }),
    }),
    plugin: plugin as unknown as EmailChangeStrapiLike["plugin"],
    log: { error: (message: string) => logs.push(message) },
  };

  const account = (name: string, username = name): Account => {
    const user = {
      id: nextId++,
      email: `${name}@example.com`,
      username,
      password: hashOf("password"),
      resetPasswordToken: null,
      confirmed: true,
    };
    users.set(user.id, user);
    return user;
  };

  const changePassword = (user: Account, password: string): Promise<void> =>
    settled(() => {
      write(user, { password: hashOf(password) });
    });
  const changeAddress = (user: Account, email: string): Promise<void> =>
    settled(() => {
      write(user, { email });
    });

  return {
    strapi,
    users,
    stamps,
    changePassword,
    changeAddress,
    afterNextAccountRead: (work: () => Promise<void>) => {
      afterNextAccountRead = work;
    },
    beforeNextLock: (work: () => void) => {
      beforeNextLock = work;
    },
    changes,
    mails,
    edited,
    locked,
    transactions,
    dialect,
    logs,
    account,
    now: () => clock,
    advance: (ms: number) => {
      clock += ms;
    },
    fail: (what: typeof failing) => {
      failing = what;
    },
    mailsTo: (to: string) => mails.filter((mail) => mail.to === to),
  };
};

type Fake = ReturnType<typeof fakeStrapi>;

const contextOf = (userId: number | undefined, body?: unknown) => {
  const headers: Record<string, string> = {};
  const context: EmailChangeContext & { headers: Record<string, string> } = {
    state: userId === undefined ? {} : { user: { id: userId } },
    request: { body },
    status: 404,
    body: undefined,
    set: (field: string, value: string) => {
      headers[field] = value;
    },
    headers,
  };
  return context;
};

// Called with no argument for the site's page; `setUp(undefined)` sets none.
const setUp = (...page: [linkUrl?: string]) => {
  const linkUrl = page.length === 0 ? LINK : page[0];
  const fake = fakeStrapi();
  const changes = createEmailChanges({ strapi: fake.strapi, linkUrl, now: fake.now });
  const call = async (
    handler: (context: EmailChangeContext) => Promise<void>,
    userId: number | undefined,
    body?: unknown,
  ) => {
    const context = contextOf(userId, body);
    await handler(context);
    expect(context.headers["Cache-Control"]).toBe("no-store");
    return context;
  };
  return {
    fake,
    ask: (userId: number | undefined, email: unknown, password: unknown = "password") =>
      call(changes.request, userId, { email, password }),
    askWith: (userId: number | undefined, body: unknown) => call(changes.request, userId, body),
    resend: (userId: number | undefined) => call(changes.resend, userId),
    confirm: (token: unknown) => call(changes.confirm, undefined, { token }),
    confirmWith: (body: unknown) => call(changes.confirm, undefined, body),
  };
};

const codeSentTo = (fake: Fake, address: string): string => {
  const mails = fake.mailsTo(address);
  const text = mails.at(-1)?.text ?? "";
  const match = /https:\/\/site\.example\/account\/email\/\?code=([A-Za-z0-9_-]+)/.exec(text);
  if (match?.[1] === undefined) throw new Error(`no link sent to ${address}: ${text}`);
  return match[1];
};

const errorOf = (context: { body: unknown }) =>
  (context.body as { error: { status: number; name: string; message: string; details: Row } })
    .error;

const expectRefusedLink = (context: { status: number; body: unknown }) => {
  expect(context.status).toBe(400);
  expect(errorOf(context)).toEqual({
    status: 400,
    name: "ValidationError",
    message: REFUSED_LINK,
    details: {},
  });
};

describe("an account's change of address on Strapi", () => {
  it("waits for the link sent to the new address, keeps its code's hash alone and tells the old address", async () => {
    const { fake, ask } = setUp();
    const alice = fake.account("alice");

    const answer = await ask(alice.id, "Alice.New@Example.com");

    expect(answer.status).toBe(200);
    expect(answer.body).toEqual({
      data: {
        email: "alice.new@example.com",
        expiresAt: new Date(fake.now() + LIFETIME_MINUTES * MINUTE).toISOString(),
      },
    });
    expect(LIFETIME_MINUTES).toBe(30);
    expect(alice.email).toBe("alice@example.com");
    const code = codeSentTo(fake, "alice.new@example.com");
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fake.mailsTo("alice.new@example.com")[0]?.text).toContain("30 minutes");
    expect(fake.mailsTo("alice@example.com")).toEqual([
      askedMail("alice@example.com", "alice.new@example.com", 30),
    ]);
    expect(fake.mails).toHaveLength(2);
    expect(fake.changes).toHaveLength(1);
    expect(fake.changes[0]).toMatchObject({
      owner: alice.id,
      newEmail: "alice.new@example.com",
      tokenHash: sha256(code),
      passwordStamp: sha256(`${String(alice.id)}:`),
    });
    expect(JSON.stringify(fake.changes)).not.toContain(code);
  });

  it("keeps a digest of the account's stamp in the change, and nothing of the password's hash", async () => {
    const { fake, ask } = setUp();
    const alice = fake.account("alice");
    await fake.changePassword(alice, "a new passphrase");
    const stamp = fake.stamps.get(alice.id) ?? "";
    await ask(alice.id, "alice.new@example.com", "a new passphrase");
    expect(fake.changes[0]?.passwordStamp).toBe(sha256(`${String(alice.id)}:${stamp}`));
    expect(JSON.stringify(fake.changes)).not.toContain(alice.password);
    expect(JSON.stringify(fake.changes)).not.toContain(stamp);
  });

  it("changes the address when the link is followed, through the service that ends every session, and tells the old address", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");

    const answer = await confirm(codeSentTo(fake, "alice.new@example.com"));

    expect([answer.status, answer.body]).toEqual([
      200,
      { data: { email: "alice.new@example.com" } },
    ]);
    expect(alice.email).toBe("alice.new@example.com");
    expect(alice.username).toBe("alice");
    expect(fake.changes).toEqual([]);
    // Its row held first, as camis' own changes hold it, by the request and by the link.
    expect(fake.locked).toEqual([
      [USER, alice.id],
      [USER, alice.id],
    ]);
    expect(fake.edited).toEqual([alice.id]);
    expect(fake.mailsTo("alice@example.com").at(-1)).toEqual(
      changedMail("alice@example.com", "alice.new@example.com"),
    );
  });

  it("takes the account's row before anything else its transactions ask", async () => {
    const { fake, ask, resend, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    await resend(alice.id);
    expect((await confirm(codeSentTo(fake, "alice.new@example.com"))).status).toBe(200);
    expect(fake.transactions).toHaveLength(3);
    for (const [first, ...rest] of fake.transactions) {
      expect(first).toBe(`lock ${USER}`);
      expect(rest).toContain(`delete ${CHANGE}`);
    }
  });

  it("reads what is committed once it holds the account's row, whatever PostgreSQL's default is", async () => {
    const { fake, ask, confirm } = setUp();
    fake.dialect.client = "postgres";
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    expect((await confirm(codeSentTo(fake, "alice.new@example.com"))).status).toBe(200);
    const held = ["SET TRANSACTION ISOLATION LEVEL READ COMMITTED", [USER, alice.id]];
    expect(fake.locked).toEqual([...held, ...held]);
  });

  it("moves a username that was the old address with the address", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice", "alice@example.com");
    await ask(alice.id, "alice.new@example.com");
    await confirm(codeSentTo(fake, "alice.new@example.com"));
    expect([alice.email, alice.username]).toEqual([
      "alice.new@example.com",
      "alice.new@example.com",
    ]);
  });

  it("takes a link once", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    const code = codeSentTo(fake, "alice.new@example.com");
    expect((await confirm(code)).status).toBe(200);
    expectRefusedLink(await confirm(code));
  });

  it("takes one of two links to one address followed at once, as Strapi has no unique address", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    const bob = fake.account("bob");
    await ask(alice.id, "shared@example.com");
    const first = codeSentTo(fake, "shared@example.com");
    await ask(bob.id, "shared@example.com");
    const second = codeSentTo(fake, "shared@example.com");

    const answers = await Promise.all([confirm(first), confirm(second)]);

    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 400]);
    expect([alice.email, bob.email].filter((email) => email === "shared@example.com")).toHaveLength(
      1,
    );
  });

  it("refuses a link past its lifetime, and drops the change", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    const code = codeSentTo(fake, "alice.new@example.com");
    fake.advance(LIFETIME_MINUTES * MINUTE + 1000);
    expectRefusedLink(await confirm(code));
    expect(fake.changes).toEqual([]);
    expect(alice.email).toBe("alice@example.com");
  });

  it("refuses a guessed or malformed code as it refuses an expired one", async () => {
    const { fake, ask, confirm, confirmWith } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    const code = codeSentTo(fake, "alice.new@example.com");
    const guessed = code.slice(0, -1) + (code.endsWith("A") ? "B" : "A");
    for (const wrong of [
      guessed,
      "A".repeat(43),
      "x",
      "",
      "A".repeat(600),
      42,
      null,
      { $ne: "x" },
      sha256(code),
    ]) {
      expectRefusedLink(await confirm(wrong));
    }
    expectRefusedLink(await confirmWith({}));
    expectRefusedLink(await confirmWith(undefined));
    expect(alice.email).toBe("alice@example.com");
    expect((await confirm(code)).status).toBe(200);
  });

  it("replaces an older change with a newer one", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "first@example.com");
    const first = codeSentTo(fake, "first@example.com");
    await ask(alice.id, "second@example.com");
    expect(fake.changes).toHaveLength(1);
    expectRefusedLink(await confirm(first));
    expect((await confirm(codeSentTo(fake, "second@example.com"))).body).toEqual({
      data: { email: "second@example.com" },
    });
  });

  it("refuses a link once the password has changed", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    await fake.changePassword(alice, "a new passphrase");
    expectRefusedLink(await confirm(codeSentTo(fake, "alice.new@example.com")));
    expect(alice.email).toBe("alice@example.com");
  });

  it("refuses a link once the address has changed by another way, back to what it was too", async () => {
    const { fake, ask, resend, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    await fake.changeAddress(alice, "alice@elsewhere.example");
    await fake.changeAddress(alice, "alice@example.com");
    expect((await resend(alice.id)).status).toBe(404);
    expectRefusedLink(await confirm(codeSentTo(fake, "alice.new@example.com")));
    expect(alice.email).toBe("alice@example.com");
  });

  it("refuses a change whose account was read before a password change that ended before its stamp was read", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    // The whole change runs between the request's read of the account and anything after it.
    fake.afterNextAccountRead(() => fake.changePassword(alice, "a new passphrase"));
    // The old password matches the row read, so the change is asked for; it holds the stamp of
    // before the password change, read before the account.
    expect((await ask(alice.id, "alice.new@example.com", "password")).status).toBe(200);
    expectRefusedLink(await confirm(codeSentTo(fake, "alice.new@example.com")));
    expect(alice.email).toBe("alice@example.com");
  });

  it("refuses a change moved to another account, whose credentials never changed either", async () => {
    const { fake, ask, confirm } = setUp();
    const mallory = fake.account("mallory");
    const victim = fake.account("victim");
    await ask(mallory.id, "mallory.new@example.com");
    for (const change of fake.changes) change.owner = victim.id;
    expectRefusedLink(await confirm(codeSentTo(fake, "mallory.new@example.com")));
    expect(victim.email).toBe("victim@example.com");
  });

  it("keeps and sends nothing for an account deleted beside its request", async () => {
    const { fake, ask } = setUp();
    const alice = fake.account("alice");
    fake.beforeNextLock(() => fake.users.delete(alice.id));
    const answer = await ask(alice.id, "alice.new@example.com");
    expect([answer.status, errorOf(answer).name]).toEqual([403, "ForbiddenError"]);
    expect(fake.changes).toEqual([]);
    expect(fake.mails).toEqual([]);
  });

  it("refuses a link once the account is gone", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    fake.users.delete(alice.id);
    expectRefusedLink(await confirm(codeSentTo(fake, "alice.new@example.com")));
    expect(fake.changes).toEqual([]);
  });

  it("refuses a wrong or missing password, and sends and keeps nothing", async () => {
    const { fake, ask, askWith } = setUp();
    const alice = fake.account("alice");
    // A missing password is the body below, with no password at all.
    // Four here and one below: the five an hour that are counted.
    for (const password of ["wrong password", "", 42, "é".repeat(2049)]) {
      const answer = await ask(alice.id, "alice.new@example.com", password);
      expect([answer.status, errorOf(answer).name, errorOf(answer).message]).toEqual([
        400,
        "ValidationError",
        WRONG_PASSWORD,
      ]);
    }
    expect((await askWith(alice.id, { email: "alice.new@example.com" })).status).toBe(400);
    expect(fake.mails).toEqual([]);
    expect(fake.changes).toEqual([]);
  });

  it("refuses the current address and a malformed one by field, before the password", async () => {
    const { fake, ask, askWith } = setUp();
    const alice = fake.account("alice");
    for (const email of ["ALICE@example.com", "not-an-address", "a b@example.com", "", 42, null]) {
      const answer = await ask(alice.id, email);
      expect([answer.status, errorOf(answer).name], String(email)).toEqual([
        400,
        "ValidationError",
      ]);
      expect(errorOf(answer).details).toMatchObject({ errors: [{ path: ["email"] }] });
    }
    expect(errorOf(await ask(alice.id, "not-an-address", "wrong")).details).toMatchObject({
      errors: [{ path: ["email"] }],
    });
    expect((await askWith(alice.id, "a string")).status).toBe(400);
    expect(fake.mails).toEqual([]);
    expect(fake.changes).toEqual([]);
  });

  it("refuses spellings that are not a plain address before anything is kept or counted", async () => {
    const { fake, ask } = setUp();
    const alice = fake.account("alice");
    const spellings = [
      "<victim@example.com>",
      "victim@example.com.",
      "x,victim@example.com",
      '"victim@example.com"',
      "a\u0000b@example.com",
      '"victim"@example.com',
      "victim@[127.0.0.1]",
      "victim@127.0.0.1",
      "a..b@example.com",
      "a@example..com",
      "a@-example.com",
      "a@exa_mple.com",
      "a(comment)@example.com",
      "a\u200b@example.com",
    ];
    for (const email of spellings) {
      const answer = await ask(alice.id, email);
      expect([answer.status, errorOf(answer).name], JSON.stringify(email)).toEqual([
        400,
        "ValidationError",
      ]);
      expect(errorOf(answer).details).toMatchObject({ errors: [{ path: ["email"] }] });
    }
    expect(fake.mails).toEqual([]);
    expect(fake.changes).toEqual([]);
    for (let i = 0; i < PER_HOUR; i++) {
      expect((await ask(alice.id, "alice.new@example.com")).status).toBe(200);
    }
  });

  it("keeps an address in lower case, an international domain in its xn-- form", async () => {
    const { fake, ask } = setUp();
    const alice = fake.account("alice");
    const answer = await ask(alice.id, "Elodie@XN--Exmple-CUA.FR");
    expect((answer.body as { data: Row }).data.email).toBe("elodie@xn--exmple-cua.fr");
    expect(fake.changes.map((row) => row.newEmail)).toEqual(["elodie@xn--exmple-cua.fr"]);
    expect(fake.mailsTo("elodie@xn--exmple-cua.fr")).toHaveLength(1);
  });

  it("refuses an address outside ASCII, saying to write it in its ASCII form, before anything is kept", async () => {
    const { fake, ask } = setUp();
    fake.account("bob");
    const alice = fake.account("alice");
    // Spellings a mailer folds to bob@example.com under UTS-46, or that another account's address
    // differs from only in its script.
    const spellings = [
      "bob@\uff45\uff58\uff41\uff4d\uff50\uff4c\uff45.com",
      "bob@\u{1d41e}\u{1d431}\u{1d41a}\u{1d426}\u{1d429}\u{1d425}\u{1d41e}.com",
      "\uff42ob@example.com",
      "\u212aate@example.com",
      "bob@ex\u00e4mple.com",
      "\u00e9lodie@example.fr",
    ];
    for (const email of spellings) {
      const answer = await ask(alice.id, email);
      expect([answer.status, errorOf(answer).name], JSON.stringify(email)).toEqual([
        400,
        "ValidationError",
      ]);
      expect(errorOf(answer).details).toMatchObject({
        errors: [{ path: ["email"], message: ASCII_ADDRESS }],
      });
    }
    expect(fake.mails).toEqual([]);
    expect(fake.changes).toEqual([]);
  });

  it("answers an address another account has as its username as a taken one", async () => {
    const { fake, ask, confirm } = setUp();
    fake.account("bob", "alice.new@example.com");
    const alice = fake.account("alice");
    const answer = await ask(alice.id, "Alice.New@example.com");
    expect(answer.status).toBe(200);
    expect(fake.mailsTo("alice.new@example.com")).toEqual([takenMail("alice.new@example.com")]);
    expect(() => codeSentTo(fake, "alice.new@example.com")).toThrow();
    expect(fake.changes).toHaveLength(1);
    expectRefusedLink(await confirm("A".repeat(43)));
  });

  it("refuses a link to an address another account took as its username since it was sent", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    const code = codeSentTo(fake, "alice.new@example.com");
    fake.account("bob", "Alice.New@example.com");
    expectRefusedLink(await confirm(code));
    expect(alice.email).toBe("alice@example.com");
  });

  it("answers an address another account holds as any other, and sends it a notice in place of a link", async () => {
    const { fake, ask, resend } = setUp();
    fake.account("bob");
    const alice = fake.account("alice");

    const answer = await ask(alice.id, "Bob@example.com");
    expect(answer.status).toBe(200);
    expect(Object.keys((answer.body as { data: Row }).data)).toEqual(["email", "expiresAt"]);
    expect((await resend(alice.id)).status).toBe(200);

    expect(fake.mailsTo("bob@example.com")).toEqual([
      takenMail("bob@example.com"),
      takenMail("bob@example.com"),
    ]);
    expect(fake.mailsTo("alice@example.com")).toHaveLength(1);
    expect(fake.changes).toHaveLength(1);
  });

  it("refuses a link to an address taken since it was sent", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    const code = codeSentTo(fake, "alice.new@example.com");
    fake.account("alice.new");
    expectRefusedLink(await confirm(code));
    expect(alice.email).toBe("alice@example.com");
  });

  it("resends a new link, after which the old one stops working", async () => {
    const { fake, ask, resend, confirm } = setUp();
    const alice = fake.account("alice");
    await ask(alice.id, "alice.new@example.com");
    const first = codeSentTo(fake, "alice.new@example.com");
    fake.advance(20 * MINUTE);

    const answer = await resend(alice.id);

    expect(answer.body).toEqual({
      data: {
        email: "alice.new@example.com",
        expiresAt: new Date(fake.now() + LIFETIME_MINUTES * MINUTE).toISOString(),
      },
    });
    const second = codeSentTo(fake, "alice.new@example.com");
    expect(second).not.toBe(first);
    expect(fake.mailsTo("alice@example.com")).toHaveLength(1);
    expectRefusedLink(await confirm(first));
    expect((await confirm(second)).status).toBe(200);
  });

  it("finds nothing to resend with no change waiting, an expired one or one from before a password change", async () => {
    const { fake, ask, resend } = setUp();
    const alice = fake.account("alice");
    const notFound = async () => {
      const answer = await resend(alice.id);
      expect([answer.status, errorOf(answer).name]).toEqual([404, "NotFoundError"]);
    };
    await notFound();
    await ask(alice.id, "alice.new@example.com");
    fake.advance((LIFETIME_MINUTES + 1) * MINUTE);
    await notFound();
    await ask(alice.id, "alice.new@example.com");
    await fake.changePassword(alice, "a new passphrase");
    await notFound();
    expect(fake.mailsTo("alice.new@example.com")).toHaveLength(2);
  });

  it("refuses a caller without a user, and resends only the caller's own change", async () => {
    const { fake, ask, resend, confirm } = setUp();
    const alice = fake.account("alice");
    const mallory = fake.account("mallory");
    await ask(alice.id, "alice.new@example.com");
    const code = codeSentTo(fake, "alice.new@example.com");

    for (const answer of [await ask(undefined, "guest@example.com"), await resend(undefined)]) {
      expect([answer.status, errorOf(answer).name]).toEqual([403, "ForbiddenError"]);
    }
    expect((await resend(mallory.id)).status).toBe(404);
    expect(fake.mailsTo("alice.new@example.com")).toHaveLength(1);
    expect((await confirm(code)).body).toEqual({ data: { email: "alice.new@example.com" } });
    expect(mallory.email).toBe("mallory@example.com");
  });

  it("lets an account ask or resend at most five times an hour", async () => {
    const { fake, ask, resend } = setUp();
    const alice = fake.account("alice");
    for (let i = 1; i < PER_HOUR; i++)
      expect((await ask(alice.id, `new${String(i)}@example.com`)).status).toBe(200);
    expect((await resend(alice.id)).status).toBe(200);

    const limited = await ask(alice.id, "one.more@example.com");
    expect([limited.status, errorOf(limited).name]).toEqual([429, "RateLimitError"]);
    expect(Number(limited.headers["Retry-After"])).toBeGreaterThan(0);
    expect((await resend(alice.id)).status).toBe(429);
    expect(PER_HOUR).toBe(5);
    expect(fake.mailsTo("one.more@example.com")).toEqual([]);

    fake.advance(61 * MINUTE);
    expect((await ask(alice.id, "one.more@example.com")).status).toBe(200);
  });

  it.each([
    "https://site.example/account/email/",
    "http://127.0.0.1:5173/account/email/",
    "http://localhost/account/email/",
    "http://[::1]:8080/account/email/",
  ])("links to an https page, or to a plain http one on this machine (%s)", (url) => {
    expect(linkBase(url)).toBe(url);
  });

  it.each([
    undefined,
    "",
    "not a url",
    "https://site.example/account/email/?x=1",
    "https://site.example/#x",
    "https://user:pw@site.example/",
    "javascript:alert(1)",
    "ftp://site.example/",
    // A code sent over plain http could be read on the way: http only to this machine.
    "http://site.example/account/email/",
    "http://127.0.0.2.example/account/email/",
  ])("keeps and sends nothing without a page to link to (%s)", async (url) => {
    expect(linkBase(url)).toBeUndefined();
    const { fake, ask } = setUp(url);
    const alice = fake.account("alice");
    const answer = await ask(alice.id, "alice.new@example.com");
    expect([answer.status, errorOf(answer).name]).toEqual([503, "ServiceUnavailableError"]);
    expect(fake.mails).toEqual([]);
    expect(fake.changes).toEqual([]);
  });

  it("answers a failing database or mail server 503, logging neither an address nor a query", async () => {
    const { fake, ask, confirm } = setUp();
    const alice = fake.account("alice");
    fake.fail("mail");
    expect((await ask(alice.id, "alice.new@example.com")).status).toBe(503);
    expect(fake.changes).toEqual([]);
    fake.fail("database");
    expect((await ask(alice.id, "alice.new@example.com")).status).toBe(503);
    expect((await confirm("A".repeat(43))).status).toBe(503);
    expect(fake.logs.length).toBeGreaterThan(0);
    for (const line of fake.logs) {
      expect(line).not.toMatch(/example\.com|select|SMTP/);
    }
  });

  it("is what Strapi calls: one handler per route, sharing an account's hourly count", async () => {
    const fake = fakeStrapi();
    const previous = process.env.IDG_EMAIL_CHANGE_URL;
    process.env.IDG_EMAIL_CHANGE_URL = LINK;
    try {
      const alice = fake.account("alice");
      const request = requestController({ strapi: fake.strapi });
      const resend = resendController({ strapi: fake.strapi });
      const confirm = confirmController({ strapi: fake.strapi });
      const context = contextOf(alice.id, { email: "alice.new@example.com", password: "password" });
      await request.handle(context);
      expect(context.status).toBe(200);
      for (let i = 1; i < PER_HOUR; i++) await resend.handle(contextOf(alice.id));
      const limited = contextOf(alice.id);
      await resend.handle(limited);
      expect(limited.status).toBe(429);
      const confirmed = contextOf(undefined, { token: codeSentTo(fake, "alice.new@example.com") });
      await confirm.handle(confirmed);
      expect(confirmed.body).toEqual({ data: { email: "alice.new@example.com" } });
    } finally {
      if (previous === undefined) delete process.env.IDG_EMAIL_CHANGE_URL;
      else process.env.IDG_EMAIL_CHANGE_URL = previous;
    }
  });
});

const php = spawnSync("php", ["-r", "echo PHP_VERSION;"], { encoding: "utf8" });
const hasPhp = php.status === 0;
const required = process.env.CI !== undefined && process.env.CI !== "";

describe("the address check, and the mails on both targets", () => {
  const vectors = JSON.parse(readFileSync(VECTORS, "utf8")) as {
    addresses: { address: string; normal: string | null }[];
  };

  it.each(vectors.addresses.map((v) => [JSON.stringify(v.address).slice(0, 40), v] as const))(
    "Strapi takes %s as the vectors say",
    (_, vector) => {
      expect(normalAddress(vector.address) ?? null).toBe(vector.normal);
    },
  );

  it.runIf(required)("has PHP on CI", () => {
    expect(hasPhp).toBe(true);
  });

  it.skipIf(!hasPhp)("strapi-php words its mails as Strapi does", () => {
    const result = spawnSync("php", [file("./email-change-php.php")], {
      encoding: "utf8",
    });
    if (result.status !== 0) throw new Error(`php failed: ${result.stderr}${result.stdout}`);
    const answers = JSON.parse(result.stdout) as Record<string, unknown>;
    const pair = (mail: { subject: string; text: string }) => [mail.subject, mail.text];
    expect(answers).toEqual({
      lifetimeMinutes: LIFETIME_MINUTES,
      perHour: PER_HOUR,
      link: pair(linkMail("x", "https://site.example/account/email/?code=CODE", 30)),
      taken: pair(takenMail("x")),
      asked: pair(askedMail("x", "new@example.com", 30)),
      changed: pair(changedMail("x", "new@example.com")),
    });
  });
});

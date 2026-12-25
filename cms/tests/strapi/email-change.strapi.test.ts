import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  live,
  NEW_PASSWORD,
  PASSWORD,
  startBackend,
  USER,
  type Answer,
  type Backend,
  type Row,
} from "./backend";

// An account's change of address on the generated Strapi project itself: what this project's client
// packages and its documents promise of it. strapi-php is held to the same by
// protected/tests/Feature/Accounts/EmailChangeTest.php, and what a change ends to accounts.ts here.

const CHANGE = "api::email-change.email-change";
const LINK = "https://site.example/account/email/";
const MINUTE = 60_000;
const PER_HOUR = 5;
const WRONG_PASSWORD = "The provided current password is invalid";
const REFUSED_LINK = "This link is not valid, or has expired";
const ASCII_ADDRESS =
  "email must be a valid email in ASCII, an international domain in its xn-- form";

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

interface Account {
  readonly id: number;
  readonly name: string;
  readonly email: string;
  readonly token: string;
}

describe.skipIf(!live)("an account's change of address on the generated Strapi project", () => {
  let backend: Backend;
  let made = 0;

  beforeAll(async () => {
    backend = await startBackend("legacy-support", { name: "email-change" });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    process.env.CAMIS_EMAIL_CHANGE_URL = LINK;
    delete process.env.CAMIS_ACCOUNT_MAIL_PER_HOUR;
  });
  afterAll(() => backend.stop());

  /** The clock alone moves: every timer runs as it would. */
  const pass = (milliseconds: number): void => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + milliseconds });
  };
  const register = async (username?: string, email?: string): Promise<Account> => {
    made += 1;
    const name = username ?? `mover${String(made)}`;
    const body = { username: name, email: email ?? `${name}@example.com`, password: PASSWORD };
    const answer = await backend.call("POST", "/api/auth/local/register", { body });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const user = answer.body.user as Row;
    return {
      id: Number(user.id),
      name,
      email: String(user.email),
      token: String(answer.body.jwt),
    };
  };
  const signIn = (identifier: string, password = PASSWORD): Promise<Answer> =>
    backend.call("POST", "/api/auth/local", { body: { identifier, password } });
  const askWith = (body: unknown, token?: string): Promise<Answer> =>
    backend.call("POST", "/api/account/email-change", {
      body,
      ...(token === undefined ? {} : { token }),
    });
  const ask = ({ token }: Account, email: unknown, password: unknown = PASSWORD): Promise<Answer> =>
    askWith({ email, password }, token);
  const resend = (token?: string): Promise<Answer> =>
    backend.call("POST", "/api/account/email-change/resend", token === undefined ? {} : { token });
  const confirm = (token: unknown): Promise<Answer> =>
    backend.call("POST", "/api/account/email-change/confirm", { body: { token } });
  const mailsTo = (address: string) => backend.mails.filter(({ to }) => to === address);
  const codeSentTo = (address: string): string => {
    const text = mailsTo(address).at(-1)?.text ?? "";
    const code = /https:\/\/site\.example\/account\/email\/\?code=([\w-]+)/.exec(text)?.[1];
    if (code === undefined) throw new Error(`no link sent to ${address}: ${text}`);
    return code;
  };
  const changesOf = ({ id }: Account): Promise<Row[]> =>
    backend.strapi.db.query(CHANGE).findMany({ where: { owner: id } });
  const emailOf = async ({ id }: Account): Promise<unknown> =>
    (await backend.strapi.db.query(USER).findOne({ where: { id } }))?.email;
  const errorOf = (answer: Answer) =>
    answer.body.error as { name: string; message: string; details: Row };

  const expectRefusedLink = (answer: Answer): void => {
    expect(answer.status).toBe(400);
    expect(answer.body).toEqual({
      data: null,
      error: { status: 400, name: "ValidationError", message: REFUSED_LINK, details: {} },
    });
    expect(answer.headers.get("cache-control")).toContain("no-store");
  };
  const expectRefusedAddress = (answer: Answer, spelling: unknown, message?: string): void => {
    const at = JSON.stringify(spelling);
    expect([answer.status, errorOf(answer).name], at).toEqual([400, "ValidationError"]);
    expect(errorOf(answer).details, at).toMatchObject({
      errors: [{ path: ["email"], ...(message === undefined ? {} : { message }) }],
    });
  };

  it("waits for the link sent to the new address, keeps its code's hash alone and tells the old address", async () => {
    const alice = await register();
    const answer = await ask(alice, `${alice.name}.New@Example.com`);
    const wanted = `${alice.name}.new@example.com`;

    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    expect(answer.headers.get("cache-control")).toContain("no-store");
    const data = answer.body.data as { email: string; expiresAt: string };
    expect(Object.keys(data)).toEqual(["email", "expiresAt"]);
    expect(data.email).toBe(wanted);
    const left = Date.parse(data.expiresAt) - Date.now();
    expect(left).toBeGreaterThan(29 * MINUTE);
    expect(left).toBeLessThanOrEqual(30 * MINUTE);
    expect(await emailOf(alice)).toBe(alice.email);

    const code = codeSentTo(wanted);
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const [told] = mailsTo(alice.email);
    expect(told?.text).toContain(wanted);
    expect(told?.text).not.toContain(code);
    expect(mailsTo(alice.email)).toHaveLength(1);

    const rows = await changesOf(alice);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ newEmail: wanted, tokenHash: sha256(code) });
    expect(JSON.stringify(rows)).not.toContain(code);
    // Its owner reads the address and the expiry, and neither hash.
    const listed = await backend.call("GET", "/api/email-changes", { token: alice.token });
    expect(listed.status).toBe(200);
    expect(listed.body.data).toMatchObject([{ newEmail: wanted }]);
    expect(JSON.stringify(listed.body)).not.toMatch(/[0-9a-f]{64}|hash|stamp/i);
  });

  it("words its four mails for Identgineer, in plain text alone", async () => {
    const [alice, bob] = [await register(), await register()];
    const wanted = `${alice.name}.new@example.com`;
    await ask(alice, bob.email);
    await ask(alice, wanted);
    const code = codeSentTo(wanted);
    await confirm(code);

    expect(mailsTo(bob.email)).toEqual([
      {
        to: bob.email,
        subject: "Your address was given for an account change",
        text:
          "Someone asked to make this the address of an Identgineer account, but an account already uses this address, so nothing has changed.\n\n" +
          "If it was you, sign in with this address instead. If not, ignore this mail.\n",
      },
    ]);
    expect(mailsTo(wanted)).toEqual([
      {
        to: wanted,
        subject: "Confirm your new address",
        text:
          "Someone, most likely you, asked to make this the address of an Identgineer account.\n\n" +
          `To make the change, open this link within 30 minutes:\n\n${LINK}?code=${code}\n\n` +
          "The link works once. If you did not ask for this, ignore this mail: nothing changes.\n",
      },
    ]);
    expect(mailsTo(alice.email).slice(1)).toEqual([
      {
        to: alice.email,
        subject: "A change of your account's address was asked for",
        text:
          `Someone signed in to your Identgineer account asked to change its address to ${wanted}.\n\n` +
          "The change happens only if the link sent to that address is opened within 30 minutes. If this was not you, change your password now: that cancels the change and signs out every other session.\n",
      },
      {
        to: alice.email,
        subject: "Your account's address has changed",
        text:
          `The address of your Identgineer account is now ${wanted}, and every session was signed out. Mail about the account goes to that address from now on.\n\n` +
          "If you did not make this change, someone else may hold your account: contact the site's operator.\n",
      },
    ]);
  });

  it("changes the address when the link is followed, ends every session and tells the old address", async () => {
    const alice = await register();
    const other = String((await signIn(alice.email)).body.jwt);
    const wanted = `${alice.name}.new@example.com`;
    await ask(alice, wanted);
    const answer = await confirm(codeSentTo(wanted));

    expect([answer.status, answer.body]).toEqual([200, { data: { email: wanted } }]);
    expect(answer.headers.get("cache-control")).toContain("no-store");
    expect(await changesOf(alice)).toEqual([]);
    for (const token of [alice.token, other]) {
      expect((await backend.call("GET", "/api/users/me", { token })).status).toBe(401);
    }
    expect((await signIn(alice.email)).status).toBe(400);
    expect((await signIn(wanted)).status).toBe(200);
    expect((await signIn(alice.name)).status).toBe(200);
    expect(mailsTo(alice.email)).toHaveLength(2);
  });

  it("moves a username that was the old address with the address", async () => {
    const alice = await register("named@example.com", "named@example.com");
    await ask(alice, "renamed@example.com");
    expect((await confirm(codeSentTo("renamed@example.com"))).status).toBe(200);
    const row = await backend.strapi.db.query(USER).findOne({ where: { id: alice.id } });
    expect([row?.email, row?.username]).toEqual(["renamed@example.com", "renamed@example.com"]);
    expect((await signIn("named@example.com")).status).toBe(400);
  });

  it("takes a link once", async () => {
    const alice = await register();
    await ask(alice, `${alice.name}.new@example.com`);
    const code = codeSentTo(`${alice.name}.new@example.com`);
    const answers = await Promise.all([confirm(code), confirm(code)]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
    expectRefusedLink(await confirm(code));
  });

  it("takes one of two links to one address followed at once, as Strapi has no unique address", async () => {
    const [alice, bob] = [await register(), await register()];
    const shared = `shared${String(made)}@example.com`;
    await ask(alice, shared);
    const first = codeSentTo(shared);
    await ask(bob, shared);
    const answers = await Promise.all([confirm(first), confirm(codeSentTo(shared))]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 400]);
    const held = await backend.strapi.db.query(USER).findMany({ where: { email: shared } });
    expect(held).toHaveLength(1);
  });

  it("refuses a link past its half hour, and drops the change", async () => {
    const alice = await register();
    await ask(alice, `${alice.name}.new@example.com`);
    pass(30 * MINUTE + 1000);
    expectRefusedLink(await confirm(codeSentTo(`${alice.name}.new@example.com`)));
    expect(await changesOf(alice)).toEqual([]);
    expect(await emailOf(alice)).toBe(alice.email);
  });

  it("refuses a guessed or malformed code as it refuses an expired one", async () => {
    const alice = await register();
    await ask(alice, `${alice.name}.new@example.com`);
    const code = codeSentTo(`${alice.name}.new@example.com`);
    const guessed = code.slice(0, -1) + (code.endsWith("A") ? "B" : "A");
    const wrong = [guessed, "A".repeat(43), "x", "", "A".repeat(600), 42, null, { $ne: "x" }];
    for (const token of [...wrong, [code], sha256(code), undefined]) {
      expectRefusedLink(await confirm(token));
    }
    expect((await confirm("A".repeat(5000))).status).toBe(413);
    expect(await emailOf(alice)).toBe(alice.email);
    expect((await confirm(code)).status).toBe(200);
  });

  it("replaces an older change with a newer one", async () => {
    const alice = await register();
    await ask(alice, `${alice.name}.first@example.com`);
    await ask(alice, `${alice.name}.second@example.com`);
    expect(await changesOf(alice)).toHaveLength(1);
    expectRefusedLink(await confirm(codeSentTo(`${alice.name}.first@example.com`)));
    const answer = await confirm(codeSentTo(`${alice.name}.second@example.com`));
    expect(answer.body).toEqual({ data: { email: `${alice.name}.second@example.com` } });
  });

  it("is cancelled by its owner, after which its link changes nothing", async () => {
    const alice = await register();
    await ask(alice, `${alice.name}.new@example.com`);
    const [change] = await changesOf(alice);
    const cancelled = await backend.call(
      "DELETE",
      `/api/email-changes/${String(change?.documentId)}`,
      { token: alice.token },
    );
    expect(cancelled.status).toBeLessThan(300);
    expectRefusedLink(await confirm(codeSentTo(`${alice.name}.new@example.com`)));
    expect((await resend(alice.token)).status).toBe(404);
  });

  it("refuses a wrong or missing password, and sends and keeps nothing", async () => {
    const alice = await register();
    const wanted = `${alice.name}.new@example.com`;
    // Four here and one below: the five an hour that are counted.
    for (const password of ["wrong password", "", 42, "é".repeat(2049)]) {
      const answer = await ask(alice, wanted, password);
      expect([answer.status, errorOf(answer).name, errorOf(answer).message]).toEqual([
        400,
        "ValidationError",
        WRONG_PASSWORD,
      ]);
    }
    expect(errorOf(await askWith({ email: wanted }, alice.token)).message).toBe(WRONG_PASSWORD);
    expect((await ask(alice, wanted)).status).toBe(429);
    expect([...mailsTo(wanted), ...mailsTo(alice.email)]).toEqual([]);
    expect(await changesOf(alice)).toEqual([]);
  });

  it("refuses the current address by field once the password is right", async () => {
    const alice = await register();
    expectRefusedAddress(
      await ask(alice, alice.email.toUpperCase()),
      alice.email,
      "email is the account's address already",
    );
    expect(mailsTo(alice.email)).toEqual([]);
    expect(await changesOf(alice)).toEqual([]);
  });

  const { addresses } = JSON.parse(
    readFileSync(
      fileURLToPath(new URL("../fixtures/email-address-vectors.json", import.meta.url)),
      "utf8",
    ),
  ) as { addresses: { address: string; normal: string | null }[] };

  it("refuses by field every spelling that is not a plain ASCII address, whatever the password, and counts none", async () => {
    const alice = await register();
    const refused = addresses.filter(({ normal }) => normal === null);
    expect(refused.length).toBeGreaterThan(20);
    for (const { address } of refused) {
      expectRefusedAddress(await ask(alice, address, "wrong"), address, ASCII_ADDRESS);
    }
    for (const value of [42, null, undefined, ["a@example.com"], { $ne: "x" }]) {
      expectRefusedAddress(await ask(alice, value), value, ASCII_ADDRESS);
    }
    expect(await changesOf(alice)).toEqual([]);
    for (let turn = 1; turn <= PER_HOUR; turn += 1) {
      expect((await ask(alice, `${alice.name}.${String(turn)}@example.com`)).status).toBe(200);
    }
  });

  it("keeps an address in lower case, an international domain in its xn-- form", async () => {
    const taken = addresses.filter(({ normal }) => normal !== null);
    expect(taken.length).toBeGreaterThan(5);
    let alice = await register();
    for (const [turn, { address, normal }] of taken.entries()) {
      if (turn % PER_HOUR === PER_HOUR - 1) alice = await register();
      const answer = await ask(alice, address);
      expect(answer.status, address).toBe(200);
      expect((answer.body.data as Row).email, address).toBe(normal);
      expect((await changesOf(alice)).map(({ newEmail }) => newEmail)).toEqual([normal]);
      expect(mailsTo(normal ?? "").length, address).toBeGreaterThan(0);
    }
  });

  it("answers an address another account signs in by as any other, and sends it a notice in place of a link", async () => {
    const [alice, holder] = [await register(), await register()];
    const username = `Username${String(made)}@example.com`;
    await register(username, `x${username}`);
    for (const wanted of [holder.email.toUpperCase(), username]) {
      const address = wanted.toLowerCase();
      const answer = await ask(alice, wanted);
      expect(answer.status).toBe(200);
      expect(Object.keys(answer.body.data as Row)).toEqual(["email", "expiresAt"]);
      const listed = await backend.call("GET", "/api/email-changes", { token: alice.token });
      expect(listed.body.data).toMatchObject([{ newEmail: address }]);
      expect((await resend(alice.token)).status).toBe(200);
      const notices = mailsTo(address);
      expect(notices).toHaveLength(2);
      for (const { text } of notices) {
        expect(text).toContain("already uses this address");
        expect(text).not.toContain("code=");
      }
    }
    // Told once for each it asked, and not for a resend.
    expect(mailsTo(alice.email)).toHaveLength(2);
  });

  it("refuses a link to an address another account has taken since it was sent", async () => {
    const [alice, bob] = [await register(), await register()];
    const wanted = `${alice.name}.new@example.com`;
    await ask(alice, wanted);
    await register(`taker${String(made)}`, wanted);
    expectRefusedLink(await confirm(codeSentTo(wanted)));
    expect(await emailOf(alice)).toBe(alice.email);
    // Taken as a username alone.
    const named = `${bob.name}.new@example.com`;
    await ask(bob, named);
    await register(named, `x${named}`);
    expectRefusedLink(await confirm(codeSentTo(named)));
    expect(await emailOf(bob)).toBe(bob.email);
  });

  it("tells a taken address from a free one by no wildcard of the address asked for", async () => {
    const alice = await register();
    await register("wildxcard", "wildxcard@example.com");
    await ask(alice, "wild_card@example.com");
    expect((await confirm(codeSentTo("wild_card@example.com"))).status).toBe(200);
  });

  it("resends a new link, after which the old one stops working", async () => {
    const alice = await register();
    const wanted = `${alice.name}.new@example.com`;
    await ask(alice, wanted);
    const first = codeSentTo(wanted);
    pass(20 * MINUTE);

    const answer = await resend(alice.token);

    expect(answer.status).toBe(200);
    expect(answer.headers.get("cache-control")).toContain("no-store");
    const data = answer.body.data as { email: string; expiresAt: string };
    expect(data.email).toBe(wanted);
    expect(Date.parse(data.expiresAt) - Date.now()).toBeGreaterThan(29 * MINUTE);
    expect(mailsTo(alice.email)).toHaveLength(1);
    const second = codeSentTo(wanted);
    expect(second).not.toBe(first);
    expectRefusedLink(await confirm(first));
    expect((await confirm(second)).status).toBe(200);
  });

  it("finds nothing to resend with no change waiting, an expired one or one from before a password change", async () => {
    const alice = await register();
    const notFound = async (token: string): Promise<void> => {
      const answer = await resend(token);
      expect([answer.status, errorOf(answer).name]).toEqual([404, "NotFoundError"]);
    };
    await notFound(alice.token);
    await ask(alice, `${alice.name}.new@example.com`);
    const changed = await backend.call("POST", "/api/auth/change-password", {
      body: {
        currentPassword: PASSWORD,
        password: NEW_PASSWORD,
        passwordConfirmation: NEW_PASSWORD,
      },
      token: alice.token,
    });
    await notFound(String(changed.body.jwt));
    const bob = await register();
    await ask(bob, `${bob.name}.new@example.com`);
    pass(31 * MINUTE);
    await notFound(bob.token);
    expect(mailsTo(`${bob.name}.new@example.com`)).toHaveLength(1);
  });

  it("lets no guest ask, and no other account read, resend or cancel a change", async () => {
    const [alice, mallory] = [await register(), await register()];
    const wanted = `${alice.name}.new@example.com`;
    await ask(alice, wanted);
    const [change] = await changesOf(alice);
    const one = `/api/email-changes/${String(change?.documentId)}`;

    for (const answer of [
      await askWith({ email: "guest@example.com", password: PASSWORD }),
      await resend(),
      await backend.call("GET", "/api/email-changes"),
      await backend.call("DELETE", one),
    ]) {
      expect(answer.status).toBe(403);
    }
    const { token } = mallory;
    const listed = await backend.call("GET", "/api/email-changes", { token });
    expect([listed.status, listed.body.data]).toEqual([200, []]);
    expect((await backend.call("GET", one, { token })).status).toBe(404);
    expect((await backend.call("DELETE", one, { token })).status).toBe(404);
    expect((await resend(token)).status).toBe(404);
    const body = { data: { newEmail: mallory.email } };
    expect((await backend.call("PUT", one, { body, token })).status).toBeGreaterThanOrEqual(400);
    expect(
      (await backend.call("POST", "/api/email-changes", { body, token })).status,
    ).toBeGreaterThanOrEqual(400);

    expect(mailsTo(wanted)).toHaveLength(1);
    expect((await confirm(codeSentTo(wanted))).body).toEqual({ data: { email: wanted } });
    expect(await emailOf(mallory)).toBe(mallory.email);
  });

  it("lets an account ask or resend at most five times an hour, and says how long to wait", async () => {
    const alice = await register();
    for (let turn = 1; turn < PER_HOUR; turn += 1) {
      expect((await ask(alice, `${alice.name}.${String(turn)}@example.com`)).status).toBe(200);
    }
    expect((await resend(alice.token)).status).toBe(200);

    const limited = await ask(alice, `${alice.name}.more@example.com`);
    expect([limited.status, errorOf(limited).name]).toEqual([429, "RateLimitError"]);
    const wait = Number(limited.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(3600);
    expect((await resend(alice.token)).status).toBe(429);
    expect(mailsTo(`${alice.name}.more@example.com`)).toEqual([]);

    pass(61 * MINUTE);
    expect((await ask(alice, `${alice.name}.more@example.com`)).status).toBe(200);
  });

  it("answers a failing mail server 503, keeping nothing and logging no address", async () => {
    const alice = await register();
    const wanted = `${alice.name}.new@example.com`;
    const logged = vi.spyOn(backend.strapi.log, "error");
    const sending = vi
      .spyOn(backend.strapi.plugin("email").service("email"), "send")
      .mockRejectedValue(new Error(`SMTP refused ${wanted}`));
    const answer = await ask(alice, wanted);
    sending.mockRestore();
    expect([answer.status, errorOf(answer).name]).toEqual([503, "ServiceUnavailableError"]);
    expect(answer.headers.get("cache-control")).toContain("no-store");
    expect(await changesOf(alice)).toEqual([]);
    expect(logged).toHaveBeenCalled();
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/example\.com|SMTP/);
  });

  it("asks for the change though the old address's mailbox refuses the notice, and logs that", async () => {
    const alice = await register();
    const wanted = `${alice.name}.new@example.com`;
    const logged = vi.spyOn(backend.strapi.log, "error");
    const email = backend.strapi.plugin("email").service("email");
    const send = email.send.bind(email);
    const sending = vi
      .spyOn(email, "send")
      .mockImplementation((mail) =>
        mail.to === alice.email ? Promise.reject(new Error(`no ${mail.to}`)) : send(mail),
      );
    const answer = await ask(alice, wanted);
    sending.mockRestore();
    expect(answer.status).toBe(200);
    expect(logged).toHaveBeenCalledOnce();
    expect(JSON.stringify(logged.mock.calls)).not.toContain("example.com");
    expect((await confirm(codeSentTo(wanted))).status).toBe(200);
  });

  it("mails one address no more than CAMIS_ACCOUNT_MAIL_PER_HOUR times, whoever asks, answering as before and leaving the last link good", async () => {
    process.env.CAMIS_ACCOUNT_MAIL_PER_HOUR = "3";
    const [alice, bob] = [await register(), await register()];
    const wanted = `${alice.name}.new@example.com`;
    expect((await ask(alice, wanted)).status).toBe(200);
    expect((await resend(alice.token)).status).toBe(200);
    const third = await resend(alice.token);
    const code = codeSentTo(wanted);
    const fourth = await resend(alice.token);
    expect([fourth.status, fourth.body]).toEqual([200, third.body]);
    expect((await ask(bob, wanted)).status).toBe(200);
    expect(mailsTo(wanted)).toHaveLength(3);
    expect((await confirm(code)).status).toBe(200);
  });

  it.each([
    undefined,
    "",
    "not a url",
    "https://site.example/account/email/?x=1",
    "https://site.example/#x",
    "https://user:pw@site.example/",
    "ftp://site.example/",
    // A code sent over plain http could be read on the way: http only to this machine.
    "http://site.example/account/email/",
    "http://127.0.0.2.example/account/email/",
  ])("keeps and sends nothing without a page to link to (%s)", async (url) => {
    if (url === undefined) delete process.env.CAMIS_EMAIL_CHANGE_URL;
    else process.env.CAMIS_EMAIL_CHANGE_URL = url;
    const alice = await register();
    const answer = await ask(alice, `${alice.name}.new@example.com`);
    expect([answer.status, errorOf(answer).name]).toEqual([503, "ServiceUnavailableError"]);
    expect(mailsTo(`${alice.name}.new@example.com`)).toEqual([]);
    expect(mailsTo(alice.email)).toEqual([]);
    expect(await changesOf(alice)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { fakeDriver, mockDriver, type Driver } from "./contract-drivers.ts";
import { DEMO_ACCOUNT } from "./mock-backend.ts";
import type { Call } from "./test-support.ts";

/**
 * What the contract test's one scenario cannot show: what a sequence of calls does to the account's
 * sessions. After each step the sessions the account lists are compared as the client sees them
 * (how many, which is current, and whether each is the one listed before or a new one, by the
 * order in which each identifier first appeared), besides every status and error. The mock and the
 * package's fake must tell the same story.
 */
interface Sequence {
  readonly ask: (label: string, method: string, path: string, call?: Call) => Promise<Body>;
  /** The account's sessions as `token` lists them, recorded by name; the raw ids come back. */
  readonly sessions: (label: string, token: string) => Promise<Listed[]>;
}

interface Listed {
  readonly id: string;
  readonly current: boolean;
}

interface Reply {
  readonly jwt?: string;
  readonly refreshToken?: string;
  readonly error?: unknown;
  readonly data?: Listed[];
}

type Body = Reply | undefined;

const run = async (
  driver: Driver,
  script: (sequence: Sequence, driver: Driver) => Promise<void>,
): Promise<unknown[]> => {
  const transcript: unknown[] = [];
  const names = new Map<string, string>();
  const named = (id: string): string => {
    if (!names.has(id)) names.set(id, `session ${String(names.size + 1)}`);
    return names.get(id) ?? id;
  };
  const sequence: Sequence = {
    ask: async (label, method, path, call) => {
      const reply = await driver.send(method, path, call);
      const body = reply.body as Body;
      transcript.push({
        label,
        status: reply.status,
        error: body?.error ?? null,
      });
      return body;
    },
    sessions: async (label, token) => {
      const reply = await driver.send("GET", "/api/auth/sessions", { token });
      const data = ((reply.body as Body)?.data ?? []);
      transcript.push({
        label,
        status: reply.status,
        sessions: data.map((session) => ({ name: named(session.id), current: session.current })),
      });
      return data;
    },
  };
  await script(sequence, driver);
  return transcript;
};

const signIn = (
  identifier: string = DEMO_ACCOUNT.email,
  password: string = DEMO_ACCOUNT.password,
) => ({
  body: { identifier, password },
});

const sequences: Record<string, (sequence: Sequence, driver: Driver) => Promise<void>> = {
  "a refresh, and the end of the session it replaced": async ({ ask, sessions }) => {
    const first = await ask("sign in", "POST", "/api/auth/local", { ...signIn(), cookie: true });
    const [before] = await sessions("list before", String(first?.jwt));
    const second = await ask("refresh", "POST", "/api/auth/refresh", { cookie: true });
    await sessions("list after, new token", String(second?.jwt));
    await sessions("list after, old token", String(first?.jwt));
    await ask(
      "revoke the id from before the refresh",
      "DELETE",
      `/api/auth/sessions/${before?.id ?? "none"}`,
      {
        token: String(second?.jwt),
      },
    );
    await ask("call with the new token", "GET", "/api/users/me", { token: String(second?.jwt) });
    await ask("call with the old token", "GET", "/api/users/me", { token: String(first?.jwt) });
    await sessions("list at the end", String(second?.jwt));
    const third = await ask("refresh again", "POST", "/api/auth/refresh", { cookie: true });
    await sessions("list after a second refresh", String(third?.jwt));
  },
  "two sign-ins, and the end of the other one": async ({ ask, sessions }) => {
    const first = await ask("first sign in", "POST", "/api/auth/local", signIn());
    const second = await ask("second sign in", "POST", "/api/auth/local", signIn());
    const listed = await sessions("list of two", String(second?.jwt));
    const other = listed.find((session) => !session.current);
    await ask("revoke the other", "DELETE", `/api/auth/sessions/${other?.id ?? "none"}`, {
      token: String(second?.jwt),
    });
    await ask("call with the first token", "GET", "/api/users/me", { token: String(first?.jwt) });
    await ask("call with the second token", "GET", "/api/users/me", { token: String(second?.jwt) });
    await sessions("list at the end", String(second?.jwt));
  },
  "a refresh token used twice": async ({ ask, sessions }) => {
    const first = await ask("sign in", "POST", "/api/auth/local", signIn());
    const second = await ask("refresh", "POST", "/api/auth/refresh", {
      body: { refreshToken: first?.refreshToken },
    });
    await ask("refresh with the used token", "POST", "/api/auth/refresh", {
      body: { refreshToken: first?.refreshToken },
    });
    const third = await ask("refresh with the new token", "POST", "/api/auth/refresh", {
      body: { refreshToken: second?.refreshToken },
    });
    await sessions("list at the end", String(third?.jwt));
  },
  "a refresh while a second device is signed in": async ({ ask, sessions }) => {
    const first = await ask("sign in", "POST", "/api/auth/local", signIn());
    const device = await ask("sign in on a device", "POST", "/api/auth/local", signIn());
    await sessions("list of two", String(first?.jwt));
    const refreshed = await ask("refresh the first", "POST", "/api/auth/refresh", {
      body: { refreshToken: first?.refreshToken },
    });
    await sessions("list after the refresh", String(refreshed?.jwt));
    await sessions("list from the device", String(device?.jwt));
  },
  "a password reset, which ends every session": async ({ ask, sessions }, driver) => {
    const first = await ask("first sign in", "POST", "/api/auth/local", signIn());
    const second = await ask("second sign in", "POST", "/api/auth/local", signIn());
    await sessions("list of two", String(first?.jwt));
    await ask("forgot", "POST", "/api/auth/forgot-password", {
      body: { email: DEMO_ACCOUNT.email },
    });
    const password = "a new password";
    await ask("reset", "POST", "/api/auth/reset-password", {
      body: {
        code: driver.codeFor(DEMO_ACCOUNT.email),
        password,
        passwordConfirmation: password,
      },
    });
    await ask("call with the first token", "GET", "/api/users/me", { token: String(first?.jwt) });
    await ask("call with the second token", "GET", "/api/users/me", { token: String(second?.jwt) });
    const fresh = await ask("sign in with the new password", "POST", "/api/auth/local", {
      ...signIn(DEMO_ACCOUNT.email, password),
    });
    await sessions("list at the end", String(fresh?.jwt));
  },
  "a refresh, then a password reset, which ends the replaced session too": async (
    { ask, sessions },
    driver,
  ) => {
    const first = await ask("sign in", "POST", "/api/auth/local", { ...signIn(), cookie: true });
    const [before] = await sessions("list before", String(first?.jwt));
    await ask("refresh", "POST", "/api/auth/refresh", { cookie: true });
    await ask("forgot", "POST", "/api/auth/forgot-password", {
      body: { email: DEMO_ACCOUNT.email },
    });
    const password = "a new password";
    await ask("reset", "POST", "/api/auth/reset-password", {
      body: {
        code: driver.codeFor(DEMO_ACCOUNT.email),
        password,
        passwordConfirmation: password,
      },
    });
    const fresh = await ask("sign in with the new password", "POST", "/api/auth/local", {
      ...signIn(DEMO_ACCOUNT.email, password),
    });
    await ask(
      "revoke the id from before the refresh",
      "DELETE",
      `/api/auth/sessions/${before?.id ?? "none"}`,
      {
        token: String(fresh?.jwt),
      },
    );
    await sessions("list at the end", String(fresh?.jwt));
  },
  "a password change, which keeps one session": async ({ ask, sessions }) => {
    const first = await ask("first sign in", "POST", "/api/auth/local", signIn());
    const second = await ask("second sign in", "POST", "/api/auth/local", signIn());
    const password = "a new password";
    const changed = await ask("change", "POST", "/api/auth/change-password", {
      token: String(second?.jwt),
      body: {
        currentPassword: DEMO_ACCOUNT.password,
        password,
        passwordConfirmation: password,
      },
    });
    await ask("call with the first token", "GET", "/api/users/me", { token: String(first?.jwt) });
    await sessions("list at the end", String(changed?.jwt));
  },
};

describe("the mock backend's sessions against the fake of users-permissions, step by step", () => {
  for (const [name, script] of Object.entries(sequences)) {
    it(`agree through ${name}`, async () => {
      const [mock, fake] = [await run(mockDriver(), script), await run(fakeDriver(), script)];
      expect(mock).toEqual(fake);
    });
  }
});

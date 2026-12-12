import {
  createIdentityClient,
  IdentityError,
  type IdentityClient,
  type IdentityState,
} from "@identgineer/identity";
import { createManualClock } from "@identgineer/identity/testing";
import { afterEach, describe, expect, it } from "vitest";
import { sequentialIds } from "./ids.ts";
import { createMockBackend, DEMO_ACCOUNT, MOCK_BACKEND_URL } from "./mock-backend.ts";
import { ACCOUNTS_PER_PAGE } from "./limits.ts";
import { PASSWORD, START } from "./test-support.ts";

/**
 * The identity client's own readers (`shapes.ts`) take every answer, so an answer of the wrong
 * shape or a route the client needs and the mock lacks fails here, as it would in the page.
 */
const disposers: (() => void)[] = [];
let channel = 0;

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
});

const setup = () => {
  const clock = createManualClock(START);
  const backend = createMockBackend({ clock, ids: sequentialIds() });
  const makeClient = (): IdentityClient => {
    channel += 1;
    const client = createIdentityClient({
      baseUrl: MOCK_BACKEND_URL,
      fetch: backend.fetch,
      clock,
      locks: null,
      onOnline: null,
      channelName: `mock-backend-test-${String(channel)}`,
    });
    disposers.push(client.dispose);
    return client;
  };
  const client = makeClient();
  return { clock, backend, client, makeClient };
};

/** Lets the clock's timers and the requests they start run, a step at a time, as a real clock does. */
const elapse = async (clock: ReturnType<typeof createManualClock>, ms: number): Promise<void> => {
  for (let left = ms; left > 0; left -= 30_000) {
    clock.advance(Math.min(30_000, left));
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const failure = async (promise: Promise<unknown>): Promise<IdentityError> => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof IdentityError) return error;
    throw error;
  }
  throw new Error("expected a rejection");
};

describe("the identity client against the mock backend", () => {
  it("runs the whole account flow with every answer read as the client reads it", async () => {
    const { backend, client } = setup();
    const states: IdentityState[] = [];
    client.subscribe((state) => states.push(state));
    const user = await client.register({
      username: "ada",
      email: "ada@example.test",
      password: PASSWORD,
    });
    expect(user).toMatchObject({
      outcome: "signed-in",
      user: { username: "ada", email: "ada@example.test" },
    });
    expect(await client.getProfile()).toBeNull();
    expect(await client.saveProfile({ displayName: "Ada" })).toMatchObject({
      displayName: "Ada",
      bio: null,
      locale: "en",
      timezone: "UTC",
      marketingOptIn: false,
    });
    expect(
      await client.saveProfile({ displayName: "Ada L.", bio: "Hello", marketingOptIn: true }),
    ).toMatchObject({
      displayName: "Ada L.",
      bio: "Hello",
      marketingOptIn: true,
    });
    expect(await client.getProfile()).toMatchObject({ displayName: "Ada L." });
    expect(await client.signOut()).toEqual({ outcome: "signed-out" });
    expect(client.getState()).toMatchObject({ status: "signed-out", reason: "user" });
    const again = await client.signIn({ identifier: "ada", password: PASSWORD });
    expect(again).toMatchObject({ username: "ada" });
    expect(await client.currentUser()).toMatchObject({ username: "ada" });
    expect(backend.addDevice(again.id)).toBe(true);
    const sessions = await client.listSessions();
    expect(sessions.map((session) => [session.deviceName, session.current])).toEqual([
      ["This browser", true],
      ["Safari on iPhone", false],
    ]);
    await client.revokeSession(sessions[1]?.id ?? "");
    expect(await client.listSessions()).toHaveLength(1);
    await client.changePassword({
      currentPassword: PASSWORD,
      password: "another password",
      passwordConfirmation: "another password",
    });
    expect(client.getState().status).toBe("signed-in");
    expect(await client.signOut({ everywhere: true })).toEqual({ outcome: "signed-out" });
    // Registering, signing out, signing in, reading the account again, the password change's new
    // session and signing out everywhere: the client tells each to its listeners.
    expect(states.map((state) => state.status)).toEqual([
      "signed-in",
      "signed-out",
      "signed-in",
      "signed-in",
      "signed-in",
      "signed-out",
    ]);
  });

  it("resets a password with the code the outbox holds, and signs in", async () => {
    const { backend, client } = setup();
    await client.requestPasswordReset({ email: DEMO_ACCOUNT.email });
    const code = backend.outbox()[0]?.code ?? "";
    const user = await client.resetPassword({
      code,
      password: "a new password",
      passwordConfirmation: "a new password",
    });
    expect(user).toMatchObject({ username: DEMO_ACCOUNT.username });
    expect(client.getState().status).toBe("signed-in");
    await client.signOut();
    await expect(
      client.signIn({ identifier: "demo", password: "a new password" }),
    ).resolves.toMatchObject({
      username: "demo",
    });
  });

  it("refuses an expired code as the client refuses any code the server does not accept", async () => {
    const { clock, backend, client } = setup();
    await client.requestPasswordReset({ email: DEMO_ACCOUNT.email });
    const code = backend.outbox()[0]?.code ?? "";
    clock.advance(11 * 60_000);
    const error = await failure(
      client.resetPassword({
        code,
        password: "a new password",
        passwordConfirmation: "a new password",
      }),
    );
    expect(error.code).toBe("invalid-credentials");
  });

  it("resumes a session on a new client from the cookie the mock holds, as a reload does", async () => {
    const { client, makeClient } = setup();
    await client.signIn({ identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password });
    const reloaded = makeClient();
    expect(await reloaded.restore()).toMatchObject({
      status: "signed-in",
      user: { username: DEMO_ACCOUNT.username },
    });
  });

  it("says nobody is signed in when there is no cookie", async () => {
    const { client } = setup();
    expect(await client.restore()).toMatchObject({ status: "signed-out", reason: "no-session" });
  });

  it("refreshes the access token on its own when ten minutes have passed", async () => {
    const { clock, backend, client } = setup();
    await client.signIn({ identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password });
    await elapse(clock, 11 * 60_000);
    await expect(client.currentUser()).resolves.toMatchObject({ username: DEMO_ACCOUNT.username });
    expect(
      backend
        .requests()
        .some((entry) => entry.route === "/api/auth/refresh" && entry.status === 200),
    ).toBe(true);
  });

  it("sends the bearer token with authorizedFetch to the mock's own origin and no other", async () => {
    const { client } = setup();
    await client.signIn({ identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password });
    const response = await client.authorizedFetch(`${MOCK_BACKEND_URL}/api/users/me`);
    expect(response.status).toBe(200);
    await expect(client.authorizedFetch("https://example.com/api/users/me")).rejects.toBeInstanceOf(
      IdentityError,
    );
  });

  it("reads a wrong password and a missing account as the same invalid credentials", async () => {
    const { client } = setup();
    expect((await failure(client.signIn({ identifier: "demo", password: "wrong" }))).code).toBe(
      "invalid-credentials",
    );
    expect((await failure(client.signIn({ identifier: "nobody", password: "wrong" }))).code).toBe(
      "invalid-credentials",
    );
  });

  it("reads a taken address as the client's neutral answer, which says nothing of the account", async () => {
    const { client } = setup();
    await expect(
      client.register({ username: "other", email: DEMO_ACCOUNT.email, password: PASSWORD }),
    ).resolves.toEqual({ outcome: "check-email" });
    expect(client.getState().status).not.toBe("signed-in");
  });

  it("reads the refusal of a registration past the account limit as a failure, not as the neutral answer of a taken address", async () => {
    const { clock, client } = setup();
    for (let n = 1; n < ACCOUNTS_PER_PAGE; n += 1) {
      await client.register({
        username: `u${String(n)}`,
        email: `u${String(n)}@example.test`,
        password: PASSWORD,
      });
      await client.signOut();
      clock.advance(10_000);
    }
    const refused = await failure(
      client.register({ username: "last", email: "last@example.test", password: PASSWORD }),
    );
    expect(refused.code).toBe("unknown");
  });

  it("reads a username that names another address as a validation failure of the username", async () => {
    const { client } = setup();
    const refused = await failure(
      client.register({
        username: "boss@example.test",
        email: "me@example.test",
        password: PASSWORD,
      }),
    );
    expect(refused).toMatchObject({ code: "validation", fields: ["username"] });
  });

  it("is told to wait by the server's throttle, with the seconds it names", async () => {
    const { clock, client } = setup();
    // Good sign-ins, since after a few wrong ones the client holds itself back with a backoff of
    // its own and the server's turn count would not be reached within the minute.
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await client.signIn({ identifier: "demo", password: DEMO_ACCOUNT.password });
      clock.advance(5_000);
    }
    const refused = await failure(client.signIn({ identifier: "demo", password: "wrong" }));
    expect(refused.code).toBe("throttled");
    expect(refused.retryAfterSeconds).toBe(10);
    expect(client.retryAfterSeconds()).toBe(10);
    clock.advance(10_000);
    await expect(
      client.signIn({ identifier: "demo", password: DEMO_ACCOUNT.password }),
    ).resolves.toMatchObject({
      username: "demo",
    });
  });

  it("is told by the throttle on password resets, which the page shows as a countdown", async () => {
    const { client } = setup();
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await client.requestPasswordReset({ email: DEMO_ACCOUNT.email });
    }
    const refused = await failure(client.requestPasswordReset({ email: DEMO_ACCOUNT.email }));
    expect(refused).toMatchObject({ code: "throttled", retryAfterSeconds: 60 });
  });
});

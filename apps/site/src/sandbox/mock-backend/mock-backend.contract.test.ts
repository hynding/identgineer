import { createFakeIdentityApi, createManualClock } from "@identgineer/identity/testing";
import { describe, expect, it } from "vitest";
import { sequentialIds } from "./ids.ts";
import { createMockBackend, DEMO_ACCOUNT, MOCK_BACKEND_URL } from "./mock-backend.ts";
import { PASSWORD, START, sendThrough, type Call } from "./test-support.ts";

/**
 * The same requests, in the same order, through the mock and through the identity package's fake of
 * users-permissions, which the client's own tests run against and which `camis-contract.test.ts`
 * holds to camis' routes. The answers must agree in status and in shape, and an error in every
 * word. The mock may differ where it is meant to (its throttle limits, the codes it expires, the
 * confirmation routes it does not serve), and the scenario stays clear of those.
 */
interface Driver {
  readonly send: (
    method: string,
    path: string,
    call?: Call,
  ) => ReturnType<ReturnType<typeof sendThrough>>;
  readonly advance: (ms: number) => void;
  readonly codeFor: (email: string) => string;
}

const mockDriver = (): Driver => {
  const clock = createManualClock(START);
  const backend = createMockBackend({ clock, ids: sequentialIds() });
  let handed = 0;
  return {
    send: sendThrough(backend.fetch),
    advance: clock.advance,
    codeFor: () => {
      const mails = backend.outbox();
      const mail = mails[handed];
      handed += 1;
      return mail?.code ?? "";
    },
  };
};

const fakeDriver = (): Driver => {
  const clock = createManualClock(START);
  const api = createFakeIdentityApi({
    clock,
    baseUrl: MOCK_BACKEND_URL,
    emailConfirmation: false,
    providers: [],
  });
  api.addUser({
    username: DEMO_ACCOUNT.username,
    email: DEMO_ACCOUNT.email,
    password: DEMO_ACCOUNT.password,
  });
  return {
    send: sendThrough(api.fetch),
    advance: clock.advance,
    codeFor: (email) => api.findUser(email)?.resetCode ?? "",
  };
};

/** A body by its shape, which two backends' own identifiers and dates may differ in; errors whole. */
const shaped = (value: unknown): unknown => {
  if (value === null || typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.map(shaped);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, inner]) => [key, shaped(inner)]),
    );
  }
  return typeof value;
};

const entry = (body: unknown): unknown =>
  typeof body === "object" && body !== null && "error" in body ? body : shaped(body);

type Step = [label: string, method: string, path: string, call?: Call];

/** Everything the page can ask of the backend, in an order that uses what the steps before made. */
const scenario = async (driver: Driver): Promise<unknown[]> => {
  const transcript: unknown[] = [];
  const asked = async (label: string, method: string, path: string, call?: Call) => {
    const reply = await driver.send(method, path, call);
    transcript.push({ label, status: reply.status, body: entry(reply.body) });
    return reply.body as Record<string, any> | undefined; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  const run = async (steps: readonly Step[]) => {
    for (const [label, method, path, call] of steps) await asked(label, method, path, call);
  };
  const ada = { username: "ada", email: "ada@example.test", password: PASSWORD };

  const registered = await asked("register", "POST", "/api/auth/local/register", { body: ada });
  const adaToken = String(registered?.jwt);
  await run([
    ["register again", "POST", "/api/auth/local/register", { body: ada }],
    ["register empty", "POST", "/api/auth/local/register", { body: {} }],
    ["register wrong type", "POST", "/api/auth/local/register", { body: { ...ada, password: 5 } }],
    ["register bad address", "POST", "/api/auth/local/register", { body: { ...ada, email: "x" } }],
    ["register extra", "POST", "/api/auth/local/register", { body: { ...ada, role: "admin" } }],
    [
      "register username is address",
      "POST",
      "/api/auth/local/register",
      { body: { ...ada, username: "b@example.test", email: "c@example.test" } },
    ],
    [
      "register long password",
      "POST",
      "/api/auth/local/register",
      { body: { ...ada, email: "d@example.test", username: "d", password: "é".repeat(40) } },
    ],
    ["register with a session", "POST", "/api/auth/local/register", { body: ada, token: adaToken }],
    [
      "register with a forged session",
      "POST",
      "/api/auth/local/register",
      { body: ada, token: "forged" },
    ],
  ]);
  driver.advance(60_000);

  const demo = await asked("sign in", "POST", "/api/auth/local", {
    body: { identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password },
    cookie: true,
  });
  const demoToken = String(demo?.jwt);
  await run([
    [
      "sign in by name",
      "POST",
      "/api/auth/local",
      { body: { identifier: "DEMO", password: DEMO_ACCOUNT.password } },
    ],
    [
      "sign in wrong",
      "POST",
      "/api/auth/local",
      { body: { identifier: "demo", password: "nope" } },
    ],
    [
      "sign in unknown",
      "POST",
      "/api/auth/local",
      { body: { identifier: "nobody", password: "nope" } },
    ],
    ["sign in missing", "POST", "/api/auth/local", { body: { identifier: "demo" } }],
    ["sign in not text", "POST", "/api/auth/local", { body: { identifier: 1, password: 2 } }],
    [
      "sign in long",
      "POST",
      "/api/auth/local",
      { body: { identifier: "x".repeat(300), password: "x" } },
    ],
    ["me", "GET", "/api/users/me", { token: demoToken }],
    ["me without", "GET", "/api/users/me"],
    ["me forged", "GET", "/api/users/me", { token: "forged" }],
    ["me basic", "GET", "/api/users/me", { headers: { Authorization: "Basic x" } }],
    ["sessions", "GET", "/api/auth/sessions", { token: demoToken }],
    ["sessions without", "GET", "/api/auth/sessions"],
  ]);
  driver.advance(60_000);

  await run([
    ["refresh by cookie", "POST", "/api/auth/refresh", { cookie: true }],
    ["refresh by cookie again", "POST", "/api/auth/refresh", { cookie: true }],
    ["refresh from afar", "POST", "/api/auth/refresh", { credentials: "include" }],
    ["refresh nothing", "POST", "/api/auth/refresh", { body: {} }],
    ["refresh forged", "POST", "/api/auth/refresh", { body: { refreshToken: "a.b" } }],
    ["refresh not text", "POST", "/api/auth/refresh", { body: { refreshToken: 1 } }],
  ]);
  const second = await asked("sign in again", "POST", "/api/auth/local", {
    body: { identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password },
  });
  const list = await asked("sessions of two", "GET", "/api/auth/sessions", {
    token: String(second?.jwt),
  });
  const other = (list?.data as { id: string; current: boolean }[]).find(
    (session) => !session.current,
  );
  await run([
    [
      "revoke other",
      "DELETE",
      `/api/auth/sessions/${other?.id ?? "none"}`,
      { token: String(second?.jwt) },
    ],
    [
      "revoke again",
      "DELETE",
      `/api/auth/sessions/${other?.id ?? "none"}`,
      { token: String(second?.jwt) },
    ],
    ["revoke unknown", "DELETE", "/api/auth/sessions/nope", { token: String(second?.jwt) }],
    ["revoke without", "DELETE", "/api/auth/sessions/nope"],
  ]);
  driver.advance(60_000);

  await run([
    ["forgot", "POST", "/api/auth/forgot-password", { body: { email: "Demo@example.test" } }],
    ["forgot unknown", "POST", "/api/auth/forgot-password", { body: { email: "no@example.test" } }],
    ["forgot bad", "POST", "/api/auth/forgot-password", { body: { email: "x" } }],
    ["forgot missing", "POST", "/api/auth/forgot-password", { body: {} }],
  ]);
  const code = driver.codeFor(DEMO_ACCOUNT.email);
  const newPassword = { password: "a new password", passwordConfirmation: "a new password" };
  await run([
    [
      "reset wrong code",
      "POST",
      "/api/auth/reset-password",
      { body: { ...newPassword, code: "nope" } },
    ],
    [
      "reset mismatch",
      "POST",
      "/api/auth/reset-password",
      { body: { ...newPassword, passwordConfirmation: "x", code } },
    ],
    ["reset empty", "POST", "/api/auth/reset-password", { body: {} }],
    [
      "reset long",
      "POST",
      "/api/auth/reset-password",
      { body: { code, password: "é".repeat(40), passwordConfirmation: "é".repeat(40) } },
    ],
    ["reset", "POST", "/api/auth/reset-password", { body: { ...newPassword, code } }],
    ["reset again", "POST", "/api/auth/reset-password", { body: { ...newPassword, code } }],
    ["old session after reset", "GET", "/api/users/me", { token: demoToken }],
    [
      "old password",
      "POST",
      "/api/auth/local",
      { body: { identifier: "demo", password: DEMO_ACCOUNT.password } },
    ],
  ]);
  driver.advance(60_000);

  const fresh = await asked("new password", "POST", "/api/auth/local", {
    body: { identifier: "demo", password: "a new password" },
    cookie: true,
  });
  const token = String(fresh?.jwt);
  const change = {
    currentPassword: "a new password",
    password: "third password",
    passwordConfirmation: "third password",
  };
  await run([
    ["change without", "POST", "/api/auth/change-password", { body: change }],
    [
      "change wrong",
      "POST",
      "/api/auth/change-password",
      { body: { ...change, currentPassword: "x" }, token },
    ],
    [
      "change same",
      "POST",
      "/api/auth/change-password",
      {
        body: { ...change, password: "a new password", passwordConfirmation: "a new password" },
        token,
      },
    ],
    [
      "change mismatch",
      "POST",
      "/api/auth/change-password",
      { body: { ...change, passwordConfirmation: "x" }, token },
    ],
    ["change empty", "POST", "/api/auth/change-password", { body: {}, token }],
  ]);
  const changed = await asked("change", "POST", "/api/auth/change-password", {
    body: change,
    token,
  });
  const owner = String(changed?.jwt);
  await run([
    ["profiles none", "GET", "/api/profiles", { token: owner }],
    ["profile without", "POST", "/api/profiles", { body: { data: { displayName: "Demo" } } }],
    ["profile no data", "POST", "/api/profiles", { body: {}, token: owner }],
    ["profile no name", "POST", "/api/profiles", { body: { data: {} }, token: owner }],
    [
      "profile long",
      "POST",
      "/api/profiles",
      { body: { data: { displayName: "x".repeat(81) } }, token: owner },
    ],
    [
      "profile language",
      "POST",
      "/api/profiles",
      { body: { data: { displayName: "D", language: "english" } }, token: owner },
    ],
    [
      "profile timezone",
      "POST",
      "/api/profiles",
      { body: { data: { displayName: "D", timezone: "Mars/Olympus Mons" } }, token: owner },
    ],
    [
      "profile flag",
      "POST",
      "/api/profiles",
      { body: { data: { displayName: "D", marketingOptIn: "yes" } }, token: owner },
    ],
    [
      "profile unknown key",
      "POST",
      "/api/profiles",
      { body: { data: { displayName: "D", owner: 1 } }, token: owner },
    ],
    [
      "profile many",
      "POST",
      "/api/profiles",
      { body: { data: { displayName: "x".repeat(81), bio: 1, marketingOptIn: 1 } }, token: owner },
    ],
  ]);
  const created = await asked("profile create", "POST", "/api/profiles", {
    body: { data: { displayName: "Demo", bio: "Hi" } },
    token: owner,
  });
  const key = String((created?.data as { documentId: string }).documentId);
  await run([
    [
      "profile duplicate",
      "POST",
      "/api/profiles",
      { body: { data: { displayName: "Again" } }, token: owner },
    ],
    ["profile list", "GET", "/api/profiles", { token: owner }],
    [
      "profile update",
      "PUT",
      `/api/profiles/${key}`,
      { body: { data: { displayName: "Demo D", marketingOptIn: true } }, token: owner },
    ],
    [
      "profile update bad",
      "PUT",
      `/api/profiles/${key}`,
      { body: { data: { bio: 5 } }, token: owner },
    ],
    [
      "profile update unknown",
      "PUT",
      "/api/profiles/nope",
      { body: { data: { bio: "x" } }, token: owner },
    ],
    ["profile of another", "GET", "/api/profiles", { token: adaToken }],
    [
      "other's profile update",
      "PUT",
      `/api/profiles/${key}`,
      { body: { data: { displayName: "x" } }, token: adaToken },
    ],
  ]);
  await run([
    ["logout without", "POST", "/api/auth/logout", { body: {} }],
    ["logout", "POST", "/api/auth/logout", { body: {}, token: owner, cookie: true }],
    ["me after logout", "GET", "/api/users/me", { token: owner }],
    ["refresh after logout", "POST", "/api/auth/refresh", { cookie: true }],
    ["logout all", "POST", "/api/auth/logout", { body: { scope: "all" }, token: adaToken }],
    ["me after logout all", "GET", "/api/users/me", { token: adaToken }],
    ["unknown route", "GET", "/api/nothing"],
    ["wrong method", "GET", "/api/auth/local"],
    ["provider", "GET", "/api/connect/github"],
    ["provider callback", "GET", "/api/auth/github/callback"],
    ["text body", "POST", "/api/auth/local", { raw: "a=b", contentType: "text/plain" }],
  ]);
  return transcript;
};

describe("the mock backend against the fake of users-permissions the client is tested with", () => {
  it("answers every request of the scenario in the same status and shape, errors in the same words", async () => {
    const [mock, fake] = [await scenario(mockDriver()), await scenario(fakeDriver())];
    expect(mock).toEqual(fake);
  });

  it("makes a scenario that covers every route of the contract the client uses", async () => {
    const transcript = await scenario(mockDriver());
    const labels = (transcript as { label: string; status: number }[])
      .filter((step) => step.status < 400)
      .map((step) => step.label);
    for (const label of [
      "register",
      "sign in",
      "me",
      "sessions",
      "refresh by cookie",
      "revoke other",
      "forgot",
      "reset",
      "change",
      "profiles none",
      "profile create",
      "profile list",
      "profile update",
      "logout",
      "logout all",
    ]) {
      expect(labels, label).toContain(label);
    }
  });
});

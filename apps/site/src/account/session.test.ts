import { createIdentityClient, type IdentityClient } from "@identgineer/identity";
import { createFakeIdentityApi, createManualClock } from "@identgineer/identity/testing";
import { afterEach, describe, expect, it } from "vitest";
import { pageIdentity, restoreSession } from "./session";

const PASSWORD = "correct horse battery staple";
const clients: IdentityClient[] = [];

afterEach(() => {
  for (const client of clients.splice(0)) client.dispose();
});

function setup() {
  const clock = createManualClock(Date.UTC(2026, 0, 1));
  const api = createFakeIdentityApi({ clock });
  api.addUser({ username: "ada", email: "ada@example.com", password: PASSWORD });
  const client = createIdentityClient({
    baseUrl: api.baseUrl,
    fetch: api.fetch,
    clock,
    locks: null,
    onOnline: null,
    channelName: `site-session-${String(clients.length)}-${String(Math.random())}`,
  });
  clients.push(client);
  const refreshes = () => api.requests.filter((request) => request.path === "/api/auth/refresh");
  return { api, client, refreshes };
}

describe("restoring the session of a page", () => {
  it("asks the server once however many parts of the page ask, and all hear the outcome", async () => {
    const { client, refreshes } = setup();
    const outcomes = await Promise.all([restoreSession(client), restoreSession(client)]);
    expect(outcomes).toEqual(["done", "done"]);
    expect(await restoreSession(client)).toBe("done");
    expect(refreshes()).toHaveLength(1);
    expect(client.getState()).toEqual({ status: "signed-out", reason: "no-session" });
  });

  it("resumes a session the refresh cookie names", async () => {
    const { api, client } = setup();
    const other = createIdentityClient({
      baseUrl: api.baseUrl,
      fetch: api.fetch,
      locks: null,
      onOnline: null,
      channelName: "site-session-other",
    });
    clients.push(other);
    await other.signIn({ identifier: "ada@example.com", password: PASSWORD });
    expect(await restoreSession(client)).toBe("done");
    expect(client.getState()).toMatchObject({ status: "signed-in", user: { username: "ada" } });
  });

  it("says the server could not be reached, does not ask again by itself, and asks again when told", async () => {
    const { api, client, refreshes } = setup();
    api.respondNext("POST", "/api/auth/refresh", "network-error");
    expect(await restoreSession(client)).toBe("unreachable");
    expect(client.getState()).toEqual({ status: "unknown" });
    expect(await restoreSession(client)).toBe("unreachable");
    expect(refreshes()).toHaveLength(1);
    expect(await restoreSession(client, { retry: true })).toBe("done");
    expect(refreshes()).toHaveLength(2);
    expect(client.getState()).toMatchObject({ status: "signed-out" });
  });

  it("shares a retry already under way", async () => {
    const { api, client, refreshes } = setup();
    api.respondNext("POST", "/api/auth/refresh", "network-error");
    await restoreSession(client);
    const both = await Promise.all([
      restoreSession(client, { retry: true }),
      restoreSession(client, { retry: true }),
    ]);
    expect(both).toEqual(["done", "done"]);
    expect(refreshes()).toHaveLength(2);
  });

  it("asks nothing of a client that knows already", async () => {
    const { client, refreshes } = setup();
    await client.signIn({ identifier: "ada@example.com", password: PASSWORD });
    expect(await restoreSession(client)).toBe("done");
    expect(await restoreSession(client, { retry: true })).toBe("done");
    expect(refreshes()).toHaveLength(0);
  });
});

describe("the identity client of a page", () => {
  it("is one for the whole page, on the backend's address", () => {
    const backend = { baseUrl: "https://cms.example.com/", origin: "https://cms.example.com" };
    const first = pageIdentity(backend);
    clients.push(first);
    expect(pageIdentity(backend)).toBe(first);
    expect(first.getState()).toEqual({ status: "unknown" });
  });
});

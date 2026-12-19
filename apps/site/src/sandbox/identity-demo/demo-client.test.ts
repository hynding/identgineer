import { createManualClock } from "@identgineer/identity/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockBackend, DEMO_ACCOUNT } from "../mock-backend/index.ts";
import { DEMO_CHANNEL_PREFIX, createDemoClient, demoProfileClient } from "./demo-client.ts";

/**
 * What the identity client reaches for outside its own closure: the global `fetch` (unless given
 * one), `BroadcastChannel` (sign-in and sign-out notices to the page's other tabs, on a name every
 * tab of the origin shares by default), `navigator.locks` (a lock every tab of the origin shares)
 * and the window's `online` event. The demo must touch none of them as the account pages do.
 */
const channels: string[] = [];
const lockRequests: string[] = [];
const windowListeners: string[] = [];
const globalFetch = vi.fn(() => Promise.reject(new TypeError("the page's own fetch was used")));
const storage = { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() };

class RecordingChannel {
  onmessage: unknown = null;
  readonly postMessage = vi.fn();
  readonly close = vi.fn();
  constructor(name: string) {
    channels.push(name);
  }
}

const watchTheGlobals = () => {
  channels.length = 0;
  lockRequests.length = 0;
  windowListeners.length = 0;
  vi.stubGlobal("fetch", globalFetch);
  vi.stubGlobal("BroadcastChannel", RecordingChannel);
  vi.stubGlobal("navigator", {
    locks: {
      request: (name: string) => {
        lockRequests.push(name);
        return Promise.reject(new Error("the page's own lock manager was used"));
      },
    },
  });
  vi.stubGlobal("localStorage", storage);
  vi.stubGlobal("sessionStorage", storage);
  vi.stubGlobal("indexedDB", storage);
  vi.stubGlobal("document", {
    get cookie(): string {
      throw new Error("cookies were read");
    },
    set cookie(_: string) {
      throw new Error("a cookie was written");
    },
  });
  vi.stubGlobal("addEventListener", (type: string) => {
    windowListeners.push(type);
  });
  vi.stubGlobal("removeEventListener", () => undefined);
};

afterEach(() => {
  vi.unstubAllGlobals();
  globalFetch.mockClear();
  for (const method of Object.values(storage)) method.mockClear();
});

const flow = async (client: ReturnType<typeof createDemoClient>) => {
  await client.restore();
  await client.register({
    username: "ada",
    email: "ada@example.test",
    password: "correct horse battery",
  });
  await client.saveProfile({ displayName: "Ada" });
  await client.signOut();
  await client.signIn({ identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password });
  await client.listSessions();
  await client.signOut({ everywhere: true });
};

describe("the demo's identity client", () => {
  it("runs the account flow without touching the page's fetch, storage, cookies, locks or window", async () => {
    watchTheGlobals();
    const backend = createMockBackend();
    const client = createDemoClient(backend);
    await flow(client);
    client.dispose();
    expect(globalFetch).not.toHaveBeenCalled();
    expect(lockRequests).toEqual([]);
    for (const [name, method] of Object.entries(storage)) {
      expect(method, name).not.toHaveBeenCalled();
    }
    expect(backend.requests().length).toBeGreaterThan(5);
  });

  it("does not listen for the window's online event, even when a refresh cannot reach the server", async () => {
    watchTheGlobals();
    const clock = createManualClock(Date.UTC(2026, 0, 1));
    const real = createMockBackend({ clock });
    let reachable = true;
    let unreachableAttempts = 0;
    const backend = {
      baseUrl: real.baseUrl,
      fetch: ((input, init) => {
        if (reachable) return real.fetch(input, init);
        unreachableAttempts += 1;
        return Promise.reject(new TypeError("offline"));
      }) as typeof fetch,
    };
    const client = createDemoClient(backend, clock);
    await client.signIn({ identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password });
    reachable = false;
    for (let step = 0; step < 24; step += 1) {
      clock.advance(30_000);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    client.dispose();
    expect(unreachableAttempts, "a refresh was tried and failed").toBeGreaterThan(0);
    expect(windowListeners).toEqual([]);
  });

  it("sends its sign-in and sign-out notices on a channel of its own, never the account pages' name", async () => {
    watchTheGlobals();
    const backend = createMockBackend();
    const client = createDemoClient(backend);
    await flow(client);
    client.dispose();
    expect(channels).toHaveLength(1);
    expect(channels[0]).toMatch(new RegExp(`^${DEMO_CHANNEL_PREFIX}[0-9a-f-]{36}$`));
    expect(channels).not.toContain("identgineer-identity");
  });

  it("gives each client a channel no other client shares, so two demos never hear each other", () => {
    watchTheGlobals();
    const backend = createMockBackend();
    const first = createDemoClient(backend);
    const second = createDemoClient(backend);
    first.dispose();
    second.dispose();
    expect(new Set(channels).size).toBe(2);
  });

  it("is given the mock's address and the mock's fetch alone", async () => {
    watchTheGlobals();
    const backend = createMockBackend();
    const client = createDemoClient(backend);
    const asked = await client
      .authorizedFetch(`${backend.baseUrl}/api/users/me`)
      .catch(() => undefined);
    expect(asked).toBeUndefined();
    await expect(client.authorizedFetch("https://example.com/")).rejects.toBeDefined();
    expect(globalFetch).not.toHaveBeenCalled();
    client.dispose();
  });
});

describe("the demo's profile", () => {
  it("is offered neither the account's deletion nor a change of its address, which the mock has no routes for, and is the client's own for the rest", () => {
    const client = createDemoClient(createMockBackend());
    const profile = demoProfileClient(client);
    expect(profile.deleteAccount).toBeUndefined();
    expect(profile.requestEmailChange).toBeUndefined();
    expect(profile.pendingEmailChange).toBeUndefined();
    expect(profile.resendEmailChange).toBeUndefined();
    expect(profile.cancelEmailChange).toBeUndefined();
    expect(Object.keys(profile).sort()).toEqual(
      [
        "changePassword",
        "getProfile",
        "getState",
        "listSessions",
        "restore",
        "retryAfterSeconds",
        "revokeSession",
        "saveProfile",
        "signOut",
        "subscribe",
      ].sort(),
    );
    for (const [name, method] of Object.entries(profile)) {
      expect(method, name).toBe(client[name as keyof typeof client]);
    }
  });
});

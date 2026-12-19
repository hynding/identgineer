import { createIdentityClient, type Clock, type IdentityClient } from "@identgineer/identity";
import type { ProfileClient } from "@identgineer/components";
import type { MockBackend } from "../mock-backend/index.ts";

/** The start of every channel name a demo client uses, which no account page's client has. */
export const DEMO_CHANNEL_PREFIX = "identgineer-sandbox-identity-demo-";

/**
 * The identity client of the demo, given the mock's address and `fetch` and nothing of the page's
 * own. The client reaches outside its closure in four places, and each is cut here so that a
 * visitor's real session on this site, in this tab or another, and the demo never touch:
 *
 * - `fetch`: the mock's. The client never uses the global one, and nothing replaces it.
 * - the refresh cookie: the client asks for it with `credentials: "include"` on its `fetch`, which
 *   here is the mock, whose own in-memory jar holds it. The browser's cookies are never involved.
 * - `BroadcastChannel`: the notices of a sign-in or sign-out go to every client of the origin that
 *   shares the name, and the default name is the account pages'. Each demo client has a name
 *   of its own, so no other client, real or demo, hears it or is heard.
 * - `navigator.locks`: the lock that serialises cookie requests is shared by the origin's tabs. The
 *   demo's cookie is not shared with any tab, so it takes none (`locks: null`), and nothing of
 *   the demo can hold up a real session's refresh.
 * - the window's `online` event: off (`onOnline: null`); the mock is always reachable.
 *
 * The client stores nothing in the browser itself: tokens live in its closure.
 */
export const createDemoClient = (
  backend: Pick<MockBackend, "baseUrl" | "fetch">,
  clock?: Clock,
): IdentityClient =>
  createIdentityClient({
    baseUrl: backend.baseUrl,
    fetch: backend.fetch,
    channelName: `${DEMO_CHANNEL_PREFIX}${crypto.randomUUID()}`,
    locks: null,
    onOnline: null,
    ...(clock === undefined ? {} : { clock }),
  });

/**
 * What the demo's profile is given: the client's own methods, but for the account's deletion and
 * the change of its address, which the mock has no routes for, so the profile offers neither. It
 * is made once with the client, so the profile is not bound again on every render.
 */
export const demoProfileClient = (client: IdentityClient): ProfileClient => ({
  getState: client.getState,
  subscribe: client.subscribe,
  restore: client.restore,
  retryAfterSeconds: client.retryAfterSeconds,
  signOut: client.signOut,
  getProfile: client.getProfile,
  saveProfile: client.saveProfile,
  changePassword: client.changePassword,
  listSessions: client.listSessions,
  revokeSession: client.revokeSession,
});

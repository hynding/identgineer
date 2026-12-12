import type { Clock } from "@identgineer/identity";
import { THIS_BROWSER } from "./auth-routes.ts";
import { randomIds, type IdSource } from "./ids.ts";
import { ACCOUNTS_PER_PAGE } from "./limits.ts";
import { digestPassword } from "./password-digest.ts";
import { readRequest } from "./read-request.ts";
import { createRequestLog, type LoggedRequest } from "./request-log.ts";
import { respond } from "./respond.ts";
import type { World } from "./route.ts";
import { createSessions } from "./sessions.ts";
import type { Answer } from "./strapi-answer.ts";
import { createStore, type MockMail } from "./store.ts";
import { createThrottle } from "./throttle.ts";

export type { LoggedRequest } from "./request-log.ts";
export type { MockMail } from "./store.ts";
export { randomIds, sequentialIds, type IdSource } from "./ids.ts";

/**
 * The address the demo's identity client is given. It is on a reserved top-level domain, so it
 * names no real host, and the mock never opens a connection: the client's `fetch` is the mock.
 */
export const MOCK_BACKEND_URL = "https://identity.demo.invalid";

/** The account every run of the demo starts with. The page shows these, so they are public. */
export const DEMO_ACCOUNT = Object.freeze({
  username: "demo",
  email: "demo@example.test",
  password: "demo-password-1",
});

/** The devices `addDevice` signs in on, in turn. */
const DEVICE_NAMES = ["Safari on iPhone", "Edge on Windows", "Firefox on Linux"] as const;

export interface MockBackendOptions {
  /** Time, for token lifetimes, code expiry and throttle windows. The system clock by default. */
  readonly clock?: Pick<Clock, "now">;
  /** Identifiers, secrets and codes. Random by default; tests give counters. */
  readonly ids?: IdSource;
}

export interface MockBackend {
  readonly baseUrl: string;
  /** What the identity client is given as its `fetch`. The page's own `fetch` is never replaced. */
  readonly fetch: typeof globalThis.fetch;
  /** "Start again": every account, session, token, mail and counter is gone, the demo account is back. */
  readonly reset: () => void;
  /** The requests answered, newest last: method, route and status only. */
  readonly requests: () => readonly LoggedRequest[];
  /** The mails the backend would have sent. */
  readonly outbox: () => readonly MockMail[];
  /** Opens a session of another device for the account, so the session list has another to end. */
  readonly addDevice: (userId: number) => boolean;
  /** How many more accounts can be registered before a registration is refused. */
  readonly accountsLeft: () => number;
  /** Whether the account has room for another device: the demo never drops a session for one. */
  readonly canAddDevice: (userId: number) => boolean;
  /** Whether a device `addDevice` signed in still has its session open for the account. */
  readonly hasAddedDevice: (userId: number) => boolean;
  /** Calls the listener after each request answered and each reset; returns the function that stops it. */
  readonly subscribe: (listener: () => void) => () => void;
}

const abortError = (): DOMException => new DOMException("The operation was aborted.", "AbortError");

/** The answer as a Response. Nothing but JSON and a Retry-After header ever leaves it. */
const toResponse = (answer: Answer): Response =>
  new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
    status: answer.status,
    headers: {
      ...(answer.body === undefined ? {} : { "Content-Type": "application/json" }),
      ...answer.headers,
    },
  });

/** Rejects as `fetch` does when the signal aborts while the work is under way. */
const abortable = <T>(work: Promise<T>, signal: AbortSignal | null | undefined): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const abort = (): void => {
      reject(abortError());
    };
    signal?.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => {
      signal?.removeEventListener("abort", abort);
    });
  });

/**
 * A stand-in for the CMS's users-permissions API that lives in the page: it implements the routes
 * and answers the identity client speaks (see `mock-backend.contract.test.ts`, which holds it to
 * the fake the client's own tests run against), keeps everything in memory, and has a `fetch` to
 * give the client. It reads each request as an untrusted peer would and enforces the rules the
 * demo shows (a wrong password, a taken address, a throttle with a wait, a reset code that runs
 * out). It stores no password, only a salted digest, and logs only method, route and status.
 */
export const createMockBackend = (options: MockBackendOptions = {}): MockBackend => {
  const clock = options.clock ?? { now: () => Date.now() };
  const ids = options.ids ?? randomIds();
  const origin = new URL(MOCK_BACKEND_URL).origin;
  const log = createRequestLog();
  const listeners = new Set<() => void>();

  const notify = (): void => {
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // A listener's fault is its own: the backend and the other listeners go on.
      }
    }
  };

  const seed = async (world: World): Promise<void> => {
    const salt = ids.next("salt");
    const digest = await digestPassword(salt, DEMO_ACCOUNT.password);
    world.store.addUser({
      username: DEMO_ACCOUNT.username,
      email: DEMO_ACCOUNT.email,
      salt,
      digest,
      createdAt: clock.now(),
    });
  };

  const createWorld = (): World => {
    const store = createStore();
    const world: World = {
      store,
      sessions: createSessions({ clock, ids }),
      throttle: createThrottle(clock),
      jar: { refresh: undefined },
      ready: Promise.resolve(),
      devices: 0,
    };
    return { ...world, ready: seed(world) };
  };

  let current = createWorld();

  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    // The world is taken before anything is awaited: an answer is for the run it was asked in.
    const mine = current;
    const stillCurrent = (): void => {
      if (current !== mine) throw new TypeError("Failed to fetch");
    };
    if (init?.signal?.aborted === true) throw abortError();
    const work = (async (): Promise<Response> => {
      const read = await readRequest(input, init, origin);
      await mine.ready;
      stillCurrent();
      const { answer, template } = await respond(
        mine,
        { clock, ids, origin, stillCurrent },
        read.request,
        read.refusal,
      );
      stillCurrent();
      log.add(read.request.method, template, answer.status);
      notify();
      return toResponse(answer);
    })();
    return abortable(work, init?.signal);
  };

  return {
    baseUrl: MOCK_BACKEND_URL,
    fetch,
    reset: () => {
      current = createWorld();
      log.clear();
      notify();
    },
    requests: log.entries,
    outbox: () => current.store.mails(),
    addDevice: (userId) => {
      const user = current.store.users.get(userId);
      if (user === undefined || !current.sessions.hasRoom(userId)) return false;
      const deviceName = DEVICE_NAMES[current.devices % DEVICE_NAMES.length] ?? THIS_BROWSER;
      current.devices += 1;
      current.sessions.open(user.id, { deviceName, loginAt: clock.now() });
      notify();
      return true;
    },
    accountsLeft: () => Math.max(0, ACCOUNTS_PER_PAGE - current.store.users.size),
    canAddDevice: (userId) => current.store.users.has(userId) && current.sessions.hasRoom(userId),
    hasAddedDevice: (userId) =>
      current.sessions
        .of(userId)
        .some((session) => DEVICE_NAMES.some((name) => name === session.deviceName)),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
};

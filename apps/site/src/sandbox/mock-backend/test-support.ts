import { createManualClock } from "@identgineer/identity/testing";
import { sequentialIds } from "./ids.ts";
import { createMockBackend, DEMO_ACCOUNT, MOCK_BACKEND_URL } from "./mock-backend.ts";

export const START = Date.UTC(2026, 0, 1, 12, 0, 0);
export const PASSWORD = "correct horse battery staple";

export interface Reply {
  readonly status: number;
  readonly body: unknown;
  readonly headers: Headers;
}

export interface Call {
  readonly body?: unknown;
  /** A body sent as written, which need not be JSON. */
  readonly raw?: string;
  readonly contentType?: string;
  readonly token?: string;
  /** What the client sends for a request that carries the refresh cookie. */
  readonly cookie?: boolean;
  /** Overrides the credentials mode a `cookie` request has (include) and any other has (omit). */
  readonly credentials?: RequestCredentials;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal?: AbortSignal;
}

/** A function that sends a call through a `fetch`, whichever backend's, and reads the answer. */
export const sendThrough =
  (fetch: typeof globalThis.fetch) =>
  async (method: string, path: string, call: Call = {}): Promise<Reply> => {
    const headers = new Headers(call.headers);
    const raw = call.raw ?? (call.body === undefined ? undefined : JSON.stringify(call.body));
    if (raw !== undefined) headers.set("Content-Type", call.contentType ?? "application/json");
    if (call.token !== undefined) headers.set("Authorization", `Bearer ${call.token}`);
    if (call.cookie === true) {
      headers.set("X-Requested-With", "identgineer");
      headers.set("x-strapi-refresh-cookie", "httpOnly");
    }
    const response = await fetch(`${MOCK_BACKEND_URL}${path}`, {
      method,
      headers,
      credentials: call.credentials ?? (call.cookie === true ? "include" : "omit"),
      ...(raw === undefined ? {} : { body: raw }),
      ...(call.signal === undefined ? {} : { signal: call.signal }),
    });
    const text = await response.text();
    return {
      status: response.status,
      body: text === "" ? undefined : (JSON.parse(text) as unknown),
      headers: response.headers,
    };
  };

/** A mock backend on a manual clock and sequential identifiers, with a helper to call it. */
export const setupBackend = () => {
  const clock = createManualClock(START);
  const backend = createMockBackend({ clock, ids: sequentialIds() });
  const send = sendThrough(backend.fetch);
  const get = (path: string, call?: Call) => send("GET", path, call);
  const post = (path: string, body: unknown, call: Call = {}) =>
    send("POST", path, { ...call, body });
  /** Registers an account and returns the answer's tokens. */
  const register = async (username: string, email = `${username}@example.test`) => {
    const reply = await post("/api/auth/local/register", { username, email, password: PASSWORD });
    const body = reply.body as { jwt: string; refreshToken: string };
    return { reply, token: body.jwt, refreshToken: body.refreshToken };
  };
  /** Signs the demo account in, with the cookie. */
  const signInDemo = async () => {
    const reply = await post(
      "/api/auth/local",
      { identifier: DEMO_ACCOUNT.email, password: DEMO_ACCOUNT.password },
      { cookie: true },
    );
    return { reply, token: (reply.body as { jwt: string }).jwt };
  };
  return { clock, backend, send, get, post, register, signInDemo };
};

/** The wire form of an account, as the contract has it. */
export const wireUser = (id: number, username: string, email: string, at = START) => {
  const stamp = new Date(at).toISOString();
  return {
    id,
    documentId: `user${String(id)}`,
    username,
    email,
    provider: "local",
    confirmed: true,
    blocked: false,
    createdAt: stamp,
    updatedAt: stamp,
    publishedAt: stamp,
  };
};

/** An error answer in Strapi's envelope. */
export const envelope = (
  status: number,
  name: string,
  message: string,
  details: Record<string, unknown> = {},
) => ({ data: null, error: { status, name, message, details } });

export const fieldError = (status: number, field: string, message: string) =>
  envelope(status, "ValidationError", message, {
    errors: [{ path: [field], message, name: "ValidationError" }],
  });

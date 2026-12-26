import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect } from "vitest";
import { createBrowserFetch } from "../../../packages/identity/src/live-contract/browser-fetch.ts";
import { createCookieJar } from "../../../packages/identity/src/live-contract/cookie-jar.ts";

// The generated Strapi project (cms/scripts/live-strapi.js), run in this process on a new SQLite
// database and asked over HTTP: its own controllers, services and session manager. In this process,
// so a test can hold one request still at each point where it asks for the database and have another
// answered there, send mail nowhere, and stand in for a sign-in provider's own server.

export type Row = Record<string, unknown>;

export interface Answer {
  readonly status: number;
  readonly headers: Headers;
  readonly body: Row;
}

interface Query {
  findOne(params: { where: Row }): Promise<Row | null>;
  findMany(params?: { where: Row }): Promise<Row[]>;
  create(params: { data: Row }): Promise<Row>;
  update(params: { where: Row; data: Row }): Promise<Row | null>;
  deleteMany(params: { where: Row }): Promise<unknown>;
}

interface Service {
  issue(payload: Row): string;
  send(mail: Mail): Promise<void>;
  run: (options: { query: { access_token: string } }) => Promise<Row>;
}

interface Strapi {
  load(): Promise<unknown>;
  destroy(): Promise<void>;
  server: {
    mount(): unknown;
    app: { proxy: boolean };
    listen(port: number, host: string, listening: () => void): unknown;
    httpServer: { address(): AddressInfo | string | null };
  };
  config: { set(key: string, value: unknown): unknown };
  store(params: { type: string; name: string }): {
    get(params: { key: string }): Promise<Row>;
    set(params: { key: string; value: Row }): Promise<void>;
  };
  plugin(name: string): { service(name: string): Service; provider: unknown };
  get(name: "cron"): {
    jobs: {
      name: string | null;
      job: { invoke(): Promise<void>; nextInvocation(): Date | null };
    }[];
  };
  log: { add(transport: unknown): unknown; error(message: string): unknown };
  db: {
    query(uid: string): Query;
    transaction<T>(work: () => Promise<T>): Promise<T>;
    connection: { client: { acquireConnection(): Promise<unknown> } };
  };
}

export interface Mail {
  readonly to: string;
  readonly subject: string;
  readonly text: string;
}

export const APP = process.env.IDENTITY_LIVE_STRAPI ?? "";
export const live = APP !== "";
export const PASSWORD = "the first passphrase";
/** The site's page a sign-in with Google comes back to. */
export const GOOGLE_PAGE = "http://127.0.0.1:5173/auth/google";
export const NEW_PASSWORD = "the owner's new passphrase";
export const USER = "plugin::users-permissions.user";
const PERMISSION = "plugin::users-permissions.permission";
const ROLE = "plugin::users-permissions.role";

/** A module of the compiled project. */
export const compiled = (path: string): Record<string, unknown> =>
  createRequire(join(APP, "package.json"))(join(APP, "dist", path)) as Record<string, unknown>;

/** The database's file, from the project's folder. */
export const databaseOf = (name: string): string => join(".tmp", `${name}.db`);

export type Mode = "legacy-support" | "refresh";

/**
 * Boots it on the SQLite file `database` names in the project's .tmp: a new one, unless `kept` says
 * to go on with what is there.
 */
export const startBackend = async (
  mode: Mode,
  { name = `accounts-${mode}`, kept = false }: { name?: string; kept?: boolean } = {},
) => {
  const database = databaseOf(name);
  mkdirSync(join(APP, ".tmp"), { recursive: true });
  mkdirSync(join(APP, "public", "uploads"), { recursive: true });
  for (const ending of kept ? [] : ["", "-journal", "-wal", "-shm"]) {
    rmSync(join(APP, database + ending), { force: true });
  }
  const secret = () => randomBytes(24).toString("hex");
  Object.assign(process.env, {
    NODE_ENV: "production",
    APP_KEYS: secret(),
    ADMIN_JWT_SECRET: secret(),
    API_TOKEN_SALT: secret(),
    TRANSFER_TOKEN_SALT: secret(),
    ENCRYPTION_KEY: secret(),
    JWT_SECRET: secret(),
    CAMIS_JWT_MANAGEMENT: mode,
    DATABASE_CLIENT: "sqlite",
    DATABASE_FILENAME: database,
    CAMIS_EMAIL_CHANGE_URL: "https://site.example/account/email/",
    CRON_ENABLED: "false",
    // The endpoints' rates per caller address, which every request here shares.
    CAMIS_ENDPOINT_REQUEST_EMAIL_CHANGE_THROTTLE_PER_MINUTE: "10000",
    CAMIS_ENDPOINT_RESEND_EMAIL_CHANGE_THROTTLE_PER_MINUTE: "10000",
    CAMIS_ENDPOINT_CONFIRM_EMAIL_CHANGE_THROTTLE_PER_MINUTE: "10000",
    STRAPI_TELEMETRY_DISABLED: "true",
    STRAPI_DISABLE_UPDATE_NOTIFICATION: "true",
  });
  const { createStrapi } = createRequire(join(APP, "package.json"))("@strapi/strapi") as {
    createStrapi: (options: {
      appDir: string;
      distDir: string;
      serveAdminPanel: boolean;
    }) => Strapi;
  };
  const strapi = createStrapi({
    appDir: APP,
    distDir: join(APP, "dist"),
    serveAdminPanel: false,
  });
  await strapi.load();
  strapi.server.mount();
  // As behind the proxy that ends TLS in production, where alone Strapi gives a browser its cookies.
  strapi.server.app.proxy = true;
  await new Promise<void>((listening) => {
    strapi.server.listen(0, "127.0.0.1", listening);
  });
  const address = strapi.server.httpServer.address() as AddressInfo;
  const base = `http://127.0.0.1:${String(address.port)}`;

  // Its limit per caller address would refuse this file's own sign-ins.
  strapi.config.set("plugin::users-permissions.ratelimit", { enabled: false });

  const mails: Mail[] = [];
  strapi.plugin("email").service("email").send = (mail) => {
    mails.push(mail);
    return Promise.resolve();
  };

  const settings = strapi.store({ type: "plugin", name: "users-permissions" });
  const grant = await settings.get({ key: "grant" });
  await settings.set({
    key: "grant",
    value: {
      ...grant,
      google: {
        ...(grant.google as Row),
        enabled: true,
        key: "client",
        secret: "client secret",
        callback: GOOGLE_PAGE,
      },
    },
  });

  // Each account edits its own row, as a project may allow: camis' Strapi target leaves it off.
  const role = await strapi.db.query(ROLE).findOne({ where: { type: "authenticated" } });
  await strapi.db.query(PERMISSION).create({
    data: { action: `${USER}.update`, role: role?.id },
  });

  // Every query outside a transaction, and every transaction, begins by taking a connection: where a
  // request runs `beside` work, it is answered in full at the one the test names.
  const holding = new AsyncLocalStorage<{
    left: number;
    work: (() => Promise<void>) | undefined;
  }>();
  const beside = new Map<string, { left: number; work: (() => Promise<void>) | undefined }>();
  const { client } = strapi.db.connection;
  const acquire = client.acquireConnection.bind(client);
  client.acquireConnection = async () => {
    const held = holding.getStore();
    if (held?.work !== undefined && held.left-- === 0) {
      const { work } = held;
      held.work = undefined;
      await holding.exit(work);
    }
    return acquire();
  };
  const server = strapi.server.httpServer as unknown as {
    emit(event: string, ...values: unknown[]): boolean;
  };
  const emit = server.emit.bind(server);
  server.emit = (event, ...values) => {
    const id = (values[0] as { headers?: Record<string, string> } | undefined)?.headers?.[
      "x-test-beside"
    ];
    const held = event === "request" && id !== undefined ? beside.get(id) : undefined;
    return held === undefined
      ? holding.exit(() => emit(event, ...values))
      : holding.run(held, () => emit(event, ...values));
  };

  const call = async (
    method: string,
    path: string,
    { body, token, headers = {} }: { body?: unknown; token?: string; headers?: Row } = {},
  ): Promise<Answer> => {
    const response = await fetch(`${base}${path}`, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
        ...(headers as Record<string, string>),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    // A method the route has not is answered in plain text.
    const json = response.headers.get("content-type")?.includes("json") === true;
    const parsed = (json ? JSON.parse(text) : {}) as Row;
    return { status: response.status, headers: response.headers, body: parsed };
  };

  /** A browser with cookies of its own, on a page of the site. */
  const browser = () => {
    const jar = createCookieJar();
    const { fetch: send } = createBrowserFetch({
      jar,
      pageOrigin: new URL(GOOGLE_PAGE).origin,
      cors: false,
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        headers.set("X-Forwarded-Proto", "https");
        return fetch(input, { ...init, headers });
      },
    });
    /** Opens an address of Strapi's, and answers where it sends the browser on to. */
    const visit = async (path: string): Promise<URL> => {
      const url = new URL(path, base);
      const cookie = jar.header(url, url);
      const response = await fetch(url, {
        redirect: "manual",
        headers: { "X-Forwarded-Proto": "https", ...(cookie === undefined ? {} : { cookie }) },
      });
      for (const header of response.headers.getSetCookie()) jar.store(url, header);
      expect(response.status, await response.text()).toBe(302);
      return new URL(response.headers.get("location") ?? "", url);
    };
    return { fetch: send, visit };
  };

  /**
   * Runs `request`, which sends the headers it is given, once for each point where it asks for the
   * database, `work` done there before it has the connection; `check` sees each round. Answers how
   * many there were.
   */
  const everyPoint = async <T>(
    prepare: () => Promise<T>,
    request: (subject: T, headers: Row) => Promise<Answer>,
    work: (subject: T) => Promise<void>,
    check: (round: { subject: T; answer: Answer; point: number }) => Promise<void>,
  ): Promise<number> => {
    for (let point = 0; ; point += 1) {
      const subject = await prepare();
      const id = randomBytes(8).toString("hex");
      const reached = { work: false };
      beside.set(id, {
        left: point,
        work: () => {
          reached.work = true;
          return work(subject);
        },
      });
      const answer = await request(subject, { "x-test-beside": id });
      beside.delete(id);
      if (!reached.work) return point;
      await check({ subject, answer, point });
    }
  };

  /** At each point another request, `work`, is answered in full. */
  const atEveryPoint = <T>(
    prepare: () => Promise<T>,
    request: (subject: T, headers: Row) => Promise<Answer>,
    work: (subject: T) => Promise<Answer>,
    check: (round: { subject: T; answer: Answer; other: Answer; point: number }) => Promise<void>,
  ): Promise<number> => {
    const others: Answer[] = [];
    return everyPoint(
      prepare,
      request,
      async (subject) => {
        others.push(await work(subject));
      },
      async (round) => {
        const other = others.at(-1);
        if (other === undefined) throw new Error("the other request has no answer");
        await check({ ...round, other });
      },
    );
  };

  /** At each point the database gives no connection, once. */
  const failingAtEveryPoint = <T>(
    prepare: () => Promise<T>,
    request: (subject: T, headers: Row) => Promise<Answer>,
    check: (round: { subject: T; answer: Answer; point: number }) => Promise<void>,
  ): Promise<number> =>
    everyPoint(
      prepare,
      request,
      () => Promise.reject(new Error("the database gives no connection")),
      check,
    );

  return {
    strapi,
    base,
    mails,
    call,
    browser,
    atEveryPoint,
    failingAtEveryPoint,
    stop: async () => {
      // Strapi drops every listener of its process as it stops, the test runner's among them.
      const kept = process
        .eventNames()
        .map((event) => [event, process.listeners(event as "exit")] as const);
      await strapi.destroy();
      for (const [event, listeners] of kept) {
        for (const listener of listeners) process.on(event as "exit", listener);
      }
    },
  };
};

export type Backend = Awaited<ReturnType<typeof startBackend>>;

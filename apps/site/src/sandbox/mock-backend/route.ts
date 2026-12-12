import type { Clock } from "@identgineer/identity";
import type { IdSource } from "./ids.ts";
import type { ThrottleGroup } from "./limits.ts";
import type { MockRequest } from "./read-request.ts";
import type { Sessions, Tokens } from "./sessions.ts";
import type { Answer } from "./strapi-answer.ts";
import type { Store, UserRecord } from "./store.ts";
import type { Throttle } from "./throttle.ts";

/** What the mock holds for one run of the demo: "Start again" replaces all of it. */
export interface World {
  readonly store: Store;
  readonly sessions: Sessions;
  readonly throttle: Throttle;
  /** The browser's cookie jar, for the one cookie the identity API sets: the HttpOnly refresh token. */
  readonly jar: { refresh: string | undefined };
  /** Resolves once the demo account is seeded. */
  readonly ready: Promise<void>;
  /** How many sessions of other devices the page has opened. */
  devices: number;
}

export interface RouteContext {
  readonly world: World;
  readonly clock: Pick<Clock, "now">;
  readonly ids: IdSource;
  readonly request: MockRequest;
  /** The decoded segments the route's pattern captured, or undefined for one that does not decode. */
  readonly params: readonly (string | undefined)[];
  /** The refresh cookie the request carried: only with `credentials: "include"`, as a browser sends it. */
  readonly cookie: string | undefined;
  /** The authenticated route's account. */
  readonly user: () => UserRecord;
  /** The session behind the request's access token. */
  readonly currentSession: () => string | undefined;
  readonly bearer: () => string | undefined;
  /** Whether the refresh token goes in the cookie, as the client asks for. */
  readonly cookieMode: () => boolean;
  /** Whether the request came from a page the refresh cookie may be taken from. */
  readonly fromOwnPage: () => boolean;
  /** Counts a failed attempt in the group's bucket: the 429 to answer instead once it is full. */
  readonly refuseFailure: (group: ThrottleGroup) => Answer | undefined;
  /** Tokens in the body, or the refresh token in the cookie in cookie mode. */
  readonly tokenAnswer: (tokens: Tokens, extra?: Readonly<Record<string, unknown>>) => Answer;
  /** The password's digest, unless "Start again" came while it was computed. */
  readonly digest: (salt: string, password: string) => Promise<string>;
}

export interface Route {
  readonly method: string;
  readonly pattern: RegExp;
  /** The route as the log names it: a variable segment is written `{name}`. */
  readonly template: string;
  /** A public route that refuses a request carrying a session. */
  readonly guest?: boolean;
  readonly authenticated?: boolean;
  /** The bucket the route counts turns in. */
  readonly throttled?: ThrottleGroup;
  /** The body checks made before the throttle takes a turn: a refused body takes none. */
  readonly validates?: (context: RouteContext) => Answer | undefined;
  readonly handle: (context: RouteContext) => Answer | Promise<Answer>;
}

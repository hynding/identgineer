import type { Clock } from "@identgineer/identity";
import { AUTH_ROUTES } from "./auth-routes.ts";
import type { IdSource } from "./ids.ts";
import {
  ACCESS_TOKEN_SECONDS,
  ADDRESS_THROTTLE_PER_MINUTE,
  THROTTLE_PER_MINUTE,
  type ThrottleGroup,
} from "./limits.ts";
import { digestPassword } from "./password-digest.ts";
import { PROFILE_ROUTES } from "./profile-routes.ts";
import type { MockRequest } from "./read-request.ts";
import type { Route, RouteContext, World } from "./route.ts";
import { SESSION_ROUTES } from "./session-routes.ts";
import {
  forbidden,
  notFound,
  ok,
  tooManyAttempts,
  unauthorized,
  type Answer,
} from "./strapi-answer.ts";
import { folded } from "./auth-routes.ts";
import type { UserRecord } from "./store.ts";
import { field } from "./validate.ts";

export const ROUTES: readonly Route[] = [...AUTH_ROUTES, ...SESSION_ROUTES, ...PROFILE_ROUTES];

/** The groups counted per account the body names, by the field that names it. */
const IDENTIFIED: Partial<Record<ThrottleGroup, string>> = {
  "sign-in": "identifier",
  recovery: "email",
};

const decoded = (segment: string | undefined): string | undefined => {
  if (segment === undefined) return undefined;
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};

export interface Environment {
  readonly clock: Pick<Clock, "now">;
  readonly ids: IdSource;
  /** The origin the mock serves, for the Origin check of the refresh cookie. */
  readonly origin: string;
  /** Throws a network failure when "Start again" came since the request began. */
  readonly stillCurrent: () => void;
}

/** What users-permissions answers: the lifetime of every access token it issues. */
const withExpiresIn = (answer: Answer): Answer => {
  const body = answer.body as { jwt?: unknown } | undefined;
  return typeof body?.jwt === "string"
    ? { ...answer, body: { ...body, expiresIn: ACCESS_TOKEN_SECONDS } }
    : answer;
};

const bearerOf = (request: MockRequest): string | undefined =>
  /^Bearer (.+)$/.exec(request.headers.get("Authorization") ?? "")?.[1];

const contextFor = (
  world: World,
  environment: Environment,
  request: MockRequest,
  params: readonly string[],
): RouteContext => {
  const bearer = bearerOf(request);
  const access = bearer === undefined ? undefined : world.sessions.verify(bearer);
  const throttle = (group: ThrottleGroup): Answer | undefined => {
    const rate = THROTTLE_PER_MINUTE[group];
    const identified = IDENTIFIED[group];
    if (identified === undefined) {
      const wait = world.throttle.take(group, rate);
      return wait === undefined ? undefined : tooManyAttempts(wait);
    }
    const value = field(request.body, identified);
    const name = typeof value === "string" ? folded(value) : "";
    const named = world.throttle.take(`${group}|id:${name}`, rate);
    const ceiling = world.throttle.take(group, Math.max(rate, ADDRESS_THROTTLE_PER_MINUTE));
    if (named === undefined && ceiling === undefined) return undefined;
    return tooManyAttempts(Math.max(named ?? 0, ceiling ?? 0));
  };
  const cookie = request.credentials === "include" ? world.jar.refresh : undefined;
  const cookieMode = (): boolean => request.headers.get("x-strapi-refresh-cookie") === "httpOnly";
  return {
    world,
    clock: environment.clock,
    ids: environment.ids,
    request,
    params: params.map(decoded),
    cookie,
    user: (): UserRecord => {
      const user = access === undefined ? undefined : world.store.users.get(access.userId);
      if (user === undefined) throw new Error("the route is not authenticated");
      return user;
    },
    currentSession: () => access?.sessionId,
    bearer: () => bearer,
    cookieMode,
    fromOwnPage: () => {
      const origin = request.headers.get("Origin");
      if (origin === null) {
        return (
          request.headers.has("X-Requested-With") || request.headers.has("x-strapi-refresh-cookie")
        );
      }
      return origin === environment.origin;
    },
    refuseFailure: throttle,
    tokenAnswer: (tokens, extra = {}) =>
      cookieMode()
        ? ok({ jwt: tokens.jwt, ...extra }, { cookie: { value: tokens.refreshToken } })
        : ok({ ...tokens, ...extra }),
    digest: async (salt, password) => {
      const digest = await digestPassword(salt, password);
      environment.stillCurrent();
      return digest;
    },
  };
};

/** users-permissions' gates in its order: credentials, body checks, then the throttle's turn. */
const gate = (route: Route, context: RouteContext, request: MockRequest): Answer | undefined => {
  const header = request.headers.get("Authorization");
  const verified = (): boolean => {
    try {
      context.user();
      return true;
    } catch {
      return false;
    }
  };
  if (route.guest === true && header !== null) return verified() ? forbidden() : unauthorized();
  if (route.authenticated === true) {
    if (header === null) return forbidden();
    if (!verified()) return unauthorized();
  }
  const invalid = route.validates?.(context);
  if (invalid !== undefined) return invalid;
  return route.throttled === undefined ? undefined : context.refuseFailure(route.throttled);
};

export interface Responded {
  readonly answer: Answer;
  /** The route's template, for the log; undefined when no route matched. */
  readonly template: string | undefined;
}

/** Finds the route of a request and answers it, with the cookie it sets taken into the jar. */
export const respond = async (
  world: World,
  environment: Environment,
  request: MockRequest,
  refusal: Answer | undefined,
): Promise<Responded> => {
  for (const route of ROUTES) {
    const match = route.method === request.method ? route.pattern.exec(request.path) : null;
    if (match === null) continue;
    // A body refused is answered by the route's place in the stack, after the router found it.
    if (refusal !== undefined) return { answer: refusal, template: route.template };
    const context = contextFor(world, environment, request, match.slice(1));
    const answer = withExpiresIn(gate(route, context, request) ?? (await route.handle(context)));
    environment.stillCurrent();
    // A browser keeps cookies only from a request that asked to include them.
    if (request.credentials === "include" && answer.cookie !== undefined) {
      world.jar.refresh = answer.cookie.value ?? undefined;
    }
    return { answer, template: route.template };
  }
  return { answer: notFound(), template: undefined };
};

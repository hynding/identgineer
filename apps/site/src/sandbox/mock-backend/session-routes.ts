import type { Route, RouteContext } from "./route.ts";
import { applicationError, notFound, ok, strapiError, type Answer } from "./strapi-answer.ts";
import { field } from "./validate.ts";

/** The refresh token the request presents: the cookie first, then the body. */
const presented = (context: RouteContext): string | undefined => {
  if (context.cookie !== undefined && context.cookie !== "") return context.cookie;
  const token = field(context.request.body, "refreshToken");
  return typeof token === "string" && token !== "" ? token : undefined;
};

const refresh: Route = {
  method: "POST",
  pattern: /^\/api\/auth\/refresh$/,
  template: "/api/auth/refresh",
  guest: true,
  handle: (context) => {
    // Only a refresh that rotates nothing takes a turn, so a valid token is never refused.
    const failed = (answer: Answer): Answer => context.refuseFailure("refresh") ?? answer;
    if (context.cookie !== undefined && !context.fromOwnPage()) {
      return failed(
        strapiError(403, "ForbiddenError", "The refresh cookie is not accepted from this origin"),
      );
    }
    const token = presented(context);
    if (token === undefined) {
      return failed(strapiError(400, "BadRequestError", "Missing refresh token"));
    }
    const tokens = context.world.sessions.rotate(token);
    if (tokens === undefined) {
      return failed(strapiError(401, "UnauthorizedError", "Invalid refresh token"));
    }
    return context.tokenAnswer(tokens);
  },
};

const logout: Route = {
  method: "POST",
  pattern: /^\/api\/auth\/logout$/,
  template: "/api/auth/logout",
  authenticated: true,
  handle: (context) => {
    const { sessions } = context.world;
    const user = context.user();
    const cookieSession = sessions.sessionOf(presented(context) ?? "");
    if (field(context.request.body, "scope") === "all") {
      sessions.invalidate(user.id);
    } else {
      // The access token names the caller's own session; the cookie may be another tab's.
      const session = context.currentSession();
      if (session === undefined || !sessions.revoke(user.id, session)) {
        const token = context.bearer();
        if (token !== undefined) sessions.dropAccessToken(token);
      }
    }
    // The cookie is cleared only when its session was the one ended, or was unusable already.
    const cookieEnded = cookieSession === undefined || !sessions.exists(cookieSession.id);
    return ok({ ok: true }, context.cookieMode() && cookieEnded ? { cookie: { value: null } } : {});
  },
};

const list: Route = {
  method: "GET",
  pattern: /^\/api\/auth\/sessions$/,
  template: "/api/auth/sessions",
  authenticated: true,
  handle: (context) => {
    const current = context.currentSession();
    const data = context.world.sessions
      .of(context.user().id)
      .map((session) => ({
        id: session.id,
        ...(session.deviceName === null ? {} : { deviceName: session.deviceName }),
        current: session.id === current,
        ...(session.loginAt === null ? {} : { loginAt: new Date(session.loginAt).toISOString() }),
        lastActiveAt: new Date(session.lastActiveAt).toISOString(),
      }))
      // camis' order: the current session, then the latest used (a stable sort keeps ties in order).
      .sort(
        (a, b) =>
          Number(b.current) - Number(a.current) || b.lastActiveAt.localeCompare(a.lastActiveAt),
      );
    return ok({ data });
  },
};

const revoke: Route = {
  method: "DELETE",
  pattern: /^\/api\/auth\/sessions\/([^/]+)$/,
  template: "/api/auth/sessions/{sessionId}",
  authenticated: true,
  handle: (context) => {
    const id = context.params[0];
    // An id that is another account's, or is not there, or does not decode, is one answer.
    if (id === undefined || !context.world.sessions.revoke(context.user().id, id)) {
      return notFound("Session not found");
    }
    return ok({ data: {} });
  },
};

/** The demo has no provider, so every provider is switched off, as a backend with none says. */
const disabled = (): Answer => applicationError("This provider is disabled");

const connect: Route = {
  method: "GET",
  pattern: /^\/api\/connect\/([^/]+)$/,
  template: "/api/connect/{provider}",
  guest: true,
  handle: disabled,
};

const providerCallback: Route = {
  method: "GET",
  pattern: /^\/api\/auth\/([^/]+)\/callback$/,
  template: "/api/auth/{provider}/callback",
  guest: true,
  handle: disabled,
};

export const SESSION_ROUTES: readonly Route[] = [
  refresh,
  logout,
  list,
  revoke,
  connect,
  providerCallback,
];

import { ACCOUNTS_PER_PAGE, MAX_IDENTIFIER_CHARACTERS, RESET_CODE_MINUTES } from "./limits.ts";
import type { Route, RouteContext } from "./route.ts";
import { applicationError, ok, strapiError, type Answer } from "./strapi-answer.ts";
import type { UserRecord } from "./store.ts";
import { wireUser } from "./users.ts";
import { characters, field, text, validate } from "./validate.ts";

/** The name every session the visitor opens in this page goes by in the session list. */
export const THIS_BROWSER = "This browser";

const REGISTER_KEYS = ["username", "email", "password"];
const BAD_LOGIN = "Invalid identifier or password";

/** A login's answer: the refresh token in the body, or in the cookie when one is asked for. */
const loginAnswer = (context: RouteContext, user: UserRecord): Answer => {
  const tokens = context.world.sessions.open(user.id, {
    deviceName: THIS_BROWSER,
    loginAt: context.clock.now(),
  });
  return context.tokenAnswer(tokens, { user: wireUser(user) });
};

/** A password change or reset ends every session and opens one, with no device name or sign-in time. */
const reissue = (context: RouteContext, user: UserRecord): Answer => {
  context.world.sessions.invalidate(user.id);
  const tokens = context.world.sessions.open(user.id, null);
  return ok({ ...tokens, user: wireUser(user) });
};

/**
 * camis' StrapiRateLimits::folded: trimmed, compatibility decomposition, combining marks stripped,
 * case folded. A fullwidth or small "@" folds to "@". It names the throttle's bucket for an account.
 */
export const folded = (name: string): string =>
  name
    .replace(/^[ \t\n\r\0\v]+|[ \t\n\r\0\v]+$/g, "")
    .normalize("NFKD")
    .replace(/\p{Mn}+/gu, "")
    .toUpperCase()
    .toLowerCase();

/** Keeps no password: a new salt and the digest of what was typed. */
const setPassword = async (
  context: RouteContext,
  user: UserRecord,
  password: string,
): Promise<void> => {
  const salt = context.ids.next("salt");
  const digest = await context.digest(salt, password);
  user.salt = salt;
  user.digest = digest;
};

const matchesPassword = async (
  context: RouteContext,
  user: UserRecord,
  password: string,
): Promise<boolean> => (await context.digest(user.salt, password)) === user.digest;

const register: Route = {
  method: "POST",
  pattern: /^\/api\/auth\/local\/register$/,
  template: "/api/auth/local/register",
  guest: true,
  throttled: "register",
  handle: async (context) => {
    const { store } = context.world;
    const body = context.request.body;
    const unknown = Object.keys(body).filter((key) => !REGISTER_KEYS.includes(key));
    if (unknown.length > 0) {
      return strapiError(400, "ValidationError", `Invalid parameters: ${unknown.join(", ")}`);
    }
    const failure = validate(body, {
      email: ["string", "required", "email", "max:255"],
      username: ["string", "required", "max:255"],
      password: ["string", "required", "maxPassword"],
    });
    if (failure !== undefined) return failure;
    const email = text(field(body, "email")).toLowerCase();
    const username = text(field(body, "username"));
    // A username that is another address would be taken for that account at sign-in.
    if (folded(username).includes("@") && folded(username) !== folded(email)) {
      return strapiError(
        400,
        "ValidationError",
        "username must not be an email address other than the one registering",
      );
    }
    const taken = applicationError("Email or Username are already taken");
    // Not an ApplicationError, which the client reads as the neutral "check your email" of a taken name.
    const full = strapiError(
      507,
      "InsufficientStorageError",
      `This demo holds at most ${String(ACCOUNTS_PER_PAGE)} accounts. Choose "Start again" to clear them.`,
    );
    const refusal = (): Answer | undefined => {
      if (store.nameTaken(email) || store.nameTaken(username)) return taken;
      return store.users.size >= ACCOUNTS_PER_PAGE ? full : undefined;
    };
    const early = refusal();
    if (early !== undefined) return early;
    const salt = context.ids.next("salt");
    const digest = await context.digest(salt, text(field(body, "password")));
    // Another registration may have taken the name, or the last place, while the digest was computed.
    const late = refusal();
    if (late !== undefined) return late;
    const user = store.addUser({ username, email, salt, digest, createdAt: context.clock.now() });
    const tokens = context.world.sessions.open(user.id, {
      deviceName: THIS_BROWSER,
      loginAt: context.clock.now(),
    });
    return ok({ ...tokens, user: wireUser(user) });
  },
};

const login: Route = {
  method: "POST",
  pattern: /^\/api\/auth\/local$/,
  template: "/api/auth/local",
  guest: true,
  throttled: "sign-in",
  validates: (context) => {
    const body = context.request.body;
    const failure = validate(body, {
      identifier: ["string", "required"],
      password: ["string", "required"],
    });
    if (failure !== undefined) return failure;
    // Longer than any account's name: refused before a turn is taken or a lookup made.
    return characters(text(field(body, "identifier"))) > MAX_IDENTIFIER_CHARACTERS
      ? strapiError(400, "ValidationError", BAD_LOGIN)
      : undefined;
  },
  handle: async (context) => {
    const body = context.request.body;
    const user = context.world.store.findAccount(text(field(body, "identifier")));
    // An account that is not there is digested for too, so the two cases take as long.
    const digest = await context.digest(user?.salt ?? "", text(field(body, "password")));
    if (user === undefined) return strapiError(400, "ValidationError", BAD_LOGIN);
    if (digest !== user.digest) return strapiError(400, "ValidationError", BAD_LOGIN);
    return loginAnswer(context, user);
  },
};

const forgotPassword: Route = {
  method: "POST",
  pattern: /^\/api\/auth\/forgot-password$/,
  template: "/api/auth/forgot-password",
  guest: true,
  throttled: "recovery",
  validates: (context) =>
    validate(context.request.body, { email: ["string", "required", "email"] }),
  handle: (context) => {
    const { store } = context.world;
    // The same answer whether or not the account exists; only an account is mailed.
    const user = store.findByEmail(text(field(context.request.body, "email")));
    if (user !== undefined) {
      const now = context.clock.now();
      store.issueResetCode(
        user,
        context.ids.next("reset-code"),
        now,
        now + RESET_CODE_MINUTES * 60_000,
      );
    }
    return ok({ ok: true });
  },
};

const resetPassword: Route = {
  method: "POST",
  pattern: /^\/api\/auth\/reset-password$/,
  template: "/api/auth/reset-password",
  guest: true,
  throttled: "password-reset",
  handle: async (context) => {
    const body = context.request.body;
    const failure = validate(body, {
      password: ["string", "required", "maxPassword"],
      passwordConfirmation: ["string", "required", "same:password"],
      code: ["string", "required"],
    });
    if (failure !== undefined) return failure;
    // A wrong, used or expired code is the same answer, so none tells which it was.
    const user = context.world.store.takeResetCode(text(field(body, "code")), context.clock.now());
    if (user === undefined) return strapiError(400, "ValidationError", "Incorrect code provided");
    await setPassword(context, user, text(field(body, "password")));
    return reissue(context, user);
  },
};

const changePassword: Route = {
  method: "POST",
  pattern: /^\/api\/auth\/change-password$/,
  template: "/api/auth/change-password",
  authenticated: true,
  throttled: "password-change",
  handle: async (context) => {
    const user = context.user();
    const body = context.request.body;
    const failure = validate(body, {
      password: ["string", "required", "maxPassword"],
      passwordConfirmation: ["string", "required", "same:password"],
      currentPassword: ["string", "required"],
    });
    if (failure !== undefined) return failure;
    const current = text(field(body, "currentPassword"));
    const next = text(field(body, "password"));
    if (!(await matchesPassword(context, user, current))) {
      return strapiError(400, "ValidationError", "The provided current password is invalid");
    }
    if (current === next) {
      return strapiError(
        400,
        "ValidationError",
        "Your new password must be different than your current password",
      );
    }
    await setPassword(context, user, next);
    return reissue(context, user);
  },
};

const me: Route = {
  method: "GET",
  pattern: /^\/api\/users\/me$/,
  template: "/api/users/me",
  authenticated: true,
  handle: (context) => ok(wireUser(context.user())),
};

export const AUTH_ROUTES: readonly Route[] = [
  register,
  login,
  forgotPassword,
  resetPassword,
  changePassword,
  me,
];

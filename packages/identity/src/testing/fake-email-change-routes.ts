import { notFound, ok, strapiError, validationError, type FakeResponse } from "./fake-http.ts";
import type { FakeRoute, RouteContext } from "./fake-route.ts";
import type { FakeEmailChange, FakeUser } from "./fake-store.ts";

// The change of an account's address as cms/protected answers it on both targets
// (App\Accounts\EmailChanges): a change waits LIFETIME_MS for the link mailed to the new address,
// and an account asks, or resends, at most PER_HOUR times an hour.

const LIFETIME_MS = 30 * 60_000;
const PER_HOUR = 5;
const HOUR_MS = 3_600_000;
const WRONG_PASSWORD = "The provided current password is invalid";
const REFUSED_LINK = "This link is not valid, or has expired";

/** One `@`, something before it, a dot inside the part after it, no whitespace, at most 254 characters. */
const isAddress = (value: unknown): value is string => {
  if (typeof value !== "string" || /\s/.test(value) || Array.from(value).length > 254) return false;
  const at = value.indexOf("@");
  if (at <= 0 || at !== value.lastIndexOf("@")) return false;
  const domain = value.slice(at + 1);
  return domain.length > 2 && domain.slice(1, -1).includes(".");
};

const emailError = (message: string): FakeResponse =>
  validationError([{ field: "email", message }]);

const heldByAnother = (context: RouteContext, email: string, user: FakeUser): boolean =>
  context.store.findUser((other) => other.id !== user.id && other.email === email) !== undefined;

const stillValid = (context: RouteContext, user: FakeUser): FakeEmailChange | undefined => {
  const change = user.emailChange;
  return change !== undefined &&
    change.expiresAt > context.store.now() &&
    change.password === user.password
    ? change
    : undefined;
};

/** Counts the attempt: the 429 to answer once the account has made PER_HOUR this hour. */
const countAttempt = (context: RouteContext, user: FakeUser): FakeResponse | undefined => {
  const now = context.store.now();
  const recent = (user.emailChangeAttempts ?? []).filter((time) => time > now - HOUR_MS);
  recent.push(now);
  user.emailChangeAttempts = recent;
  if (recent.length <= PER_HOUR) return undefined;
  const retryAfter = Math.max(1, Math.ceil(((recent[0] ?? now) + HOUR_MS - now) / 1000));
  return {
    ...strapiError(429, "RateLimitError", "Too many requests, please try again later."),
    headers: { "Retry-After": String(retryAfter) },
  };
};

const issue = (context: RouteContext, user: FakeUser, email: string): FakeResponse => {
  const serial = String(context.store.next());
  const expiresAt = context.store.now() + LIFETIME_MS;
  user.emailChange = {
    documentId: `change${serial}`,
    email,
    code: heldByAnother(context, email, user) ? undefined : `c${serial.padStart(42, "0")}`,
    expiresAt,
    password: user.password,
  };
  return ok({ data: { email, expiresAt: new Date(expiresAt).toISOString() } });
};

const request: FakeRoute = {
  method: "POST",
  path: /^\/api\/account\/email-change$/,
  authenticated: true,
  handle: (context) => {
    const user = context.user();
    const { email, password } = context.jsonBody();
    if (!isAddress(email)) return emailError("email must be a valid email");
    const limited = countAttempt(context, user);
    if (limited !== undefined) return limited;
    if (typeof password !== "string" || password === "" || password !== user.password) {
      return strapiError(400, "ValidationError", WRONG_PASSWORD);
    }
    const address = email.toLowerCase();
    if (address === user.email) return emailError("email is the account's address already");
    return issue(context, user, address);
  },
};

const resend: FakeRoute = {
  method: "POST",
  path: /^\/api\/account\/email-change\/resend$/,
  authenticated: true,
  handle: (context) => {
    const user = context.user();
    const limited = countAttempt(context, user);
    if (limited !== undefined) return limited;
    const change = stillValid(context, user);
    return change === undefined
      ? notFound("No change of address is waiting")
      : issue(context, user, change.email);
  },
};

const confirm: FakeRoute = {
  method: "POST",
  path: /^\/api\/account\/email-change\/confirm$/,
  handle: (context) => {
    const { token } = context.jsonBody();
    const refused = strapiError(400, "ValidationError", REFUSED_LINK);
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token)) return refused;
    const user = context.store.findUser((candidate) => candidate.emailChange?.code === token);
    if (user === undefined) return refused;
    const change = stillValid(context, user);
    delete user.emailChange;
    if (change === undefined || heldByAnother(context, change.email, user)) return refused;
    if (user.username === user.email) user.username = change.email;
    user.email = change.email;
    context.store.invalidate(user.id);
    context.store.dropLastingTokens(user.id);
    return ok({ data: { email: change.email } });
  },
};

const list: FakeRoute = {
  method: "GET",
  path: /^\/api\/email-changes$/,
  authenticated: true,
  handle: (context) => {
    const change = context.user().emailChange;
    const data =
      change === undefined
        ? []
        : [
            {
              documentId: change.documentId,
              newEmail: change.email,
              expiresAt: new Date(change.expiresAt).toISOString(),
            },
          ];
    return ok({
      data,
      meta: { pagination: { page: 1, pageSize: 25, pageCount: 1, total: data.length } },
    });
  },
};

// Another account's change, or none, is answered 204 alike and kept, as camis answers a delete.
const cancel: FakeRoute = {
  method: "DELETE",
  path: /^\/api\/email-changes\/([^/]+)$/,
  authenticated: true,
  handle: (context) => {
    const user = context.user();
    if (user.emailChange?.documentId === context.params[0]) delete user.emailChange;
    return { status: 204 };
  },
};

export const EMAIL_CHANGE_ROUTES: readonly FakeRoute[] = [request, resend, confirm, list, cancel];

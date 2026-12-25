import { notFound, ok, strapiError, validationError, type FakeResponse } from "./fake-http.ts";
import type { FakeRoute, RouteContext } from "./fake-route.ts";
import type { FakeEmailChange, FakeUser } from "./fake-store.ts";

// The change of an account's address as the one camis generates answers it on both targets
// (accounts.emailChange, cms/camis.json): a change waits LIFETIME_MS for the link mailed to the new
// address, an account asks, or resends, at most PER_HOUR times an hour, and one address is mailed at
// most MAILS_PER_HOUR times an hour, whoever asks.

const LIFETIME_MS = 30 * 60_000;
const PER_HOUR = 5;
const MAILS_PER_HOUR = 3;
const HOUR_MS = 3_600_000;
const WRONG_PASSWORD = "The provided current password is invalid";
const REFUSED_LINK = "This link is not valid, or has expired";

const NOT_AN_ADDRESS =
  "email must be a valid email in ASCII, an international domain in its xn-- form";

const ATOM = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+";
const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const ADDRESS = new RegExp(
  String.raw`^(?=.{1,64}@)${ATOM}(?:\.${ATOM})*@(?:${LABEL}\.)+(?!\d+$)${LABEL}$`,
);

/** The address as kept, in lower case, or undefined for one that is not plain ASCII. */
const storedAddress = (value: unknown): string | undefined => {
  // ASCII before lower-casing, which maps some letters outside it into it.
  if (typeof value !== "string" || value.length > 254 || !/^[\x21-\x7e]*$/.test(value)) {
    return undefined;
  }
  const address = value.toLowerCase();
  return ADDRESS.test(address) ? address : undefined;
};

const emailError = (message: string): FakeResponse =>
  validationError([{ field: "email", message }]);

const heldByAnother = (context: RouteContext, email: string, user: FakeUser): boolean =>
  context.store.findUser(
    (other) => other.id !== user.id && [other.email, other.username.toLowerCase()].includes(email),
  ) !== undefined;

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

/** The mails to each address, by the backend that sent them. */
const mailed = new WeakMap<RouteContext["store"], Map<string, number[]>>();

/** Counts a mail to the address: whether it is sent. */
const mailable = (context: RouteContext, email: string): boolean => {
  const now = context.store.now();
  const mails = mailed.get(context.store) ?? new Map<string, number[]>();
  mailed.set(context.store, mails);
  const recent = (mails.get(email) ?? []).filter((time) => time > now - HOUR_MS);
  recent.push(now);
  mails.set(email, recent);
  return recent.length <= MAILS_PER_HOUR;
};

const issue = (context: RouteContext, user: FakeUser, email: string): FakeResponse => {
  const sent = mailable(context, email);
  const waiting = stillValid(context, user);
  // No mail will hold another code, so the one mailed stays good.
  if (!sent && waiting?.email === email) {
    return ok({ data: { email, expiresAt: new Date(waiting.expiresAt).toISOString() } });
  }
  const serial = String(context.store.next());
  const expiresAt = context.store.now() + LIFETIME_MS;
  user.emailChange = {
    documentId: `change${serial}`,
    email,
    code: !sent || heldByAnother(context, email, user) ? undefined : `c${serial.padStart(42, "0")}`,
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
    const address = storedAddress(email);
    if (address === undefined) return emailError(NOT_AN_ADDRESS);
    const limited = countAttempt(context, user);
    if (limited !== undefined) return limited;
    if (typeof password !== "string" || password === "" || password !== user.password) {
      return strapiError(400, "ValidationError", WRONG_PASSWORD);
    }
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
    const user = context.user();
    const change = user.emailChange;
    // One that expired is listed until the next ask; a new password takes it away.
    const data =
      change === undefined || change.password !== user.password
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

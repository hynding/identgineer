import type { ClientContext } from "./client-context.ts";
import {
  announceEmailChange,
  watchEmailChange,
  type EmailChangeWatch,
} from "./email-change-notices.ts";
import { IdentityError } from "./identity-error.ts";
import { errorName, failureOf } from "./map-error.ts";
import {
  MAX_CODE_CHARACTERS,
  isCheckedPassword,
  isEmail,
  isFilled,
  isTextWithin,
  requireObject,
  requireValid,
} from "./input-checks.ts";
import { readErrorEnvelope } from "./shapes.ts";
import type { ApiResponse } from "./transport.ts";
import { currentUser } from "./session-operations.ts";

export interface EmailChangeInput {
  /** The new address. */
  readonly email: string;
  /** The account's current password: a copied token alone changes nothing. */
  readonly password: string;
}

/** A change of address waiting for its link to be followed, until `expiresAt` (ISO 8601). */
export interface PendingEmailChange {
  readonly email: string;
  readonly expiresAt: string;
}

export interface ConfirmEmailChangeInput {
  /** The code from the link mailed to the new address. */
  readonly code: string;
}

export interface EmailChanged {
  /** The account's address now. */
  readonly email: string;
}

// camis' words for a wrong password, as Strapi's change of password says it.
const WRONG_PASSWORD = "The provided current password is invalid";
// RFC 5321's longest address, which the CMS keeps.
const MAX_ADDRESS_CHARACTERS = 254;
const PATH = "/api/account/email-change";

const isAddress = (value: unknown): value is string =>
  isEmail(value) && isTextWithin(value, MAX_ADDRESS_CHARACTERS);

/** The `{ email, expiresAt }` the CMS answers a change with, frozen, or undefined. */
const pendingOf = (email: unknown, expiresAt: unknown): PendingEmailChange | undefined =>
  typeof email === "string" && typeof expiresAt === "string" && !Number.isNaN(Date.parse(expiresAt))
    ? Object.freeze({ email, expiresAt })
    : undefined;

const dataOf = (response: ApiResponse): unknown =>
  typeof response.body === "object" && response.body !== null
    ? (response.body as { data?: unknown }).data
    : undefined;

const answeredChange = (response: ApiResponse): PendingEmailChange => {
  const data = dataOf(response) as { email?: unknown; expiresAt?: unknown } | null | undefined;
  const pending = pendingOf(data?.email, data?.expiresAt);
  if (pending === undefined) throw new IdentityError("unknown");
  return pending;
};

/**
 * Asks for the signed-in account's address to become `email`: the CMS mails a link to it and
 * tells the current address. Nothing changes until the link is followed (`confirmEmailChange`).
 * The answer is the same whether or not another account holds the address.
 */
export const requestEmailChange =
  (context: ClientContext) =>
  async (input: EmailChangeInput): Promise<PendingEmailChange> => {
    requireObject(input);
    const current = context.session.getState();
    const currentEmail = current.status === "signed-in" ? current.user.email.toLowerCase() : "";
    requireValid(
      {
        email: isAddress(input.email) && input.email.toLowerCase() !== currentEmail,
        password: isFilled(input.password) && isCheckedPassword(input.password),
      },
      { nameFields: true },
    );
    context.throttle.check();
    const response = await context.authorizedRequest({
      method: "POST",
      path: PATH,
      body: { email: input.email, password: input.password },
    });
    if (
      response.status === 400 &&
      errorName(response) === "ValidationError" &&
      readErrorEnvelope(response.body)?.message === WRONG_PASSWORD
    ) {
      context.throttle.signInFailed();
      throw new IdentityError("invalid-credentials");
    }
    if (!response.ok) throw failureOf(response, context.clock.now(), ["email"]);
    announceEmailChange(context);
    return answeredChange(response);
  };

/**
 * The change waiting for its link, or null when none is (or it has expired). With a `watch`, it
 * also tells of each change another tab makes to it from now on, whether this look succeeds or not.
 */
export const pendingEmailChange =
  (context: ClientContext) =>
  async (watch?: EmailChangeWatch): Promise<PendingEmailChange | null> => {
    if (watch !== undefined) watchEmailChange(context, watch);
    const response = await context.authorizedRequest({
      method: "GET",
      path: "/api/email-changes?fields[0]=newEmail&fields[1]=expiresAt",
    });
    if (!response.ok) throw failureOf(response, context.clock.now());
    const rows = dataOf(response);
    if (!Array.isArray(rows)) throw new IdentityError("unknown");
    for (const row of rows as { newEmail?: unknown; expiresAt?: unknown }[]) {
      const pending = pendingOf(row.newEmail, row.expiresAt);
      if (pending !== undefined && Date.parse(pending.expiresAt) > context.clock.now()) {
        return pending;
      }
    }
    return null;
  };

/** Mails a new link for the change waiting (the old one stops working), or null when none is. */
export const resendEmailChange =
  (context: ClientContext) => async (): Promise<PendingEmailChange | null> => {
    const response = await context.authorizedRequest({ method: "POST", path: `${PATH}/resend` });
    if (response.status === 404) return null;
    if (!response.ok) throw failureOf(response, context.clock.now());
    announceEmailChange(context);
    return answeredChange(response);
  };

/** Cancels the change waiting, if any: its link then changes nothing. */
export const cancelEmailChange = (context: ClientContext) => async (): Promise<void> => {
  const listed = await context.authorizedRequest({
    method: "GET",
    path: "/api/email-changes?fields[0]=expiresAt",
  });
  if (!listed.ok) throw failureOf(listed, context.clock.now());
  const rows = dataOf(listed);
  if (!Array.isArray(rows)) throw new IdentityError("unknown");
  for (const row of rows as { documentId?: unknown }[]) {
    if (typeof row.documentId !== "string") throw new IdentityError("unknown");
    const response = await context.authorizedRequest({
      method: "DELETE",
      path: `/api/email-changes/${encodeURIComponent(row.documentId)}`,
    });
    if (!response.ok && response.status !== 404) {
      throw failureOf(response, context.clock.now());
    }
    announceEmailChange(context);
  }
};

/**
 * Follows the link: changes the account's address with the mailed code alone, no session needed.
 * The CMS ends every session of the account, so a tab signed in as it is signed out. A used,
 * expired, replaced, cancelled or guessed code is `invalid-credentials`, alike.
 */
export const confirmEmailChange =
  (context: ClientContext) =>
  async (input: ConfirmEmailChangeInput): Promise<EmailChanged> => {
    requireObject(input);
    requireValid(
      { code: isFilled(input.code) && isTextWithin(input.code, MAX_CODE_CHARACTERS) },
      { nameFields: false },
    );
    const response = await context.transport.send({
      method: "POST",
      path: `${PATH}/confirm`,
      body: { token: input.code },
    });
    if (response.status === 400 && errorName(response) === "ValidationError") {
      throw new IdentityError("invalid-credentials");
    }
    if (!response.ok) throw failureOf(response, context.clock.now());
    announceEmailChange(context);
    const data = dataOf(response) as { email?: unknown } | null | undefined;
    if (typeof data?.email !== "string") throw new IdentityError("unknown");
    // A tab signed in as the account finds its session ended, and is signed out by it.
    if (context.session.getState().status === "signed-in") {
      await currentUser(context)().catch(() => undefined);
    }
    return Object.freeze({ email: data.email });
  };

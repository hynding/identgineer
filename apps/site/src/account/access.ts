import type { IdentityStatus, SignOutReason } from "@identgineer/components";
import type { AccountRoute } from "../routes.ts";
import { nextPath, signInHref } from "./next-path.ts";

export interface AccessInput {
  readonly route: AccountRoute;
  /** Whether the build names a backend at all. */
  readonly backend: boolean;
  readonly status: IdentityStatus;
  /** Whether the restore of the session could not reach the server, the status still unknown. */
  readonly unreachable: boolean;
  /** The address's query, which may name where a sign-in leads. */
  readonly search: string;
  /** Why the visitor is signed out: `user` for a sign-out made in this tab. */
  readonly reason?: SignOutReason;
  /** How a sign-out made on this page went, once it has answered. */
  readonly signOut?: "signed-out" | "superseded" | "server-unreachable";
  /**
   * Whether the visitor signed in on the registration page by registering. That session's refresh
   * token came back in the answer's body, so it lives in this page's memory only and ends with it.
   */
  readonly registeredHere?: boolean;
}

export type Access =
  | { readonly kind: "no-backend" }
  | { readonly kind: "checking" }
  | { readonly kind: "unreachable" }
  | { readonly kind: "show" }
  | { readonly kind: "signing-out" }
  | { readonly kind: "signed-out-unreachable" }
  | { readonly kind: "registered" }
  | { readonly kind: "redirect"; readonly to: string };

const SIGN_IN = "/account/sign-in/";

/**
 * What an account page shows, from who is signed in. A page for signed-in visitors sends anyone
 * else to sign in, carrying the page; sign-in and registration send a signed-in visitor on; the
 * password reset is shown to anyone, at once, since it needs no session. Nothing is shown as one
 * visitor's before the session is known. A sign-out made on a signed-in page keeps the visitor
 * there until it has answered, so that a server it could not reach, which may keep the session
 * alive, is said where it happened. A visitor who has just registered stays on the registration page:
 * that session ends with the page, so sending them on would sign them out. This is a convenience, not access control: the backend refuses
 * every request without a valid token.
 */
export function accessOf(input: AccessInput): Access {
  const { route, backend, status, unreachable, search } = input;
  if (!backend) return { kind: "no-backend" };
  if (route.access === "anyone") return { kind: "show" };
  if (status === "unknown") return { kind: unreachable ? "unreachable" : "checking" };
  if (route.access === "signed-in") {
    if (status === "signed-in") return { kind: "show" };
    if (input.reason !== "user") return { kind: "redirect", to: signInHref(route.path) };
    if (input.signOut === undefined) return { kind: "signing-out" };
    return input.signOut === "server-unreachable"
      ? { kind: "signed-out-unreachable" }
      : { kind: "redirect", to: SIGN_IN };
  }
  if (status === "signed-out") return { kind: "show" };
  if (route.view === "register" && input.registeredHere === true) return { kind: "registered" };
  return { kind: "redirect", to: nextPath(search) };
}

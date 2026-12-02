import type { IdentityStatus } from "@identgineer/components";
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
}

export type Access =
  | { readonly kind: "no-backend" }
  | { readonly kind: "checking" }
  | { readonly kind: "unreachable" }
  | { readonly kind: "show" }
  | { readonly kind: "redirect"; readonly to: string };

/**
 * What an account page shows, from who is signed in. A page for signed-in visitors sends anyone
 * else to sign in, carrying the page; sign-in and registration send a signed-in visitor on; the
 * password reset is shown to anyone, at once, since it needs no session. Nothing is shown as one
 * visitor's before the session is known. This is a convenience, not access control: the backend
 * refuses every request without a valid token.
 */
export function accessOf({ route, backend, status, unreachable, search }: AccessInput): Access {
  if (!backend) return { kind: "no-backend" };
  if (route.access === "anyone") return { kind: "show" };
  if (status === "unknown") return { kind: unreachable ? "unreachable" : "checking" };
  if (route.access === "signed-in") {
    return status === "signed-in"
      ? { kind: "show" }
      : { kind: "redirect", to: signInHref(route.path) };
  }
  return status === "signed-out" ? { kind: "show" } : { kind: "redirect", to: nextPath(search) };
}

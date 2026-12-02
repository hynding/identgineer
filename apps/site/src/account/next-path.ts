import { safeRedirectPath } from "@identgineer/identity";
import { ROUTES, type RoutePath } from "../routes.ts";

/** Where a sign-in leads when the address names nowhere it may: the account. */
export const ACCOUNT_HOME: RoutePath = "/account/";

const SIGN_IN: RoutePath = "/account/sign-in/";
const NEXT = "next";

/**
 * The pages a sign-in may lead to: every live page of the route table but those a signed-in
 * visitor is sent away from or that need a code of their own (sign-in, registration, the reset).
 * Nothing else is compared, so no spelling of another site, script or path can pass.
 */
const DESTINATIONS: ReadonlySet<string> = new Set(
  ROUTES.flatMap((route) =>
    route.status === "live" &&
    (route.component !== "site-account-page" || route.access === "signed-in")
      ? [route.path]
      : [],
  ),
);

/**
 * Where a sign-in leads, from the address's query: the page `next` names if it is exactly one of
 * the destinations, and the account otherwise (a missing, repeated or unknown value). The path is
 * also held to the identity client's own check of a same-origin path, so a mistake in the table
 * could still not lead off the site.
 */
export function nextPath(search: string): RoutePath {
  const values = new URLSearchParams(search).getAll(NEXT);
  const [asked] = values;
  if (values.length !== 1 || asked === undefined || !DESTINATIONS.has(asked)) return ACCOUNT_HOME;
  return safeRedirectPath(asked, ACCOUNT_HOME) as RoutePath;
}

/** The sign-in a signed-out visitor of a signed-in page is sent to, carrying that page. */
export function signInHref(path: RoutePath): string {
  return path === ACCOUNT_HOME
    ? SIGN_IN
    : `${SIGN_IN}?${new URLSearchParams({ [NEXT]: path }).toString()}`;
}

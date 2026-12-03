import { createIdentityClient, type IdentityClient } from "@identgineer/identity";
import type { SiteBackend } from "./backend.ts";

/** How a restore went: `unreachable` when the server could not be asked and nobody knows yet. */
export type RestoreOutcome = "done" | "unreachable";

interface Attempt {
  readonly outcome: Promise<RestoreOutcome>;
  settled?: RestoreOutcome;
}

const attempts = new WeakMap<IdentityClient, Attempt>();

function attempt(client: IdentityClient): Attempt {
  const started: Attempt = {
    outcome: client.restore().then(
      (state): RestoreOutcome => (state.status === "unknown" ? "unreachable" : "done"),
      (): RestoreOutcome => "unreachable",
    ),
  };
  void started.outcome.then((outcome) => {
    started.settled = outcome;
  });
  attempts.set(client, started);
  return started;
}

/**
 * Resumes the session from the refresh cookie, once for the whole page: the account link and the
 * account page share one attempt, so a page load costs one refresh. After an attempt that could not
 * reach the server it asks again only when told (`retry`: the visitor's "Try again", or the browser
 * back online), sharing a retry already under way, so an unreachable server is never polled.
 */
export function restoreSession(
  client: IdentityClient,
  { retry = false }: { readonly retry?: boolean } = {},
): Promise<RestoreOutcome> {
  if (client.getState().status !== "unknown") return Promise.resolve("done");
  const current = attempts.get(client);
  if (current === undefined) return attempt(client).outcome;
  if (current.settled === "unreachable" && retry) return attempt(client).outcome;
  return current.outcome;
}

let shared: IdentityClient | undefined;

/**
 * The page's one identity client, on the backend's address. It keeps its tokens in memory as the
 * identity package decides, and the refresh cookie the CMS sets resumes the session on the next
 * page, so nothing is stored by the site.
 */
export function pageIdentity(backend: SiteBackend): IdentityClient {
  shared ??= createIdentityClient({ baseUrl: backend.baseUrl });
  return shared;
}

import { REGISTRY } from "@identgineer/variations";
import { generatedRoutes } from "../src/reference/generated-routes.ts";
import { signInHref } from "../src/account/next-path.ts";
import { accountRoutes, prerenderedPages } from "../src/routes.ts";

/** An address the site does not have, which the server answers with the 404 page. */
export const NOT_FOUND_REQUEST = "/no-such-page/";

/**
 * The pages also measured in every other layout: the home page and the longest reading page,
 * which between them hold the shell, the cards and the longest prose. Measuring every page in
 * every layout would take eight times as long, for pages that differ only in their content.
 */
export const LAYOUT_PAGES = ["/", "/identity/"] as const;

/**
 * The pages also measured in the build without a backend, which a deployment does not make but a
 * developer's `pnpm build` does: the home page, a reading page, a component's page, the sign-in
 * page (which says there is no backend) and the 404 page. Every other page is the same in both
 * builds but for the consent banner and the account's forms, which only the build with a backend
 * draws.
 */
export const NO_BACKEND_PAGES: readonly string[] = [
  "/",
  "/identity/",
  "/components/idg-button/",
  "/account/sign-in/",
  NOT_FOUND_REQUEST,
];

/** What the name of a page measured in the build without a backend starts with. */
export const NO_BACKEND = "no-backend:";

/**
 * The address a page of the build with a backend is asked for. A page for a signed-in visitor sends
 * a signed-out one to sign in, once the browser has asked the CMS who is signed in, so it is
 * measured at the page it sends them to: a redirect is not a page load Lighthouse can score, the
 * first page's whole load (the app, the session check) comes before the first paint of the second,
 * which would be the first paint of the page, 2.5 s later (performance 93, in the README). The
 * redirect itself is checked by the browser suites. The address confirmation is opened only from
 * the link a change of address mails, which holds a code, so it is measured with one: without, the
 * page replaces the confirmation it drew from the first paint with a warning
 * (`browser/account-flows.browser.ts` holds that case).
 */
function backendAddress(page: string): string {
  const route = accountRoutes().find((account) => account.path === page);
  if (route?.view === "email") return `${route.path}?code=${MEASURED_EMAIL_CODE}`;
  return route?.access === "signed-in" ? signInHref(route.path) : page;
}

/** A code of the shape a change of address's link holds, which no backend issued. */
const MEASURED_EMAIL_CODE = "Q".repeat(43);

/** A page to measure, by the address it is asked for. */
export interface Target {
  /**
   * What the page is called in the budgets and in what is reported: the address, with its query,
   * which is the page's own address even when it is measured at the one it sends a signed-out
   * visitor to, and `no-backend:` before it for the build without a backend.
   */
  readonly id: string;
  /** The path and query the page is requested at. */
  readonly path: string;
  /** The build the page is served from: the one with a backend a deployment makes, or the one without. */
  readonly build: "default" | "backend";
}

/**
 * Every prerendered page in the build a deployment makes, with a backend and a key the site tracks
 * itself under, in the layout a visitor gets, then the pages of `LAYOUT_PAGES` in each of the other
 * layouts, which the address asks for, then the pages of `NO_BACKEND_PAGES` in the build without.
 */
export function targets(): readonly Target[] {
  const pages = prerenderedPages(generatedRoutes()).map((page) => page.path ?? NOT_FOUND_REQUEST);
  const otherLayouts = REGISTRY.layout.variations
    .map((layout) => layout.id)
    .filter((layout) => layout !== REGISTRY.layout.defaultId);
  const asked = [
    ...pages,
    ...LAYOUT_PAGES.flatMap((page) => otherLayouts.map((layout) => `${page}?idg-layout=${layout}`)),
  ];
  return [
    ...asked.map((page): Target => ({ id: page, path: backendAddress(page), build: "backend" })),
    ...NO_BACKEND_PAGES.map((page): Target => ({
      id: `${NO_BACKEND}${page}`,
      path: page,
      build: "default",
    })),
  ];
}

/** The shards the pages are measured in, as the CI job's matrix names them. */
export const SHARDS = ["1", "2", "3", "4", "5", "6"] as const;

/** The pages of one shard: every page is dealt to the shards in turn, so each has about as many. */
export function shardTargets(shard: string): readonly Target[] {
  const index = (SHARDS as readonly string[]).indexOf(shard);
  if (index < 0) {
    throw new Error(`There is no shard "${shard}"; the shards are ${SHARDS.join(", ")}`);
  }
  return targets().filter((_, position) => position % SHARDS.length === index);
}

/** What is wrong with the shards: a page in none of them, or in more than one. */
export function shardProblems(
  pages: readonly string[],
  shards: Readonly<Record<string, readonly string[]>>,
): string[] {
  const holders = new Map(pages.map((page) => [page, [] as string[]]));
  const problems: string[] = [];
  for (const [shard, held] of Object.entries(shards)) {
    for (const page of held) {
      const found = holders.get(page);
      if (found === undefined) problems.push(`${page}: in ${shard}, but not among the pages`);
      else found.push(shard);
    }
  }
  for (const [page, found] of holders) {
    if (found.length !== 1) {
      problems.push(`${page}: in ${found.length === 0 ? "no shard" : found.join(", ")}`);
    }
  }
  return problems.sort((first, second) => first.localeCompare(second));
}

/** A name for a page that is safe in a file name: its address with the slashes and query run together. */
export function slugOf(target: Target): string {
  return target.id.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home";
}

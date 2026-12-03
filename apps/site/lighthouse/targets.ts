import { REGISTRY } from "@identgineer/variations";
import { generatedRoutes } from "../src/reference/generated-routes.ts";
import { prerenderedPages } from "../src/routes.ts";

/** An address the site does not have, which the server answers with the 404 page. */
export const NOT_FOUND_REQUEST = "/no-such-page/";

/**
 * The pages also measured in every other layout: the home page and the longest reading page,
 * which between them hold the shell, the cards and the longest prose. Measuring every page in
 * every layout would take eight times as long, for pages that differ only in their content.
 */
export const LAYOUT_PAGES = ["/", "/identity/"] as const;

/** A page to measure, by the address it is asked for. */
export interface Target {
  /** What the page is called in the budgets and in what is reported: the address, with its query. */
  readonly id: string;
  /** The path and query the page is requested at. */
  readonly path: string;
}

/**
 * Every prerendered page in the layout a visitor gets, then the pages of `LAYOUT_PAGES` in each
 * of the other layouts, which the address asks for.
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
  return asked.map((path) => ({ id: path, path }));
}

/** The shards the pages are measured in, as the CI job's matrix names them. */
export const SHARDS = ["1", "2", "3", "4", "5"] as const;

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

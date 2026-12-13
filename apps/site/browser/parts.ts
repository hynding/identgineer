import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { accountRoutes } from "../src/routes.ts";

/**
 * The parts CI runs the site's browser suite in, each a job of its own of a few minutes on two
 * workers. Playwright's shards split by the number of tests, not their length, so the fit sweep's
 * tests carry a tag that names their part (by engine, then by page), the axe sweep of the looks one
 * of its own, the layouts suite another, and the last part is every test without a tag.
 *
 * Run one with `node browser/parts.ts <part>`, and check with `node browser/parts.ts --check` that
 * the parts hold every test of the suite exactly once.
 */
export const ENGINE_KEYS = ["chromium", "no-calc-size", "no-style-queries"] as const;

/**
 * The pages whose fit sweep is a part of its own in each engine, by the part's name: the two longest
 * of the original sweeps each alone, the components' index and a component's page each alone, the
 * gallery, which is swept at seven widths, alone, and the account's pages, as the build without a
 * backend draws them, together.
 */
const OWN_PART: Readonly<Record<string, string>> = {
  "/": "home",
  "/identity/": "identity",
  "/components/": "index",
  "/components/idg-input/": "component",
  "/variations/": "gallery",
  ...Object.fromEntries(accountRoutes().map((route) => [route.path, "account"])),
};
const OTHER_PART = "2";
/** The part of the account's pages as the build with a backend draws them, signed out and in. */
const SIGNED_IN_PART = "signed-in";
const PART_NAMES = [
  "home",
  "identity",
  OTHER_PART,
  "index",
  "component",
  "gallery",
  "account",
  SIGNED_IN_PART,
] as const;

export type EngineKey = (typeof ENGINE_KEYS)[number];

/** The tag of a fit test, which names the part it runs in. */
export function fitTag(engine: EngineKey, path: string): string {
  return `@fit-${engine}-${OWN_PART[path] ?? OTHER_PART}`;
}

/** The tag of the fit sweep of the account's states in the build with a backend, in one engine. */
export function accountFitTag(engine: EngineKey): string {
  return `@fit-${engine}-${SIGNED_IN_PART}`;
}

/**
 * The tag of the account's flows, data and shell in the build with a backend, and of their axe
 * sweep: a part of its own.
 */
export const ACCOUNT_TAG = "@account-";

/** The tag of the sweep of every width for the navigation's rows: a part of its own. */
export const ROWS_SWEEP_TAG = "@rows-sweep";

/** The tag of the sandbox's sweep of every look at a phone's width and with enlarged text: a part of its own with the next. */
export const SANDBOX_FIT_TAG = "@sandbox-fit";

/**
 * The tag of the sandbox frame's heights, scrollbars hidden and shown, in the sandbox's part too.
 */
export const SANDBOX_HEIGHT_TAG = "@sandbox-height";

/** The tag of the sandbox's snippets and accessibility notes, in the sandbox's part as well. */
export const SANDBOX_SNIPPETS_TAG = "@sandbox-snippets";

/** The tag of the sandbox's slot editor, its fit and its axe sweep: in the sandbox's part too. */
export const SANDBOX_SLOTS_TAG = "@sandbox-slots";

/**
 * The tag of the sandbox's variation bar and width: the preview's own variation and width, their
 * address, their fit and their axe sweep: a part of its own, since with the sandbox's other suites
 * it ran longer than the job's limit allows with room to spare.
 */
export const SANDBOX_LOOK_TAG = "@sandbox-look";

/**
 * The tag of the sandbox's token inspector: its list, the values it reads, its filter and copy, its
 * address, its stability, its fit and its axe sweep: a part of its own, so that neither the
 * sandbox's part nor the variation bar's, which take about fourteen and ten minutes of twenty,
 * is lengthened.
 */
export const SANDBOX_INSPECT_TAG = "@sandbox-inspect";

/**
 * The tag of the sandbox's compare view: its two frames, their messages, its address, its stability,
 * its fit and its axe sweep: a part of its own, as the inspector's is.
 */
export const SANDBOX_COMPARE_TAG = "@sandbox-compare";

/**
 * The tag of the look bar's fit at every width between a phone's and a wide desktop's, in every
 * design, layout and UX mode at two text sizes: a part of its own, as long as the bar's other suites.
 */
export const SANDBOX_BAR_FIT_TAG = "@sandbox-bar-fit";

/**
 * The tag of the identity demo's suites (its flow, its requests, its fit and its axe sweep): a part
 * of its own.
 */
export const IDENTITY_DEMO_TAG = "@identity-demo";

/** The tag of the tracking demo's suites (its flow, its state, its fit and its axe sweep): a part of its own. */
export const TRACKING_DEMO_TAG = "@tracking-demo";

/** The tag of the brand demo's suites (its flow, its privacy, its fit and its axe sweep): a part of its own. */
export const BRAND_DEMO_TAG = "@brand-demo";

/**
 * The title of the one test of the frame's heights run on a screen of two device pixels to a CSS
 * pixel, in a project of its own (playwright.config.ts), and only there: the page zoomed to 0.25
 * on it, its frame has half a device pixel to one.
 */
export const DENSE_SCREEN =
  "with the frame at half a device pixel to a CSS pixel, its page zoomed to 0.25 on a screen of two";

/**
 * The suite of every layout with every look, which is as long as the rest of the untagged suites
 * together, so it is a part of its own and the last part is every untagged suite but this one. A
 * file filter is a regular expression on the path, so the last part names it as a negative.
 */
const LAYOUTS_FILE = "layouts.browser";

/** The halves of the component pages the narrow-window sweep of the examples is taken in, one part each. */
export const EXAMPLE_HALVES = ["a", "b"] as const;

/** The tag of the narrow-window sweep of half of the components' examples in one engine, a part of its own. */
export function examplesTag(engine: EngineKey, half: (typeof EXAMPLE_HALVES)[number]): string {
  return `@examples-${engine}-${half}`;
}

/** The halves of the component pages each table sweep is taken in, one part each. */
export const TABLE_HALVES = ["a", "b"] as const;

/** The engines the tables are swept in: a table's fit does not depend on calc-size(). */
export const TABLE_ENGINES = ["chromium", "no-style-queries"] as const;

/** The tag of the sweep of every table of half of the component pages in one engine, a part of its own. */
export function tablesTag(engine: EngineKey, half: (typeof TABLE_HALVES)[number]): string {
  return `@tables-${engine}-${half}`;
}

/** The halves of the pages the axe sweep of every look is taken in, one part each. */
export const AXE_HALVES = ["a", "b"] as const;

/** The tag of the axe sweep of half of the pages in every look, a part of its own. */
export function axeTag(half: (typeof AXE_HALVES)[number]): string {
  return `@axe-${half}`;
}

/**
 * The files of the first of the two parts that hold every other suite, by the start of their names:
 * the navigation, the gallery, the tables, the rules and the balance, which with the rest's other
 * files (the hydration, the grids, the reading page, the no-script pages, the reference, the
 * examples, the variations, the security headers, the sandbox) are of about one length.
 */
const REST_FIRST = "navigation|gallery|tables|rules|balance";

/** What the parts of tagged tests leave out of the last ones. */
const TAGGED =
  "@fit-|@examples-|@tables-|@axe-|@account-|@sandbox-fit|@sandbox-height|@sandbox-snippets|@sandbox-slots|@sandbox-look|@sandbox-inspect|@sandbox-compare|@sandbox-bar-fit|@rows-sweep|@identity-demo|@tracking-demo|@brand-demo";

const FIT_TAGS = ENGINE_KEYS.flatMap((engine) =>
  PART_NAMES.map((part) => `@fit-${engine}-${part}`),
);

/** Each part by its short name, as Playwright's filter arguments. */
export const PARTS: Readonly<Record<string, readonly string[]>> = {
  ...Object.fromEntries(FIT_TAGS.map((tag) => [tag.slice("@fit-".length), ["--grep", tag]])),
  ...Object.fromEntries(
    ENGINE_KEYS.flatMap((engine) =>
      EXAMPLE_HALVES.map((half) => [
        `examples-${engine}-${half}`,
        ["--grep", examplesTag(engine, half)],
      ]),
    ),
  ),
  ...Object.fromEntries(
    TABLE_ENGINES.flatMap((engine) =>
      TABLE_HALVES.map((half) => [`tables-${engine}-${half}`, ["--grep", tablesTag(engine, half)]]),
    ),
  ),
  ...Object.fromEntries(AXE_HALVES.map((half) => [`axe-${half}`, ["--grep", axeTag(half)]])),
  account: ["--grep", ACCOUNT_TAG],
  sandbox: [
    "--grep",
    `${SANDBOX_FIT_TAG}|${SANDBOX_HEIGHT_TAG}|${SANDBOX_SNIPPETS_TAG}|${SANDBOX_SLOTS_TAG}`,
  ],
  "sandbox-look": ["--grep", SANDBOX_LOOK_TAG],
  "sandbox-inspect": ["--grep", SANDBOX_INSPECT_TAG],
  "sandbox-compare": ["--grep", SANDBOX_COMPARE_TAG],
  "sandbox-bar-fit": ["--grep", SANDBOX_BAR_FIT_TAG],
  rows: ["--grep", ROWS_SWEEP_TAG],
  "identity-demo": ["--grep", IDENTITY_DEMO_TAG],
  "tracking-demo": ["--grep", TRACKING_DEMO_TAG],
  "brand-demo": ["--grep", BRAND_DEMO_TAG],
  layouts: ["--grep-invert", TAGGED, LAYOUTS_FILE],
  "rest-1": ["--grep-invert", TAGGED, `/browser/(${REST_FIRST})`],
  "rest-2": [
    "--grep-invert",
    TAGGED,
    `^(?!.*${LAYOUTS_FILE.replace(".", "\\.")})(?!.*/browser/(${REST_FIRST}))`,
  ],
};

const SITE = fileURLToPath(new URL("..", import.meta.url));

function playwright(args: readonly string[]) {
  return spawnSync("pnpm", ["exec", "playwright", "test", ...args], {
    cwd: SITE,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** The tests a filter selects, one line each, as `--list` names them. */
function listed(filter: readonly string[]): string[] {
  const result = playwright(["--list", "--reporter=list", ...filter]);
  if (result.status !== 0) throw new Error(`playwright --list ${filter.join(" ")} failed`);
  return result.stdout.split("\n").filter((line) => line.includes(" › "));
}

/** What is wrong with the parts: a test in none of them, or in more than one. */
export function partProblems(
  all: readonly string[],
  parts: Readonly<Record<string, readonly string[]>>,
): string[] {
  const counts = new Map(all.map((test) => [test, [] as string[]]));
  const problems: string[] = [];
  for (const [part, tests] of Object.entries(parts)) {
    for (const test of tests) {
      const holders = counts.get(test);
      if (holders) holders.push(part);
      else problems.push(`${test.trim()}: in ${part}, but not in the whole suite`);
    }
  }
  for (const [test, holders] of counts) {
    if (holders.length !== 1) {
      problems.push(`${test.trim()}: in ${holders.length === 0 ? "no part" : holders.join(", ")}`);
    }
  }
  return problems;
}

function main(args: readonly string[]): number {
  const [name, ...rest] = args;
  if (name === "--check") {
    const all = listed([]);
    const parts = Object.fromEntries(
      Object.entries(PARTS).map(([part, filter]) => [part, listed(filter)]),
    );
    const problems = partProblems(all, parts);
    for (const problem of problems) console.error(problem);
    const sizes = Object.entries(parts).map(([part, tests]) => `${part} ${String(tests.length)}`);
    console.log(`${String(all.length)} tests in ${sizes.join(", ")}`);
    return problems.length === 0 ? 0 : 1;
  }
  const filter = name === undefined ? undefined : PARTS[name];
  if (filter === undefined) {
    console.error(`Name a part: ${Object.keys(PARTS).join(", ")}, or --check`);
    return 2;
  }
  return (
    spawnSync("pnpm", ["exec", "playwright", "test", "--trace", "off", ...filter, ...rest], {
      cwd: SITE,
      stdio: "inherit",
    }).status ?? 1
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  process.exitCode = main(process.argv.slice(2));

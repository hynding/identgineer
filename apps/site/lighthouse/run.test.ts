import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_BUDGET } from "./budgets.ts";
import { RUNS } from "./evaluate.ts";
import type { RunReport } from "./measure.ts";
import { makeReport } from "./report-fixtures.ts";
import { main, parseArguments, type RunContext } from "./run.ts";
import { summarise } from "./summary.ts";
import type { Target } from "./targets.ts";

describe("the arguments of the Lighthouse run", () => {
  it("default to every page, with the reports in lighthouse-reports", () => {
    const options = parseArguments([]);
    expect(options).toMatchObject({ shard: "all", only: [], list: false, check: false });
    expect(options.out).toMatch(/\/apps\/site\/lighthouse-reports$/);
  });

  it("take a shard, an output folder, any number of pages, and the two ways of not measuring", () => {
    expect(
      parseArguments([
        "--shard",
        "2",
        "--out",
        "/tmp/x",
        "--only",
        "/a/",
        "--only",
        "/b/",
        "--list",
      ]),
    ).toEqual({ shard: "2", out: "/tmp/x", only: ["/a/", "/b/"], list: true, check: false });
    expect(parseArguments(["--check"])).toMatchObject({ check: true });
  });

  it("refuse an argument they do not know", () => {
    expect(() => parseArguments(["--shards", "2"])).toThrow("Unknown argument --shards");
  });

  it("refuse a flag without its value", () => {
    expect(() => parseArguments(["--shard"])).toThrow("--shard needs a value");
  });
});

const PAGES: readonly Target[] = [
  { id: "/a/", path: "/a/", build: "default" },
  { id: "/b/", path: "/b/", build: "default" },
];

describe("the Lighthouse run", () => {
  let folder: string;

  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), "idg-run-"));
    writeFileSync(join(folder, "summary.md"), "");
  });

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  /** A run of the two pages, each measured as `blocking` says, saying what it says into `said`. */
  function context(
    blocking: (path: string, count: number) => number,
    env: Readonly<Record<string, string>> = {},
  ) {
    const said: string[] = [];
    const asked: string[] = [];
    const seen = new Map<string, number>();
    const measured: RunContext = {
      www: folder,
      targets: () => PAGES,
      shardTargets: (shard) => (shard === "1" ? PAGES.slice(0, 1) : PAGES.slice(1)),
      budgetFor: () => DEFAULT_BUDGET,
      excludedAuditsFor: () => [],
      measureOnce: (url): Promise<RunReport> => {
        const path = new URL(url).pathname;
        asked.push(path);
        const count = (seen.get(path) ?? 0) + 1;
        seen.set(path, count);
        const report = makeReport({
          url,
          audits: { "total-blocking-time": { numericValue: blocking(path, count) } },
        });
        return Promise.resolve({ summary: summarise(report), json: "{}", html: "" });
      },
      calibrated: false,
      env,
      log: (line) => said.push(line),
      error: (line) => said.push(`stderr: ${line}`),
    };
    return { said, asked, context: measured };
  }

  beforeAll(() => {
    writeFileSync(join(folder, "_headers.json"), JSON.stringify({ headers: {}, files: {} }));
  });

  it("ends with 0 when every page is within its budgets, saying so, and annotates nothing", async () => {
    const out = join(folder, "reports-pass");
    const run = context(() => 10, { GITHUB_ACTIONS: "true" });
    expect(await main(["--out", out], run.context)).toBe(0);
    expect(run.said.filter((line) => line.startsWith("Pass"))).toEqual(
      Array.from({ length: RUNS }, (_, index) => `Pass ${String(index + 1)} of 5 over 2 pages`),
    );
    expect(run.said.at(-1)).toBe("Every one of the 2 pages is within its budgets.");
    expect(run.said.filter((line) => line.startsWith("::"))).toEqual([]);
  });

  it("ends with 1 when a page breaks a budget, naming it on the error stream, as an error annotation and in the job's summary", async () => {
    const out = join(folder, "reports-fail");
    const summary = join(folder, "summary-fail.md");
    const run = context((path) => (path === "/b/" ? 900 : 10), {
      GITHUB_ACTIONS: "true",
      GITHUB_STEP_SUMMARY: summary,
    });
    expect(await main(["--out", out], run.context)).toBe(1);
    expect(run.said).toContain(
      "stderr: /b/: total blocking time 900 ms is over the budget of 300 ms",
    );
    expect(run.said).toContain(
      "::error title=Lighthouse budget::/b/: total blocking time 900 ms is over the budget of 300 ms",
    );
    expect(run.said.filter((line) => line.startsWith("Measurement 2: Pass"))).toHaveLength(RUNS);
    expect(run.said).toContain("1 budgets broken.");
    expect(readFileSync(summary, "utf8")).toBe(
      [
        "### Lighthouse",
        "",
        "1 budgets broken over 2 pages.",
        "",
        "- /b/: total blocking time 900 ms is over the budget of 300 ms",
        "",
        "",
      ].join("\n"),
    );
  });

  it("warns, as an annotation and in the summary, of a page that needed a second measurement, and still ends with 0", async () => {
    const out = join(folder, "reports-recovered");
    const summary = join(folder, "summary-recovered.md");
    const run = context((path, count) => (path === "/b/" && count <= RUNS ? 900 : 10), {
      GITHUB_ACTIONS: "true",
      GITHUB_STEP_SUMMARY: summary,
    });
    expect(await main(["--out", out], run.context)).toBe(0);
    const text =
      "/b/ was measured 2 times and is judged by the last, which is within its budgets: measurement 1 broke /b/: total blocking time 900 ms is over the budget of 300 ms";
    expect(run.said).toContain(`::warning title=Lighthouse measured again::${text}`);
    expect(run.said).toContain(`stderr: RECOVERED ${text}`);
    expect(readFileSync(summary, "utf8")).toBe(
      [
        "### Lighthouse",
        "",
        "Every one of the 2 pages is within its budgets.",
        "",
        "",
        "Measured again, and within budgets in the last measurement:",
        "",
        `- ${text}`,
        "",
        "",
      ].join("\n"),
    );
  });

  it("writes no annotation outside GitHub Actions, and escapes a line break inside one", async () => {
    const out = join(folder, "reports-local");
    const run = context((path) => (path === "/b/" ? 900 : 10));
    expect(await main(["--out", out], run.context)).toBe(1);
    expect(run.said.filter((line) => line.startsWith("::"))).toEqual([]);
    const broken = context(() => 10, { GITHUB_ACTIONS: "true" });
    broken.context = {
      ...broken.context,
      measureOnce: () => Promise.reject(new Error("first line\nsecond 100%")),
    };
    expect(await main(["--out", join(folder, "reports-escaped")], broken.context)).toBe(1);
    expect(broken.said).toContain(
      "::error title=Lighthouse budget::/a/: first line%0Asecond 100%25",
    );
  });

  it("measures only the pages --only names, of the shard --shard names", async () => {
    const run = context(() => 10);
    expect(await main(["--only", "/b/", "--out", join(folder, "reports-only")], run.context)).toBe(
      0,
    );
    expect(new Set(run.asked)).toEqual(new Set(["/b/"]));
    const shard = context(() => 10);
    expect(
      await main(["--shard", "1", "--out", join(folder, "reports-shard")], shard.context),
    ).toBe(0);
    expect(new Set(shard.asked)).toEqual(new Set(["/a/"]));
    await expect(
      main(["--shard", "1", "--only", "/b/"], context(() => 10).context),
    ).rejects.toThrow("Not among the pages to measure: /b/");
  });

  it("lists the pages without measuring them, and checks the shards", async () => {
    const run = context(() => 10);
    expect(await main(["--list"], run.context)).toBe(0);
    expect(run.said).toEqual(["/a/", "/b/"]);
    expect(run.asked).toEqual([]);
    const check = context(() => 10);
    check.context = { ...check.context, shardTargets: (shard) => (shard === "1" ? PAGES : []) };
    expect(await main(["--check"], check.context)).toBe(0);
    expect(check.said).toEqual(["2 pages in shards 1 2, 2 0, 3 0, 4 0, 5 0, 6 0"]);
    const twice = context(() => 10);
    twice.context = { ...twice.context, shardTargets: () => PAGES };
    expect(await main(["--check"], twice.context)).toBe(1);
    expect(twice.said[0]).toBe("stderr: /a/: in 1, 2, 3, 4, 5, 6");
  });

  it("refuses to measure a build that is not there", async () => {
    const run = context(() => 10);
    run.context = { ...run.context, www: join(folder, "missing") };
    await expect(main([], run.context)).rejects.toThrow(
      `${join(folder, "missing")} is missing. Run the site's build first.`,
    );
  });
});

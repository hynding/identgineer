import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStaticServer } from "../scripts/static-server.ts";
import { chromiumPath } from "./chromium-path.ts";
import { measureOnce } from "./measure.ts";
import type { RunSummary } from "./summary.ts";

const PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="A page to crawl."><title>A page</title></head><body><main><h1>A page</h1><p>Words.</p></main></body></html>';

/**
 * A site served under the site's own policy, which stops Lighthouse fetching robots.txt from the
 * page, with the robots.txt given: what the run judges is the file the server sends.
 */
async function served(robots: string): Promise<{ root: string; server: Server; origin: string }> {
  const root = mkdtempSync(join(tmpdir(), "idg-robots-"));
  writeFileSync(
    join(root, "_headers.json"),
    JSON.stringify({ headers: { "Content-Security-Policy": "default-src 'none'" }, files: {} }),
  );
  writeFileSync(join(root, "404.html"), "<!doctype html><title>missing</title>");
  writeFileSync(join(root, "robots.txt"), robots);
  writeFileSync(join(root, "index.html"), PAGE);
  writeFileSync(
    join(root, "away.html"),
    PAGE.replace(
      "<title>",
      '<meta http-equiv="refresh" content="0;url=http://elsewhere.example/"><title>',
    ),
  );
  const server = await startStaticServer(root, 0);
  return {
    root,
    server,
    origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`,
  };
}

function seoAudit(summary: RunSummary, id: string): number | undefined {
  return summary.weighted.seo.find((audit) => audit.id === id)?.score;
}

describe.each([
  ["that lets every crawler in", "User-agent: *\nAllow: /\n", 1, 1],
  ["that keeps every crawler out", "User-agent: *\nDisallow: /\n", 0, 1],
  [
    "that keeps every crawler out of the measured page",
    "User-agent: *\nDisallow: /index.html\nDisallow: /$\n",
    0,
    1,
  ],
  ["that is not valid", "User-agent: *\nAllow: nothing\nnot a directive\n", 1, 0],
])("a page whose robots.txt is one %s", (_, robots, crawlable, valid) => {
  let site: Awaited<ReturnType<typeof served>>;
  let summary: RunSummary;

  beforeAll(async () => {
    site = await served(robots);
    ({ summary } = await measureOnce(`${site.origin}/`, chromiumPath()));
  }, 120_000);

  afterAll(() => {
    site.server.close();
    rmSync(site.root, { recursive: true, force: true });
  });

  it(`is ${crawlable === 1 ? "" : "not "}crawlable, and the file is ${valid === 1 ? "" : "not "}valid, by the file the server sends`, () => {
    expect(seoAudit(summary, "is-crawlable")).toBe(crawlable);
    expect(seoAudit(summary, "robots-txt")).toBe(valid);
    if (crawlable === 1 && valid === 1) expect(summary.scores.seo).toBe(1);
    else expect(summary.scores.seo).toBeLessThan(0.95);
  });
});

describe("a page that sends the browser to another host", () => {
  let site: Awaited<ReturnType<typeof served>>;

  beforeAll(async () => {
    site = await served("User-agent: *\nAllow: /\n");
  });

  afterAll(() => {
    site.server.close();
    rmSync(site.root, { recursive: true, force: true });
  });

  it("is refused with where it ended, the browser's error page, not with an audit that failed for want of the page", async () => {
    await expect(measureOnce(`${site.origin}/away.html`, chromiumPath())).rejects.toThrow(
      `The page ended at chrome-error://chromewebdata/, not at ${site.origin}/away.html, so nothing of it was measured`,
    );
  }, 120_000);
});

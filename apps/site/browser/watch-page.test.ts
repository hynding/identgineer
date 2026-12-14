import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { unwatchedPages } from "./watch-page";

const BROWSER = new URL("./", import.meta.url);

describe("the pages a browser test opens itself", () => {
  it("are each watched as the suite's fixture watches its page", () => {
    const files = readdirSync(BROWSER)
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .sort();
    const unwatched = files.flatMap((file) =>
      unwatchedPages(readFileSync(new URL(file, BROWSER), "utf8")).map(
        (page) => `${file}: ${page}`,
      ),
    );
    expect(unwatched).toEqual([]);
  });

  it("finds a page opened without being watched, by a context, a browser or unnamed", () => {
    expect(
      unwatchedPages(
        [
          "const other = await context.newPage();",
          "const watched = await plain.newPage();",
          "const problems = await watchPage(watched, origin);",
          "const shared = await browser.newPage({ baseURL });",
          "await (await browser.newContext()).newPage();",
          "const late = await browser.newPage();",
          "await late.goto('/');",
          "await watchPage(late, origin);",
        ].join("\n"),
      ),
    ).toEqual(["other", "shared", "a page with no name", "late"]);
  });

  it("finds none where each page is watched before it is used", () => {
    expect(
      unwatchedPages(
        [
          "const reader = await readerContext.newPage();",
          "const readerProblems = await watchPage(reader, origin);",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

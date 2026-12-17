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
          "expect(problems).toEqual([]);",
          "const shared = await browser.newPage({ baseURL });",
          "await (await browser.newContext()).newPage();",
          "const late = await browser.newPage();",
          "await late.goto('/');",
          "await watchPage(late, origin);",
        ].join("\n"),
      ),
    ).toEqual(["other", "shared", "a page with no name", "late"]);
  });

  it("finds a page opened across lines, without await, or by an event, and problems never read", () => {
    expect(
      unwatchedPages(
        [
          "const split = await browser",
          "  .newPage();",
          "await split.goto('/');",
          "context.newPage().then((late) => late.goto('/'));",
          "const popup = await page.waitForEvent('popup');",
          "await popup.close();",
          'const tab = await context.waitForEvent("page");',
          "const tabProblems = await watchPage(tab, origin);",
          "const read = await context.newPage();",
          "const readProblems = await watchPage(read, origin);",
          "expect(readProblems).toEqual([]);",
          "const ignored = await context.newPage();",
          "await watchPage(ignored, origin);",
        ].join("\n"),
      ),
    ).toEqual([
      "split",
      "a page with no name",
      "popup",
      "tab (its problems are never read)",
      "ignored (its problems are never read)",
    ]);
  });

  it("does not take a download or a file chooser for a page", () => {
    expect(
      unwatchedPages(
        [
          'const download = page.waitForEvent("download");',
          'const chooser = page.waitForEvent("filechooser");',
        ].join("\n"),
      ),
    ).toEqual([]);
  });

  it("finds none where each page is watched before it is used", () => {
    expect(
      unwatchedPages(
        [
          "const reader = await readerContext.newPage();",
          "const readerProblems = await watchPage(reader, origin);",
          "expect(readerProblems).toEqual([]);",
        ].join("\n"),
      ),
    ).toEqual([]);
  });
});

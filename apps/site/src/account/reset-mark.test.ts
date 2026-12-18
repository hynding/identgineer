import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { takeResetCode } from "./reset-code.ts";
import { RESET_MARK, RESET_MARK_SCRIPT } from "./reset-mark.ts";

// The reset page is opened from the link a reset email holds, with a code in its query. The page
// reads the code once its script has run, and draws the form that sets a new password, which is
// taller than the one that asks for a link; a code that is not one adds a warning above that form.
// So the page's root is marked, before the first paint, with what the page will draw, by a script
// inlined into its head (allowed by its hash alone) that reads the query as the page does, and the
// stylesheet draws that from the first paint.

/** What the script does in a page whose address has this query: the attributes it sets. */
function marked(search: string): { readonly set: string[][]; readonly globals: string[] } {
  const set: string[][] = [];
  const context = {
    location: { search },
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => set.push([name, value]),
      },
    },
    URLSearchParams,
  };
  const before = Object.keys(context);
  runInNewContext(RESET_MARK_SCRIPT, context);
  return { set, globals: Object.keys(context).filter((key) => !before.includes(key)) };
}

const read = (search: string) =>
  takeResetCode({ pathname: "/account/reset/", search }, { replaceState: () => undefined }).kind;

const QUERIES: readonly string[] = [
  "",
  "?",
  "?code=reset1",
  "?code=A-z_09",
  `?code=${"a".repeat(512)}`,
  `?code=${"a".repeat(513)}`,
  "?code=",
  "?code=not.a.code",
  "?code=reset1&code=reset1",
  "?code=reset%31",
  "?code=reset1%20",
  "?Code=reset1",
  "?other=1",
  "?other=1&code=reset1",
];

describe("the reset page's mark", () => {
  it.each(QUERIES)("reads %j as the page does", (search) => {
    const kind = read(search);
    const { set } = marked(search);
    expect(set).toEqual(kind === "none" ? [] : [[RESET_MARK, kind]]);
  });

  it("is set by a script of a few hundred bytes that leaves no global", () => {
    for (const search of QUERIES) expect(marked(search).globals).toEqual([]);
    expect(RESET_MARK).toBe("data-reset-code");
    expect(RESET_MARK_SCRIPT.length).toBeLessThan(300);
    expect(RESET_MARK_SCRIPT).not.toMatch(/innerHTML|eval|Function|localStorage|cookie|fetch/);
  });
});

import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { COMPARE_MARK, COMPARE_MARK_SCRIPT } from "./compare-mark.ts";
import { SANDBOX_LIMITS } from "./catalogue.ts";
import { decodeState } from "./state.ts";
import { CATALOGUE, ICON } from "./test-catalogue.ts";

// The sandbox's page marks its root, before the first paint, when its address turns the compare
// view on, so that its stylesheet holds the second look's place from the first paint. The mark is
// set by a script inlined into the page's head (allowed by its hash alone), which reads the
// fragment as the page's state does, but for the one thing it cannot know: whether the component
// it names is in the catalogue. A link that names no component of the catalogue is a malformed
// one: the script marks it, the page turns the compare view off, and the page takes the mark off.

/** What the script does in a page whose address has this fragment: the attributes it sets. */
function marked(hash: string): { readonly set: string[][]; readonly globals: string[] } {
  const set: string[][] = [];
  const context = {
    location: { hash },
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => set.push([name, value]),
      },
    },
    URLSearchParams,
  };
  const before = Object.keys(context);
  runInNewContext(COMPARE_MARK_SCRIPT, context);
  return { set, globals: Object.keys(context).filter((key) => !before.includes(key)) };
}

const comparedByState = (hash: string) =>
  decodeState(hash, CATALOGUE, ICON).state.compare !== undefined;

const long = "a".repeat(SANDBOX_LIMITS.fragment);

/** Fragments the page's state and the script read the same way. */
const AGREED: readonly string[] = [
  "",
  "#",
  "#v=1&component=idg-button&compare=1",
  "#component=idg-button&v=1&compare=1",
  "#v=1&component=idg-button&compare=1&compare.theme=ember&compare.ux=compact",
  "#v=1&component=idg-button&compare=1&compare.theme=nonsense",
  "#v=1&component=idg-button&compare=1&inspect=1&preview.width=390",
  "#v=1&component=idg-button",
  "#v=1&component=idg-button&compare=0",
  "#v=1&component=idg-button&compare=true",
  "#v=1&component=idg-button&compare=",
  "#v=1&component=idg-button&compare",
  "#v=1&component=idg-button&compare=1&compare=1",
  "#v=1&component=idg-button&compare=1&compare=0",
  "#v=1&component=idg-button&Compare=1",
  "#v=1&component=idg-button&compare=%31",
  "#v=1&component=idg-button&compare=1%20",
  "#v=1&component=idg-button&compare.theme=ember",
  "#component=idg-button&compare=1",
  "#v=2&component=idg-button&compare=1",
  "#v=1&v=1&component=idg-button&compare=1",
  "#v=01&component=idg-button&compare=1",
  "#v=1&component=idg-button&component=idg-icon&compare=1",
  "#v=1&compare=1",
  "#compare=1",
  `#v=1&component=idg-button&compare=1&slot=${long}`,
  `#v=1&component=idg-button&compare=1&slot=${"a".repeat(SANDBOX_LIMITS.fragment - 48)}`,
  "#v=1&component=idg-button&compare=1&slot=%3Cscript%3E",
  "#v=1&component=idg-button&compare=1&%E0%A4%A=1",
  "#v=1&component=idg-button&compare=1&__proto__=1&constructor=1",
  "#v=1;component=idg-button;compare=1",
  "#?v=1&component=idg-button&compare=1",
  "##v=1&component=idg-button&compare=1",
  "#v=1&component=idg-button&compare=1#",
  "#v=1&component=idg-button&compare=1&",
  "#&&v=1&&component=idg-button&&compare=1",
];

/** Fragments that name no component of the catalogue: marked by the script, not compared. */
const MALFORMED: readonly string[] = [
  "#v=1&component=idg-nonsense&compare=1",
  "#v=1&component=&compare=1",
  "#v=1&component=IDG-BUTTON&compare=1",
  "#v=1&component=%3Cimg%3E&compare=1",
  "#v=1&component=idg-button+&compare=1",
];

describe("the compare view's mark on the sandbox page's root", () => {
  it.each(AGREED)("is set for %j exactly where the page's state compares", (hash) => {
    const { set } = marked(hash);
    expect(set.length > 0).toBe(comparedByState(hash));
  });

  it("is set for some of those fragments and not others, so the table holds both", () => {
    expect(AGREED.filter((hash) => comparedByState(hash)).length).toBeGreaterThan(3);
    expect(AGREED.filter((hash) => !comparedByState(hash)).length).toBeGreaterThan(20);
  });

  it.each(MALFORMED)(
    "is set for %j, which names no component of the catalogue, where the state does not compare",
    (hash) => {
      expect(marked(hash).set.length).toBe(1);
      expect(comparedByState(hash)).toBe(false);
    },
  );

  it("is the one attribute, empty, and the script sets nothing else and leaves no global", () => {
    for (const hash of [...AGREED, ...MALFORMED]) {
      const { set, globals } = marked(hash);
      for (const attribute of set) expect(attribute).toEqual([COMPARE_MARK, ""]);
      expect(set.length).toBeLessThanOrEqual(1);
      expect(globals).toEqual([]);
    }
  });

  it("is named data-sandbox-compare and set by a script of a few hundred bytes", () => {
    expect(COMPARE_MARK).toBe("data-sandbox-compare");
    expect(COMPARE_MARK_SCRIPT.length).toBeLessThan(400);
    expect(COMPARE_MARK_SCRIPT).not.toMatch(/innerHTML|eval|Function|localStorage|cookie|fetch/);
  });
});

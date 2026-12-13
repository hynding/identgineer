import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

const COMPONENT = read("../../components/site-sandbox-inspector/site-sandbox-inspector.tsx");
const INSPECTOR_STYLES = read("../../styles/sandbox-inspect.css");
const SANDBOX_STYLES = read("../../styles/sandbox.css");

/** The top-level blocks of a stylesheet, each as its prelude and what is inside the braces. */
function blocks(css: string): { prelude: string; inside: string }[] {
  const found: { prelude: string; inside: string }[] = [];
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let at = 0; at < css.length; at += 1) {
    if (css[at] === "{") {
      if (depth === 0) open = at;
      depth += 1;
    } else if (css[at] === "}") {
      depth -= 1;
      if (depth === 0) {
        found.push({ prelude: css.slice(start, open).trim(), inside: css.slice(open + 1, at) });
        start = at + 1;
      }
    }
  }
  return found;
}

describe("the inspector's styles", () => {
  it("have no rule for a narrow window or a narrow box: every row is laid out the same at every width", () => {
    const conditional = (css: string) =>
      blocks(css).filter(({ prelude }) => /^@(media|container|supports)/.test(prelude));
    expect(conditional(INSPECTOR_STYLES)).toEqual([]);
    expect(conditional(SANDBOX_STYLES).filter(({ inside }) => inside.includes("inspect"))).toEqual(
      [],
    );
  });

  it("leave no overflow-wrap: anywhere on the inspector, whose words only break where they must", () => {
    expect(INSPECTOR_STYLES).not.toContain("anywhere");
  });

  it("write no style attribute and no inline style of their own", () => {
    expect(INSPECTOR_STYLES).not.toContain("<style");
  });
});

describe("the inspector's component", () => {
  it("puts nothing into the page as markup, and runs no text", () => {
    expect(COMPONENT).not.toMatch(
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|setAttribute\(\s*["']style|\bstyle=/,
    );
  });
});

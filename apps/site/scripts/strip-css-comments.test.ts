import { describe, expect, it } from "vitest";
import { withoutComments } from "./strip-css-comments";

describe("stripping the comments of a stylesheet", () => {
  it("removes block comments and the blank lines they leave, and nothing else", () => {
    const css = "/* one */\n.a {\n  color: red; /* two */\n}\n\n/* three\n   lines */\n.b {}\n";
    expect(withoutComments(css)).toBe(".a {\n  color: red; \n}\n.b {}\n");
  });

  it("keeps strings and urls that hold what looks like a comment's end", () => {
    const css = '.a { content: "*/"; background: url(/x/y.png); }\n';
    expect(withoutComments(css)).toBe(css);
  });

  it("keeps an escaped quote inside a string, and a quote inside a comment", () => {
    const css = '/* it\'s */ .a { content: "a\\"b"; } /* "x */\n.b { content: \'\'; }\n';
    expect(withoutComments(css)).toBe('.a { content: "a\\"b"; } \n.b { content: \'\'; }\n');
  });

  it("fails on a comment opener inside a string, which it cannot strip safely", () => {
    expect(() => withoutComments('.a { content: "/*"; }')).toThrow(/line 1.*string/);
    expect(() => withoutComments(".a { content: '/*'; }")).toThrow(/string/);
  });

  it("fails on a comment opener inside an unquoted url(), naming the line", () => {
    expect(() => withoutComments(".a {}\n.b { background: url(/x/*.png); }")).toThrow(
      /line 2.*url/,
    );
    expect(() => withoutComments('.b { background: url("/x/*.png"); }')).toThrow(/string/);
  });

  it("fails on a comment that never ends", () => {
    expect(() => withoutComments(".a {}\n/* open")).toThrow(/line 2.*never ends/);
  });
});

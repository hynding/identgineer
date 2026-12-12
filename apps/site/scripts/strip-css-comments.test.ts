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

  it("fails on a comment between two tokens that would run together once it is gone", () => {
    expect(() => withoutComments(".a{margin:1px/**/2px}")).toThrow(/line 1.*comment/);
    expect(() => withoutComments(".a {}\nb/**/c {}")).toThrow(/line 2.*comment/);
  });

  it("keeps the comments that stand at a boundary, as the next to a brace, a semicolon or a space", () => {
    expect(withoutComments(".a{/*x*/color:red;/*y*/}/*z*/.b{}")).toBe(".a{color:red;}.b{}");
    expect(withoutComments("a/**/ b{}")).toBe("a b{}");
    expect(withoutComments(".a { x: 1 }/* one *//* two */\n.b {}")).toBe(".a { x: 1 }\n.b {}");
  });

  it("fails on a backslash outside a string, which can escape a quote or the start of a comment", () => {
    expect(() => withoutComments('.a\\" {} .b { content: "/* x */"; }')).toThrow(
      /line 1.*backslash/,
    );
  });

  it("recognises url( in any case and with spaces after it", () => {
    expect(() => withoutComments(".a { background: URL(/x/*.png); }")).toThrow(/url/);
    expect(() => withoutComments(".a { background: url(   /x/*.png); }")).toThrow(/url/);
  });

  it("takes the spaces that CSS does not as part of a name, so a comment beside one joins tokens", () => {
    expect(() => withoutComments("a\u00a0/**/b{color:red}")).toThrow(/line 1.*comment/);
    expect(() => withoutComments("a\u3000/**/b{color:red}")).toThrow(/line 1.*comment/);
    expect(() => withoutComments("a/**/\u00a0b{color:red}")).toThrow(/line 1.*comment/);
  });

  it("removes two comments that touch as one, which stand at a boundary only as a pair", () => {
    expect(withoutComments("a/**//**/ b{}")).toBe("a b{}");
    expect(() => withoutComments("a/**//**/b{}")).toThrow(/line 1.*comment/);
  });

  it("removes a comment before a closing brace and at the end of the file", () => {
    expect(withoutComments(".a{color:red/**/}")).toBe(".a{color:red}");
    expect(withoutComments(".a{}\n.b{}/**/")).toBe(".a{}\n.b{}");
  });
});

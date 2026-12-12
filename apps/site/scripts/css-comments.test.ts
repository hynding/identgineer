import { describe, expect, it } from "vitest";
import { checkShipped, ruleCount, withoutComments } from "./css-comments.ts";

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

  it("takes only CSS whitespace for a boundary: a no-break space or an ideographic space is part of a name", () => {
    for (const space of ["\u00a0", "\u2003", "\u3000", "\ufeff"]) {
      expect(() => withoutComments(`a${space}/**/b{}`)).toThrow(/line 1.*comment/);
      expect(() => withoutComments(`a/**/${space}b{}`)).toThrow(/line 1.*comment/);
    }
    for (const space of [" ", "\t", "\n", "\f"]) {
      expect(withoutComments(`a${space}/**/b{}`)).toBe(`a${space}b{}`);
    }
  });

  it("keeps a no-break space at the start of the stylesheet, as it is no whitespace of CSS", () => {
    expect(withoutComments("/* x */\u00a0a{}")).toBe("\u00a0a{}");
  });

  it("takes a closing brace after a comment, or the end of the file, for a boundary", () => {
    expect(withoutComments("a{b:c/**/}")).toBe("a{b:c}");
    expect(withoutComments("a{}b/**/")).toBe("a{}b");
    expect(withoutComments("a{}\nb/* x */")).toBe("a{}\nb");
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

  it("fails on a comment between a name and a parenthesis, which would turn `and (` into `and(`", () => {
    expect(() => withoutComments("@media screen and/**/(min-width: 1px) {}")).toThrow(
      /line 1.*comment/,
    );
    expect(() => withoutComments("@supports not/**/(display: grid) {}")).toThrow(/comment/);
    expect(() => withoutComments("@container card/**/(min-width: 1px) {}")).toThrow(/comment/);
    expect(() => withoutComments(".a { background: url/**/(x); }")).toThrow(/comment/);
  });

  it("fails on an escaped space before a comment, which a stripped comment would make part of the name", () => {
    expect(() => withoutComments(".a\\ /**/b {}")).toThrow(/backslash/);
  });

  it("fails on a carriage return, which stripping would leave bare once the lines are joined", () => {
    expect(() => withoutComments("a {}\r\n/* x */\r\nb {}\r\n")).toThrow(/line 1.*carriage return/);
  });

  it("drops comments that stand together as one", () => {
    expect(withoutComments("a {}/**//**/b {}")).toBe("a {}b {}");
    expect(withoutComments("a {} /* x *//* y */ b {}")).toBe("a {}  b {}");
    expect(withoutComments("a/**//**/ b {}")).toBe("a b {}");
    expect(() => withoutComments("a/**//**/b {}")).toThrow(/comment/);
  });

  it("keeps a string that ends at its own quote, not at an escaped one", () => {
    expect(withoutComments('a::before { content: "\\"" } /* c */')).toBe(
      'a::before { content: "\\"" } ',
    );
  });
});

describe("the rules of a stylesheet", () => {
  it("are counted outside comments and strings", () => {
    expect(
      ruleCount(
        "a { color: red; } /* b { } */ @media x { c { d: e; } } f::before { content: '{'; }",
      ),
    ).toBe(4);
  });
});

describe("the stylesheet that is shipped", () => {
  const source = "/* why */ a { color: red; }\n/* and why */ b { color: blue; }\n";

  it("is the source without comments", () => {
    expect(() => {
      checkShipped(source, withoutComments(source));
    }).not.toThrow();
  });

  it("is refused with a comment left in", () => {
    expect(() => {
      checkShipped(source, "/* why */ a { color: red; }\nb { color: blue; }\n");
    }).toThrow(/comment/);
  });

  it("is refused with a rule less or more than the source has", () => {
    expect(() => {
      checkShipped(source, "a { color: red; }\n");
    }).toThrow(/1 rule.* 2/);
    expect(() => {
      checkShipped(source, "a { color: red; }\nb { color: blue; }\nc { }\n");
    }).toThrow(/3 rules.* 2/);
  });

  it("is refused with any other change to what the source says, with the same rules", () => {
    expect(() => {
      checkShipped(source, "a { color: red; }\nb { color: green; }\n");
    }).toThrow(/differs/);
    expect(() => {
      checkShipped("@media a and (b) {}", "@media a and(b) {}");
    }).toThrow(/differs/);
  });
});

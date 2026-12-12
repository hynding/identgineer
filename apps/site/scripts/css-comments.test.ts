import { describe, expect, it } from "vitest";
import { checkShipped, ruleCount, withoutComments } from "./css-comments.ts";

describe("a stylesheet without its comments", () => {
  it("drops a comment that spans lines, and the lines it leaves empty", () => {
    expect(withoutComments("a {}\n/* why\n   it is so */\nb {}\n")).toBe("a {}\nb {}\n");
  });

  it("drops a comment that shares a line with a rule", () => {
    expect(withoutComments("a { color: red; /* why */ }")).toBe("a { color: red;  }");
  });

  it("ends a comment at the first closing mark, not the last", () => {
    expect(withoutComments("/* a */ x {} /* b */")).toBe(" x {} ");
  });

  it("keeps a stylesheet that has none as it is", () => {
    expect(withoutComments("a {\n  color: red;\n}\n")).toBe("a {\n  color: red;\n}\n");
  });

  it("keeps a string that has no comment mark as it is", () => {
    expect(withoutComments('a::before { content: "x y"; } /* c */')).toBe(
      'a::before { content: "x y"; } ',
    );
  });

  describe("refuses, saying where and why, what it cannot strip safely", () => {
    const refused = (css: string, why: RegExp) => {
      expect(() => withoutComments(css)).toThrow(why);
    };

    it("a comment between two tokens, which removing it would join", () => {
      refused("a/**/b { color: red; }", /would join/);
      refused("a { margin: 1/**/2; }", /would join/);
      expect(withoutComments("a /**/b {}")).toBe("a b {}");
      expect(withoutComments("a/**/ {}")).toBe("a {}");
      expect(withoutComments("a{/**/color:red}")).toBe("a{color:red}");
    });

    it("a url(, whose unquoted address may hold what looks like a comment", () => {
      refused("a { background: url(x/*y*/.png); }", /url\(/);
      refused("a { background: URL( 'x.png' ); }", /url\(/);
    });

    it("a string that holds a comment mark", () => {
      refused('a::before { content: "/* not */"; }', /string/);
      refused("a::before { content: '*/'; }", /string/);
    });

    it("an escape before a comment mark", () => {
      refused("a { content: \\/* x */ ; }", /escape/);
    });

    it("a comment that starts with an exclamation mark, which says it is to be kept", () => {
      refused("/*! licence */ a {}", /keep/);
    });

    it("a comment that is not closed", () => {
      refused("a {} /* never closed", /not closed/);
    });

    it("says on which line", () => {
      refused("a {}\n\nb/**/c {}", /line 3/);
    });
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

  it("is the source without comments and with every rule", () => {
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
});

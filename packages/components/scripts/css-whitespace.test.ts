import { describe, expect, it } from "vitest";
import { collapseCssWhitespace, cssWhitespace } from "./css-whitespace.ts";

describe("collapsing a stylesheet's whitespace", () => {
  it("makes a run of whitespace one space, and takes out what follows an opening parenthesis or comes before a closing one", () => {
    expect(
      collapseCssWhitespace(
        [
          ".a  >  .b {",
          "  padding: min(",
          "    var(--x),",
          "    max(var(--y), calc(100cqi - 20rem))",
          "  );",
          "}",
        ].join("\n"),
      ),
    ).toBe(".a>.b { padding:min(var(--x),max(var(--y),calc(100cqi - 20rem))); }");
  });

  it("takes out the whitespace beside a comma, beside * in a math function but not a selector's *, and beside / in any value", () => {
    expect(
      collapseCssWhitespace(
        [
          ".a , .b * .c {",
          "  font-size: min(calc(var(--s) * 2) , (100vw - 3rem) / 8, 100cqi / 9);",
          "  font-family: a , b;",
          "  aspect-ratio: 16 / 9;",
          "  grid-column: 1 / -1;",
          '  content: "x" / "";',
          "  margin: calc((1px * 2) + 3px);",
          "}",
        ].join("\n"),
      ),
    ).toBe(
      '.a,.b * .c { font-size:min(calc(var(--s)*2),(100vw - 3rem)/8,100cqi/9); font-family:a,b; aspect-ratio:16/9; grid-column:1/-1; content:"x"/""; margin:calc((1px*2) + 3px); }',
    );
  });

  it("takes out the whitespace after a colon, beside > < and =, and between @media, @supports or @container and a condition's parenthesis", () => {
    expect(
      collapseCssWhitespace(
        [
          "@media (forced-colors: active) {",
          "  .a > .b[x = y] { color: red; }",
          "}",
          "@container (inline-size < 12rem) {}",
          "@container style(--a: 1) {}",
          "@media screen and (max-width: 14rem) {}",
          "@supports not (display: grid) { .f :hover { color: red; } }",
          ".c ~ .d + .e { margin: calc(1px + 2px); }",
        ].join("\n"),
      ),
    ).toBe(
      "@media(forced-colors:active) { .a>.b[x=y] { color:red; } } @container(inline-size<12rem) {} @container style(--a:1) {} @media screen and (max-width:14rem) {} @supports not (display:grid) { .f :hover { color:red; } } .c ~ .d + .e { margin:calc(1px + 2px); }",
    );
  });

  it("never joins a / and a * that follow it, which would start a comment", () => {
    expect(collapseCssWhitespace("a { b: 1 / * 2; } c { d: e; }")).toBe(
      "a { b:1/ * 2; } c { d:e; }",
    );
    expect(collapseCssWhitespace("a { b: calc(1 / * 2); } c { d: e; }")).toBe(
      "a { b:calc(1/ *2); } c { d:e; }",
    );
  });

  it("keeps the whitespace beside a comment, which taking it out could join the tokens around it", () => {
    expect(collapseCssWhitespace("a { margin: calc(1px /* x */ * 2) , 0; }")).toBe(
      "a { margin:calc(1px /* x */ *2),0; }",
    );
  });

  it("keeps a space on each side of calc()'s + and -, which need it", () => {
    expect(collapseCssWhitespace("a { inline-size: calc(100%   -\n    2rem   +  1px); }")).toBe(
      "a { inline-size:calc(100% - 2rem + 1px); }",
    );
  });

  it("leaves a quoted string as it is, in a value, a content value and an attribute selector", () => {
    const css = [
      '[title="a   b"] {',
      '  content: "x    y"   "\\"  z";',
      "  font-family: 'Two   Spaces',   serif;",
      "}",
    ].join("\n");
    expect(collapseCssWhitespace(css)).toBe(
      '[title="a   b"] { content:"x    y" "\\"  z"; font-family:\'Two   Spaces\',serif; }',
    );
  });

  it("leaves what is inside url() as it is, quoted or not", () => {
    expect(
      collapseCssWhitespace('a { background: url(  a.png  ),   url( "b  c.png" ),  URL(d.png ); }'),
    ).toBe('a { background:url(  a.png  ),url( "b  c.png" ),URL(d.png ); }');
  });

  it("leaves a public custom property's value as it is, whose whitespace a script reading it sees", () => {
    const css = [
      ":host {",
      "  --a:   x    y  ;",
      "  --b: {  c  ;  d  };",
      "  --c: min(",
      "    1px,",
      "    2px",
      "  );",
      "  color:  red;",
      "}",
    ].join("\n");
    expect(collapseCssWhitespace(css)).toBe(
      [
        ":host { --a:   x    y  ; --b: {  c  ;  d  }; --c: min(",
        "    1px,",
        "    2px",
        "  ); color:red; }",
      ].join("\n"),
    );
  });

  it("leaves a public custom property's value as it is after a nested rule in the same block", () => {
    expect(collapseCssWhitespace(":host { a { color: red } --idg-x: a  ,  b; color:  red; }")).toBe(
      ":host { a { color:red } --idg-x: a  ,  b; color:red; }",
    );
  });

  it("takes out the whitespace after a colon only in a declaration and an at-rule's condition, never in a selector", () => {
    expect(
      collapseCssWhitespace(
        [
          "a: hover { color: red; }",
          ".b { c: hover { d: e; } f: g; }",
          ":is(a: hover) {}",
          "@supports selector(a: hover) { h: i; }",
          "@media (j: k) {}",
          '[title="x;y"] .l: m { n: o; }',
        ].join("\n"),
      ),
    ).toBe(
      'a: hover { color:red; } .b { c: hover { d:e; } f:g; } :is(a: hover) {} @supports selector(a: hover) { h:i; } @media(j:k) {} [title="x;y"] .l: m { n:o; }',
    );
  });

  it("keeps the whitespace after a colon in an at-rule's prelude outside a parenthesis", () => {
    expect(collapseCssWhitespace("@page wide : left { margin:  1in; }")).toBe(
      "@page wide : left { margin:1in; }",
    );
  });

  it("collapses a component's private custom property, which only var() reads, and no script", () => {
    expect(
      collapseCssWhitespace(
        ":host { --_a: clamp(\n    1px,\n    2px * 3\n  ); --idg-b:   x    y; }",
      ),
    ).toBe(":host { --_a:clamp(1px,2px*3); --idg-b:   x    y; }");
  });

  it("keeps the whitespace that ends a hex escape, which is part of the escape, and an escaped space", () => {
    expect(collapseCssWhitespace(".\\31  .b, .c\\ \n  .d {}")).toBe(".\\31  .b,.c\\  .d {}");
  });

  it("takes out the whitespace at the start and the end", () => {
    expect(collapseCssWhitespace("\n  a { }\n")).toBe("a { }");
  });

  it("leaves a comment as it is", () => {
    expect(collapseCssWhitespace("/* a    b */  a  {  }")).toBe("/* a    b */ a { }");
  });

  it("changes nothing in a stylesheet with no whitespace to take out", () => {
    const css = ":host{display:block}.a{color:var(--c,red)}";
    expect(collapseCssWhitespace(css)).toBe(css);
  });
});

describe("the Stencil plugin", () => {
  it("collapses a stylesheet's whitespace and leaves any other file alone", () => {
    expect(cssWhitespace.transform("a {  color:  red; }", "/x/a.css")).toBe("a { color:red; }");
    expect(cssWhitespace.transform("const a  =  1;", "/x/a.ts")).toBeNull();
  });

  it("decides by the file's name without its query", () => {
    expect(cssWhitespace.transform("a {  color:  red; }", "/x/a.css?inline&tag=b")).toBe(
      "a { color:red; }",
    );
    expect(cssWhitespace.transform("const a  =  1;", "/x/a.ts?b.css")).toBeNull();
  });
});

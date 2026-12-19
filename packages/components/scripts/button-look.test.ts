import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUTTON_LOOK_SOURCES, buttonLook, withoutComments } from "./button-look.ts";

const HEADER =
  "/* idg-button's look for a native <button> or <a> in the light DOM, made from the rules of its\n" +
  "   shadow root by the components package's scripts/button-look.ts. Do not edit. */\n";

describe("idg-button's look for a native element", () => {
  it("gives the host's rules and the control's to one element, and each size and variant a class of its own, in their order, with their values minified as the build minifies the component's", () => {
    expect(
      buttonLook([
        {
          file: "control.css",
          css: [
            "/* Shared. */",
            "* {",
            "  scroll-margin-block-start: var(--m, 0px);",
            "}",
            "",
            ":host {",
            "  display: inline-flex;",
            "}",
            "",
            ":host([hidden]) {",
            "  display: none;",
            "}",
            "",
            ".control {",
            "  /* Why. */",
            "  --_lift: calc(var(--lift) * var(--on));",
            "  font-weight: 600;",
            "}",
            "",
            ".control:focus-visible {",
            "  outline-width: 2px;",
            "}",
          ].join("\n"),
        },
        {
          file: "button.css",
          css: [
            ".control {",
            "  min-block-size: max(",
            "    var(--a),",
            "    calc(var(--b) * var(--_height-scale))",
            "  );",
            "}",
            "",
            ".size-sm {",
            "  --_height-scale: 0.8;",
            "}",
            "",
            ".variant-ghost {",
            "  background: transparent;",
            "}",
            "",
            '.variant-secondary:not(:disabled):not([aria-disabled="true"]):hover,',
            '.variant-ghost:not(:disabled):not([aria-disabled="true"]):hover {',
            "  color: red;",
            "}",
            "",
            "@supports not (min-inline-size: calc-size(min-content, size)) {",
            "  :host {",
            "    max-inline-size: 100%;",
            "  }",
            "}",
            "",
            "@container style(--idg-border-control-style: none) {",
            "  .variant-secondary {",
            "    box-shadow: none;",
            "  }",
            "}",
            "",
            ".label {",
            "  overflow-wrap: break-word;",
            "}",
          ].join("\n"),
        },
      ]),
    ).toBe(
      HEADER +
        [
          ".idg-button-look{scroll-margin-block-start:var(--m,0px)}",
          ".idg-button-look{display:inline-flex}",
          ".idg-button-look[hidden]{display:none}",
          ".idg-button-look{--_lift:calc(var(--lift)*var(--on));font-weight:600}",
          ".idg-button-look:focus-visible{outline-width:2px}",
          ".idg-button-look{min-block-size:max(var(--a),calc(var(--b)*var(--_height-scale)))}",
          ".idg-button-look-sm{--_height-scale:0.8}",
          ".idg-button-look-ghost{background:transparent}",
          '.idg-button-look-secondary:not(:disabled):not([aria-disabled="true"]):hover,.idg-button-look-ghost:not(:disabled):not([aria-disabled="true"]):hover{color:red}',
          "@supports not (min-inline-size: calc-size(min-content, size)){.idg-button-look{max-inline-size:100%}}",
          "@container style(--idg-border-control-style: none){.idg-button-look-secondary{box-shadow:none}}",
          ".idg-button-look-label{overflow-wrap:break-word}",
          "",
        ].join("\n"),
    );
  });

  it("leaves out what needs the component's own markup or properties: the spinner, the shortcut, the full width and their keyframes, and a group left empty", () => {
    expect(
      buttonLook([
        {
          file: "button.css",
          css: [
            ":host([full-width]) {",
            "  display: flex;",
            "}",
            "",
            ":host([full-width]) .control {",
            "  inline-size: 100%;",
            "}",
            "",
            ".spinner {",
            "  animation: idg-spin 1s linear infinite;",
            "}",
            "",
            "@media (prefers-reduced-motion: reduce) {",
            "  .spinner {",
            "    animation: none;",
            "  }",
            "}",
            "",
            "@keyframes idg-spin {",
            "  to {",
            "    transform: rotate(360deg);",
            "  }",
            "}",
            "",
            "@container style(--idg-ux-shortcuts: 1) {",
            "  .shortcut {",
            "    display: inline-block;",
            "  }",
            "}",
            "",
            "@media (forced-colors: active) {",
            "  .variant-primary {",
            "    outline-style: none;",
            "  }",
            "}",
          ].join("\n"),
        },
      ]),
    ).toBe(
      `${HEADER}@media (forced-colors: active){.idg-button-look-primary{outline-style:none}}\n`,
    );
  });

  it("leaves out the control's position, which only makes it the spinner's containing block, and keeps it anywhere else", () => {
    expect(
      buttonLook([
        {
          file: "button.css",
          css: [
            ".control {",
            "  position: relative;",
            "  color: red;",
            "}",
            "",
            ".control {",
            "  position: relative;",
            "}",
            "",
            ".variant-ghost {",
            "  position: relative;",
            "}",
          ].join("\n"),
        },
      ]),
    ).toBe(`${HEADER}.idg-button-look{color:red}\n.idg-button-look-ghost{position:relative}\n`);
  });

  it("keeps only the sizes and variants a page chooses, and the selectors of a list that name them", () => {
    expect(
      buttonLook(
        [
          {
            file: "button.css",
            css: [
              ".control {",
              "  margin: 0;",
              "}",
              ".size-sm {",
              "  --s: 0.8;",
              "}",
              ".size-lg {",
              "  --s: 1.25;",
              "}",
              ".variant-primary {",
              "  color: white;",
              "}",
              ".variant-secondary:hover,",
              ".variant-ghost:hover {",
              "  color: red;",
              "}",
              "@container style(--x: none) {",
              "  .variant-secondary {",
              "    box-shadow: none;",
              "  }",
              "}",
            ].join("\n"),
          },
        ],
        { sizes: ["sm"], variants: ["ghost"] },
      ),
    ).toBe(
      HEADER +
        [
          ".idg-button-look{margin:0}",
          ".idg-button-look-sm{--s:0.8}",
          ".idg-button-look-ghost:hover{color:red}",
          "",
        ].join("\n"),
    );
  });

  it("refuses a selector it has no light-DOM equivalent for, naming the file, the line and the selector", () => {
    expect(() =>
      buttonLook([
        {
          file: "button.css",
          css: "/* Two\n   lines. */\n.label,\n.control .icon {\n  inline-size: 1em;\n}\n",
        },
      ]),
    ).toThrow('button.css:4: no light-DOM equivalent for the selector ".control .icon"');
    expect(() =>
      buttonLook([{ file: "control.css", css: ":host(:focus-within) {\n  outline: none;\n}\n" }]),
    ).toThrow('control.css:1: no light-DOM equivalent for the selector ":host(:focus-within)"');
    expect(() =>
      buttonLook([{ file: "button.css", css: ".control > .label {\n  x: y;\n}\n" }]),
    ).toThrow('button.css:1: no light-DOM equivalent for the selector ".control > .label"');
  });

  it("refuses a selector that does not start from the look, which would reach every element of the page it names", () => {
    for (const selector of ["slot", "button", "::slotted(svg)", "[part=x]", ":hover", "*:hover"]) {
      expect(() =>
        buttonLook([
          {
            file: "button.css",
            css: `.control {\n  margin: 0;\n}\n${selector} {\n  color: red;\n}\n`,
          },
        ]),
      ).toThrow(
        `button.css:4: the selector "${selector}" does not start from .idg-button-look, so its rule would reach beyond the look`,
      );
    }
  });

  it("splits a list only at its own commas, not at those inside parentheses, brackets or strings", () => {
    expect(
      buttonLook([
        {
          file: "button.css",
          css: [
            '.control:not(:disabled, [aria-disabled="true"]):hover,',
            '.control[data-x="a,b"],',
            ".label:is(:hover, :focus-visible) {",
            "  color: red;",
            "}",
          ].join("\n"),
        },
      ]),
    ).toBe(
      HEADER +
        '.idg-button-look:not(:disabled, [aria-disabled="true"]):hover,.idg-button-look[data-x="a,b"],.idg-button-look-label:is(:hover, :focus-visible){color:red}\n',
    );
  });

  it("refuses a size or a variant inside parentheses, which a choice could not keep or leave out on its own", () => {
    const css =
      ".control {\n  margin: 0;\n}\n.control:is(.size-sm, .size-md) {\n  gap: 0;\n}\n.size-sm {\n  --s: 0.8;\n}\n";
    for (const choice of [{}, { sizes: ["sm"] }]) {
      expect(() => buttonLook([{ file: "button.css", css }], choice)).toThrow(
        'button.css:4: a size or variant inside parentheses in ".control:is(.size-sm, .size-md)", which a choice of sizes and variants could not keep or leave out',
      );
    }
  });

  it("refuses a choice of a size or a variant the stylesheets have not, such as a misspelt one", () => {
    const sources = [
      {
        file: "button.css",
        css: ".size-sm {\n  --s: 0.8;\n}\n.size-lg {\n  --s: 1.25;\n}\n@media (forced-colors: active) {\n  .variant-ghost {\n    outline: none;\n  }\n}\n",
      },
    ];
    expect(() => buttonLook(sources, { variants: ["ghosty"] })).toThrow(
      `no variant "ghosty" in idg-button's stylesheets, which have ghost`,
    );
    expect(() => buttonLook(sources, { sizes: ["sm", "md", "xl"] })).toThrow(
      `no size "md", "xl" in idg-button's stylesheets, which have sm, lg`,
    );
    expect(buttonLook(sources, { sizes: ["lg"], variants: [] })).toBe(
      `${HEADER}.idg-button-look-lg{--s:1.25}\n`,
    );
  });

  it("refuses a rule nested in another, naming the file and the line of the nested one", () => {
    for (const [css, line, prelude] of [
      [".control {\n  color: red;\n  & .spinner {\n    display: none;\n  }\n}\n", 3, ".control"],
      [".control {\n  :host(.x) & {\n    color: red;\n  }\n}\n", 2, ".control"],
      [
        ".label {\n  margin: 0;\n}\n.control {\n  &.size-sm {\n    gap: 0;\n  }\n}\n",
        5,
        ".control",
      ],
      [
        "@media (forced-colors: active) {\n  .control {\n    @media (hover) {\n      color: red;\n    }\n  }\n}\n",
        3,
        ".control",
      ],
    ] as const) {
      expect(() => buttonLook([{ file: "button.css", css }])).toThrow(
        `button.css:${String(line)}: a rule nested in "${prelude}", which this generator does not read`,
      );
    }
  });

  it("refuses an at-rule it does not read, and leaves out keyframes, which only the spinner names", () => {
    for (const [css, name] of [
      ["@layer base {\n  .control {\n    color: red;\n  }\n}\n", "@layer"],
      ["@starting-style {\n  .control {\n    opacity: 0;\n  }\n}\n", "@starting-style"],
      ["@scope (.control) {\n  .label {\n    color: red;\n  }\n}\n", "@scope"],
      ['@import "other.css";\n.control {\n  color: red;\n}\n', "@import"],
    ] as const) {
      expect(() =>
        buttonLook([{ file: "button.css", css: `.label {\n  margin: 0;\n}\n${css}` }]),
      ).toThrow(`button.css:4: the at-rule "${name}", which this generator does not read`);
    }
    expect(
      buttonLook([
        {
          file: "button.css",
          css: "@keyframes idg-spin {\n  to {\n    transform: rotate(360deg);\n  }\n}\n.label {\n  margin: 0;\n}\n",
        },
      ]),
    ).toBe(`${HEADER}.idg-button-look-label{margin:0}\n`);
  });

  it("splits declarations only at their own semicolons, and keeps a string's whitespace as it is", () => {
    expect(
      buttonLook([
        {
          file: "button.css",
          css: [
            ".control {",
            '  --x: "a;b";',
            '  background-image: url("a;b.png"),',
            "    linear-gradient(",
            "      red,",
            "      blue",
            "    );",
            "  content:   'two  spaces\\';  ';",
            "}",
          ].join("\n"),
        },
      ]),
    ).toBe(
      `${HEADER}.idg-button-look{--x:"a;b";background-image:url("a;b.png"),linear-gradient(red,blue);content:'two  spaces\\';  '}\n`,
    );
  });

  it("keeps an escaped semicolon or colon in a declaration, which are not its own", () => {
    expect(
      buttonLook([{ file: "button.css", css: ":host {\n  --x: a\\;b;\n  --y\\:z: c;\n}" }]),
    ).toBe(`${HEADER}.idg-button-look{--x:a\\;b;--y\\:z:c}\n`);
  });

  it("refuses a declaration with no colon of its own, naming the file and its line", () => {
    for (const css of [".control {\n  color red;\n}", ".control {\n  margin: 0;\n  --x\\: y\n}"]) {
      expect(() => buttonLook([{ file: "button.css", css }])).toThrow(
        /^button\.css:[23]: the declaration "/,
      );
    }
    expect(() => buttonLook([{ file: "button.css", css: ".control {\n  color red;\n}" }])).toThrow(
      'button.css:2: the declaration "color red", which has no colon',
    );
  });

  it("refuses a closing brace with no block open, which would end the stylesheet there, and a group never closed", () => {
    expect(() =>
      buttonLook([
        {
          file: "button.css",
          css: ":host {\n  color: red;\n}\n}\n.control {\n  color: blue;\n}\n",
        },
      ]),
    ).toThrow("button.css:4: a closing brace with no block open");
    expect(() =>
      buttonLook([
        { file: "button.css", css: ".label {\n}\n@media (hover: hover) {\n  .control {\n  }\n" },
      ]),
    ).toThrow("button.css:3: a block that is never closed");
  });

  it("reads a group's name whole: one that only starts like a group it keeps is an at-rule it does not read", () => {
    for (const name of ["@media-foo", "@supportsx", "@container_x", "@keyframes-x"]) {
      expect(() =>
        buttonLook([
          { file: "button.css", css: `${name} {\n  .control {\n    color: red;\n  }\n}\n` },
        ]),
      ).toThrow(`button.css:1: the at-rule "${name}", which this generator does not read`);
    }
  });

  it("is made from the stylesheets idg-button's shadow root is styled with, but the visually hidden text's, which the page has its own of", () => {
    const button = readFileSync(new URL("../src/components/button/button.tsx", import.meta.url), {
      encoding: "utf8",
    });
    expect(/styleUrls: \[([^\]]*)\]/.exec(button)?.[1]).toBe(
      '"../../styles/control.css", "../../styles/visually-hidden.css", "button.css"',
    );
    expect(BUTTON_LOOK_SOURCES.map((source) => source.pathname.split("/src/")[1])).toEqual([
      "styles/control.css",
      "components/button/button.css",
    ]);
  });
});

describe("a stylesheet's comments", () => {
  it("are taken out, each from its opening to the first closing after it, a second opening inside one included", () => {
    expect(withoutComments("a /* one */ b /* two /* still two */ c */", "x.css")).toBe(
      "a  b  c */",
    );
    expect(withoutComments("/**/a/***/ b", "x.css")).toBe("a b");
  });

  it("stop the build at a comment between two tokens, which taking it out would join, naming the file and its line", () => {
    for (const [css, line] of [
      [":host {\n  margin: 0/**/4px;\n}", 3],
      [":host {\n  font-family: a/* x */b;\n}", 3],
      [".control/**/.size-sm {\n}", 2],
    ] as const) {
      expect(() => withoutComments(`a {}\n${css}`, "button.css")).toThrow(
        `button.css:${String(line)}: a comment between two tokens, which taking it out would join`,
      );
    }
    expect(withoutComments("a/**/{b:c/**/;d/**/:e /**/(f)/**/}", "x.css")).toBe("a{b:c;d:e (f)}");
    expect(withoutComments("a{b:f(c)/**/d,/**/e 0//**/4px}", "x.css")).toBe("a{b:f(c)d,e 0/4px}");
  });

  it("stop the build at a comment after an escaped separator, which is a character of a name", () => {
    for (const css of [":host {\n  a\\ /**/b: 0;\n}", ":host {\n  --a\\:/**/b: c;\n}"]) {
      expect(() => withoutComments(`a {}\n${css}`, "button.css")).toThrow(
        "button.css:3: a comment between two tokens, which taking it out would join",
      );
    }
    expect(withoutComments("a\\:b/**/:c", "x.css")).toBe("a\\:b:c");
    // An escaped backslash escapes nothing after it.
    expect(withoutComments("a\\\\ /**/b", "x.css")).toBe("a\\\\ b");
  });

  it("stop the build at a comment right after the space that ends a hex escape, which is part of the escape", () => {
    for (const css of [":host {\n  --\\31 /**/x: 0;\n}", ":host {\n  --\\00003a\t/**/x: 0;\n}"]) {
      expect(() => withoutComments(`a {}\n${css}`, "button.css")).toThrow(
        "button.css:3: a comment between two tokens, which taking it out would join",
      );
    }
    // A second space is not the escape's, and separates.
    expect(withoutComments("\\31  /**/x", "x.css")).toBe("\\31  x");
    // Six hex digits end the escape, so the space after them is its own and the next one separates.
    expect(withoutComments("\\0000311 /**/x", "x.css")).toBe("\\0000311 x");
  });

  // CSS's whitespace is space, tab and the three line breaks; a no-break space is a character of a
  // name, and a hex escape does not end at one.
  it("read only CSS's whitespace as whitespace, so a no-break space before a comment joins", () => {
    for (const css of ["a\u00a0/**/x", "\\31\u00a0/**/x", "--a: b\u00a0/**/(c)"]) {
      expect(() => withoutComments(css, "x.css")).toThrow("x.css:1: a comment between");
    }
    expect(withoutComments("a\f/**/x", "x.css")).toBe("a\fx");
    expect(withoutComments("\\31\u00a0 /**/x", "x.css")).toBe("\\31\u00a0 x");
  });

  it("stop the build at a comment between a name and a parenthesis, which taking it out would make a function", () => {
    for (const css of [
      ":host {\n  width: calc/**/(1px + 2px);\n}",
      ':host {\n  background: url/**/("a.png");\n}',
      ":host {\n  --a: b\\ /**/(c);\n}",
    ]) {
      expect(() => withoutComments(`a {}\n${css}`, "button.css")).toThrow(
        "button.css:3: a comment between a name and a parenthesis, which taking it out would make a function",
      );
    }
    expect(withoutComments("a: b /**/(c) f(d)/**/(e)", "x.css")).toBe("a: b (c) f(d)(e)");
  });

  it("stop the build at a comment between a slash and a star, which taking it out would open a comment", () => {
    expect(() =>
      withoutComments("a {}\n:host {\n  width: calc(10px //**/* 2);\n}", "button.css"),
    ).toThrow(
      "button.css:3: a comment between a slash and a star, which taking it out would open a comment",
    );
  });

  it("are left in a quoted string, where they are text, an escaped quote included", () => {
    expect(
      withoutComments(
        "a[title=\"/* not */\"] { content: 'it\\'s /* text */'; } /* gone */",
        "x.css",
      ),
    ).toBe("a[title=\"/* not */\"] { content: 'it\\'s /* text */'; } ");
  });

  it("stop the build where one is not closed, naming the file and its line", () => {
    expect(() => withoutComments("a {}\n.b { color: red; }\n/* open", "button.css")).toThrow(
      "button.css:3: a comment that is never closed",
    );
    expect(() => withoutComments('a { content: "open', "button.css")).toThrow(
      "button.css:1: a string that is never closed",
    );
  });

  it("keep an escaped character whole, a quote outside a string and a line break inside one included", () => {
    expect(withoutComments('.a\\"b /* gone */ { content: "x\\\ny"; }', "x.css")).toBe(
      '.a\\"b  { content: "x\\\ny"; }',
    );
  });

  it("are left in a quoted url(), and an empty url() is read on", () => {
    expect(
      withoutComments("a { b: url(\"/*x*/\"); c: url( '/*y*/' ); d: url(); } /* z */", "x.css"),
    ).toBe("a { b: url(\"/*x*/\"); c: url( '/*y*/' ); d: url(); } ");
    expect(withoutComments("a { b: my-url(/* gone */); }", "x.css")).toBe("a { b: my-url(); }");
  });

  it("stop the build at what this pass does not read as CSS would: an unquoted url(), and a string with a raw line break, naming the file and its line", () => {
    expect(() =>
      withoutComments("/* one\ntwo */\na { b: url(/*x*/y.png); }", "button.css"),
    ).toThrow("button.css:3: an unquoted url(), which is to be quoted");
    expect(() => withoutComments("a { b: URL( y.png); }", "button.css")).toThrow(
      "button.css:1: an unquoted url(), which is to be quoted",
    );
    // A no-break space is not CSS whitespace: what follows it is the url()'s unquoted text.
    expect(() => withoutComments('a { b: url(\u00a0"y.png"); }', "button.css")).toThrow(
      "button.css:1: an unquoted url(), which is to be quoted",
    );
    expect(() => withoutComments('a {\n  content: "one\ntwo";\n}', "button.css")).toThrow(
      "button.css:2: a string with a line break in it",
    );
    expect(() => withoutComments("a {\n  content: 'one\r\ntwo';\n}", "button.css")).toThrow(
      "button.css:2: a string with a line break in it",
    );
  });

  it("stop the build at an escaped brace, naming the file and its line", () => {
    expect(() => withoutComments(":host {\n  --x: a\\}b;\n}", "button.css")).toThrow(
      "button.css:2: an escaped brace, which this generator does not read",
    );
    expect(() => withoutComments(".control\\{x {\n}", "button.css")).toThrow(
      "button.css:1: an escaped brace, which this generator does not read",
    );
  });

  it("stop the build at a brace inside a string, naming the file and its line", () => {
    expect(() => withoutComments('a {\n  content: "}";\n}', "button.css")).toThrow(
      "button.css:2: a brace inside a string, which this generator does not read",
    );
    expect(() => withoutComments("a[title='{'] {\n}", "button.css")).toThrow(
      "button.css:1: a brace inside a string, which this generator does not read",
    );
  });

  it("are taken out in time linear in the text, even of one that opens again and again and never closes", () => {
    const opened = `/*${"a/*".repeat(200_000)}`;
    const start = performance.now();
    expect(() => withoutComments(opened, "x.css")).toThrow(
      "x.css:1: a comment that is never closed",
    );
    const closed = "a /**/".repeat(200_000);
    expect(withoutComments(closed, "x.css")).toBe("a ".repeat(200_000));
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

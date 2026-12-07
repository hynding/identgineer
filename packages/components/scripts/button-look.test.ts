import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUTTON_LOOK_SOURCES, buttonLook, withoutComments } from "./button-look.ts";

const HEADER =
  "/* idg-button's look for a native <button> or <a> in the light DOM, made from the rules of its\n" +
  "   shadow root by the components package's scripts/button-look.ts. Do not edit. */\n";

describe("idg-button's look for a native element", () => {
  it("gives the host's rules and the control's to one element, and each size and variant a class of its own, in their order", () => {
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
          ".idg-button-look{scroll-margin-block-start:var(--m, 0px)}",
          ".idg-button-look{display:inline-flex}",
          ".idg-button-look[hidden]{display:none}",
          ".idg-button-look{--_lift:calc(var(--lift) * var(--on));font-weight:600}",
          ".idg-button-look:focus-visible{outline-width:2px}",
          ".idg-button-look{min-block-size:max( var(--a), calc(var(--b) * var(--_height-scale)) )}",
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

  it("refuses a selector it has no light-DOM equivalent for, naming the file and the selector", () => {
    expect(() =>
      buttonLook([{ file: "button.css", css: ".control .icon {\n  inline-size: 1em;\n}\n" }]),
    ).toThrow('button.css: no light-DOM equivalent for the selector ".control .icon"');
    expect(() =>
      buttonLook([{ file: "control.css", css: ":host(:focus-within) {\n  outline: none;\n}\n" }]),
    ).toThrow('control.css: no light-DOM equivalent for the selector ":host(:focus-within)"');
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
    expect(withoutComments("/**/a/***/b", "x.css")).toBe("ab");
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
    expect(() => withoutComments('a { content: "open }', "button.css")).toThrow(
      "button.css:1: a string that is never closed",
    );
  });

  it("are taken out in time linear in the text, even of one that opens again and again and never closes", () => {
    const opened = `/*${"a/*".repeat(200_000)}`;
    const start = performance.now();
    expect(() => withoutComments(opened, "x.css")).toThrow(
      "x.css:1: a comment that is never closed",
    );
    const closed = "a/**/".repeat(200_000);
    expect(withoutComments(closed, "x.css")).toBe("a".repeat(200_000));
    expect(performance.now() - start).toBeLessThan(1_000);
  });
});

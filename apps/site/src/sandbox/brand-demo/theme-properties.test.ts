import {
  emitBrandThemeCss,
  generateBrandTheme,
  parseBrandKit,
  type BrandThemeDocument,
} from "@identgineer/brand";
import { describe, expect, it } from "vitest";
import { EXAMPLE_THEME } from "./example-kit.ts";
import {
  readThemeCss,
  showThemeProperties,
  themeProperties,
  type Declaration,
} from "./theme-properties.ts";

const CSS = emitBrandThemeCss(EXAMPLE_THEME);

/** The value of a colour role in a scheme of a theme's document. */
function colourOf(scheme: BrandThemeDocument["light"], role: string): string | undefined {
  const token = scheme.color[role];
  return typeof token === "object" ? token.$value : undefined;
}

/** A style object that records what is set on it, as the CSSOM would hold it. */
function recordingStyle() {
  const held = new Map<string, string>();
  const calls: string[] = [];
  return {
    held,
    calls,
    style: {
      setProperty(name: string, value: string) {
        calls.push(`set ${name}`);
        held.set(name, value);
      },
      removeProperty(name: string) {
        calls.push(`remove ${name}`);
        held.delete(name);
        return "";
      },
    },
  };
}

describe("the properties of a generated theme", () => {
  it("are the declarations of the emitter's own stylesheet, a scheme at a time, with the brand's corner radii in both", () => {
    const { light, dark } = themeProperties(EXAMPLE_THEME);
    const names = (list: readonly Declaration[]) => list.map(([name]) => name);
    expect(names(light)).toEqual(names(dark));
    for (const [name, value] of light) expect(CSS).toContain(`    ${name}: ${value};\n`);
    expect(light).toContainEqual(["color-scheme", "light"]);
    expect(dark).toContainEqual(["color-scheme", "dark"]);
    expect(light).toContainEqual(["--idg-brand-radius-md", "0.5rem"]);
    expect(Object.fromEntries(light)["--idg-color-accent"]).toBe(
      colourOf(EXAMPLE_THEME.document.light, "accent"),
    );
    expect(Object.fromEntries(dark)["--idg-color-bg"]).toBe(
      colourOf(EXAMPLE_THEME.document.dark, "bg"),
    );
  });

  it("are the same for the same theme, in the same order", () => {
    expect(themeProperties(EXAMPLE_THEME)).toEqual(themeProperties(EXAMPLE_THEME));
  });

  it("hold only custom properties and the colour scheme, every value of a fixed shape", () => {
    const { light, dark } = themeProperties(EXAMPLE_THEME);
    for (const [name, value] of [...light, ...dark]) {
      expect(name).toMatch(/^(--idg-[a-z0-9-]+|color-scheme)$/);
      expect(value).not.toMatch(/[;{}<>\\@]|url\(|expression|import/i);
    }
  });

  it("are read for every kit the package accepts, extreme colours included", () => {
    for (const primary of ["#000000", "#ffffff", "#808080", "#ffff00", "#ff00ff", "#010101"]) {
      const parsed = parseBrandKit({
        id: "extreme",
        name: "Extreme",
        colors: { primary, secondary: "#ffffff", neutralTint: "#000000" },
        typography: "system",
        corners: "round",
        tone: "vivid",
      });
      if (!parsed.ok) throw new Error(`${primary} was refused`);
      const { light, dark } = themeProperties(generateBrandTheme(parsed.kit));
      expect(light.length).toBeGreaterThan(40);
      expect(dark).toHaveLength(light.length);
    }
  });
});

describe("reading a stylesheet that is not the emitter's", () => {
  const id = EXAMPLE_THEME.id;
  const refuse = (css: string) => {
    expect(() => readThemeCss(css, id)).toThrow();
  };

  it("reads the emitter's own", () => {
    expect(readThemeCss(CSS, id)).toEqual(themeProperties(EXAMPLE_THEME));
  });

  it("refuses a property of the right shape that has no rule for its value, which the name alone would let through", () => {
    refuse(
      CSS.replace(
        /--idg-brand-radius-sm: [^;]+;/,
        "--idg-brand-backdrop: url(https://evil.example/x);",
      ),
    );
  });

  it("refuses a property the emitter does not write", () => {
    refuse(CSS.replace("--idg-color-bg:", "background:"));
    refuse(CSS.replace("--idg-color-bg:", "--other-color-bg:"));
  });

  it("refuses a value outside the shape of its property", () => {
    refuse(
      CSS.replace(/--idg-color-bg: #[0-9a-f]{6};/, "--idg-color-bg: url(https://a.example/x);"),
    );
    refuse(CSS.replace(/--idg-color-bg: #[0-9a-f]{6};/, "--idg-color-bg: red;"));
    refuse(CSS.replace(/--idg-color-bg: #[0-9a-f]{6};/, "--idg-color-bg: #fff; color: red;"));
    refuse(CSS.replace(/--idg-font-family-body: [^;]+;/, '--idg-font-family-body: "Evil Face";'));
    refuse(CSS.replace(/--idg-gradient-brand: [^;]+;/, "--idg-gradient-brand: url(x);"));
  });

  /** The stylesheet with the first declaration of `name` given another value, which must be one the stylesheet had. */
  const withValue = (name: string, value: string): string => {
    const changed = CSS.replace(new RegExp(`^( +${name}): [^;]+;$`, "m"), `$1: ${value};`);
    expect(changed, `${name} is written by the emitter`).not.toBe(CSS);
    return changed;
  };

  it("refuses a colour that is not six lower-case hexadecimal digits", () => {
    for (const value of [
      "#fff",
      "#12345678",
      "#ABCDEF",
      "#12345g",
      "#1234567",
      "#12 456",
      "123456",
    ]) {
      refuse(withValue("--idg-color-bg", value));
    }
  });

  it("refuses a colour that is a name, a function or another keyword, in a colour and in the edge colour", () => {
    for (const value of ["red", "transparent", "rgb(0 0 0)", "inherit"]) {
      refuse(withValue("--idg-color-bg", value));
    }
    expect(() => readThemeCss(withValue("--idg-color-accent-edge", "#123456"), id)).not.toThrow();
    for (const value of ["red", "#fff", "none", "#12345g"]) {
      refuse(withValue("--idg-color-accent-edge", value));
    }
  });

  it("refuses a colour scheme that is not light or dark", () => {
    for (const value of ["auto", "light dark", "normal", "Light"]) {
      refuse(withValue("color-scheme", value));
    }
  });

  it("refuses a corner radius that is not rem, or the pill's 9999px", () => {
    for (const value of [
      "1px",
      "0.5em",
      "-1rem",
      "0.5rem 1rem",
      "calc(1rem)",
      "url(x)",
      "9999rem;",
    ]) {
      refuse(withValue("--idg-brand-radius-md", value));
    }
    refuse(withValue("--idg-brand-radius-sm", "9999px 1px"));
    refuse(withValue("--idg-brand-radius-lg", "bold"));
    refuse(withValue("--idg-brand-radius-pill", "10px"));
  });

  it("refuses a display weight that is not a whole hundred from 400 to 900", () => {
    for (const value of ["300", "1000", "bold", "650", "600 700"]) {
      refuse(withValue("--idg-font-display-weight", value));
    }
  });

  it("refuses a letter spacing that is not a small number of em", () => {
    for (const value of ["1em", "0.1px", "0.0001em", "10em", "-1em", "normal", "var(--x)"]) {
      refuse(withValue("--idg-font-display-letter-spacing", value));
      refuse(withValue("--idg-font-body-letter-spacing", value));
    }
  });

  it("refuses a line height that is not a unitless number from 1 up to two", () => {
    for (const value of ["2", "0.9", "1.5em", "1.234", "normal", "20px"]) {
      refuse(withValue("--idg-font-display-line-height", value));
      refuse(withValue("--idg-font-body-line-height", value));
    }
  });

  it("refuses a line that is not a declaration of a block, and a block that is not in the emitter's order", () => {
    refuse(
      CSS.replace(
        "@layer idg.brand {",
        "@import url(https://a.example/x.css);\n@layer idg.brand {",
      ),
    );
    refuse(CSS.replace("\n}\n\n@layer idg.brand", "\n}\n.evil { color: red }\n\n@layer idg.brand"));
    refuse(CSS.replace(`[data-theme="${id}"][data-scheme="dark"]`, '[data-theme="other"]'));
    refuse(CSS.replace("@layer idg.brand {", "@layer idg.other {"));
  });

  it("refuses a header, a layer order or a final line that is not the emitter's", () => {
    refuse(
      CSS.replace("/* Generated by @identgineer/tokens. Do not edit. */", "/* Made by hand. */"),
    );
    refuse(CSS.replace("@layer idg.tokens, idg.theme,", "@layer idg.theme, idg.tokens,"));
    refuse(CSS.replace(/^(@layer idg\.tokens[^\n]*\n)\n/m, "$1/* a note */\n"));
    refuse(CSS.trimEnd());
  });

  it("refuses a blank line inside a rule, between its selectors or its declarations", () => {
    refuse(CSS.replace("    color-scheme: light;\n", "    color-scheme: light;\n\n"));
    refuse(
      CSS.replace(
        `  [data-theme="${id}"] {\n    color-scheme`,
        `  [data-theme="${id}"] {\n\n    color-scheme`,
      ),
    );
    refuse(
      CSS.replace(
        `  [data-theme="${id}"]:not([data-scheme="light"]) {\n`,
        `\n  [data-theme="${id}"]:not([data-scheme="light"]) {\n`,
      ),
    );
    refuse(CSS.replace("\n  }\n\n  [data-theme", "\n\n  }\n\n  [data-theme"));
  });

  it("refuses a line whose indent is not the emitter's two spaces to a level", () => {
    refuse(CSS.replace("    color-scheme: light;", "\t\t\t\tcolor-scheme: light;"));
    refuse(CSS.replace("    color-scheme: light;", "  color-scheme: light;"));
    refuse(CSS.replace("    color-scheme: light;", "     color-scheme: light;"));
    refuse(
      CSS.replace(`  [data-theme="${id}"] {\n    color`, `\t[data-theme="${id}"] {\n    color`),
    );
    refuse(CSS.replace("@layer idg.brand {\n  [data-theme", "@layer idg.brand {\n [data-theme"));
  });

  it("refuses a dark block that sets a property the light block does not", () => {
    refuse(
      CSS.replace(
        `[data-theme="${id}"][data-scheme="dark"] {\n`,
        `[data-theme="${id}"][data-scheme="dark"] {\n    --idg-color-extra: #ffffff;\n`,
      ),
    );
  });

  it("refuses a stylesheet that lacks a block or has one twice", () => {
    const lines = CSS.split("\n");
    refuse(
      lines
        .slice(
          0,
          lines.findIndex((line) => line.startsWith("@layer idg.brand")),
        )
        .join("\n") + "\n",
    );
    refuse(CSS + CSS.slice(CSS.indexOf("@layer idg.brand")));
  });

  it("refuses a stylesheet of another theme than the one asked for", () => {
    expect(() => readThemeCss(CSS, "another")).toThrow();
  });
});

describe("showing properties on an element's style", () => {
  const { light, dark } = themeProperties(EXAMPLE_THEME);

  it("sets each declaration through the style object, one at a time, and nothing else", () => {
    const { style, held, calls } = recordingStyle();
    showThemeProperties(style, [], light);
    expect([...held]).toEqual(light);
    expect(calls).toEqual(light.map(([name]) => `set ${name}`));
  });

  it("replaces the values of the other scheme and removes the names the new set lacks", () => {
    const { style, held } = recordingStyle();
    showThemeProperties(style, [], [...light, ["--idg-only-before", "1"]]);
    showThemeProperties(style, [...light, ["--idg-only-before", "1"]], dark);
    expect([...held]).toEqual(dark);
    expect(held.has("--idg-only-before")).toBe(false);
  });
});

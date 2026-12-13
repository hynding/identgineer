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

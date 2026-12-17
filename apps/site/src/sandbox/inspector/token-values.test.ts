import { REGISTRY, type VariationState } from "@identgineer/variations";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { showVariation } from "../variation-root.ts";
import { readTokenValues } from "./token-values.ts";

const LOOK: VariationState = {
  theme: "ember",
  design: "glass",
  layout: "bento",
  ux: "focus",
  scheme: "dark",
};

function page() {
  const window = new Window({ url: "https://example.test/" });
  const host = window.document.createElement("div");
  window.document.body.append(host);
  return { host: host as unknown as Element, root: window.document.documentElement };
}

/** A reader that answers from a table and records what the probe was when it was asked. */
function recorder(values: Record<string, string>) {
  const seen: { attributes: Record<string, string>; hidden: boolean; inside: boolean }[] = [];
  const reader = (element: Element) => {
    seen.push({
      attributes: Object.fromEntries([...element.attributes].map((a) => [a.name, a.value])),
      hidden: element.hasAttribute("hidden") && element.getAttribute("aria-hidden") === "true",
      inside: element.parentElement !== null,
    });
    return { getPropertyValue: (name: string) => values[name] ?? "" };
  };
  return { reader, seen };
}

describe("the values of the tokens in a look", () => {
  it("are read from a hidden element inside the host that carries the look's five attributes", () => {
    const { host } = page();
    const { reader, seen } = recorder({});
    readTokenValues(host, LOOK, [{ name: "--idg-color-bg" }], reader);
    expect(seen).toEqual([
      {
        attributes: {
          hidden: "",
          "aria-hidden": "true",
          "data-theme": "ember",
          "data-design": "glass",
          "data-layout": "bento",
          "data-ux": "focus",
          "data-scheme": "dark",
        },
        hidden: true,
        inside: true,
      },
    ]);
  });

  it("leave the system scheme with no attribute, so the theme follows the visitor's setting", () => {
    const { host } = page();
    const { reader, seen } = recorder({});
    readTokenValues(host, { ...LOOK, scheme: "system" }, [{ name: "--idg-color-bg" }], reader);
    expect(seen[0]?.attributes).not.toHaveProperty("data-scheme");
    expect(seen[0]?.attributes["data-theme"]).toBe("ember");
  });

  it("come back for every name, in the order asked, trimmed, and empty for a name the look does not set", () => {
    const { host } = page();
    const { reader } = recorder({
      "--idg-color-bg": " #1b1410",
      "--idg-space-m": "1rem ",
    });
    const values = readTokenValues(
      host,
      LOOK,
      [{ name: "--idg-space-m" }, { name: "--idg-color-bg" }, { name: "--idg-x" }],
      reader,
    );
    expect([...values]).toEqual([
      ["--idg-space-m", { shown: "1rem", written: "1rem", alsoWritten: false }],
      ["--idg-color-bg", { shown: "#1b1410", written: "#1b1410", alsoWritten: false }],
      ["--idg-x", { shown: "", written: "", alsoWritten: false }],
    ]);
  });

  it("leave nothing behind: the host and the page's own root are as they were, even when the read throws", () => {
    const { host, root } = page();
    const before = [host.outerHTML, root.outerHTML];
    readTokenValues(host, LOOK, [{ name: "--idg-color-bg" }], recorder({}).reader);
    expect([host.outerHTML, root.outerHTML]).toEqual(before);
    const refusing = () => {
      throw new Error("no style");
    };
    expect(() => readTokenValues(host, LOOK, [{ name: "--idg-color-bg" }], refusing)).toThrow(
      "no style",
    );
    expect([host.outerHTML, root.outerHTML]).toEqual(before);
  });

  it("are read in whatever look is given, so one probe can be asked for a look and then another", () => {
    const { host } = page();
    const { reader, seen } = recorder({});
    readTokenValues(host, LOOK, [{ name: "--idg-color-bg" }], reader);
    readTokenValues(
      host,
      { ...LOOK, theme: "tidal", design: "flat" },
      [{ name: "--idg-color-bg" }],
      reader,
    );
    expect(
      seen.map((one) => [one.attributes["data-theme"], one.attributes["data-design"]].join("/")),
    ).toEqual(["ember/glass", "tidal/flat"]);
  });

  it("carry exactly the attributes the site's own variation puts on a document's root, for every value of every axis", () => {
    const looks: VariationState[] = [
      ...REGISTRY.theme.variations.map(({ id }) => ({ ...LOOK, theme: id })),
      ...REGISTRY.design.variations.map(({ id }) => ({ ...LOOK, design: id })),
      ...REGISTRY.layout.variations.map(({ id }) => ({ ...LOOK, layout: id })),
      ...REGISTRY.ux.variations.map(({ id }) => ({ ...LOOK, ux: id })),
      ...REGISTRY.scheme.ids.map((scheme) => ({ ...LOOK, scheme })),
    ];
    expect(looks.length).toBe(8 * 4 + 3);
    for (const look of looks) {
      const { host } = page();
      const { reader, seen } = recorder({});
      readTokenValues(host, look, [{ name: "--idg-color-bg" }], reader);
      const root = host.ownerDocument.createElement("div");
      showVariation(root, look);
      expect(seen[0]?.attributes, JSON.stringify(look)).toEqual({
        hidden: "",
        "aria-hidden": "true",
        ...Object.fromEntries([...root.attributes].map((a) => [a.name, a.value])),
      });
    }
  });

  describe("that are a colour, a shadow or a gradient", () => {
    /** A reader whose probe answers, for a property set on it, from a table of what the browser would make of it. */
    function resolving(written: Record<string, string>, made: Record<string, string>) {
      const asked: string[] = [];
      const reader = (element: Element) => ({
        getPropertyValue: (name: string) => {
          if (name.startsWith("--")) return written[name] ?? "";
          const set = (element as unknown as HTMLElement).style.getPropertyValue(name);
          asked.push(`${name}: ${set}`);
          return made[set] ?? "";
        },
      });
      return { reader, asked };
    }
    const WRITTEN = {
      "--idg-surface-border-color": "light-dark(rgb(255 255 255 / 0.75), rgb(255 255 255 / 0.22))",
      "--idg-elevation-sm": "4px 4px 8px color-mix(in srgb, #1c1210 78%, white)",
      "--idg-gradient-brand": "linear-gradient(135deg, #14b8a6 0%, #4f46e5 100%)",
      "--idg-space-m": "1rem",
    };
    const MADE = {
      "var(--idg-surface-border-color)": "rgba(255, 255, 255, 0.22)",
      "var(--idg-elevation-sm)": "color(srgb 0.239216 0.219608 0.215686 / 0.4) 4px 4px 8px 0px",
      "var(--idg-gradient-brand)":
        "linear-gradient(135deg, rgb(20, 184, 166) 0%, rgb(79, 70, 229) 100%)",
    };

    it("are shown as the browser resolves them through the property that takes such a value, and as written beside it", () => {
      const { host } = page();
      const { reader, asked } = resolving(WRITTEN, MADE);
      const values = readTokenValues(
        host,
        LOOK,
        [
          { name: "--idg-surface-border-color", kind: "colour" },
          { name: "--idg-elevation-sm", kind: "shadow" },
          { name: "--idg-gradient-brand", kind: "gradient" },
          { name: "--idg-space-m" },
        ],
        reader,
      );
      expect(Object.fromEntries(values)).toEqual({
        "--idg-surface-border-color": {
          shown: "rgb(255 255 255 / 0.22)",
          written: WRITTEN["--idg-surface-border-color"],
          alsoWritten: true,
        },
        "--idg-elevation-sm": {
          shown: "rgb(61 56 55 / 0.4) 4px 4px 8px 0px",
          written: WRITTEN["--idg-elevation-sm"],
          alsoWritten: true,
        },
        "--idg-gradient-brand": {
          shown: "linear-gradient(135deg, rgb(20 184 166) 0%, rgb(79 70 229) 100%)",
          written: WRITTEN["--idg-gradient-brand"],
          alsoWritten: false,
        },
        "--idg-space-m": { shown: "1rem", written: "1rem", alsoWritten: false },
      });
      expect(asked).toEqual([
        "color: var(--idg-surface-border-color)",
        "box-shadow: var(--idg-elevation-sm)",
        "background-image: var(--idg-gradient-brand)",
      ]);
    });

    it("are not asked for when the look gives them no value, and leave nothing set on the probe", () => {
      const { host } = page();
      const { reader, asked } = resolving({}, MADE);
      const values = readTokenValues(
        host,
        LOOK,
        [{ name: "--idg-elevation-sm", kind: "shadow" }],
        reader,
      );
      expect(values.get("--idg-elevation-sm")).toEqual({
        shown: "",
        written: "",
        alsoWritten: false,
      });
      expect(asked).toEqual([]);
    });

    it("fall back to what is written where the browser gives nothing for it", () => {
      const { host } = page();
      const { reader } = resolving(WRITTEN, {});
      const values = readTokenValues(
        host,
        LOOK,
        [{ name: "--idg-elevation-sm", kind: "shadow" }],
        reader,
      );
      expect(values.get("--idg-elevation-sm")).toEqual({
        shown: WRITTEN["--idg-elevation-sm"],
        written: WRITTEN["--idg-elevation-sm"],
        alsoWritten: false,
      });
    });

    it("are shown as a plain hex or a name is written, in one notation, and with no second form where it is only another notation of the same colour", () => {
      const { host } = page();
      const { reader } = resolving(
        {
          "--idg-color-bg": "#1c1210",
          "--idg-color-accent-edge": "transparent",
          "--idg-color-text": "rgb(28 18 16)",
          "--idg-color-link": "light-dark(#111111, #eeeeee)",
          "--idg-border-color": "color-mix(in srgb, #1c1210 60%, transparent)",
          "--idg-shape-radius-md": "calc(1rem * 2)",
        },
        {
          "var(--idg-color-bg)": "rgb(28, 18, 16)",
          "var(--idg-color-accent-edge)": "rgba(0, 0, 0, 0)",
          "var(--idg-color-text)": "rgb(28, 18, 16)",
          "var(--idg-color-link)": "rgb(238, 238, 238)",
          "var(--idg-border-color)": "color(srgb 0.109804 0.0705882 0.0627451 / 0.6)",
        },
      );
      const values = readTokenValues(
        host,
        LOOK,
        [
          { name: "--idg-color-bg", kind: "colour" },
          { name: "--idg-color-accent-edge", kind: "colour" },
          { name: "--idg-color-text", kind: "colour" },
          { name: "--idg-color-link", kind: "colour" },
          { name: "--idg-border-color", kind: "colour" },
          { name: "--idg-shape-radius-md" },
        ],
        reader,
      );
      expect(Object.fromEntries(values)).toEqual({
        "--idg-color-bg": { shown: "#1c1210", written: "#1c1210", alsoWritten: false },
        "--idg-color-accent-edge": {
          shown: "transparent",
          written: "transparent",
          alsoWritten: false,
        },
        "--idg-color-text": {
          shown: "rgb(28 18 16)",
          written: "rgb(28 18 16)",
          alsoWritten: false,
        },
        "--idg-color-link": {
          shown: "rgb(238 238 238)",
          written: "light-dark(#111111, #eeeeee)",
          alsoWritten: true,
        },
        "--idg-border-color": {
          shown: "rgb(28 18 16 / 0.6)",
          written: "color-mix(in srgb, #1c1210 60%, transparent)",
          alsoWritten: true,
        },
        "--idg-shape-radius-md": {
          shown: "calc(1rem * 2)",
          written: "calc(1rem * 2)",
          alsoWritten: false,
        },
      });
    });

    it.each([
      "currentcolor",
      "currentColor",
      "inherit",
      "initial",
      "unset",
      "revert",
      "revert-layer",
    ])(
      "are resolved where a word is %s, which names no colour of its own, and keep it written beside",
      (word) => {
        const { host } = page();
        const { reader } = resolving(
          { "--idg-color-accent-edge": word },
          { "var(--idg-color-accent-edge)": "rgb(28, 18, 16)" },
        );
        const values = readTokenValues(
          host,
          LOOK,
          [{ name: "--idg-color-accent-edge", kind: "colour" }],
          reader,
        );
        expect(values.get("--idg-color-accent-edge")).toEqual({
          shown: "rgb(28 18 16)",
          written: word,
          alsoWritten: true,
        });
      },
    );
  });
});

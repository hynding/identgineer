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
      ["--idg-space-m", { shown: "1rem", written: "1rem" }],
      ["--idg-color-bg", { shown: "#1b1410", written: "#1b1410" }],
      ["--idg-x", { shown: "", written: "" }],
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
      "var(--idg-elevation-sm)": "rgb(61, 56, 55) 4px 4px 8px 0px",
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
          shown: "rgba(255, 255, 255, 0.22)",
          written: WRITTEN["--idg-surface-border-color"],
        },
        "--idg-elevation-sm": {
          shown: "rgb(61, 56, 55) 4px 4px 8px 0px",
          written: WRITTEN["--idg-elevation-sm"],
        },
        "--idg-gradient-brand": {
          shown: MADE["var(--idg-gradient-brand)"],
          written: WRITTEN["--idg-gradient-brand"],
        },
        "--idg-space-m": { shown: "1rem", written: "1rem" },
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
      expect(values.get("--idg-elevation-sm")).toEqual({ shown: "", written: "" });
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
      });
    });
  });
});

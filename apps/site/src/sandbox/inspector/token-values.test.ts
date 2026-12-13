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
    readTokenValues(host, LOOK, ["--idg-color-bg"], reader);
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
    readTokenValues(host, { ...LOOK, scheme: "system" }, ["--idg-color-bg"], reader);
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
      ["--idg-space-m", "--idg-color-bg", "--idg-x"],
      reader,
    );
    expect([...values]).toEqual([
      ["--idg-space-m", "1rem"],
      ["--idg-color-bg", "#1b1410"],
      ["--idg-x", ""],
    ]);
  });

  it("leave nothing behind: the host and the page's own root are as they were, even when the read throws", () => {
    const { host, root } = page();
    const before = [host.outerHTML, root.outerHTML];
    readTokenValues(host, LOOK, ["--idg-color-bg"], recorder({}).reader);
    expect([host.outerHTML, root.outerHTML]).toEqual(before);
    const refusing = () => {
      throw new Error("no style");
    };
    expect(() => readTokenValues(host, LOOK, ["--idg-color-bg"], refusing)).toThrow("no style");
    expect([host.outerHTML, root.outerHTML]).toEqual(before);
  });

  it("are read in whatever look is given, so one probe can be asked for a look and then another", () => {
    const { host } = page();
    const { reader, seen } = recorder({});
    readTokenValues(host, LOOK, ["--idg-color-bg"], reader);
    readTokenValues(host, { ...LOOK, theme: "tidal", design: "flat" }, ["--idg-color-bg"], reader);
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
      readTokenValues(host, look, ["--idg-color-bg"], reader);
      const root = host.ownerDocument.createElement("div");
      showVariation(root, look);
      expect(seen[0]?.attributes, JSON.stringify(look)).toEqual({
        hidden: "",
        "aria-hidden": "true",
        ...Object.fromEntries([...root.attributes].map((a) => [a.name, a.value])),
      });
    }
  });
});

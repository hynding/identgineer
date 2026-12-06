import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { followVariation, showVariation } from "./variation-root.ts";

function documentRoot(): Element {
  const window = new Window({ url: "https://example.test/" });
  return window.document.documentElement as unknown as Element;
}

const attributes = (root: Element) =>
  Object.fromEntries([...root.attributes].map((attribute) => [attribute.name, attribute.value]));

describe("the variation on a document's root", () => {
  it("is shown as each axis's attribute, and the system scheme as none", () => {
    const root = documentRoot();
    root.setAttribute("data-scheme", "dark");
    root.setAttribute("lang", "en");
    showVariation(root, {
      theme: "tidal",
      design: "glass",
      layout: "bento",
      ux: "focus",
      scheme: "system",
    });
    expect(attributes(root)).toEqual({
      lang: "en",
      "data-theme": "tidal",
      "data-design": "glass",
      "data-layout": "bento",
      "data-ux": "focus",
    });
    showVariation(root, {
      theme: "aurora",
      design: "flat",
      layout: "top-bar",
      ux: "comfortable",
      scheme: "light",
    });
    expect(attributes(root)).toEqual({
      lang: "en",
      "data-theme": "aurora",
      "data-design": "flat",
      "data-layout": "top-bar",
      "data-ux": "comfortable",
      "data-scheme": "light",
    });
  });

  it("is followed through each change of an axis's attribute, and no other, until stopped", async () => {
    const root = documentRoot();
    let calls = 0;
    const stop = followVariation(root, () => {
      calls += 1;
    });
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    root.setAttribute("data-theme", "tidal");
    await settle();
    root.setAttribute("lang", "fr");
    await settle();
    root.removeAttribute("data-theme");
    await settle();
    expect(calls).toBe(2);
    stop();
    root.setAttribute("data-design", "glass");
    await settle();
    expect(calls).toBe(2);
  });
});

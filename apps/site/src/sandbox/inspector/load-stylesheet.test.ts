import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { loadStylesheet } from "./load-stylesheet.ts";

const STYLESHEET = "/assets/sandbox-inspect.css";

function pageWith(importMap: string | undefined): Document {
  const window = new Window({
    url: "https://identgineer.example/sandbox/",
    settings: { disableCSSFileLoading: true, disableJavaScriptEvaluation: true },
  });
  const document = window.document as unknown as Document;
  if (importMap !== undefined) {
    const script = document.createElement("script");
    script.type = "importmap";
    script.textContent = importMap;
    document.head.append(script);
  }
  return document;
}

function linksIn(document: Document): string[][] {
  return [...document.head.querySelectorAll("link")].map((link) =>
    link.getAttributeNames().map((name) => `${name}=${link.getAttribute(name) ?? ""}`),
  );
}

describe("loading a stylesheet of the site into the page", () => {
  it("links it checked by the integrity the page's import map gives its address", () => {
    const document = pageWith(
      JSON.stringify({
        integrity: { [STYLESHEET]: "sha384-inspect", "/build/p-a.js": "sha384-a" },
      }),
    );
    loadStylesheet(document, STYLESHEET).catch(() => undefined);
    expect(linksIn(document)).toEqual([
      ["rel=stylesheet", "integrity=sha384-inspect", `href=${STYLESHEET}`],
    ]);
  });

  it.each([
    ["a page without an import map", undefined],
    ["an import map without integrity", "{}"],
    ["an import map that does not name it", '{"integrity":{"/build/p-a.js":"sha384-a"}}'],
    ["an import map that is not JSON", "{"],
  ])("refuses it, and links nothing, on %s", async (_, importMap) => {
    const document = pageWith(importMap);
    await expect(loadStylesheet(document, STYLESHEET)).rejects.toThrow(
      `The page gives no integrity for ${STYLESHEET}`,
    );
    expect(linksIn(document)).toEqual([]);
  });
});

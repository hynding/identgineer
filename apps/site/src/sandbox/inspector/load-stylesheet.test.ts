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

/**
 * Every link added to the page's head, with its attributes as it was added: the test's page loads
 * no stylesheet, so a link fails, and is taken out, as soon as it is added.
 */
function linksAddedTo(document: Document): string[][] {
  const added: string[][] = [];
  const append = document.head.append.bind(document.head);
  document.head.append = (...nodes: (Node | string)[]) => {
    for (const node of nodes) {
      if (typeof node !== "string" && node.nodeName === "LINK") {
        const link = node as Element;
        added.push(
          link.getAttributeNames().map((name) => `${name}=${link.getAttribute(name) ?? ""}`),
        );
      }
    }
    append(...nodes);
  };
  return added;
}

describe("loading a stylesheet of the site into the page", () => {
  it("links it checked by the integrity the page's import map gives its address", () => {
    const document = pageWith(
      JSON.stringify({
        integrity: { [STYLESHEET]: "sha384-inspect", "/build/p-a.js": "sha384-a" },
      }),
    );
    const added = linksAddedTo(document);
    loadStylesheet(document, STYLESHEET).catch(() => undefined);
    expect(added).toEqual([["rel=stylesheet", "integrity=sha384-inspect", `href=${STYLESHEET}`]]);
  });

  it.each([
    ["a page without an import map", undefined],
    ["an import map without integrity", "{}"],
    ["an import map that does not name it", '{"integrity":{"/build/p-a.js":"sha384-a"}}'],
    ["an import map that is not JSON", "{"],
  ])("refuses it, and links nothing, on %s", async (_, importMap) => {
    const document = pageWith(importMap);
    const added = linksAddedTo(document);
    await expect(loadStylesheet(document, STYLESHEET)).rejects.toThrow(
      `The page gives no integrity for ${STYLESHEET}`,
    );
    expect(added).toEqual([]);
  });
});

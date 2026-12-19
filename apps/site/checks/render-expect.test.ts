import { parseHtmlToDocument } from "@stencil/core/mock-doc";
import { describe, expect, it } from "vitest";
import { expectedTargets, missingExpectTargets } from "./render-expect";

function page(body: string): Document {
  const parsed: unknown = parseHtmlToDocument(
    `<!doctype html><html><head><link rel="expect" href="#end" blocking="render"><link rel="expect" href="#other"></head><body>${body}</body></html>`,
  );
  return parsed as Document;
}

describe("the targets a page's first paint waits for", () => {
  it("names the render-blocking expect links' targets, in order", () => {
    expect(expectedTargets(page('<span id="end" hidden></span>'))).toEqual(["#end"]);
  });

  it("finds a target in the document's own tree", () => {
    expect(missingExpectTargets(page('<header><span id="end" hidden></span></header>'))).toEqual(
      [],
    );
  });

  it("misses a target that is not there", () => {
    expect(missingExpectTargets(page("<header></header>"))).toEqual(["#end"]);
  });

  it("misses a target inside a template, which the document's tree does not hold", () => {
    expect(
      missingExpectTargets(page('<template><span id="end" hidden></span></template>')),
    ).toEqual(["#end"]);
  });

  it("misses a target in a declarative shadow root, which the document's tree does not hold", () => {
    expect(
      missingExpectTargets(
        page('<div><template shadowrootmode="open"><span id="end" hidden></span></template></div>'),
      ),
    ).toEqual(["#end"]);
  });
});

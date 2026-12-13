import { describe, expect, it } from "vitest";
import { relativeLinkProblems } from "./readme-links.ts";

const FILES = ["README.md", "docs/guide.md", "dist/index.js"];

describe("relativeLinkProblems", () => {
  it("passes absolute urls, anchors, mail links and links to files the tarball holds", () => {
    const text = [
      "[repo](https://github.com/hynding/identgineer/blob/main/docs/PACKAGES.md)",
      "[here](#install) [guide](docs/guide.md#top) [mail](mailto:a@example.invalid)",
      "[js](./dist/index.js)",
      '[titled](docs/guide.md "The guide")',
      '<a href="https://example.invalid/">x</a>',
    ].join("\n");
    expect(relativeLinkProblems("README.md", text, FILES)).toEqual([]);
  });

  it("fails a link that leaves the package, naming the file and the link", () => {
    const text = "[tokens](../tokens/README.md) and [plan](../../docs/PACKAGES.md#a)";
    expect(relativeLinkProblems("README.md", text, FILES).map((p) => p.message)).toEqual([
      "README.md links to ../tokens/README.md, which is outside the package: link the repository's url instead",
      "README.md links to ../../docs/PACKAGES.md#a, which is outside the package: link the repository's url instead",
    ]);
  });

  it("resolves a link from the folder of the file that holds it", () => {
    expect(
      relativeLinkProblems("docs/guide.md", "[up](../README.md) [out](../../x.md)", FILES).map(
        (p) => p.message,
      ),
    ).toEqual([
      "docs/guide.md links to ../../x.md, which is outside the package: link the repository's url instead",
    ]);
  });

  it("fails a link inside the package to a file the tarball does not hold", () => {
    expect(
      relativeLinkProblems("README.md", "[gone](src/testing/batch-vectors.json)", FILES).map(
        (p) => p.message,
      ),
    ).toEqual([
      "README.md links to src/testing/batch-vectors.json, which the tarball does not hold",
    ]);
  });

  it("ignores what is written in a code block or a code span: it is an example, not a link", () => {
    const text = [
      "```html",
      '<link rel="stylesheet" href="button-look.css" />',
      "```",
      "Write `[a](../b.md)` or ~~~",
      "~~~md",
      "[c](../d.md)",
      "~~~",
    ].join("\n");
    expect(relativeLinkProblems("README.md", text, FILES)).toEqual([]);
  });

  it("reads reference definitions, html attributes and images too", () => {
    const text = [
      "![logo](../logo.svg)",
      "[ref]: ../../docs/x.md",
      '<img src="../a.png"> <a href="../b.md">b</a>',
    ].join("\n");
    expect(relativeLinkProblems("README.md", text, FILES)).toHaveLength(4);
  });
});

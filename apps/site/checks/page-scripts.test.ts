import { describe, expect, it } from "vitest";
import { scriptsIn } from "./page-scripts";

const MARK = '(function(){document.documentElement.setAttribute("data-x","")})();';
const page = (head: string, body = "") =>
  `<!doctype html><html lang="en"><head>${head}<title>T</title></head><body>${body}</body></html>`;

describe("the scripts of a page, read from the parsed page", () => {
  it("lists an inline script in the head with its text, written exactly once as it is read", () => {
    const { inline, external } = scriptsIn(
      page(`<script src="/assets/bootstrap.js"></script><script>${MARK}</script>`),
    );
    expect(external).toEqual([{ src: "/assets/bootstrap.js", text: "" }]);
    expect(inline).toEqual([{ text: MARK, place: "head", attributes: [], written: true }]);
  });

  it("takes a script with attributes as written when its tag and text are written as read", () => {
    const map = '{"integrity":{"/build/p-a.js":"sha384-a"}}';
    expect(scriptsIn(page(`<script type="importmap">${map}</script>`)).inline).toEqual([
      { text: map, place: "head", attributes: ["type"], written: true },
    ]);
    expect(scriptsIn(page(`<script type=importmap>${map}</script>`)).inline).toEqual([
      { text: map, place: "head", attributes: ["type"], written: false },
    ]);
  });

  it("finds a script whatever the case of its tag, and one whose tag has a space", () => {
    expect(scriptsIn(page(`<SCRIPT>${MARK}</SCRIPT>`)).inline).toEqual([
      { text: MARK, place: "head", attributes: [], written: false },
    ]);
    expect(scriptsIn(page(`<script >${MARK}</script >`)).inline).toEqual([
      { text: MARK, place: "head", attributes: [], written: false },
    ]);
    expect(scriptsIn(page(`<Script type="module">x()</Script>`)).inline).toEqual([
      { text: "x()", place: "head", attributes: ["type"], written: false },
    ]);
  });

  it("does not count a script inside a comment, which never runs", () => {
    expect(scriptsIn(page(`<!-- <script>${MARK}</script> -->`)).inline).toEqual([]);
  });

  it("catches a second inline script anywhere in the page, in the body or a shadow root", () => {
    const found = scriptsIn(
      page(
        `<script>${MARK}</script>`,
        `<p>a</p><script>alert(1)</script><x-y><template shadowrootmode="open"><script>alert(2)</script></template></x-y>`,
      ),
    ).inline;
    expect(found.map(({ text, place }) => [text, place])).toEqual([
      [MARK, "head"],
      ["alert(1)", "body"],
      ["alert(2)", "shadow root"],
    ]);
  });

  it("does not take a script as written when its bytes differ from what is read", () => {
    // An entity inside a script is not decoded, so the text read is its bytes; the same script
    // written twice is not one script written once.
    const [entity] = scriptsIn(page(`<script>a("&amp;")</script>`)).inline;
    expect(entity).toEqual({ text: 'a("&amp;")', place: "head", attributes: [], written: true });
    const twice = scriptsIn(page(`<script>${MARK}</script>`, `<p><script>${MARK}</script></p>`));
    expect(twice.inline.map(({ written }) => written)).toEqual([false, false]);
  });

  it("lists every event handler attribute, in the page and in its shadow roots", () => {
    const { handlers } = scriptsIn(
      page(
        "",
        `<img src="/a.png" alt="" onerror="x()"><BUTTON ONCLICK="y()">b</BUTTON><x-y><template shadowrootmode="open"><a href="/" onmouseover="z()">c</a></template></x-y>`,
      ),
    );
    expect(handlers).toEqual(["img[onerror]", "button[onclick]", "a[onmouseover]"]);
  });
});

import { describe, expect, it, vi } from "vitest";

const issued = vi.hoisted(() => [] as string[]);
vi.mock("node:crypto", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:crypto")>();
  return {
    ...original,
    randomUUID: () => {
      const id = original.randomUUID();
      issued.push(id);
      return id;
    },
  };
});
import {
  attributeProblem,
  inlineCodeProblems,
  refreshTarget,
  snapshotProblems,
  srcsetUrls,
} from "./inline-code.ts";

const page = (body: string) => `<!doctype html><html><head></head><body>${body}</body></html>`;

describe("inlineCodeProblems", () => {
  it("accepts a module script with a src, and a stylesheet link", async () => {
    expect(
      await inlineCodeProblems(
        page(
          '<script type="module" crossorigin src="/assets/a.js"></script><link rel="stylesheet" href="/a.css">',
        ),
      ),
    ).toEqual([]);
  });

  it.each([
    ["an upper case tag", "<SCRIPT>alert(1)</SCRIPT>"],
    ["a space before the bracket", "<script >alert(1)</script >"],
    ["a newline before the bracket", "<script\n>alert(1)</script\n>"],
    ["a mixed case tag", "<ScRiPt>alert(1)</sCrIpT>"],
  ])("refuses an inline script written with %s", async (_name, markup) => {
    expect(await inlineCodeProblems(page(markup))).toEqual([
      expect.stringContaining("inline script"),
    ]);
  });

  it("refuses a script closed by an end tag with an attribute, which the parser does not read", async () => {
    expect(await inlineCodeProblems(page("<script>alert(1)</script foo><p>x</p>"))).toEqual([
      expect.stringContaining("does not close"),
    ]);
  });

  // A browser reads the rest of the page as the text of any of these left open, where the parser
  // used here reads on as elements.
  it.each(["textarea", "title", "xmp", "iframe", "noembed", "noframes", "plaintext"])(
    "refuses a <%s> that does not close, which a browser reads the rest of the page into",
    async (tag) => {
      expect(await inlineCodeProblems(page(`<p>a</p><${tag}>x<p>y</p>`))).toEqual([
        expect.stringContaining("does not close"),
      ]);
    },
  );

  it.each(["textarea", "title", "xmp", "iframe", "noembed", "noframes"])(
    "accepts a <%s> that closes around text",
    async (tag) => {
      expect(await inlineCodeProblems(page(`<${tag}>x &lt;p&gt;</${tag}><p>y</p>`))).toEqual([]);
    },
  );

  it("refuses a <noscript> that does not close, which a browser with scripting reads the rest of the page into", async () => {
    expect(await inlineCodeProblems(page("<p>a</p><noscript>x<p>y</p>"))).toEqual([
      expect.stringContaining("does not close"),
    ]);
  });

  it("accepts markup inside a <noscript>, which a browser without scripting shows", async () => {
    expect(
      await inlineCodeProblems(page("<noscript><p>Turn scripting on.</p></noscript>")),
    ).toEqual([]);
  });

  it("still reads markup inside a closed <noscript> after a page whose <noscript> does not close", async () => {
    await inlineCodeProblems(page("<noscript>x"));
    expect(
      await inlineCodeProblems(page('<noscript><p onclick="alert(1)">y</p></noscript><p>z</p>')),
    ).toEqual(["the handler attribute onclick on <p>"]);
  });

  it("refuses a script that names no file, even an empty one", async () => {
    expect(await inlineCodeProblems(page("<script></script>"))).toHaveLength(1);
  });

  it("refuses a script that has a src and a body too", async () => {
    expect(await inlineCodeProblems(page('<script src="/a.js">alert(1)</script>'))).toHaveLength(1);
  });

  it("refuses an inline handler attribute, in any case", async () => {
    expect(await inlineCodeProblems(page('<div ONCLICK="x()"></div>'))).toEqual([
      expect.stringContaining("onclick"),
    ]);
    expect(await inlineCodeProblems(page('<img src="/a.svg" onerror="x()">'))).toHaveLength(1);
  });

  it.each(["javascript:alert(1)", " JavaScript:alert(1)", "java\tscript:alert(1)"])(
    "refuses a javascript: URL (%j)",
    async (url) => {
      expect(await inlineCodeProblems(page(`<a href="${url}">x</a>`))).toEqual([
        expect.stringContaining("own origin"),
      ]);
    },
  );

  it("does not count a script, a handler or a URL inside a comment", async () => {
    expect(
      await inlineCodeProblems(
        page('<!-- <script>alert(1)</script> <a href="javascript:x()" onclick="y()"> --><p>x</p>'),
      ),
    ).toEqual([]);
  });

  it("refuses a style element and a style attribute, which the policy would block", async () => {
    expect(await inlineCodeProblems(page("<style>a{}</style>"))).toHaveLength(1);
    expect(await inlineCodeProblems(page('<p style="color:red">x</p>'))).toHaveLength(1);
  });
});

const BASE = "https://page.test/app/";

describe("attributeProblem, the allowlist of URLs", () => {
  it.each([
    ["a path relative to the page", "href", "other.html"],
    ["a path from the root", "src", "/assets/a.js"],
    ["a fragment", "href", "#top"],
    ["an empty value", "action", ""],
    ["an absolute URL of the page's own origin", "href", "https://page.test/x"],
    ["a query", "formaction", "?a=1"],
    ["xlink:href to a fragment", "xlink:href", "#shape"],
    ["a value of an attribute that is no URL", "title", "javascript:not-a-url"],
  ])("accepts %s", (_name, attribute, value) => {
    expect(attributeProblem("a", attribute, value, BASE)).toBeUndefined();
  });

  it.each([
    ["javascript:alert(1)"],
    ["JaVaScRiPt:alert(1)"],
    ["java\tscript:alert(1)"],
    ["java\nscript:alert(1)"],
    ["  javascript:alert(1)"],
    ["data:text/html,<script>alert(1)</script>"],
    ["vbscript:msgbox(1)"],
    ["blob:https://page.test/1234"],
    ["https://other.test/x"],
    ["http://page.test/x"],
    ["//other.test/x"],
    ["ftp://page.test/x"],
  ])("refuses %j in an href", (value) => {
    expect(attributeProblem("a", "href", value, BASE)).toEqual(expect.stringContaining("href"));
  });

  it("reads the same attributes in any case, on every element that has them", () => {
    for (const name of ["SRC", "Action", "FORMACTION", "poster", "xlink:href"]) {
      expect(attributeProblem("x", name, "data:text/plain,1", BASE), name).toBeDefined();
    }
  });

  it("reads data only on an object, and refuses srcdoc and a handler whatever they hold", () => {
    expect(attributeProblem("object", "data", "data:text/html,x", BASE)).toBeDefined();
    expect(attributeProblem("div", "data", "data:text/html,x", BASE)).toBeUndefined();
    expect(attributeProblem("iframe", "srcdoc", "", BASE)).toEqual(
      expect.stringContaining("srcdoc"),
    );
    expect(attributeProblem("div", "onclick", "", BASE)).toEqual(
      expect.stringContaining("onclick"),
    );
    expect(attributeProblem("p", "STYLE", "", BASE)).toEqual(expect.stringContaining("style"));
  });

  it("refuses a value that cannot be a URL at all", () => {
    expect(attributeProblem("a", "href", "http://[", BASE)).toBeDefined();
  });
});

describe("inlineCodeProblems, with the allowlist", () => {
  it("refuses data:, vbscript: and blob: URLs and other origins in a page", async () => {
    for (const markup of [
      '<a href="data:text/html,<b>x</b>">x</a>',
      '<a href="vbscript:x">x</a>',
      '<form action="blob:https://page.test/1"></form>',
      '<img src="https://other.test/a.png">',
      '<object data="data:text/html,x"></object>',
      '<iframe srcdoc="<b>x</b>"></iframe>',
    ]) {
      expect(await inlineCodeProblems(page(markup)), markup).toHaveLength(1);
    }
  });

  it("accepts relative URLs and fragments in a page", async () => {
    expect(await inlineCodeProblems(page('<a href="#a">x</a><a href="b/c">y</a>'))).toEqual([]);
  });
});

describe("snapshotProblems, which the browser's document is read through", () => {
  it("applies the same rules to what a browser reports", () => {
    expect(
      snapshotProblems(
        {
          scripts: [{ hasSrc: true, text: "" }],
          elements: [{ tag: "a", attributes: [{ name: "href", value: "data:text/html,x" }] }],
        },
        BASE,
      ),
    ).toHaveLength(1);
    expect(
      snapshotProblems({ scripts: [{ hasSrc: false, text: "" }], elements: [] }, BASE),
    ).toEqual(["an inline script"]);
  });
});

describe("srcsetUrls", () => {
  it("lists the URL of every candidate, whatever its descriptor", () => {
    expect(srcsetUrls("/a.png 1x, /b.png 2x,/c.png 320w")).toEqual(["/a.png", "/b.png", "/c.png"]);
    expect(srcsetUrls("  /only.png  ")).toEqual(["/only.png"]);
    expect(srcsetUrls("")).toEqual([]);
  });

  it("keeps a comma inside a URL, as a data URL has one", () => {
    expect(srcsetUrls("data:image/png;base64,AAAA 1x, /b.png 2x")).toEqual([
      "data:image/png;base64,AAAA",
      "/b.png",
    ]);
  });

  it("ends a candidate at a comma that follows its URL, which has no descriptor then", () => {
    expect(srcsetUrls("/a.png, /b.png")).toEqual(["/a.png", "/b.png"]);
  });
});

describe("refreshTarget", () => {
  it.each([
    ["0;url=/next", "/next"],
    ["0; URL=/next", "/next"],
    ["5, url='https://other.test/x'", "https://other.test/x"],
    ['0;url="javascript:alert(1)"', "javascript:alert(1)"],
    ["0; /bare", "/bare"],
    // A browser skips leading ASCII whitespace before it reads the time, and follows what comes after.
    ["  0;url=https://evil.example/", "https://evil.example/"],
    ["\t\n\f\r 0; url=/next", "/next"],
  ])("reads the target of %j", (content, target) => {
    expect(refreshTarget(content)).toBe(target);
  });

  it("finds none in a refresh that only reloads", () => {
    expect(refreshTarget("5")).toBeUndefined();
    expect(refreshTarget("5;")).toBeUndefined();
  });
});

describe("the URLs that are not in an attribute named href or src", () => {
  it.each([
    ["a candidate of srcset", '<img srcset="/a.png 1x, https://other.test/b.png 2x">'],
    ["a data URL in srcset", '<img srcset="data:image/png;base64,AAAA 1x">'],
    [
      "a candidate of imagesrcset",
      '<link rel="preload" as="image" imagesrcset="/a.png 1x, //other.test/b.png 2x">',
    ],
    [
      "a source's srcset",
      '<picture><source srcset="javascript:x() 1x"><img src="/a.png"></picture>',
    ],
    [
      "a meta refresh to another origin",
      '<meta http-equiv="refresh" content="0;url=https://other.test/">',
    ],
    [
      "a meta refresh to a script",
      '<meta HTTP-EQUIV="Refresh" content="0; URL=\'javascript:alert(1)\'">',
    ],
    ["a manifest", '<p manifest="https://other.test/m.appcache">x</p>'],
    ["a ping", '<a href="/a" ping="https://other.test/p">x</a>'],
    ["a second URL in a ping list", '<a href="/a" ping="/ok https://other.test/p">x</a>'],
    ["a ping list with a script URL after tabs", '<a href="/a" ping="/ok\t\tjavascript:x()">x</a>'],
    ["a body's background", '<body background="https://other.test/b.png">x</body>'],
    [
      "a meta refresh led by spaces",
      '<meta http-equiv="refresh" content="  0;url=https://other.test/">',
    ],
    ["a handler inside a template", '<template><button onclick="x()">x</button></template>'],
    [
      "a foreign link inside a template",
      '<template><a href="https://other.test/">x</a></template>',
    ],
    ["a script inside a template", "<template><script>alert(1)</script></template>"],
    [
      "a template inside a template",
      '<template><template><img src="https://other.test/a.png"></template></template>',
    ],
    [
      "an animated href",
      '<svg><a><animate attributeName="href" to="javascript:alert(1)"/></a></svg>',
    ],
    [
      "a set of xlink:href",
      '<svg><a><set attributeName="xlink:href" to="data:text/html,x"/></a></svg>',
    ],
    [
      "an animation from a script URL",
      '<svg><a><animate attributeName="href" from="javascript:x()" to="#a"/></a></svg>',
    ],
    [
      "an animation's list of values",
      '<svg><a><animate attributeName="href" values="#a;javascript:x();#b"/></a></svg>',
    ],
    [
      "an animation that adds to a URL",
      '<svg><a><animate attributeName="href" by="javascript:x()"/></a></svg>',
    ],
  ])("refuses %s", async (_name, markup) => {
    expect(await inlineCodeProblems(page(markup)), markup).toHaveLength(1);
  });

  it.each([
    ["srcset of the page's own files", '<img srcset="/a.png 1x, /b.png 2x" src="/a.png">'],
    ["a meta refresh that only reloads", '<meta http-equiv="refresh" content="30">'],
    ["a meta refresh to the page's own path", '<meta http-equiv="refresh" content="0;url=/next">'],
    ["a meta that is no refresh", '<meta name="description" content="0;url=https://other.test/">'],
    [
      "an animation of something that is no URL",
      '<svg><rect><animate attributeName="width" to="javascript:x()"/></rect></svg>',
    ],
    [
      "an animation of href to a fragment",
      '<svg><a><animate attributeName="href" values="#a;#b"/></a></svg>',
    ],
    ["a ping to the page", '<a href="/a" ping="/p">x</a>'],
    ["a ping list of the page's own URLs", '<a href="/a" ping="/p  /q\t/r">x</a>'],
    ["a background of the page", '<body background="/b.png">x</body>'],
    ["a template that holds a link of the page", '<template><a href="/a">x</a></template>'],
  ])("accepts %s", async (_name, markup) => {
    expect(await inlineCodeProblems(page(markup)), markup).toEqual([]);
  });
});

describe("the end of the page", () => {
  it("is found by a marker that a page cannot know: a fixed id in the page does not stand in for it", async () => {
    const found = await inlineCodeProblems(
      page('<i id="end-of-page-marker"></i><script>alert(1)</script foo><p>x</p>'),
    );
    expect(found).toContainEqual(expect.stringContaining("does not close"));
  });

  it("is made anew for each call", async () => {
    issued.length = 0;
    await inlineCodeProblems(page("<p>a</p>"));
    await inlineCodeProblems(page("<p>b</p>"));
    expect(issued).toHaveLength(2);
    expect(new Set(issued).size).toBe(2);
  });
});

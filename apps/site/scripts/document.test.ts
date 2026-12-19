import { describe, expect, it } from "vitest";
import { scriptsIn } from "../checks/page-scripts";
import {
  policyPlace,
  renderDocument,
  renderFrameDocument,
  withPolicy,
  type DocumentAssets,
} from "./document";
import type { PageMetadata } from "./metadata";

const IMPORT_MAP = '{"integrity":{"/build/p-a.js":"sha384-a"}}';

/** What this document holds where its policy goes, as a build makes it once (`policyPlace`). */
const POLICY_PLACE = "policy-0123456789abcdef0123456789abcdef";

const ASSETS: DocumentAssets = {
  importMap: IMPORT_MAP,
  bootstrap: { src: "/assets/bootstrap.js", integrity: "sha384-abc" },
  stylesheets: [
    { href: "/assets/tokens.css", integrity: "sha384-tokens" },
    { href: "/assets/site.css", integrity: "sha384-site" },
  ],
  moduleScript: { src: "/build/site.esm.js", integrity: "sha384-entry" },
  icon: "/favicon.svg",
  policyPlace: POLICY_PLACE,
};

const METADATA: PageMetadata = {
  title: "Docs · Identgineer",
  description: "How to adopt it.",
  canonicalUrl: "https://identgineer.dev/docs/",
  robots: undefined,
  referrer: undefined,
  openGraph: [
    ["og:type", "website"],
    ["og:url", "https://identgineer.dev/docs/"],
  ],
  themeColors: { light: "#f7f7fd", dark: "#0d0b26" },
};

const html = renderDocument({ metadata: METADATA, component: "site-home", assets: ASSETS });
const head = html.slice(html.indexOf("<head>"), html.indexOf("</head>"));

function position(fragment: string): number {
  const index = html.indexOf(fragment);
  if (index < 0) throw new Error(`${fragment} is not in the document`);
  return index;
}

describe("the document a page is rendered from", () => {
  it("is an English HTML5 document with a charset and a viewport", () => {
    expect(html.startsWith('<!doctype html>\n<html lang="en">')).toBe(true);
    expect(head).toContain('<meta charset="utf-8">');
    expect(head).toContain('<meta name="viewport" content="width=device-width, initial-scale=1">');
  });

  it("states its policy right after its charset, before anything it loads, to be written once the policy is known", () => {
    expect(
      head.startsWith(
        `<head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY_PLACE}"><meta name="viewport"`,
      ),
    ).toBe(true);
    const stated = withPolicy(html, POLICY_PLACE, "default-src 'none'; script-src 'self'");
    expect(stated).toBe(
      html
        .split(`content="${POLICY_PLACE}"`)
        .join(`content="default-src 'none'; script-src 'self'"`),
    );
    expect(stated).not.toContain(POLICY_PLACE);
  });

  it("makes a new place for the policy for each build, which no page's content can know of", () => {
    const places = [policyPlace(), policyPlace()];
    for (const place of places) expect(place).toMatch(/^policy-[0-9a-f]{32}$/);
    expect(places[0]).not.toBe(places[1]);
  });

  it("states its policy in a page whose content shows a policy's place in a code sample", () => {
    const sample =
      '<pre><code>&lt;meta http-equiv="Content-Security-Policy" content="{policy}"&gt;' +
      ` content="${policyPlace()}"</code></pre>`;
    const rendered = html.replace("</body>", `${sample}</body>`);
    const stated = withPolicy(rendered, POLICY_PLACE, "default-src 'none'");
    expect(stated).toBe(
      rendered.split(`content="${POLICY_PLACE}"`).join(`content="default-src 'none'"`),
    );
    expect(stated).toContain(sample);
  });

  it.each([
    ["a document without the place for it", "<head></head>"],
    ["a document with two", `<meta content="${POLICY_PLACE}"><meta content="${POLICY_PLACE}">`],
  ])("refuses to state a policy in %s", (_, document) => {
    expect(() => withPolicy(document, POLICY_PLACE, "default-src 'none'")).toThrow(
      "A document must hold the place for its policy exactly once",
    );
  });

  it.each(['a"b', "a&b", "a<b", "a>b"])(
    "refuses to state a policy that would need escaping, %j",
    (policy) => {
      expect(() => withPolicy(html, POLICY_PLACE, policy)).toThrow(
        'A policy may not hold " & < or >',
      );
    },
  );

  it("gives the integrity of every module it may load in an import map, before any script", () => {
    expect(head).toContain(`<script type="importmap">${IMPORT_MAP}</script>`);
    expect(position('<script type="importmap">')).toBe(html.indexOf("<script"));
    expect(scriptsIn(html).inline).toEqual([
      { text: IMPORT_MAP, place: "head", attributes: ["type"], written: true },
    ]);
  });

  it("refuses an import map that could end its script early", () => {
    expect(() =>
      renderDocument({
        metadata: METADATA,
        component: "site-home",
        assets: { ...ASSETS, importMap: '{"a":"</script>"}' },
      }),
    ).toThrow("An inline script may not hold </ or <!--");
  });

  it("runs the variation bootstrap first, blocking and checked by its integrity", () => {
    expect(head).toContain(
      '<script src="/assets/bootstrap.js" integrity="sha384-abc" crossorigin="anonymous"></script>',
    );
    expect(position("/assets/bootstrap.js")).toBeLessThan(position("/assets/tokens.css"));
    expect(position("/assets/bootstrap.js")).toBeLessThan(position("<title>"));
    expect(head).not.toMatch(/bootstrap\.js"[^>]*(?:async|defer|type=)/);
  });

  it("runs a page's own inline script, where it has one, right after the bootstrap and before any stylesheet", () => {
    const script = '(function(){document.documentElement.setAttribute("data-x","")})();';
    const own = renderDocument({
      metadata: METADATA,
      component: "site-sandbox-page",
      assets: { ...ASSETS, inlineScript: script },
    });
    expect(scriptsIn(own).inline).toEqual([
      { text: IMPORT_MAP, place: "head", attributes: ["type"], written: true },
      { text: script, place: "head", attributes: [], written: true },
    ]);
    expect(own.indexOf(`<script>${script}`)).toBeGreaterThan(own.indexOf("/assets/bootstrap.js"));
    expect(own.indexOf(`<script>${script}`)).toBeLessThan(own.indexOf("/assets/tokens.css"));
  });

  // A script's text ends at the first `</script` in any case, and `<!--` in it can change where the
  // parser takes it to end: either would let the page run text other than the text hashed.
  it.each(["a</script>", "a</SCRIPT", "a</ScRiPt >b", "a</", "<!--", "a<!--<script>b"])(
    "refuses an inline script whose text holds %j",
    (text) => {
      expect(() =>
        renderDocument({
          metadata: METADATA,
          component: "site-sandbox-page",
          assets: { ...ASSETS, inlineScript: text },
        }),
      ).toThrow("An inline script may not hold </ or <!--");
    },
  );

  it("writes an inline script whose text holds a < that ends nothing", () => {
    const text = "if(a<b&&c>d)e()";
    const own = renderDocument({
      metadata: METADATA,
      component: "site-sandbox-page",
      assets: { ...ASSETS, inlineScript: text },
    });
    expect(scriptsIn(own).inline[1]).toEqual({
      text,
      place: "head",
      attributes: [],
      written: true,
    });
  });

  it("links every stylesheet as a render-blocking link checked by its integrity, tokens first", () => {
    expect(head).toContain(
      '<link rel="stylesheet" href="/assets/tokens.css" integrity="sha384-tokens">',
    );
    expect(head).toContain(
      '<link rel="stylesheet" href="/assets/site.css" integrity="sha384-site">',
    );
    expect(position("/assets/tokens.css")).toBeLessThan(position("/assets/site.css"));
  });

  it("makes the first paint wait for the shell's header, and the home page's for its hero's actions too (issue 149)", () => {
    const expected = (doc: string) =>
      [...doc.matchAll(/<link rel="expect" href="#([\w-]+)" blocking="render">/g)].map(
        (match) => match[1],
      );
    expect(expected(head)).toEqual(["header-end", "hero-end"]);
    const other = renderDocument({
      metadata: METADATA,
      component: "site-content-page",
      assets: ASSETS,
    });
    expect(expected(other)).toEqual(["header-end"]);
  });

  it("loads the components as a module after the stylesheets, checked by its integrity", () => {
    expect(head).toContain(
      '<script type="module" src="/build/site.esm.js" integrity="sha384-entry"></script>',
    );
    expect(position("/assets/site.css")).toBeLessThan(position("/build/site.esm.js"));
  });

  it("names the page, describes it and points at its canonical address", () => {
    expect(head).toContain("<title>Docs · Identgineer</title>");
    expect(head).toContain('<meta name="description" content="How to adopt it.">');
    expect(head).toContain('<link rel="canonical" href="https://identgineer.dev/docs/">');
    expect(head).toContain('<meta property="og:url" content="https://identgineer.dev/docs/">');
  });

  it("gives a theme colour for each scheme and an SVG icon", () => {
    expect(head).toContain(
      '<meta name="theme-color" content="#f7f7fd" media="(prefers-color-scheme: light)">',
    );
    expect(head).toContain(
      '<meta name="theme-color" content="#0d0b26" media="(prefers-color-scheme: dark)">',
    );
    expect(head).toContain('<link rel="icon" href="/favicon.svg" type="image/svg+xml">');
  });

  it("holds nothing in the body but the page's component", () => {
    expect(html).toContain("<body><site-home></site-home></body>");
  });

  it("leaves out the canonical link and asks not to be indexed where the metadata says so", () => {
    const notFound = renderDocument({
      metadata: { ...METADATA, canonicalUrl: undefined, robots: "noindex" },
      component: "site-not-found",
      assets: ASSETS,
    });
    expect(notFound).not.toContain('rel="canonical"');
    expect(notFound).toContain('<meta name="robots" content="noindex">');
  });

  it("sends no referrer from a page whose metadata says so, before it loads anything", () => {
    expect(html).not.toContain('name="referrer"');
    const reset = renderDocument({
      metadata: { ...METADATA, referrer: "no-referrer" },
      component: "site-account-page",
      assets: ASSETS,
    });
    const meta = '<meta name="referrer" content="no-referrer">';
    expect(reset).toContain(meta);
    expect(reset.indexOf(meta)).toBeLessThan(reset.indexOf("<script"));
    expect(reset.indexOf(meta)).toBeLessThan(reset.indexOf("<link"));
  });

  it("escapes text and attribute values", () => {
    const hostile = renderDocument({
      metadata: { ...METADATA, title: "</title><script>", description: '"><b>&' },
      component: "site-home",
      assets: ASSETS,
    });
    expect(hostile).toContain("<title>&lt;/title&gt;&lt;script&gt;</title>");
    expect(hostile).toContain('content="&quot;&gt;&lt;b&gt;&amp;"');
    expect(hostile).not.toContain("<script>");
  });
});

describe("the backend a page is given", () => {
  it("is in no tag of a build without one", () => {
    expect(head).not.toContain("idg-backend");
    expect(head).not.toContain("idg-tracking-key");
  });

  it("is written as meta tags after the description and before any script reads it", () => {
    const rendered = renderDocument({
      metadata: METADATA,
      component: "site-account-page",
      assets: ASSETS,
      meta: [
        { name: "idg-backend", content: "https://cms.example.com/" },
        { name: "idg-tracking-key", content: "pk_0123456789abcdef" },
      ],
    });
    expect(rendered).toContain(
      '<meta name="description" content="How to adopt it."><meta name="idg-backend" content="https://cms.example.com/"><meta name="idg-tracking-key" content="pk_0123456789abcdef">',
    );
    expect(rendered.indexOf("idg-tracking-key")).toBeLessThan(rendered.indexOf("site.esm.js"));
  });

  it("is escaped, so a value can never close the tag", () => {
    const rendered = renderDocument({
      metadata: METADATA,
      component: "site-home",
      assets: ASSETS,
      meta: [{ name: "idg-backend", content: '"><script>alert(1)</script>' }],
    });
    expect(rendered).toContain(
      '<meta name="idg-backend" content="&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;">',
    );
  });
});

describe("the page's component", () => {
  it("is the body's one element, without attributes when it needs none", () => {
    expect(html).toContain("<body><site-home></site-home></body>");
  });

  it("carries the attributes it is given, escaped, so a value can never close the tag", () => {
    const page = JSON.stringify({ title: `"><script>alert('x')</script>&` });
    const rendered = renderDocument({
      metadata: METADATA,
      component: "site-content-page",
      attributes: { page },
      assets: ASSETS,
    });
    expect(rendered).toContain(
      '<body><site-content-page page="{&quot;title&quot;:&quot;\\&quot;&gt;&lt;script&gt;alert(&#39;x&#39;)&lt;/script&gt;&amp;&quot;}"></site-content-page></body>',
    );
    expect(rendered).not.toContain("<script>alert");
  });
});

describe("the document of the sandbox's preview frame", () => {
  it("loads only the stylesheets and the client build, each by CORS and checked by its integrity, with no head script, and asks not to be indexed", () => {
    expect(
      renderFrameDocument({
        title: "Sandbox preview",
        description: 'Draws "previews" & more.',
        attributes: { catalogue: '{"a":"<b>"}' },
        assets: {
          importMap: IMPORT_MAP,
          stylesheets: [
            { href: "/assets/tokens.css", integrity: "sha384-tokens" },
            { href: "/assets/sandbox-frame.css", integrity: "sha384-frame" },
          ],
          moduleScript: { src: "/build/site.esm.js", integrity: "sha384-entry" },
          icon: "/assets/favicon.svg",
          policyPlace: POLICY_PLACE,
        },
      }),
    ).toBe(
      [
        "<!doctype html>",
        '<html lang="en">',
        "<head>" +
          '<meta charset="utf-8">' +
          `<meta http-equiv="Content-Security-Policy" content="${POLICY_PLACE}">` +
          '<meta name="viewport" content="width=device-width, initial-scale=1">' +
          `<script type="importmap">${IMPORT_MAP}</script>` +
          "<title>Sandbox preview</title>" +
          '<meta name="description" content="Draws &quot;previews&quot; &amp; more.">' +
          '<meta name="robots" content="noindex">' +
          '<link rel="icon" href="/assets/favicon.svg" type="image/svg+xml">' +
          '<link rel="stylesheet" href="/assets/tokens.css" integrity="sha384-tokens" crossorigin="anonymous">' +
          '<link rel="stylesheet" href="/assets/sandbox-frame.css" integrity="sha384-frame" crossorigin="anonymous">' +
          '<script type="module" src="/build/site.esm.js" integrity="sha384-entry"></script>' +
          "</head>",
        '<body><site-sandbox-frame catalogue="{&quot;a&quot;:&quot;&lt;b&gt;&quot;}"></site-sandbox-frame></body>',
        "</html>",
      ].join("\n"),
    );
  });
});

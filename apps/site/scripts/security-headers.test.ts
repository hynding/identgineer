import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  assetHeaders,
  contentSecurityPolicy,
  drawsVisitorsLogo,
  headersFile,
  inlineStyles,
  metaPolicy,
  previewFramePolicy,
  responseHeaders,
  scriptSource,
  securityHeaders,
  styleSource,
  styleAttributes,
  unexpectedStyleAttributes,
  checkedWithoutStyleAttributes,
  withoutStyleAttributes,
} from "./security-headers";

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("base64");
}

describe("the inline styles of a page", () => {
  it("are the exact text of each style element, in shadow roots too", () => {
    const html =
      '<head><style sty-id="a">.a{color:red}</style></head><template shadowrootmode="open"><style>:host{display:block}</style></template>';
    expect(inlineStyles(html)).toEqual([".a{color:red}", ":host{display:block}"]);
  });

  it("are none in a page without style elements", () => {
    expect(inlineStyles('<link rel="stylesheet" href="/a.css"><p>styled</p>')).toEqual([]);
  });
});

describe("a prerendered page's style attributes", () => {
  it("are removed from every element, whatever else it carries", () => {
    const html =
      '<div class="surface" popover="manual" style="--_offset: 8px;" title="a > b"><p style="color:red">x</p><br style="a:b"/></div>';
    expect(withoutStyleAttributes(html)).toBe(
      '<div class="surface" popover="manual" title="a > b"><p>x</p><br/></div>',
    );
  });

  it("leave text and other attributes that merely look like one", () => {
    const html =
      '<p data-style="x" title="a style=&quot;b&quot;">use style="--_offset: 8px;" here</p>';
    expect(withoutStyleAttributes(html)).toBe(html);
  });
});

describe("the style attributes of a page", () => {
  it("are listed with their text, in order", () => {
    const html = '<div style="--_offset: 8px;"><p class="a" style="color:red"></p></div>';
    expect(styleAttributes(html)).toEqual(["--_offset: 8px;", "color:red"]);
  });

  it("are all expected when each is the offset a component writes", () => {
    const html = '<i style="--_offset: 8px;"></i><i style="--_offset: 0px;"></i>';
    expect(unexpectedStyleAttributes(html)).toEqual([]);
  });

  it.each(["color:red", "--_offset: 8em;", "--_offset: 8px; color:red", "--other: 8px;"])(
    "name %s as unexpected, so that stripping it is not silent",
    (text) => {
      expect(unexpectedStyleAttributes(`<i style="${text}"></i>`)).toEqual([text]);
    },
  );
});

describe("a page the prerender writes", () => {
  it("loses the one offset attribute a component writes again, and nothing else", () => {
    expect(
      checkedWithoutStyleAttributes("index.html", '<i style="--_offset: 4px;" class="a"></i>'),
    ).toBe('<i class="a"></i>');
  });

  it("is refused, naming the page and the attribute, when it holds any other style attribute", () => {
    expect(() =>
      checkedWithoutStyleAttributes("components/idg-card/index.html", '<p style="color: red"></p>'),
    ).toThrow(/components\/idg-card\/index\.html.*color: red/);
  });
});

describe("a style source", () => {
  it("is the quoted SHA-256 of the style's UTF-8 text", () => {
    const css = ':host{content:"→"}';
    expect(styleSource(css)).toBe(`'sha256-${sha256(css)}'`);
  });
});

describe("the content security policy", () => {
  const policy = contentSecurityPolicy([":host{display:block}", ".a{}", ":host{display:block}"]);
  const directives = new Map(
    policy.split("; ").map((directive) => {
      const [name = "", ...values] = directive.split(" ");
      return [name, values] as const;
    }),
  );

  it("denies everything it does not name", () => {
    expect(directives.get("default-src")).toEqual(["'none'"]);
    expect(directives.get("object-src")).toBeUndefined();
  });

  it("runs only the site's own scripts, under Trusted Types, with no policy of its own", () => {
    expect(directives.get("script-src")).toEqual(["'self'"]);
    expect(directives.get("require-trusted-types-for")).toEqual(["'script'"]);
    expect(directives.get("trusted-types")).toEqual(["'none'"]);
  });

  it("allows the site's stylesheets and each inline style by its hash, once, in a stable order", () => {
    const hashes = [styleSource(".a{}"), styleSource(":host{display:block}")].sort();
    expect(directives.get("style-src")).toEqual(["'self'", ...hashes]);
  });

  it("never allows inline code or another origin", () => {
    expect(policy).not.toMatch(/unsafe-|https?:|\*|data:/);
  });

  it("allows only same-origin images and form submission, and no plugins, frames or base", () => {
    expect(directives.get("img-src")).toEqual(["'self'"]);
    expect(directives.get("base-uri")).toEqual(["'none'"]);
    expect(directives.get("form-action")).toEqual(["'self'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
  });

  it("lets the page connect nowhere when the build has no backend", () => {
    expect(directives.get("connect-src")).toBeUndefined();
  });
});

describe("the policy of the sandbox's page", () => {
  it("is the site's policy that may also frame a page of the site's own origin, and nothing else", () => {
    const styles = [".a{}"];
    const site = contentSecurityPolicy(styles, "https://cms.example.com");
    const framing = contentSecurityPolicy(styles, "https://cms.example.com", { frames: true });
    expect(framing).toBe(site.replace("; base-uri", "; frame-src 'self'; base-uri"));
    expect(site).not.toContain("frame-src");
  });
});

describe("the policy of a page that draws a brand's logo", () => {
  const styles = [".a{}"];

  it("is the site's policy that may also show an image drawn from data, and nothing else", () => {
    for (const backend of [undefined, "https://cms.example.com"]) {
      const site = contentSecurityPolicy(styles, backend);
      const logos = contentSecurityPolicy(styles, backend, { dataImages: true });
      expect(logos).toBe(site.replace("; img-src 'self';", "; img-src 'self' data:;"));
      expect(logos.match(/data:/g)).toEqual(["data:"]);
      expect(logos).not.toMatch(/blob:|https:(?!\/\/cms\.example\.com)|unsafe-|\*/);
    }
    expect(contentSecurityPolicy(styles)).not.toContain("data:");
  });

  it("is the site's policy that may also run exactly the inline scripts it is given, each by its hash", () => {
    const script = '(function(){document.documentElement.setAttribute("data-x","")})();';
    const hash = `'sha256-${createHash("sha256").update(script, "utf8").digest("base64")}'`;
    expect(scriptSource(script)).toBe(hash);
    for (const backend of [undefined, "https://cms.example.com"]) {
      const site = contentSecurityPolicy(styles, backend, { frames: true });
      const marked = contentSecurityPolicy(styles, backend, {
        frames: true,
        inlineScripts: [script],
      });
      expect(marked).toBe(site.replace("script-src 'self';", `script-src 'self' ${hash};`));
      expect(marked).not.toMatch(/unsafe-|nonce-|strict-dynamic|\*/);
    }
    expect(contentSecurityPolicy(styles, undefined, { inlineScripts: [] })).toBe(
      contentSecurityPolicy(styles),
    );
    expect(
      contentSecurityPolicy(styles, undefined, { inlineScripts: [`${script} `] }),
    ).not.toContain(hash);
  });
});

describe("a page that draws a visitor's logo", () => {
  it("is one whose markup holds the brand editor, whose file fields take a logo", () => {
    expect(
      drawsVisitorsLogo('<main><idg-brand-editor label="Brand kit"></idg-brand-editor></main>'),
    ).toBe(true);
    expect(
      drawsVisitorsLogo('<template shadowrootmode="open"><IDG-BRAND-EDITOR\n></template>'),
    ).toBe(true);
  });

  it("is not one that only names the editor, or draws a logo that cannot be a visitor's", () => {
    for (const html of [
      '<a href="/components/idg-brand-editor/">idg-brand-editor</a>',
      "<p>&lt;idg-brand-editor&gt;</p>",
      "<idg-brand-editor-preview></idg-brand-editor-preview>",
      '<idg-brand-logo variant="logo"></idg-brand-logo><idg-brand-guidelines></idg-brand-guidelines>',
    ]) {
      expect(drawsVisitorsLogo(html), html).toBe(false);
    }
  });
});

describe("the policy of the sandbox's preview frame", () => {
  const policy = previewFramePolicy([":host{display:block}", ".a{}", ".a{}"]);

  it("is stricter than the site's: no request, form, base or plugin, scripts and styles of the site alone, images of the site or drawn from data", () => {
    expect(policy).toBe(
      [
        "default-src 'none'",
        "script-src 'self'",
        [
          "style-src 'self'",
          ...[styleSource(".a{}"), styleSource(":host{display:block}")].sort(),
        ].join(" "),
        "img-src 'self' data:",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'self'",
        "require-trusted-types-for 'script'",
        "trusted-types 'none'",
      ].join("; "),
    );
    expect(policy).not.toMatch(/connect-src|frame-src|unsafe-|https?:|\*|blob:/);
    expect(policy.match(/data:/g)).toEqual(["data:"]);
  });

  it("runs the inline scripts of its own head that it is given, each by its hash, and no other", () => {
    const map = '{"integrity":{}}';
    expect(previewFramePolicy([], [map, map])).toBe(
      [
        "default-src 'none'",
        `script-src 'self' ${scriptSource(map)}`,
        "style-src 'self'",
        "img-src 'self' data:",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors 'self'",
        "require-trusted-types-for 'script'",
        "trusted-types 'none'",
      ].join("; "),
    );
  });
});

describe("the content security policy of a build with a backend", () => {
  const styles = [":host{display:block}"];

  it("lets the page connect to the backend's origin and nowhere else, its own included", () => {
    const policy = contentSecurityPolicy(styles, "https://cms.example.com");
    expect(policy).toBe(
      [
        "default-src 'none'",
        "script-src 'self'",
        `style-src 'self' ${styleSource(":host{display:block}")}`,
        "img-src 'self'",
        "connect-src https://cms.example.com",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "require-trusted-types-for 'script'",
        "trusted-types 'none'",
      ].join("; "),
    );
  });

  it("is otherwise the policy of a build without one", () => {
    const without = contentSecurityPolicy(styles);
    const withBackend = contentSecurityPolicy(styles, "http://localhost:1337");
    expect(withBackend.replace("; connect-src http://localhost:1337", "")).toBe(without);
  });

  it.each([
    "https://cms.example.com/",
    "https://cms.example.com/cms",
    "https://cms.example.com 'unsafe-inline'",
    "https://cms.example.com; script-src *",
    "http://cms.example.com",
    "*",
    "'self'",
    "https://*.example.com",
    "https://a;sandbox",
    "https://a*.com",
    "https://a,b.example.com",
    "https://cms.example.com.",
  ])("refuses %s, which is not an origin a backend may have", (origin) => {
    expect(() => contentSecurityPolicy(styles, origin)).toThrow(/not the origin of a backend/);
  });
});

const PAGES = (policy: string) => ({ ...securityHeaders(policy), "Cache-Control": "no-cache" });
const ASSETS = { ...assetHeaders(), "Cache-Control": "no-cache" };

describe("the headers file", () => {
  it("holds the headers of every page, of every other response, and those of the files drawn for one visitor", () => {
    expect(
      headersFile("default-src 'none'", ["account/index.html", "dashboard/index.html"]),
    ).toEqual({
      headers: PAGES("default-src 'none'"),
      assets: ASSETS,
      files: {
        "account/index.html": { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
        "dashboard/index.html": { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
      },
    });
  });

  it("sends no referrer from a page whose address carries a secret, as the reset's code", () => {
    expect(
      headersFile(
        "x",
        ["account/index.html", "account/reset/index.html"],
        ["account/reset/index.html"],
      ).files,
    ).toEqual({
      "account/index.html": { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
      "account/reset/index.html": {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
      },
    });
  });

  it("lets the sandbox's page frame its preview, and the preview be framed by the site alone", () => {
    const { files } = headersFile("site", [], [], {
      page: "sandbox/index.html",
      pagePolicy: "framing",
      frame: "sandbox/frame/index.html",
      framePolicy: "frame",
      frameAssets: ["build/site.esm.js", "assets/tokens.css"],
      samplePictures: ["assets/sandbox/a.svg", "assets/sandbox/b.svg"],
    });
    expect(files).toEqual({
      "sandbox/index.html": { "Content-Security-Policy": "framing" },
      "sandbox/frame/index.html": {
        "Content-Security-Policy": "frame",
        "X-Frame-Options": "SAMEORIGIN",
        "X-Robots-Tag": "noindex",
      },
      "build/site.esm.js": { "Access-Control-Allow-Origin": "*" },
      "assets/tokens.css": { "Access-Control-Allow-Origin": "*" },
      "assets/sandbox/a.svg": { "Cross-Origin-Resource-Policy": "cross-origin" },
      "assets/sandbox/b.svg": { "Cross-Origin-Resource-Policy": "cross-origin" },
    });
    expect(JSON.stringify(files)).not.toMatch(/Credentials/);
  });

  it("serves each page that draws a brand's logo with the policy given for it, and no other page", () => {
    const { headers, files } = headersFile("site", ["account/index.html"], [], undefined, {
      files: ["sandbox/brand/index.html"],
      policy: "logos",
    });
    expect(headers).toEqual(PAGES("site"));
    expect(files).toEqual({
      "account/index.html": { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
      "sandbox/brand/index.html": { "Content-Security-Policy": "logos" },
    });
  });

  it("sends the reset page with the policy given for it, beside its own headers", () => {
    const { headers, files } = headersFile(
      "site",
      ["account/index.html", "account/reset/index.html"],
      ["account/reset/index.html"],
      undefined,
      undefined,
      [],
      { files: ["account/reset/index.html"], policy: "marked" },
    );
    expect(headers).toEqual(PAGES("site"));
    expect(files).toEqual({
      "account/index.html": { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
      "account/reset/index.html": {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "marked",
      },
    });
  });

  it("lets a browser keep a file named by its content for a year, beside any other header it has", () => {
    const { files } = headersFile(
      "site",
      [],
      [],
      {
        page: "sandbox/index.html",
        pagePolicy: "framing",
        frame: "sandbox/frame/index.html",
        framePolicy: "frame",
        frameAssets: ["build/p-1a2b3c4d.js", "build/site.esm.js"],
        samplePictures: [],
      },
      undefined,
      ["build/p-1a2b3c4d.js", "build/p-5e6f7a8b.entry.js"],
    );
    expect(files["build/p-1a2b3c4d.js"]).toEqual({
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "max-age=31536000, immutable",
    });
    expect(files["build/p-5e6f7a8b.entry.js"]).toEqual({
      "Cache-Control": "max-age=31536000, immutable",
    });
    expect(files["build/site.esm.js"]).toEqual({ "Access-Control-Allow-Origin": "*" });
  });

  it("holds no file's headers when no page is one visitor's", () => {
    expect(headersFile("x", [])).toEqual({ headers: PAGES("x"), assets: ASSETS, files: {} });
  });
});

describe("the headers of one response", () => {
  const file = headersFile("site", ["account/index.html"], [], undefined, undefined, [
    "build/p-1.js",
  ]);

  it("are a page's, with the page's own, for a page", () => {
    expect(responseHeaders(file, "index.html")).toEqual(PAGES("site"));
    expect(responseHeaders(file, "account/index.html")).toEqual({
      ...PAGES("site"),
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    });
  });

  it("are those of every other response, with the file's own, for any other file", () => {
    expect(responseHeaders(file, "assets/site.css")).toEqual(ASSETS);
    expect(responseHeaders(file, "build/p-1.js")).toEqual({
      ...ASSETS,
      "Cache-Control": "max-age=31536000, immutable",
    });
  });
});

describe("the security headers", () => {
  it("carry the policy and the other headers a deployment must send with every page", () => {
    expect(securityHeaders("default-src 'none'")).toEqual({
      "Content-Security-Policy": "default-src 'none'",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Integrity-Policy": "blocked-destinations=(script)",
      "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
      "Referrer-Policy": "same-origin",
      "Strict-Transport-Security": "max-age=63072000",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });
  });

  it("are fewer for a response that is not a page, whose policy lets it run, load and be framed by nothing", () => {
    expect(assetHeaders()).toEqual({
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Referrer-Policy": "same-origin",
      "Strict-Transport-Security": "max-age=63072000",
      "X-Content-Type-Options": "nosniff",
    });
  });
});

describe("the policy a page states in its own markup", () => {
  it("is the policy it is served with, but for what a meta element may not carry", () => {
    expect(
      metaPolicy(
        "default-src 'none'; script-src 'self' 'sha256-a='; sandbox allow-scripts; report-uri /r; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
      ),
    ).toBe(
      "default-src 'none'; script-src 'self' 'sha256-a='; require-trusted-types-for 'script'; trusted-types 'none'",
    );
  });

  it("is the site's own policy, with its frame-ancestors left to the header", () => {
    const policy = contentSecurityPolicy([":host{display:block}"], undefined, {
      inlineScripts: ["a()"],
    });
    expect(metaPolicy(policy)).toBe(policy.replace("; frame-ancestors 'none'", ""));
    expect(metaPolicy(previewFramePolicy([]))).toBe(
      previewFramePolicy([]).replace("; frame-ancestors 'self'", ""),
    );
  });
});

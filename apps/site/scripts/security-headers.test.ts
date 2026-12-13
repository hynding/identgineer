import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  contentSecurityPolicy,
  headersFile,
  inlineStyles,
  previewFramePolicy,
  securityHeaders,
  styleSource,
  styleAttributes,
  unexpectedStyleAttributes,
  checkedWithoutStyleAttributes,
  isBrandComponentStyle,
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

// The brand components write the colours, radii and fonts of a kit on their own elements through the
// style object, which the server's serialiser writes as an attribute. A page that shows a kit may
// have those dropped, as the offset is, when each is a declaration of the shape the components write.
describe("the style attributes of the brand components", () => {
  const WRITTEN = [
    "--_chip: #0f766e;",
    "--_backing: #f4fcfb; --_text: #132321; --_accent: #0f766e; --_on-accent: #ffffff;",
    "--_gradient: linear-gradient(135deg, #0f766e 0%, #c2410c 100%);",
    "--_radius: 0.25rem;",
    "--_radius: 9999px;",
    "--_heading-family: Seravek, &quot;Gill Sans Nova&quot;, Candara, system-ui, sans-serif; --_heading-weight: 600; --_heading-spacing: -0.01em; --_heading-line: 1.2; --_body-family: system-ui, sans-serif; --_body-spacing: 0em; --_body-line: 1.6;",
  ];

  it.each(WRITTEN)("are known when they are %s", (text) => {
    expect(isBrandComponentStyle(text)).toBe(true);
  });

  it.each([
    "",
    "color:red",
    "--_chip: red;",
    "--_chip: #0f766e",
    "--_chip: #0f766e; color: red;",
    "--_chip: url(https://a.example/x);",
    "--_chip: #0f766e;;",
    "--_chip: #0F766E;",
    "--_gradient: url(x);",
    "--_gradient: linear-gradient(135deg, #0f766e 0%, #c2410c 100%) , red;",
    "--_radius: 5px;",
    "--_radius: 1rem 2rem;",
    "--_heading-family: Evil;color:red;",
    '--_heading-family: Seravek, "Gill Sans";',
    "--_heading-family: Seravek, &quot;a&quot;; --_unknown: 1;",
    "--_heading-weight: 1000;",
    "--_offset: 8px;",
    "--_chip: #0f766e; --_chip: #0f766e;--_x: 1",
  ])("are not known when they are %j", (text) => {
    expect(isBrandComponentStyle(text)).toBe(false);
  });

  it("are dropped from a page that allows them, and refused, named, from one that does not", () => {
    const html = '<span class="chip" style="--_chip: #0f766e;"></span>';
    expect(
      checkedWithoutStyleAttributes("sandbox/brand/index.html", html, isBrandComponentStyle),
    ).toBe('<span class="chip"></span>');
    expect(() => checkedWithoutStyleAttributes("components/idg-card/index.html", html)).toThrow(
      /components\/idg-card\/index\.html.*--_chip: #0f766e;/,
    );
  });

  it("do not make another style attribute known on the page that allows them", () => {
    expect(() =>
      checkedWithoutStyleAttributes(
        "sandbox/brand/index.html",
        '<span style="--_chip: #0f766e;"></span><p style="color: red"></p>',
        isBrandComponentStyle,
      ),
    ).toThrow(/color: red/);
  });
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

describe("the headers file", () => {
  it("holds the headers of every response, and those of the files drawn for one visitor", () => {
    expect(
      headersFile("default-src 'none'", ["account/index.html", "dashboard/index.html"]),
    ).toEqual({
      headers: securityHeaders("default-src 'none'"),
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

  it("holds no file's headers when no page is one visitor's", () => {
    expect(headersFile("x", [])).toEqual({ headers: securityHeaders("x"), files: {} });
  });
});

describe("the security headers", () => {
  it("carry the policy and the other headers a deployment must send with every page", () => {
    expect(securityHeaders("default-src 'none'")).toEqual({
      "Content-Security-Policy": "default-src 'none'",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
      "Referrer-Policy": "same-origin",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
    });
  });
});

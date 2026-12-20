import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHtmlToDocument } from "@stencil/core/mock-doc";
import { beforeAll, describe, expect, it } from "vitest";
import {
  HEADERS_FILE,
  metaPolicy,
  scriptSource,
  styleSource,
  type HeadersFile,
} from "../scripts/security-headers";
import { namedByContent } from "../scripts/content-names";
import { isEmptyChunk } from "../scripts/empty-chunks";
import { HTACCESS_FILE, htaccess } from "../scripts/htaccess";
import { SECURITY_TXT_FILE, securityTxt } from "../scripts/security-txt";
import { withoutComments } from "../scripts/strip-css-comments";
import { CONTENT_TYPES } from "../scripts/static-server";
import { BACKEND_META, TRACKING_KEY_META, siteBackendFrom } from "../src/account/backend";
import { RESET_MARK_SCRIPT } from "../src/account/reset-mark";
import { HERO_END_ID } from "../src/components/site-home/hero-end";
import { styleAttributesWrittenIn } from "./markup-style-attributes";
import { scriptsIn } from "./page-scripts";
import { expectedTargets, missingExpectTargets } from "./render-expect";
import { tableCardsCss } from "../src/content/table-cards";
import { generatedRoutes } from "../src/reference/generated-routes";
import { SAMPLE_PICTURES } from "../src/sandbox/catalogue";
import { COMPARE_MARK_SCRIPT } from "../src/sandbox/compare-mark";
import { HEADER_END_ID } from "../src/shell/first-paint";
import {
  SANDBOX_FRAME_PAGE,
  isAccountPath,
  livePaths,
  pageFile,
  prerenderedPages,
} from "../src/routes";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
/** The sandbox's page, which marks its root before the first paint when its address turns the compare view on. */
const SANDBOX_PAGE = "sandbox/index.html";
/** The reset page, which marks its root before the first paint when its address holds a code. */
const RESET_PAGE = "account/reset/index.html";
/** The page a change of address's link opens, whose address holds a code and which marks nothing. */
const EMAIL_PAGE = "account/email/index.html";
/** The pages with an inline script of their own, and the script each runs. */
const MARKS: ReadonlyMap<string, string> = new Map([
  [SANDBOX_PAGE, COMPARE_MARK_SCRIPT],
  [RESET_PAGE, RESET_MARK_SCRIPT],
]);

function filesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? filesIn(path) : [relative(WWW, path)];
  });
}

/** Every element of a page, including those in declarative shadow roots. */
function elementsOf(root: ParentNode): Element[] {
  return [...root.querySelectorAll("*")].flatMap((element) =>
    element instanceof Object && element.nodeName === "TEMPLATE"
      ? [element, ...elementsOf((element as HTMLTemplateElement).content)]
      : [element],
  );
}

/**
 * The ids used twice in one tree: the document, or one declarative shadow root, as ids are
 * looked up in the tree that holds them.
 */
function duplicateIds(root: ParentNode): string[] {
  const seen = new Set<string>();
  const twice: string[] = [];
  for (const element of root.querySelectorAll("*")) {
    if (element.id !== "" && element.closest("template") === null) {
      if (seen.has(element.id)) twice.push(element.id);
      seen.add(element.id);
    }
  }
  for (const template of root.querySelectorAll("template")) {
    twice.push(...duplicateIds(template.content));
  }
  return twice;
}

interface BuiltPage {
  readonly file: string;
  readonly elements: readonly Element[];
  readonly ids: ReadonlySet<string>;
  readonly duplicateIds: readonly string[];
  readonly expectedTargets: readonly string[];
  readonly missingExpectTargets: readonly string[];
}

function readPage(file: string): BuiltPage {
  const document = parseHtmlToDocument(
    readFileSync(join(WWW, file), "utf8"),
  ) as unknown as Document;
  const elements = elementsOf(document);
  return {
    file,
    elements,
    ids: new Set(elements.map((element) => element.id).filter(Boolean)),
    duplicateIds: duplicateIds(document),
    expectedTargets: expectedTargets(document),
    missingExpectTargets: missingExpectTargets(document),
  };
}

/** The integrity of the bytes a root-relative path is served with. */
function integrityOfPath(path: string): string {
  const served = servedFile(path);
  if (served === undefined) throw new Error(`${path} is not served`);
  return `sha384-${createHash("sha384")
    .update(readFileSync(join(WWW, served)))
    .digest("base64")}`;
}

/** The file a root-relative path is served from, as the deployment serves it. */
function servedFile(path: string): string | undefined {
  const file = path.endsWith("/") ? `${path.slice(1)}index.html` : path.slice(1);
  const full = join(WWW, decodeURIComponent(file));
  return existsSync(full) && statSync(full).isFile() ? file : undefined;
}

const built = existsSync(join(WWW, HEADERS_FILE));

// The pages made from the components package's documentation, as the build wrote them.
const GENERATED = built ? generatedRoutes() : [];
const required = process.env.CI !== undefined && process.env.CI !== "";

describe("the site's build output", () => {
  it.runIf(required)("is there on CI, which builds before it tests", () => {
    expect(built, "CI must build the site before its tests, or they check nothing").toBe(true);
  });
});

// Reads the build output, so it needs the site built first. Vitest runs the body of a skipped
// block to collect its tests, so nothing is read there but the names of the pages, and only from a
// build that is there; the rest is read before the tests run.
describe.skipIf(!built)("the built site", () => {
  const htmlFiles = built ? filesIn(WWW).filter((file) => file.endsWith(".html")) : [];
  // The pages with the site's shell and head: every page but the sandbox's preview frame, whose
  // document is its own and is checked on its own below.
  const shellFiles = htmlFiles.filter((file) => file !== SANDBOX_FRAME_PAGE.file);
  let styleSources = new Set<string>();
  let pages = new Map<string, BuiltPage>();
  let siteOrigin = "";
  let headersFile: HeadersFile = { headers: {}, assets: {}, files: {} };
  let policy = "";

  beforeAll(() => {
    headersFile = JSON.parse(readFileSync(join(WWW, HEADERS_FILE), "utf8")) as HeadersFile;
    policy = headersFile.headers["Content-Security-Policy"] ?? "";
    styleSources = new Set(
      policy
        .split("; ")
        .find((directive) => directive.startsWith("style-src "))
        ?.split(" ")
        .slice(1),
    );
    pages = new Map(htmlFiles.map((file) => [file, readPage(file)]));
    const canonical = pages
      .get("index.html")
      ?.elements.find(
        (element) => element.localName === "link" && element.getAttribute("rel") === "canonical",
      )
      ?.getAttribute("href");
    siteOrigin = new URL(canonical ?? "invalid:").origin;
  });

  it("has a file for every live route and a 404 page", () => {
    for (const path of livePaths(GENERATED)) expect(htmlFiles).toContain(pageFile(path));
    expect(htmlFiles).toContain("404.html");
  });

  it("lists every live route but the account's in its sitemap by its canonical address, and the sitemap in robots.txt", () => {
    const sitemap = readFileSync(join(WWW, "sitemap.xml"), "utf8");
    const listed = [...sitemap.matchAll(/<loc>([^<]*)<\/loc>/g)].map((match) => match[1]);
    expect(listed).toEqual(
      [...livePaths(GENERATED)]
        .filter((path) => !isAccountPath(path))
        .map((path) => new URL(path, siteOrigin).href),
    );
    expect(sitemap).not.toContain("404");
    const robots = readFileSync(join(WWW, "robots.txt"), "utf8");
    expect(robots).toContain(`Sitemap: ${siteOrigin}/sitemap.xml\n`);
  });

  it("has no page that is not in the route table", () => {
    expect(htmlFiles.sort()).toEqual(
      prerenderedPages(GENERATED)
        .map((page) => page.file)
        .sort(),
    );
  });

  it.each(htmlFiles)("%s gives no two elements of one tree the same id", (file) => {
    expect(pages.get(file)?.duplicateIds).toEqual([]);
  });

  // A browser holds the first paint until the element a render-blocking expect link names has been
  // parsed, and looks for it in the document's own tree only: one that is missing, or drawn in a
  // shadow root, holds the paint until the whole page has been parsed.
  it.each(shellFiles)(
    "%s holds its first paint for the header's end, and the home page for its hero's end too, which are in its own tree",
    (file) => {
      expect(pages.get(file)?.expectedTargets).toEqual(
        file === "index.html" ? [`#${HEADER_END_ID}`, `#${HERO_END_ID}`] : [`#${HEADER_END_ID}`],
      );
      expect(pages.get(file)?.missingExpectTargets).toEqual([]);
    },
  );

  // Every page holds one inline script, its import map, which runs nothing; two pages run one more,
  // which marks the root before the first paint: the sandbox's, when its address turns the compare
  // view on, and the reset page's, when its address holds a code. Each page's policy allows exactly
  // those texts, by their hashes.
  it.each(htmlFiles)(
    "%s runs no inline script but its import map and its own mark, each allowed by its hash, and every other script is the site's own",
    (file) => {
      const scripts = pages.get(file)?.elements.filter((element) => element.localName === "script");
      expect(scripts?.length).toBeGreaterThan(0);
      const inline = (scripts ?? []).filter((script) => !script.hasAttribute("src"));
      for (const script of scripts ?? []) {
        if (script.hasAttribute("src")) {
          expect(script.textContent.trim()).toBe("");
          expect(servedFile(script.getAttribute("src") ?? "")).toBeDefined();
        }
      }
      const own = headersFile.files[file]?.["Content-Security-Policy"] ?? policy;
      const scriptSources = own
        .split("; ")
        .find((directive) => directive.startsWith("script-src "))
        ?.split(" ")
        .slice(1);
      // The file read again by a second parser, which also reads the bytes each inline script is
      // written as: a browser hashes those bytes, not a parser's text.
      const read = scriptsIn(readFileSync(join(WWW, file), "utf8"));
      expect(read.handlers).toEqual([]);
      const [map, ...ownScripts] = inline;
      expect(map?.getAttribute("type")).toBe("importmap");
      expect(read.inline[0]).toEqual({
        text: map?.textContent,
        place: "head",
        attributes: ["type"],
        written: true,
      });
      const mapSource = scriptSource(read.inline[0]?.text ?? "");
      const expected = MARKS.get(file);
      if (expected === undefined) {
        expect(ownScripts).toEqual([]);
        expect(read.inline).toHaveLength(1);
        expect(scriptSources).toEqual(["'self'", mapSource]);
        return;
      }
      expect(ownScripts).toHaveLength(1);
      const [mark] = ownScripts;
      expect(mark?.textContent).toBe(expected);
      expect(mark?.parentElement?.localName).toBe("head");
      for (const attribute of ["async", "defer", "type", "nonce"]) {
        expect(mark?.hasAttribute(attribute), attribute).toBe(false);
      }
      // The hash of the bytes as served: the text read, written exactly once as it is read.
      expect(read.inline.slice(1)).toEqual([
        { text: mark?.textContent, place: "head", attributes: [], written: true },
      ]);
      expect(scriptSources).toEqual(
        ["'self'", ...[mapSource, scriptSource(read.inline[1]?.text ?? "")].sort()].sort(),
      );
    },
  );

  // A browser checks each file a page loads against the integrity the page gives it, and refuses
  // it on a mismatch: the bootstrap, the stylesheets and the entry by their elements, and every
  // module the entry imports, at once or later, by the import map.
  it.each(htmlFiles)(
    "%s gives the integrity of the bytes of every script and stylesheet it loads",
    (file) => {
      const loading = (pages.get(file)?.elements ?? []).filter(
        (element) =>
          (element.localName === "script" && element.hasAttribute("src")) ||
          (element.localName === "link" && element.getAttribute("rel") === "stylesheet"),
      );
      expect(loading.length).toBeGreaterThan(1);
      for (const element of loading) {
        const path = element.getAttribute("src") ?? element.getAttribute("href") ?? "";
        expect(element.getAttribute("integrity"), path).toBe(integrityOfPath(path));
      }
    },
  );

  it.each(htmlFiles)(
    "%s gives, before any other script, an import map with the integrity of every file of the client build and of the inspector's stylesheet",
    (file) => {
      const elements = pages.get(file)?.elements ?? [];
      const first = elements.find(
        (element) =>
          element.localName === "script" || element.getAttribute("rel") === "modulepreload",
      );
      expect(first?.getAttribute("type")).toBe("importmap");
      const map = JSON.parse(first?.textContent ?? "") as Record<string, unknown>;
      const paths = [
        ...filesIn(join(WWW, "build")).map((path) => `/${path}`),
        "/assets/sandbox-inspect.css",
      ].sort();
      expect(map).toEqual({
        integrity: Object.fromEntries(paths.map((path) => [path, integrityOfPath(path)])),
      });
      expect(Object.keys(map.integrity as object)).toEqual(paths);
    },
  );

  it("asks a browser to refuse any script a page loads without its integrity, by CORS", () => {
    expect(headersFile.headers["Integrity-Policy"]).toBe("blocked-destinations=(script)");
    for (const file of htmlFiles) {
      const scripts = (pages.get(file)?.elements ?? []).filter(
        (element) => element.localName === "script" && element.hasAttribute("src"),
      );
      for (const script of scripts) {
        const cors =
          script.getAttribute("type") === "module" ||
          script.getAttribute("crossorigin") === "anonymous";
        expect(cors, `${file} ${script.getAttribute("src") ?? ""}`).toBe(true);
      }
    }
  });

  it.each(shellFiles)(
    "%s runs the bootstrap script first in the head, after the import map, blocking and checked by its integrity",
    (file) => {
      const elements = pages.get(file)?.elements ?? [];
      const loading = elements.filter((element) =>
        ["script", "link", "style"].includes(element.localName),
      );
      expect(loading[0]?.getAttribute("type")).toBe("importmap");
      const bootstrap = loading[1];
      expect(bootstrap?.localName).toBe("script");
      expect(bootstrap?.parentElement?.localName).toBe("head");
      for (const attribute of ["async", "defer", "type"]) {
        expect(bootstrap?.hasAttribute(attribute), attribute).toBe(false);
      }
      const src = bootstrap?.getAttribute("src") ?? "";
      const served = servedFile(src);
      expect(served).toBeDefined();
      const digest = createHash("sha384")
        .update(readFileSync(join(WWW, served ?? "")))
        .digest("base64");
      expect(bootstrap?.getAttribute("integrity")).toBe(`sha384-${digest}`);
    },
  );

  it.each(htmlFiles)("%s has no style or event handler attribute", (file) => {
    const found = (pages.get(file)?.elements ?? []).flatMap((element) =>
      [...element.attributes]
        .filter(({ name }) => name === "style" || name.startsWith("on"))
        .map(({ name }) => `${element.localName}[${name}]`),
    );
    expect(found).toEqual([]);
  });

  // The elements above are those the parser attaches; the markup is read as written, so that an
  // attribute inside a declarative shadow root is found too, which the policy would block.
  it.each(htmlFiles)("%s is written without a style attribute anywhere in its markup", (file) => {
    const html = readFileSync(join(WWW, file), "utf8");
    expect(styleAttributesWrittenIn(html)).toEqual([]);
  });

  it.each(htmlFiles)("%s holds only inline styles its policy names by hash", (file) => {
    const own = headersFile.files[file]?.["Content-Security-Policy"];
    const sources =
      own === undefined
        ? styleSources
        : new Set(
            own
              .split("; ")
              .find((directive) => directive.startsWith("style-src "))
              ?.split(" ")
              .slice(1),
          );
    const styles = pages.get(file)?.elements.filter((element) => element.localName === "style");
    for (const style of styles ?? []) {
      expect(sources).toContain(styleSource(style.textContent));
    }
  });

  it("gives the sandbox's preview frame a document of its own: no head script, the site's files by CORS, kept out of search", () => {
    const elements = pages.get(SANDBOX_FRAME_PAGE.file)?.elements ?? [];
    const loading = elements
      .filter((element) => ["script", "link"].includes(element.localName))
      .filter((element) => element.getAttribute("rel") !== "icon")
      .map((element) => [
        element.localName,
        element.getAttribute("src") ?? element.getAttribute("href"),
        element.getAttribute("type") ?? element.getAttribute("crossorigin"),
      ]);
    expect(loading).toEqual([
      ["script", null, "importmap"],
      ["link", "/assets/tokens.css", "anonymous"],
      ["link", "/assets/sandbox-frame.css", "anonymous"],
      ["script", "/build/site.esm.js", "module"],
    ]);
    const robots = elements.find(
      (element) => element.localName === "meta" && element.getAttribute("name") === "robots",
    );
    expect(robots?.getAttribute("content")).toBe("noindex");
    expect(elements.some((element) => element.localName === "site-sandbox-frame")).toBe(true);
    expect(elements.some((element) => element.localName === "idg-layout")).toBe(false);
  });

  it("serves the sandbox's page and preview frame with their own policies, and lets the frame's opaque origin read every file it loads, and only those", () => {
    const { files } = headersFile;
    const sitePolicy = policy;
    const [map, read, ...others] = scriptsIn(readFileSync(join(WWW, SANDBOX_PAGE), "utf8")).inline;
    expect(others).toEqual([]);
    expect(read?.written).toBe(true);
    const mark = read?.text;
    expect(mark).toBeDefined();
    const mapSource = scriptSource(map?.text ?? "");
    expect(sitePolicy).toContain(`script-src 'self' ${mapSource};`);
    expect(files[SANDBOX_PAGE]).toEqual({
      "Content-Security-Policy": sitePolicy
        .replace("; base-uri", "; frame-src 'self'; base-uri")
        .replace(
          `script-src 'self' ${mapSource};`,
          `script-src 'self' ${[mapSource, scriptSource(mark ?? "")].sort().join(" ")};`,
        ),
    });
    const frame = files[SANDBOX_FRAME_PAGE.file];
    expect(frame?.["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(frame?.["X-Robots-Tag"]).toBe("noindex");
    expect(frame?.["Content-Security-Policy"]).toMatch(
      /^default-src 'none'; script-src 'self' 'sha256-[A-Za-z0-9+/]+=*'; style-src 'self'[^;]*; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'self'; require-trusted-types-for 'script'; trusted-types 'none'$/,
    );
    const readable = Object.entries(files)
      .filter(([, headers]) => headers["Access-Control-Allow-Origin"] !== undefined)
      .map(([file, headers]) => {
        // A chunk of the client build is also kept for a year (below); every other file, read or not, is asked for again.
        expect(headers, file).toEqual(
          file.startsWith("build/p-")
            ? {
                "Access-Control-Allow-Origin": "*",
                "Cache-Control": "max-age=31536000, immutable",
              }
            : { "Access-Control-Allow-Origin": "*" },
        );
        return file;
      });
    expect(readable.sort()).toEqual(
      [
        ...filesIn(WWW).filter((file) => file.startsWith("build/")),
        "assets/tokens.css",
        "assets/sandbox-frame.css",
      ].sort(),
    );
    expect(sitePolicy).toContain("frame-ancestors 'none'");
    expect(sitePolicy).not.toContain("frame-src");
  });

  it("serves every page with the site's policy, which shows no image drawn from data, but the sandbox's page, its preview frame, the reset page and the pages that draw a visitor's logo", () => {
    const own = Object.entries(headersFile.files)
      .filter(([, headers]) => headers["Content-Security-Policy"] !== undefined)
      .map(([file]) => file)
      .sort();
    expect(own).toEqual(
      [
        "sandbox/index.html",
        SANDBOX_FRAME_PAGE.file,
        RESET_PAGE,
        pageFile("/sandbox/brand/"),
        pageFile("/components/idg-brand-editor/"),
      ].sort(),
    );
    expect(policy).toContain("; img-src 'self';");
    expect(policy).not.toContain("data:");
  });

  // A host that drops the site's headers still serves each page's own statement of its policy,
  // which holds all of it a meta element may carry, before anything the page loads.
  it.each(htmlFiles)(
    "%s states the policy it is served with in its markup, but its frame-ancestors, before anything it loads",
    (file) => {
      const served = headersFile.files[file]?.["Content-Security-Policy"] ?? policy;
      const head = (pages.get(file)?.elements ?? []).filter(
        (element) => element.parentElement?.localName === "head",
      );
      const stated = (pages.get(file)?.elements ?? []).filter(
        (element) => element.localName === "meta" && element.getAttribute("http-equiv") !== null,
      );
      expect(stated).toHaveLength(1);
      expect(head[1]).toBe(stated[0]);
      expect(head[0]?.getAttribute("charset")).toBe("utf-8");
      expect(stated[0]?.getAttribute("http-equiv")).toBe("Content-Security-Policy");
      expect(stated[0]?.getAttribute("content")).toBe(metaPolicy(served));
      expect(stated[0]?.getAttribute("content")).not.toMatch(/frame-ancestors|report-uri|sandbox/);
    },
  );

  // A visitor's logo comes in through the brand editor's file fields, and is drawn as a data: image.
  // The brand demo draws its editor on request, so its markup holds none; every other page that
  // holds one, in its own tree or a shadow root, is a page of the editor.
  it.each(htmlFiles.filter((file) => file !== SANDBOX_FRAME_PAGE.file))(
    "%s shows images drawn from data if and only if it holds the brand editor, or is the brand demo, and is otherwise served the site's policy",
    (file) => {
      const holdsEditor = (pages.get(file)?.elements ?? []).some(
        (element) => element.localName === "idg-brand-editor",
      );
      const logoPolicy = policy.replace("; img-src 'self';", "; img-src 'self' data:;");
      const served = headersFile.files[file]?.["Content-Security-Policy"] ?? policy;
      if (holdsEditor || file === pageFile("/sandbox/brand/")) {
        expect(served).toBe(logoPolicy);
      } else {
        expect(served).not.toContain("data:");
      }
    },
  );

  it.each(htmlFiles)("%s links and loads only what the site has", (file) => {
    const page = pages.get(file);
    const problems: string[] = [];
    for (const element of page?.elements ?? []) {
      for (const name of ["href", "src"]) {
        const value = element.getAttribute(name);
        if (value === null) continue;
        const where = `${element.localName}[${name}="${value}"]`;
        if (value.startsWith("#")) {
          if (!page?.ids.has(value.slice(1))) problems.push(`${where}: no such id`);
          continue;
        }
        const url = new URL(value, `${siteOrigin}/${file}`);
        // A reading page may link to another site: only an https: link a reader follows, which
        // shares nothing with the page it leaves. Nothing is ever loaded from one.
        const leaves =
          element.localName === "a" &&
          url.protocol === "https:" &&
          element.getAttribute("rel") === "noopener noreferrer";
        if (url.origin !== siteOrigin && leaves) continue;
        if (url.origin !== siteOrigin) {
          problems.push(`${where}: another origin`);
          continue;
        }
        // Only the canonical link names the site's own address in full; the rest are root-relative.
        if (/^[a-z]+:/i.test(value) && element.getAttribute("rel") !== "canonical") {
          problems.push(`${where}: absolute`);
        }
        const target = servedFile(url.pathname);
        if (target === undefined) {
          problems.push(`${where}: no such file`);
        } else if (url.hash !== "" && !pages.get(target)?.ids.has(url.hash.slice(1))) {
          problems.push(`${where}: no such id in ${target}`);
        }
      }
    }
    expect(problems).toEqual([]);
  });

  it("has no chunk in its client build that only exports a function doing nothing, which each page would fetch", () => {
    const empty = filesIn(join(WWW, "build"))
      .filter((file) => file.endsWith(".js") && isEmptyChunk(readFileSync(join(WWW, file), "utf8")))
      .sort();
    expect(empty).toEqual([]);
  });

  it("serves nothing that no page needs", () => {
    // What the pages link and load, then every chunk of the client build that one of those names.
    const needed = new Set<string>([
      HEADERS_FILE,
      HTACCESS_FILE,
      SECURITY_TXT_FILE,
      "sitemap.xml",
      "robots.txt",
      ...htmlFiles,
    ]);
    for (const page of pages.values()) {
      for (const element of page.elements) {
        for (const name of ["href", "src"]) {
          const value = element.getAttribute(name);
          if (value?.startsWith("/") !== true) continue;
          const file = servedFile(new URL(value, siteOrigin).pathname);
          if (file !== undefined) needed.add(file);
        }
      }
    }
    // The sandbox's catalogue, written into its page, offers the sample pictures its frame loads.
    const sandbox = readFileSync(join(WWW, "sandbox/index.html"), "utf8");
    for (const picture of SAMPLE_PICTURES) {
      if (sandbox.includes(JSON.stringify(picture).slice(1, -1))) needed.add(picture.slice(1));
    }
    const chunks = filesIn(WWW).filter((file) => file.startsWith("build/"));
    // A lazy component is loaded by its bundle id, with ".entry.js" added at run time; any other
    // chunk is named whole.
    const idOf = (file: string) => {
      const name = file.split("/").pop() ?? "";
      return name.endsWith(".entry.js") ? name.slice(0, -".entry.js".length) : name;
    };
    let grown = true;
    while (grown) {
      grown = false;
      const loaded = [...needed]
        .filter((file) => file.startsWith("build/"))
        .map((file) => readFileSync(join(WWW, file), "utf8"))
        .join("\n");
      for (const chunk of chunks) {
        if (!needed.has(chunk) && loaded.includes(idOf(chunk))) {
          needed.add(chunk);
          grown = true;
        }
      }
    }
    // A stylesheet that a lazily loaded chunk names whole (the token inspector's, which it adds to
    // the page as it is opened) is needed by that chunk.
    const loadedCode = [...needed]
      .filter((file) => file.startsWith("build/"))
      .map((file) => readFileSync(join(WWW, file), "utf8"))
      .join("\n");
    for (const file of filesIn(WWW)) {
      if (file.startsWith("assets/") && file.endsWith(".css") && loadedCode.includes(`/${file}`)) {
        needed.add(file);
      }
    }
    expect(filesIn(WWW).filter((file) => !needed.has(file))).toEqual([]);
  });

  // Every page loads the site's stylesheet, and the sandbox's frame its own: their comments are for
  // the source, so they are served as the source's rules alone.
  it.each(["assets/site.css", "assets/sandbox-frame.css"])(
    "serves %s as its source's rules without the comments",
    (sheet) => {
      const css = readFileSync(join(WWW, sheet), "utf8");
      const source = readFileSync(
        fileURLToPath(new URL(`../src/styles/${sheet.slice("assets/".length)}`, import.meta.url)),
        "utf8",
      );
      expect(css).not.toContain("/*");
      expect(css).toBe(withoutComments(source));
    },
  );

  // The token inspector's stylesheet is fetched as the inspector is opened, so the sandbox's page
  // links nothing of it and carries none of its rules, and it is served as small as the page's own
  // style is, without its comments.
  it("serves the token inspector's stylesheet without comments, linked by no page and named by the inspector's chunk", () => {
    const sheet = "assets/sandbox-inspect.css";
    const css = readFileSync(join(WWW, sheet), "utf8");
    expect(css).toContain(".inspect-row");
    expect(css).not.toContain("/*");
    for (const page of pages.values()) {
      for (const element of page.elements) {
        for (const name of ["href", "src"]) {
          expect(element.getAttribute(name) ?? "", page.file).not.toContain("sandbox-inspect");
        }
      }
    }
    const sandboxStyle = filesIn(WWW)
      .filter((file) => file.endsWith(".css") && file !== sheet)
      .map((file) => readFileSync(join(WWW, file), "utf8"))
      .join("\n");
    expect(sandboxStyle).not.toContain(".inspect-row");
    const holders = filesIn(WWW).filter(
      (file) =>
        file.startsWith("build/") && readFileSync(join(WWW, file), "utf8").includes(`/${sheet}`),
    );
    expect(holders).toHaveLength(1);
  });

  it("writes the .htaccess for Apache from the headers file, the local server's types and the site's host", () => {
    expect(readFileSync(join(WWW, HTACCESS_FILE), "utf8")).toBe(
      htaccess({
        headers: headersFile,
        contentTypes: CONTENT_TYPES,
        host: new URL(siteOrigin).hostname,
      }),
    );
  });

  it("writes the site's security.txt, naming its own address on the site", () => {
    expect(readFileSync(join(WWW, SECURITY_TXT_FILE), "utf8")).toBe(
      securityTxt(new URL(siteOrigin)),
    );
  });

  it("lets a browser keep each chunk of the client build, which is named by its content, for a year, and asks again for everything else", () => {
    const chunks = filesIn(WWW).filter(
      (file) => file.startsWith("build/") && file !== "build/site.esm.js",
    );
    expect(chunks.length).toBeGreaterThan(0);
    for (const file of chunks) expect(file).toMatch(/^build\/p-[\w-]{8}(\.entry)?\.js$/);
    // Each chunk is named by its final bytes (scripts/content-names.ts): named again, none moves.
    const build = new Map(
      filesIn(join(WWW, "build")).map((file) => [
        file.slice("build/".length),
        readFileSync(join(WWW, file), "utf8"),
      ]),
    );
    const { renames } = namedByContent(build, new Set(["site.esm.js"]));
    expect([...renames].filter(([from, to]) => from !== to)).toEqual([]);
    expect(renames.size).toBe(chunks.length);
    const kept = Object.entries(headersFile.files)
      .filter(([, headers]) => headers["Cache-Control"] === "max-age=31536000, immutable")
      .map(([file]) => file);
    expect(kept.sort()).toEqual(chunks.sort());
    expect(headersFile.headers["Cache-Control"]).toBe("no-cache");
    expect(headersFile.assets["Cache-Control"]).toBe("no-cache");
    expect(headersFile.files["build/site.esm.js"]?.["Cache-Control"]).toBeUndefined();
  });

  it("keeps each account page, and only those, out of search, out of the sitemap and out of every cache, and the addresses of the reset page and the address confirmation out of referrers", () => {
    const accountPages = prerenderedPages(GENERATED).filter((page) => page.view !== undefined);
    const accountFiles = accountPages.map((page) => page.file);
    expect(accountFiles).toHaveLength(7);
    // Every file with a cache rule of its own: the account pages, never stored, and the chunks of
    // the client build, kept for a year (checked above); nothing else.
    const cacheRules = Object.fromEntries(
      Object.entries(headersFile.files)
        .filter(([, headers]) => headers["Cache-Control"] !== undefined)
        .map(([file, headers]) => [file, headers["Cache-Control"]]),
    );
    expect(cacheRules).toEqual(
      Object.fromEntries([
        ...accountFiles.map((file) => [file, "no-store"]),
        ...filesIn(WWW)
          .filter((file) => file.startsWith("build/p-"))
          .map((file) => [file, "max-age=31536000, immutable"]),
      ]),
    );
    const accountHeaders = Object.fromEntries(
      Object.entries(headersFile.files).filter(([file]) => accountFiles.includes(file)),
    );
    // The reset page runs its mark, which its own policy allows by its hash beside the import map's.
    const siteScripts = /script-src 'self' ([^;]+);/.exec(policy)?.[1] ?? "";
    const resetPolicy = policy.replace(
      `script-src 'self' ${siteScripts};`,
      `script-src 'self' ${[siteScripts, scriptSource(RESET_MARK_SCRIPT)].sort().join(" ")};`,
    );
    const resetHeaders = {
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": resetPolicy,
    };
    expect(accountHeaders).toEqual(
      Object.fromEntries(
        accountPages.map((page) => [
          page.file,
          page.view === "reset"
            ? resetHeaders
            : page.view === "email"
              ? {
                  "Cache-Control": "no-store",
                  "X-Robots-Tag": "noindex",
                  "Referrer-Policy": "no-referrer",
                }
              : { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
        ]),
      ),
    );
    expect(headersFile.files[RESET_PAGE]).toEqual(resetHeaders);
    for (const [file, page] of pages) {
      const referrer = page.elements
        .filter(
          (element) => element.localName === "meta" && element.getAttribute("name") === "referrer",
        )
        .map((element) => element.getAttribute("content"));
      expect(referrer, file).toEqual(
        file === RESET_PAGE || file === EMAIL_PAGE ? ["no-referrer"] : [],
      );
    }
    for (const file of accountFiles) {
      const robots = pages
        .get(file)
        ?.elements.find(
          (element) => element.localName === "meta" && element.getAttribute("name") === "robots",
        );
      expect(robots?.getAttribute("content"), file).toBe("noindex");
    }
    const sitemap = readFileSync(join(WWW, "sitemap.xml"), "utf8");
    expect(sitemap).not.toMatch(/\/(account|dashboard)\//);
  });

  it("lets the pages connect to the build's backend and nowhere else, and names it in their heads", () => {
    const { backend } = siteBackendFrom(process.env);
    const connect = policy.split("; ").filter((directive) => directive.startsWith("connect-src"));
    expect(connect).toEqual(backend === undefined ? [] : [`connect-src ${backend.origin}`]);
    for (const [file, page] of pages) {
      const named = (name: string) =>
        page.elements
          .filter(
            (element) => element.localName === "meta" && element.getAttribute("name") === name,
          )
          .map((element) => element.getAttribute("content"));
      expect(named(BACKEND_META), file).toEqual(backend === undefined ? [] : [backend.baseUrl]);
      expect(named(TRACKING_KEY_META), file).toEqual(
        backend?.trackingKey === undefined ? [] : [backend.trackingKey],
      );
    }
  });

  it("names only the site's own address in its metadata, but the backend it is given", () => {
    const contents = [...pages.values()].flatMap((page) =>
      page.elements
        .filter(
          (element) =>
            element.localName === "meta" && element.getAttribute("name") !== BACKEND_META,
        )
        .map((element) => element.getAttribute("content") ?? ""),
    );
    const urls = contents.filter((content) => /^[a-z]+:\/\//i.test(content));
    expect(urls.length).toBeGreaterThan(0);
    expect(urls.filter((url) => new URL(url).origin !== siteOrigin)).toEqual([]);
  });

  it("loads nothing from another origin in its stylesheets", () => {
    const sheets = filesIn(WWW).filter((file) => file.endsWith(".css"));
    expect(sheets.length).toBeGreaterThan(0);
    for (const sheet of sheets) {
      const css = readFileSync(join(WWW, sheet), "utf8");
      expect(css, sheet).not.toMatch(/url\(|@import/);
    }
  });

  // The rules that draw a table as cards are the same for every page, so they are a stylesheet in
  // the head, not a style in the body of the pages that have a table.
  it("holds the table cards' rules in a stylesheet that every page with the shell links, and in no style of a body", () => {
    expect(readFileSync(join(WWW, "assets", "table-cards.css"), "utf8")).toBe(tableCardsCss());
    for (const [file, page] of pages) {
      if (file === SANDBOX_FRAME_PAGE.file) continue;
      const links = page.elements
        .filter(
          (element) => element.localName === "link" && element.getAttribute("rel") === "stylesheet",
        )
        .map((element) => element.getAttribute("href"));
      expect(links, file).toContain("/assets/table-cards.css");
      const inBody = page.elements.filter(
        (element) =>
          element.localName === "style" &&
          element.closest("head") === null &&
          element.textContent.includes("table-cols"),
      );
      expect(inBody, file).toEqual([]);
    }
  });
});

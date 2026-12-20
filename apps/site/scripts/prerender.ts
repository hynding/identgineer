import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { HydrateResults, SerializeDocumentOptions } from "@stencil/core/internal";
import { backendMetaTags, siteBackendFrom, type SiteBackend } from "../src/account/backend.ts";
import type { ContentPage } from "../src/content/content-page.ts";
import { STATIC_PAGES } from "../src/content/pages/index.ts";
import { tableCardsCss } from "../src/content/table-cards.ts";
import { NO_LABELS, type NavigationLabels } from "../src/content/navigation.ts";
import { checkReference } from "../src/reference/component-pages.ts";
import { BUNDLES } from "@identgineer/components/bundles";
import { buttonLookOfComponent } from "@identgineer/components/button-look";
import { readDocsFile } from "../src/reference/docs-file.ts";
import { builtReference } from "../src/reference/generated-routes.ts";
import {
  SANDBOX_FRAME_PAGE,
  pageFile,
  prerenderedPages,
  type PrerenderedPage,
} from "../src/routes.ts";
import { SAMPLE_PICTURES, type Catalogue } from "../src/sandbox/catalogue.ts";
import { RESET_MARK_SCRIPT } from "../src/account/reset-mark.ts";
import { COMPARE_MARK_SCRIPT } from "../src/sandbox/compare-mark.ts";
import { frameCatalogue, sandboxCatalogue } from "../src/sandbox/catalogue-build.ts";
import { brandDemoStylesheetSource } from "./brand-demo-stylesheet.ts";
import { checkShipped, withoutComments } from "./strip-css-comments.ts";
import { resolveSiteContent } from "./cms-content.ts";
import {
  policyPlace,
  renderDocument,
  renderFrameDocument,
  withPolicy,
  type CheckedScript,
  type CheckedStylesheet,
  type DocumentAssets,
} from "./document.ts";
import {
  HEAD_SCRIPT,
  headScript,
  headScriptAttributes,
  type HeadScriptOptions,
} from "./head-script.ts";
import { pageMetadata } from "./metadata.ts";
import {
  HEADERS_FILE,
  contentSecurityPolicy,
  headersFile,
  inlineStyles,
  checkedWithoutStyleAttributes,
  metaPolicy,
  responseHeaders,
  drawsVisitorsLogo,
  previewFramePolicy,
} from "./security-headers.ts";
import { nameBuildByContent } from "./content-names.ts";
import { removeEmptyChunks } from "./empty-chunks.ts";
import { importMapText, integrityOfBytes } from "./subresource-integrity.ts";
import { HTACCESS_FILE, htaccess } from "./htaccess.ts";
import { SECURITY_TXT_FILE, securityTxt } from "./security-txt.ts";
import { prepareServerDocument } from "./server-document.ts";
import { CONTENT_TYPES } from "./static-server.ts";
import { siteUrlFrom } from "./site-url.ts";
import { robotsTxt, sitemapXml } from "./sitemap.ts";

interface HydrateModule {
  renderToString(html: string, options: SerializeDocumentOptions): Promise<HydrateResults>;
}

const SITE = fileURLToPath(new URL("..", import.meta.url));
const HYDRATE = join(SITE, "hydrate", "index.mjs");

/**
 * The folder the pages are written to: `www`, or the one named after `--out`, which holds a copy of
 * `www` (the browser suite prerenders a build with a backend so, from the same client build).
 */
function outputFolder(args: readonly string[]): string {
  const index = args.indexOf("--out");
  const named = index === -1 ? undefined : args[index + 1];
  return resolve(SITE, named ?? "www");
}

const WWW = outputFolder(process.argv.slice(2));

const MODULE_FILE = "site.esm.js";
const BUILD = "build";
const MODULE_SCRIPT = `/build/${MODULE_FILE}`;
const ICON = "/assets/favicon.svg";
/** Where every page of this build holds its policy until it is known. */
const POLICY_PLACE = policyPlace();
const TOKENS = "/assets/tokens.css";
/** The sandbox page's own stylesheet, which no other page loads. */
const SANDBOX_STYLESHEET = "/assets/sandbox.css";
/**
 * The token inspector's stylesheet, which no page links: the inspector fetches it as it is opened,
 * so that the sandbox's page does not carry rules for a panel that is closed.
 */
const INSPECTOR_STYLESHEET = "/assets/sandbox-inspect.css";
/** The identity demo's stylesheet, which no other page loads. */
const DEMO_STYLESHEET = "/assets/demo.css";
/**
 * The tracking demo's stylesheet, which no other page loads: the identity demo's rules followed by
 * its own, in one file, so that the page costs the response headers of four files and not five.
 */
const TRACKING_DEMO_STYLESHEET = "/assets/tracking-demo.css";
/**
 * The brand demo's stylesheet, which no other page loads: the demo pages' shared rules, its own, and
 * the example kit's theme as the brand package emits it, in one file, for the same reason.
 */
const BRAND_DEMO_STYLESHEET = "/assets/brand-demo.css";
/** The account's pages' stylesheet, which no other page loads: the forms only they draw. */
const ACCOUNT_STYLESHEET = "/assets/account.css";
/** The preview frame's stylesheets: the tokens and its own, nothing of the site's pages. */
const FRAME_STYLESHEETS = [TOKENS, "/assets/sandbox-frame.css"];

/** The integrity of the bytes of a file as written in `www`, by its path from the root. */
function integrityOfPath(path: string): string {
  return integrityOfBytes(readFileSync(join(WWW, path.slice(1))));
}

/**
 * The pages' import map: the integrity of every file of the client build, any of which the entry
 * may import, and of the token inspector's stylesheet, which no element of a page names.
 */
function pagesImportMap(): string {
  const paths = [
    ...readdirSync(join(WWW, BUILD)).map((file) => `/${BUILD}/${file}`),
    INSPECTOR_STYLESHEET,
  ];
  return importMapText(new Map(paths.map((path) => [path, integrityOfPath(path)])));
}

function checkedStylesheets(paths: readonly string[]): CheckedStylesheet[] {
  return paths.map((href) => ({ href, integrity: integrityOfPath(href) }));
}

function checkedScript(src: string): CheckedScript {
  return { src, integrity: integrityOfPath(src) };
}

/**
 * The files a page loads, each with the integrity of its bytes; the head script is that of a build
 * that tracks itself or not, and the account's pages, the sandbox's page and each demo's add their
 * own stylesheet.
 */
function documentAssets(
  options: HeadScriptOptions,
  page: PrerenderedPage,
  importMap: string,
): DocumentAssets {
  return {
    importMap,
    bootstrap: headScriptAttributes(options),
    stylesheets: checkedStylesheets([
      TOKENS,
      "/assets/site.css",
      "/assets/table-cards.css",
      ...(page.component === "site-account-page" ? [ACCOUNT_STYLESHEET] : []),
      ...(page.component === "site-sandbox-page" ? [SANDBOX_STYLESHEET] : []),
      ...(page.component === "site-identity-demo-page" ? [DEMO_STYLESHEET] : []),
      ...(page.component === "site-tracking-demo-page" ? [TRACKING_DEMO_STYLESHEET] : []),
      ...(page.component === "site-brand-demo-page" ? [BRAND_DEMO_STYLESHEET] : []),
    ]),
    ...(page.component === "site-sandbox-page" ? { inlineScript: COMPARE_MARK_SCRIPT } : {}),
    ...(page.view === "reset" ? { inlineScript: RESET_MARK_SCRIPT } : {}),
    moduleScript: checkedScript(MODULE_SCRIPT),
    icon: ICON,
    policyPlace: POLICY_PLACE,
  };
}

/** A build tracks itself, and asks for consent, when it has a backend with a tracking key. */
function headScriptOptions(backend: SiteBackend | undefined): HeadScriptOptions {
  return { tracked: backend?.trackingKey !== undefined };
}

interface PageInput {
  readonly page: PrerenderedPage;
  readonly content: ContentPage | undefined;
  readonly labels: NavigationLabels;
  readonly siteUrl: URL;
  readonly backend: SiteBackend | undefined;
  readonly catalogue: Catalogue;
  readonly importMap: string;
}

/** The document a page is rendered from: the preview frame's own, or every other page's. */
function pageDocument({
  page,
  content,
  labels,
  siteUrl,
  backend,
  catalogue,
  importMap,
}: PageInput): {
  readonly html: string;
  readonly canonicalUrl: string | undefined;
} {
  if (page.component === "site-sandbox-frame") {
    return {
      html: renderFrameDocument({
        title: page.title,
        description: page.description,
        attributes: { catalogue: JSON.stringify(frameCatalogue(catalogue)) },
        assets: {
          importMap,
          stylesheets: checkedStylesheets(FRAME_STYLESHEETS),
          moduleScript: checkedScript(MODULE_SCRIPT),
          icon: ICON,
          policyPlace: POLICY_PLACE,
        },
      }),
      canonicalUrl: undefined,
    };
  }
  const metadata = pageMetadata(page, siteUrl, content?.seo);
  const attributes: Record<string, string> = {};
  if (content !== undefined) attributes.page = JSON.stringify(content);
  // Only labels the CMS gave: with none, the page is the same byte for byte as without a CMS.
  if (labels !== NO_LABELS) attributes.navigation = JSON.stringify(labels);
  if (page.view !== undefined) attributes.view = page.view;
  if (page.component === "site-sandbox-page") attributes.catalogue = JSON.stringify(catalogue);
  const html = renderDocument({
    metadata,
    component: page.component,
    attributes,
    meta: backendMetaTags(backend),
    assets: documentAssets(headScriptOptions(backend), page, importMap),
  });
  return { html, canonicalUrl: metadata.canonicalUrl };
}

async function render(hydrate: HydrateModule, input: PageInput): Promise<string> {
  const { page, siteUrl } = input;
  const { html: document, canonicalUrl } = pageDocument(input);
  const results = await hydrate.renderToString(document, {
    url: new URL(page.path ?? page.file, siteUrl).href,
    // Without it, Stencil takes the canonical link out of the document.
    ...(canonicalUrl === undefined ? {} : { canonicalUrl }),
    // Shadow roots are written as declarative shadow DOM, so a page is drawn and styled before,
    // and without, any script. Their styles are the only inline content, allowed by hash.
    serializeShadowRoot: "declarative-shadow-dom",
    // A fixed id keeps two builds of the same source byte for byte the same.
    buildId: "site",
    prettyHtml: false,
    removeAttributeQuotes: false,
    beforeHydrate: prepareServerDocument,
  });
  const errors = results.diagnostics.filter((diagnostic) => diagnostic.level === "error");
  if (errors.length > 0 || results.html === null) {
    const messages = errors.map((error) => error.messageText).join("\n");
    throw new Error(`Prerendering ${page.file} failed:\n${messages}`);
  }
  return results.html;
}

/**
 * What Stencil's www output writes that no page loads: its dev server's settings, the loader for
 * browsers without modules, and an empty entry for the app's own index, which has no exports.
 */
const UNUSED_OUTPUT = ["host.config.json", "build/site.js", "build/index.esm.js"];

/**
 * The sandbox page's stylesheet: idg-button's small ghost look for its native Try buttons, made from
 * the component's own rules by the components package, then the page's own rules, without the
 * comments that are for its editors. One file, since each response carries the site's headers,
 * which are larger than the look.
 */
function sandboxStylesheet(): string {
  const look = buttonLookOfComponent({ sizes: ["sm"], variants: ["ghost"] });
  const source = `${look}\n${readFileSync(join(SITE, "src/styles/sandbox.css"), "utf8")}`;
  return strippedStylesheet(source);
}

/** A stylesheet without its comments, checked against its source before it is served. */
function strippedStylesheet(source: string): string {
  const shipped = withoutComments(source);
  checkShipped(source, shipped);
  return shipped;
}

function write(file: string, content: string): void {
  const path = join(WWW, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** The stylesheets and the head script the prerender writes, which the pages load. */
function writeAssets(backend: SiteBackend | undefined): void {
  // The rules that draw a table as cards are written from the widths the content code names, so a
  // page carries them in its head, as a stylesheet, whichever of its blocks is a table.
  write("assets/table-cards.css", tableCardsCss());
  // Every page loads the site's stylesheet: its comments, for the source, were most of its bytes.
  for (const sheet of ["site.css", "sandbox-frame.css"]) {
    const source = readFileSync(join(SITE, "src/styles", sheet), "utf8");
    write(`assets/${sheet}`, strippedStylesheet(source));
  }
  write(
    ACCOUNT_STYLESHEET.slice(1),
    strippedStylesheet(readFileSync(join(SITE, "src/styles/account.css"), "utf8")),
  );
  write(SANDBOX_STYLESHEET.slice(1), sandboxStylesheet());
  write(
    INSPECTOR_STYLESHEET.slice(1),
    strippedStylesheet(readFileSync(join(SITE, "src/styles/sandbox-inspect.css"), "utf8")),
  );
  const demoRules = readFileSync(join(SITE, "src/styles/demo.css"), "utf8");
  write(DEMO_STYLESHEET.slice(1), strippedStylesheet(demoRules));
  write(
    TRACKING_DEMO_STYLESHEET.slice(1),
    strippedStylesheet(
      `${demoRules}\n${readFileSync(join(SITE, "src/styles/tracking-demo.css"), "utf8")}`,
    ),
  );
  write(
    BRAND_DEMO_STYLESHEET.slice(1),
    strippedStylesheet(
      brandDemoStylesheetSource(
        demoRules,
        readFileSync(join(SITE, "src/styles/brand-demo.css"), "utf8"),
      ),
    ),
  );
  write(HEAD_SCRIPT, headScript(headScriptOptions(backend)));
}

/**
 * Renders every page with the hydrate build of the Stencil app, from the CMS's content when one is
 * set and the repository's otherwise, writes each to its file in `www`, with the sitemap and
 * robots.txt, and writes the policy that allows exactly the inline styles those pages hold.
 */
async function prerender(): Promise<void> {
  const siteUrl = siteUrlFrom(process.env);
  const { backend, warnings: backendWarnings } = siteBackendFrom(process.env);
  for (const warning of backendWarnings) console.warn(warning);
  const hydrate = (await import(pathToFileURL(HYDRATE).href)) as HydrateModule;
  for (const file of UNUSED_OUTPUT) rmSync(join(WWW, file), { force: true });
  // Stencil's chunk for the global scripts the site does not have, a function doing nothing.
  removeEmptyChunks(join(WWW, BUILD), MODULE_FILE);
  // Each chunk is kept for a year, so it is named by the bytes it is served with.
  nameBuildByContent(join(WWW, BUILD), MODULE_FILE);
  // Every file a page loads is written before the pages, which give the integrity of its bytes.
  writeAssets(backend);
  const importMap = pagesImportMap();
  const styles: string[] = [];
  const {
    pages: contents,
    labels,
    warnings,
  } = await resolveSiteContent({
    url: process.env.IDG_CMS_URL,
    staticPages: STATIC_PAGES,
  });
  for (const warning of warnings) console.warn(warning);
  // The components' pages are made from the library's own documentation and are checked before
  // anything is written; a CMS record cannot replace them.
  const reference = builtReference();
  checkReference(reference);
  const catalogue = sandboxCatalogue(readDocsFile(), BUNDLES);
  const generated = reference.components.map(({ route }) => route);
  const generatedContents = new Map(
    [reference.index, ...reference.components.map(({ page }) => page)].map((page) => [
      page.slug,
      page,
    ]),
  );
  const noIndex = new Set<string>();
  const logoFiles: string[] = [];
  const frameStyles: string[] = [];
  const rendered = new Map<string, string>();
  const pages = prerenderedPages(generated);
  for (const page of pages) {
    const content =
      page.content === undefined
        ? undefined
        : (generatedContents.get(page.content) ?? contents.get(page.content));
    if (page.content !== undefined && content === undefined) {
      throw new Error(`${page.file} has no content page "${page.content}"`);
    }
    if (content?.seo.noIndex === true && page.path !== undefined) noIndex.add(page.path);
    const html = checkedWithoutStyleAttributes(
      page.file,
      await render(hydrate, {
        page,
        content,
        labels,
        siteUrl,
        backend,
        catalogue,
        importMap,
      }),
    );
    // The preview frame has a policy of its own, which names its own styles alone.
    (page.component === "site-sandbox-frame" ? frameStyles : styles).push(...inlineStyles(html));
    // A page that takes a visitor's logo draws it as a `data:` image: the brand demo, whose editor
    // is drawn on request, and any page whose markup holds the editor. The preview frame has its own.
    if (
      page.component === "site-brand-demo-page" ||
      (page.component !== "site-sandbox-frame" && drawsVisitorsLogo(html))
    ) {
      logoFiles.push(page.file);
    }
    rendered.set(page.file, html);
  }
  write("sitemap.xml", sitemapXml(siteUrl, noIndex, generated));
  write("robots.txt", robotsTxt(siteUrl));
  write(SECURITY_TXT_FILE, securityTxt(siteUrl));
  const policy = contentSecurityPolicy(styles, backend?.origin, { inlineScripts: [importMap] });
  const privateFiles = pages.flatMap((page) => (page.view === undefined ? [] : [page.file]));
  const secretAddressFiles = pages.flatMap((page) =>
    page.view === "reset" || page.view === "email" ? [page.file] : [],
  );
  const resetFiles = pages.flatMap((page) => (page.view === "reset" ? [page.file] : []));
  const sandbox = {
    page: pageFile("/sandbox/"),
    pagePolicy: contentSecurityPolicy(styles, backend?.origin, {
      frames: true,
      inlineScripts: [importMap, COMPARE_MARK_SCRIPT],
    }),
    frame: SANDBOX_FRAME_PAGE.file,
    framePolicy: previewFramePolicy(frameStyles, [importMap]),
    // The frame loads the client build, any of whose chunks a preview may need, and its stylesheets.
    frameAssets: [
      ...readdirSync(join(WWW, BUILD))
        .sort()
        .map((file) => `build/${file}`),
      ...FRAME_STYLESHEETS.map((path) => path.slice(1)),
    ],
    samplePictures: SAMPLE_PICTURES.map((path) => path.slice(1)),
  };
  // Every chunk but the entry is named by its final bytes (above), so a name is only ever served
  // with one content, and may be kept for good.
  const immutableFiles = readdirSync(join(WWW, BUILD))
    .filter((file) => file !== MODULE_FILE)
    .sort()
    .map((file) => `build/${file}`);
  const logoPages = {
    files: logoFiles,
    policy: contentSecurityPolicy(styles, backend?.origin, {
      dataImages: true,
      inlineScripts: [importMap],
    }),
  };
  const markedPages = {
    files: resetFiles,
    policy: contentSecurityPolicy(styles, backend?.origin, {
      inlineScripts: [importMap, RESET_MARK_SCRIPT],
    }),
  };
  const headers = headersFile(
    policy,
    privateFiles,
    secretAddressFiles,
    sandbox,
    logoPages,
    immutableFiles,
    markedPages,
  );
  write(HEADERS_FILE, `${JSON.stringify(headers, null, 2)}\n`);
  // Each page states the policy it is served with, so a host that drops the headers serves it too.
  for (const [file, html] of rendered) {
    const served = responseHeaders(headers, file)["Content-Security-Policy"] ?? policy;
    write(file, withPolicy(html, POLICY_PLACE, metaPolicy(served)));
  }
  // The same headers for Apache, which shared hosting runs, as the local server sends from the file.
  write(HTACCESS_FILE, htaccess({ headers, contentTypes: CONTENT_TYPES, host: siteUrl.hostname }));
  console.log(`Prerendered ${String(pages.length)} pages for ${siteUrl.href}`);
}

await prerender();

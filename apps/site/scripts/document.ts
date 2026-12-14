import type { PageComponent } from "../src/routes.ts";
import type { PageMetadata } from "./metadata.ts";

/** Same-origin paths of what every page loads. */
export interface DocumentAssets {
  readonly bootstrap: { readonly src: string; readonly integrity: string };
  /** A script of the page's own, written into its head as it is and allowed by its hash. */
  readonly inlineScript?: string;
  readonly stylesheets: readonly string[];
  readonly moduleScript: string;
  readonly icon: string;
}

export interface DocumentInput {
  readonly metadata: PageMetadata;
  readonly component: PageComponent;
  /** The component's attributes: a reading page's content, as JSON. */
  readonly attributes?: Readonly<Record<string, string>>;
  /** Meta tags of the build's own, read by the page's script: the backend it is given. */
  readonly meta?: readonly { readonly name: string; readonly content: string }[];
  readonly assets: DocumentAssets;
}

const ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ESCAPES[character] ?? character);
}

/** An inline script's text, which is written as it is, so its hash is that of its source. */
function inlineScriptText(script: string): string {
  if (/<\/|<!--/.test(script)) throw new Error("An inline script may not hold </ or <!--");
  return script;
}

function meta(attribute: "name" | "property", key: string, content: string): string {
  return `<meta ${attribute}="${escape(key)}" content="${escape(content)}">`;
}

/**
 * The document a page is rendered from, before Stencil draws its component into the body. The
 * variation bootstrap runs first and blocks, and the stylesheets are plain links, which also block,
 * so a visitor's stored or shared choice is on the root before anything is painted.
 */
export function renderDocument({
  metadata,
  component,
  attributes = {},
  meta: buildMeta = [],
  assets,
}: DocumentInput): string {
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    // Before anything the page loads, so no request leaves with the address in its referrer.
    metadata.referrer === undefined ? "" : meta("name", "referrer", metadata.referrer),
    `<script src="${escape(assets.bootstrap.src)}" integrity="${escape(assets.bootstrap.integrity)}"></script>`,
    assets.inlineScript === undefined
      ? ""
      : `<script>${inlineScriptText(assets.inlineScript)}</script>`,
    `<title>${escape(metadata.title)}</title>`,
    meta("name", "description", metadata.description),
    ...buildMeta.map(({ name, content }) => meta("name", name, content)),
    metadata.robots === undefined ? "" : meta("name", "robots", metadata.robots),
    metadata.canonicalUrl === undefined
      ? ""
      : `<link rel="canonical" href="${escape(metadata.canonicalUrl)}">`,
    ...metadata.openGraph.map(([property, content]) => meta("property", property, content)),
    `<meta name="theme-color" content="${escape(metadata.themeColors.light)}" media="(prefers-color-scheme: light)">`,
    `<meta name="theme-color" content="${escape(metadata.themeColors.dark)}" media="(prefers-color-scheme: dark)">`,
    `<link rel="icon" href="${escape(assets.icon)}" type="image/svg+xml">`,
    ...assets.stylesheets.map((href) => `<link rel="stylesheet" href="${escape(href)}">`),
    `<script type="module" src="${escape(assets.moduleScript)}"></script>`,
  ].filter((line) => line !== "");
  return [
    "<!doctype html>",
    '<html lang="en">',
    `<head>${head.join("")}</head>`,
    `<body><${component}${Object.entries(attributes)
      .map(([name, value]) => ` ${name}="${escape(value)}"`)
      .join("")}></${component}></body>`,
    "</html>",
  ].join("\n");
}

export interface FrameDocumentInput {
  readonly title: string;
  readonly description: string;
  /** The frame component's attributes: the catalogue, as JSON. */
  readonly attributes: Readonly<Record<string, string>>;
  readonly assets: Omit<DocumentAssets, "bootstrap">;
}

/**
 * The document of the sandbox's preview frame. It runs in an opaque origin, so everything it loads
 * from the site is a cross-origin request: the stylesheets say `crossorigin`, which makes them CORS
 * requests the site's response allows (a plain link would be refused by its
 * `Cross-Origin-Resource-Policy`), and module scripts are CORS requests already. It has no head
 * script: the frame cannot read the visitor's stored choice, and is given the variation by the page.
 */
export function renderFrameDocument({
  title,
  description,
  attributes,
  assets,
}: FrameDocumentInput): string {
  const head = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escape(title)}</title>`,
    meta("name", "description", description),
    meta("name", "robots", "noindex"),
    `<link rel="icon" href="${escape(assets.icon)}" type="image/svg+xml">`,
    ...assets.stylesheets.map(
      (href) => `<link rel="stylesheet" href="${escape(href)}" crossorigin="anonymous">`,
    ),
    `<script type="module" src="${escape(assets.moduleScript)}"></script>`,
  ];
  return [
    "<!doctype html>",
    '<html lang="en">',
    `<head>${head.join("")}</head>`,
    `<body><site-sandbox-frame${Object.entries(attributes)
      .map(([name, value]) => ` ${name}="${escape(value)}"`)
      .join("")}></site-sandbox-frame></body>`,
    "</html>",
  ].join("\n");
}

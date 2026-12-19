import { randomBytes } from "node:crypto";
import type { PageComponent } from "../src/routes.ts";
import { HERO_END_ID } from "../src/components/site-home/hero-end.ts";
import { HEADER_END_ID } from "../src/shell/first-paint.ts";
import type { PageMetadata } from "./metadata.ts";

/** A script of the site's own, by its path, and the integrity its bytes are checked against. */
export interface CheckedScript {
  readonly src: string;
  readonly integrity: string;
}

/** A stylesheet of the site's own, by its path, and the integrity its bytes are checked against. */
export interface CheckedStylesheet {
  readonly href: string;
  readonly integrity: string;
}

/** Same-origin paths of what every page loads, each with its integrity. */
export interface DocumentAssets {
  /**
   * The text of the page's import map, which gives the integrity of each module the page imports
   * as it runs (`scripts/subresource-integrity.ts`): written as it is and allowed by its hash.
   */
  readonly importMap: string;
  readonly bootstrap: CheckedScript;
  /** A script of the page's own, written into its head as it is and allowed by its hash. */
  readonly inlineScript?: string;
  readonly stylesheets: readonly CheckedStylesheet[];
  readonly moduleScript: CheckedScript;
  readonly icon: string;
  /** What the document holds where its policy goes until the policy is known (`policyPlace`). */
  readonly policyPlace: string;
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

/**
 * The import map, before any script: a browser takes no import map after a module has started to
 * load, and every module, the entry's imports included, is checked by the integrity it gives.
 */
function importMap(text: string): string {
  return `<script type="importmap">${inlineScriptText(text)}</script>`;
}

function moduleScript({ src, integrity }: CheckedScript): string {
  return `<script type="module" src="${escape(src)}" integrity="${escape(integrity)}"></script>`;
}

/**
 * What the documents of one build hold in place of their policy until every page is rendered: the
 * policy names the hash of every page's inline styles, which are only known then (`withPolicy`).
 * It is made anew for each build, from random bytes, so no page's content can hold it: a code
 * sample that shows a policy's place shows another build's, or some other text.
 */
export function policyPlace(): string {
  return `policy-${randomBytes(16).toString("hex")}`;
}

/**
 * The policy a page states, right after its charset and before anything it loads, since a policy in
 * a meta element governs only what follows it.
 */
function policyMeta(place: string): string {
  return `<meta http-equiv="Content-Security-Policy" content="${escape(place)}">`;
}

/** A rendered document with its policy stated at `place`, which it must hold exactly once. */
export function withPolicy(document: string, place: string, policy: string): string {
  if (/["&<>]/.test(policy)) throw new Error('A policy may not hold " & < or >');
  const parts = document.split(`content="${place}"`);
  if (parts.length !== 2) {
    throw new Error("A document must hold the place for its policy exactly once");
  }
  return parts.join(`content="${policy}"`);
}

/** The ids of the elements a page's first paint waits for, by the page's component. */
function firstPaintWaitsFor(component: string): readonly string[] {
  return component === "site-home" ? [HEADER_END_ID, HERO_END_ID] : [HEADER_END_ID];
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
    policyMeta(assets.policyPlace),
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    // Before anything the page loads, so no request leaves with the address in its referrer.
    metadata.referrer === undefined ? "" : meta("name", "referrer", metadata.referrer),
    importMap(assets.importMap),
    // A request by CORS, as the integrity policy asks of every script (security-headers.ts).
    `<script src="${escape(assets.bootstrap.src)}" integrity="${escape(assets.bootstrap.integrity)}" crossorigin="anonymous"></script>`,
    assets.inlineScript === undefined
      ? ""
      : `<script>${inlineScriptText(assets.inlineScript)}</script>`,
    // The first paint waits until the shell's header is whole, so it does not grow under the
    // visitor as its items arrive (and on the home page until its hero's actions are); the rest of
    // the page is painted as it comes.
    ...firstPaintWaitsFor(component).map(
      (id) => `<link rel="expect" href="#${id}" blocking="render">`,
    ),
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
    ...assets.stylesheets.map(
      ({ href, integrity }) =>
        `<link rel="stylesheet" href="${escape(href)}" integrity="${escape(integrity)}">`,
    ),
    moduleScript(assets.moduleScript),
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
    policyMeta(assets.policyPlace),
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    importMap(assets.importMap),
    `<title>${escape(title)}</title>`,
    meta("name", "description", description),
    meta("name", "robots", "noindex"),
    `<link rel="icon" href="${escape(assets.icon)}" type="image/svg+xml">`,
    ...assets.stylesheets.map(
      ({ href, integrity }) =>
        `<link rel="stylesheet" href="${escape(href)}" integrity="${escape(integrity)}" crossorigin="anonymous">`,
    ),
    moduleScript(assets.moduleScript),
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

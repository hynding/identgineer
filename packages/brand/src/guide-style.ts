import { COLOR_ROLES } from "./brand-theme-document.ts";
import { RADIUS_NAMES } from "./corner-radii.ts";

// The guide file's own rules. They are the same for every kit: nothing in them comes from a kit or
// a label. A brand's colours, fonts, gradient and radii reach the page only as the custom
// properties of the theme's stylesheet, which the package's own emitter writes before these rules,
// and which these rules read with `var()` inside an element that names the theme and a scheme.
// The guide's own text and lines are in colours of its own, so they read the same whatever the
// brand, on screen in the visitor's scheme and in print on white.

export interface GuideChrome {
  readonly page: string;
  readonly ink: string;
  readonly muted: string;
  readonly line: string;
}

/** The guide's own colours: page, text, quiet text and lines, for each way it is shown. */
export const GUIDE_CHROME: Readonly<Record<"light" | "dark" | "print", GuideChrome>> = {
  light: { page: "#ffffff", ink: "#1b1b1f", muted: "#52525b", line: "#767680" },
  dark: { page: "#141416", ink: "#f4f4f5", muted: "#b4b4bc", line: "#8a8a94" },
  print: { page: "#ffffff", ink: "#000000", muted: "#3f3f46", line: "#71717a" },
};

const ROLE = /^[a-z]+(?:-[a-z]+)*$/;

function checkedNames(names: readonly string[]): readonly string[] {
  for (const name of names) {
    if (!ROLE.test(name)) throw new Error(`not a role name: ${JSON.stringify(name)}`);
  }
  return names;
}

function chrome(values: GuideChrome): string {
  return [
    `--guide-page: ${values.page};`,
    `--guide-ink: ${values.ink};`,
    `--guide-muted: ${values.muted};`,
    `--guide-line: ${values.line};`,
  ].join(" ");
}

// A chip shows a role's colour in the scheme of the panel it is in.
const CHIPS = checkedNames(COLOR_ROLES).map(
  (role) => `.chip-${role} { background: var(--idg-color-${role}); }`,
);

const CORNERS = checkedNames(RADIUS_NAMES).map(
  (name) => `.corner-${name} { border-radius: var(--idg-brand-radius-${name}); }`,
);

/** The guide's own stylesheet, written after the theme's. */
export const GUIDE_STYLE = [
  "",
  `:root { color-scheme: light dark; ${chrome(GUIDE_CHROME.light)} }`,
  `@media (prefers-color-scheme: dark) { :root { ${chrome(GUIDE_CHROME.dark)} } }`,
  "*, *::before, *::after { box-sizing: border-box; }",
  "html { background: var(--guide-page); color: var(--guide-ink); font-family: system-ui, sans-serif; line-height: 1.5; -webkit-text-size-adjust: 100%; text-size-adjust: 100%; }",
  "body { max-inline-size: 52rem; margin: 0 auto; padding: 2rem 1rem 3rem; overflow-wrap: anywhere; }",
  "h1, h2, h3 { line-height: 1.2; }",
  "h1 { margin: 0 0 0.25rem; font-size: 2.25rem; }",
  "h2 { margin: 2.5rem 0 1rem; padding-block-start: 1rem; border-block-start: 1px solid var(--guide-line); font-size: 1.5rem; }",
  "h3 { margin: 1.5rem 0 0.5rem; font-size: 1.125rem; }",
  "p, ul { margin: 0 0 0.75rem; }",
  "ul { padding-inline-start: 1.25rem; }",
  "code { font-family: ui-monospace, monospace; }",
  ".tagline { font-size: 1.25rem; color: var(--guide-muted); }",
  ".about, .note { color: var(--guide-muted); }",
  ".panels { display: flex; flex-wrap: wrap; gap: 1rem; margin: 0 0 1rem; }",
  // A grid, so an exhibit that wraps to a row of its own keeps the width of the others.
  ".exhibits { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(12rem, 100%), 1fr)); gap: 1rem; margin: 0 0 1rem; }",
  ".panel, .exhibit { flex: 1 1 18rem; min-inline-size: 0; margin: 0; padding: 1rem; border: 1px solid var(--guide-line); border-radius: 0.5rem; background: var(--idg-color-bg); color: var(--idg-color-text); }",
  ".panel .note, .exhibit figcaption, .scheme-name, .face-title { color: var(--idg-color-text-muted); }",
  ".clear-space { display: inline-block; max-inline-size: 100%; padding: 2rem; border: 1px dashed var(--idg-color-border-strong); }",
  ".logo-image, .mark-image { display: block; block-size: 4rem; inline-size: auto; max-inline-size: 100%; object-fit: contain; }",
  ".wordmark { display: block; font-family: var(--idg-font-family-display); font-weight: var(--idg-font-display-weight); letter-spacing: var(--idg-font-display-letter-spacing); font-size: 2rem; line-height: 2rem; padding-block: 1rem; }",
  "figcaption { margin-block-start: 0.5rem; }",
  ".source { padding: 0; list-style: none; }",
  "table { inline-size: 100%; border-collapse: collapse; table-layout: fixed; }",
  "caption { padding-block-end: 0.5rem; font-weight: 700; text-align: start; }",
  "th, td { padding-block: 0.375rem; padding-inline: 0 0.5rem; border-block-start: 1px solid var(--idg-color-border-strong); text-align: start; vertical-align: top; }",
  ".col-role { inline-size: 32%; }",
  ".col-value { inline-size: 28%; }",
  ".group th { padding-block-start: 1rem; }",
  "td ul { margin: 0; padding: 0; list-style: none; }",
  ".verdict { font-weight: 700; }",
  ".chip { display: inline-block; inline-size: 1.25rem; block-size: 1.25rem; margin-inline-end: 0.375rem; vertical-align: middle; border: 1px solid var(--idg-color-border-strong); border-radius: 0.25rem; }",
  ...CHIPS,
  ".gradient-bar { block-size: 3rem; margin-block: 0.5rem; border-radius: 0.5rem; background: var(--idg-gradient-brand); }",
  ".stops { margin: 0; }",
  ".face + .face { margin-block-start: 1.5rem; }",
  ".sample-heading { font-family: var(--idg-font-family-display); font-weight: var(--idg-font-display-weight); letter-spacing: var(--idg-font-display-letter-spacing); line-height: var(--idg-font-display-line-height); font-size: 1.75rem; }",
  ".sample-body { font-family: var(--idg-font-family-body); letter-spacing: var(--idg-font-body-letter-spacing); line-height: var(--idg-font-body-line-height); }",
  ".corners { display: flex; flex-wrap: wrap; gap: 1rem; margin: 0; padding: 0; list-style: none; }",
  ".corner-shape { inline-size: 4rem; block-size: 2.5rem; margin-block-end: 0.25rem; border: 2px solid var(--idg-color-accent-border); background: var(--idg-color-accent-subtle); }",
  ...CORNERS,
  ".rules { display: flex; flex-wrap: wrap; gap: 0 2rem; }",
  ".rules > div { flex: 1 1 16rem; min-inline-size: 0; }",
  // In a narrow window, a third of a panel is too little for a role or a value: the cells of a
  // colour table stack, each row under its role, and the column heads they no longer sit under are
  // hidden from the eye but kept for assistive technology, which still reads each cell's header.
  // The window is measured in rem, so larger text in the browser narrows it too.
  "@media (max-width: 30rem) { body { padding-inline: 0.75rem; } h1 { font-size: 1.5rem; } h2 { font-size: 1.125rem; } h3 { font-size: 1rem; } .panel, .exhibit { padding: 0.75rem; } #colours thead { position: absolute; inline-size: 1px; block-size: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; } #colours th, #colours td { display: block; inline-size: auto; padding-inline-end: 0; } #colours td { padding-block-start: 0; border-block-start: 0; } }",
  ".panel, .exhibit, .chip, .gradient-bar, .corner-shape { print-color-adjust: exact; -webkit-print-color-adjust: exact; }",
  // In forced colours a swatch, the gradient and a corner shape would lose the colour they show:
  // they keep it, outlined in the system's text colour, as the brand components do.
  "@media (forced-colors: active) { .chip, .gradient-bar, .corner-shape { forced-color-adjust: none; border-color: CanvasText; } .gradient-bar { border: 1px solid CanvasText; } }",
  "@page { margin: 16mm 14mm; }",
  `@media print { :root { color-scheme: light; ${chrome(GUIDE_CHROME.print)} } body { max-inline-size: none; padding: 0; } #colours .panel { flex-basis: 100%; } h2, h3, caption, thead, .group { break-after: avoid; } .exhibit, tr, li { break-inside: avoid; } }`,
  "",
].join("\n");

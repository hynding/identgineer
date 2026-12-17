import type { Scheme } from "@identgineer/tokens";
import { RADIUS_NAMES } from "./corner-radii.ts";
import { contrastBetween } from "./contrast.ts";
import { cssOf, regenerate } from "./emit-brand-theme.ts";
import { fontPairingFor, type FontPairing } from "./font-pairings.ts";
import type { BrandTheme } from "./generate-brand-theme.ts";
import type { BrandAdjustment, BrandNote } from "./generate-palette.ts";
import { BRAND_GUIDE_FILE_LABELS, type BrandGuideFileLabels } from "./guide-file-labels.ts";
import { BRAND_GUIDELINES_LABELS, type BrandGuidelinesLabels } from "./guide-labels.ts";
import {
  element,
  logoImg,
  serialiseDocument,
  styleSheet,
  text,
  type HtmlElement,
  type HtmlNode,
} from "./guide-html.ts";
import {
  BRAND_SWATCHES_LABELS,
  contrastText,
  SWATCH_GROUPS,
  SWATCH_PAIRS,
  type BrandSwatchesLabels,
  type SwatchGroupId,
} from "./guide-swatches.ts";
import { GUIDE_STYLE } from "./guide-style.ts";
import { logoImage } from "./logo-image.ts";
import { sha256Base64 } from "./sha256.ts";
import { formatHexColor, parseHexColor } from "./srgb.ts";
import { textDirectionOf } from "./text-direction.ts";

export { GUIDE_CHROME, GUIDE_STYLE } from "./guide-style.ts";

/** What the guide file is written in: its language, and any of its words in place of the defaults. */
export interface BrandGuideOptions {
  /** The document's language, a BCP 47 tag; numbers are written as it writes them. `en` by default. */
  readonly lang?: string;
  /** The words the guide shares with `idg-brand-guidelines`. */
  readonly labels?: Partial<BrandGuidelinesLabels>;
  /** The words of the colour tables, shared with `idg-brand-swatches`. */
  readonly swatchLabels?: Partial<BrandSwatchesLabels>;
  /** The words only the file has. */
  readonly fileLabels?: Partial<BrandGuideFileLabels>;
}

const SCHEMES: readonly Scheme[] = ["light", "dark"];
// A word of the guide is a heading or a sentence. The bound is far above any, and keeps a page that
// passes words through from writing a file of hundreds of megabytes on its main thread.
const MAX_WORD_LENGTH = 10_000;
const PLACEHOLDER = /\{(\w+)\}/g;
// Beyond these, two decimals say nothing true (the same rule as the components' formatter).
const SMALLEST_PLAIN = 0.01;

type Format = (value: number) => string;

/**
 * The defaults, with each string of `overrides` of a default's name in its place: an own property,
 * read once, of at most `MAX_WORD_LENGTH` characters. `kind` names the option in a refusal.
 */
function merged<T extends object>(defaults: T, overrides: unknown, kind: string): T {
  if (typeof overrides !== "object" || overrides === null) return defaults;
  const result = { ...defaults } as Record<string, unknown>;
  for (const key of Object.keys(defaults)) {
    const value: unknown = Object.hasOwn(overrides, key)
      ? (overrides as Record<string, unknown>)[key]
      : undefined;
    if (typeof value !== "string") continue;
    if (value.length > MAX_WORD_LENGTH) {
      throw new RangeError(`the guide's ${kind}.${key} is longer than 10,000 characters`);
    }
    result[key] = value;
  }
  return result as T;
}

/** Each `{name}` of the template with its value; any other placeholder stays as it is. */
function fill(template: string, values: Readonly<Record<string, string>>): string {
  return template.replace(PLACEHOLDER, (placeholder, name: string) =>
    Object.hasOwn(values, name) ? (values[name] ?? placeholder) : placeholder,
  );
}

/** The language tag in its canonical form, which holds only letters, digits and hyphens. */
function languageOf(lang: unknown): string {
  if (lang === undefined) return "en";
  if (typeof lang !== "string")
    throw new RangeError("the guide's lang option is not a language tag");
  try {
    return Intl.getCanonicalLocales(lang)[0] ?? "en";
  } catch {
    throw new RangeError("the guide's lang option is not a language tag");
  }
}

function formatterFor(lang: string): Format {
  const plain = new Intl.NumberFormat(lang, { maximumFractionDigits: 2 });
  const scientific = new Intl.NumberFormat(lang, {
    notation: "scientific",
    maximumFractionDigits: 2,
  });
  return (value) =>
    value !== 0 && Math.abs(value) < SMALLEST_PLAIN
      ? scientific.format(value)
      : plain.format(value);
}

interface Words {
  readonly guide: BrandGuidelinesLabels;
  readonly swatch: BrandSwatchesLabels;
  readonly file: BrandGuideFileLabels;
  readonly format: Format;
}

function section(id: string, title: string, ...children: HtmlNode[]): HtmlElement {
  return element(
    "section",
    [
      ["id", id],
      ["aria-labelledby", `title-${id}`],
    ],
    element("h2", [["id", `title-${id}`]], text(title)),
    ...children,
  );
}

/**
 * A value that is the same in every language (a colour, a list of font families), kept left to
 * right inside a right-to-left guide.
 */
function code(value: string): HtmlElement {
  return element("code", [["dir", "ltr"]], text(value));
}

function note(value: string): HtmlElement {
  return element("p", [["class", "note"]], text(value));
}

/** A panel in the theme's colours of one scheme, whatever the scheme of the page around it. */
function themed(
  tag: "div" | "figure",
  className: string,
  id: string,
  scheme: Scheme,
  ...children: HtmlNode[]
): HtmlElement {
  return element(
    tag,
    [
      ["class", className],
      ["data-theme", id],
      ["data-scheme", scheme],
    ],
    ...children,
  );
}

function schemeName(scheme: Scheme, words: Words): string {
  return scheme === "light" ? words.guide.light : words.guide.dark;
}

function header(theme: BrandTheme, words: Words): HtmlElement {
  const { name, tagline } = theme.kit;
  return element(
    "header",
    [],
    element("h1", [["class", "name"]], text(name)),
    ...(tagline === undefined ? [] : [element("p", [["class", "tagline"]], text(tagline))]),
    element("p", [["class", "about"]], text(words.file.about)),
  );
}

function logoSection(theme: BrandTheme, words: Words): HtmlElement {
  const { id, name } = theme.kit;
  const assets = [
    { kind: "logo", label: words.guide.logo, svg: theme.kit.logo },
    { kind: "mark", label: words.guide.mark, svg: theme.kit.mark },
  ] as const;
  const exhibits = assets.flatMap(({ kind, label, svg }) => {
    const image = svg === undefined ? undefined : logoImage(svg);
    if (image === undefined && kind === "mark") return [];
    return SCHEMES.map((scheme) => {
      const drawing =
        image === undefined
          ? element("span", [["class", "wordmark"]], text(name))
          : logoImg(image, name, `${kind}-image`);
      const backing = scheme === "light" ? words.guide.lightBacking : words.guide.darkBacking;
      return themed(
        "figure",
        "exhibit",
        id,
        scheme,
        element("div", [["class", "clear-space"]], drawing),
        element("figcaption", [], text(fill(words.guide.logoOn, { asset: label, backing }))),
      );
    });
  });
  const missing = [
    ...(logoImage(theme.kit.logo) === undefined ? [note(words.guide.noLogo)] : []),
    ...(logoImage(theme.kit.mark) === undefined ? [note(words.file.noMarkFile)] : []),
  ];
  return section(
    "logo",
    words.guide.logoHeading,
    element("div", [["class", "exhibits"]], ...exhibits),
    note(words.file.clearSpace),
    ...missing,
  );
}

function roleColour(theme: BrandTheme, scheme: Scheme, role: string): string {
  const token = theme.document[scheme].color[role];
  if (typeof token !== "object") throw new Error(`the theme has no ${scheme} ${role}`);
  return token.$value;
}

function rgbOf(hex: string): readonly [number, number, number] {
  const rgb = parseHexColor(hex);
  if (rgb === undefined) throw new Error("the theme holds a colour that is not one");
  return rgb;
}

const GROUP_NAMES: Readonly<Record<SwatchGroupId, keyof BrandSwatchesLabels>> = {
  page: "groupPage",
  text: "groupText",
  accent: "groupAccent",
  status: "groupStatus",
};

function pairsCell(theme: BrandTheme, scheme: Scheme, role: string, words: Words): HtmlElement {
  const pairs = SWATCH_PAIRS.filter((pair) => pair.foreground === role);
  if (pairs.length === 0) return element("td", [], text(words.file.noPair));
  const foreground = rgbOf(roleColour(theme, scheme, role));
  const items = pairs.map((pair) => {
    const ratio = contrastBetween(foreground, rgbOf(roleColour(theme, scheme, pair.background)));
    const verdict = ratio >= pair.minimum ? words.swatch.passes : words.swatch.fails;
    return element(
      "li",
      [],
      text(
        `${fill(words.swatch.pair, {
          ratio: contrastText(ratio, words.format),
          background: pair.background,
        })} `,
      ),
      element(
        "span",
        [["class", "verdict"]],
        text(fill(verdict, { minimum: words.format(pair.minimum) })),
      ),
    );
  });
  return element("td", [], element("ul", [], ...items));
}

function colourTable(theme: BrandTheme, scheme: Scheme, words: Words): HtmlElement {
  const groups = SWATCH_GROUPS.map((group) =>
    element(
      "tbody",
      [],
      element(
        "tr",
        [["class", "group"]],
        element(
          "th",
          [
            ["scope", "rowgroup"],
            ["colspan", "3"],
          ],
          text(words.swatch[GROUP_NAMES[group.id]]),
        ),
      ),
      ...group.roles.map((role) =>
        element(
          "tr",
          [],
          element("th", [["scope", "row"]], text(role)),
          element(
            "td",
            [],
            element("span", [
              ["class", `chip chip-${role}`],
              ["aria-hidden", "true"],
            ]),
            code(roleColour(theme, scheme, role)),
          ),
          pairsCell(theme, scheme, role, words),
        ),
      ),
    ),
  );
  const column = (className: string, label: string) =>
    element(
      "th",
      [
        ["scope", "col"],
        ["class", className],
      ],
      text(label),
    );
  return themed(
    "div",
    "panel",
    theme.id,
    scheme,
    element(
      "table",
      [],
      element(
        "caption",
        [],
        text(fill(words.file.coloursCaption, { scheme: schemeName(scheme, words) })),
      ),
      element(
        "thead",
        [],
        element(
          "tr",
          [],
          column("col-role", words.file.roleColumn),
          column("col-value", words.file.valueColumn),
          column("col-contrast", words.file.contrastColumn),
        ),
      ),
      ...groups,
    ),
  );
}

function coloursSection(theme: BrandTheme, words: Words): HtmlElement {
  const { colors } = theme.kit;
  const sources = [
    { label: words.guide.primary, rgb: colors.primary },
    { label: words.guide.secondary, rgb: colors.secondary },
    { label: words.guide.neutralTint, rgb: colors.neutralTint },
  ].flatMap(({ label, rgb }) =>
    rgb === undefined ? [] : [element("li", [], text(`${label} `), code(formatHexColor(rgb)))],
  );
  return section(
    "colours",
    words.guide.coloursHeading,
    element("h3", [], text(words.guide.madeFrom)),
    element("ul", [["class", "source"]], ...sources),
    element(
      "div",
      [["class", "panels"]],
      ...SCHEMES.map((scheme) => colourTable(theme, scheme, words)),
    ),
  );
}

function gradientSection(theme: BrandTheme, words: Words): HtmlElement {
  const panels = SCHEMES.map((scheme) => {
    const stops = theme.document[scheme].gradient.brand.$value.map((stop) =>
      element(
        "li",
        [],
        text(
          fill(words.guide.gradientStop, {
            colour: stop.color,
            percent: words.format(Number((stop.position * 100).toFixed(2))),
          }),
        ),
      ),
    );
    return themed(
      "div",
      "panel",
      theme.id,
      scheme,
      element("p", [["class", "scheme-name"]], text(schemeName(scheme, words))),
      element("div", [
        ["class", "gradient-bar"],
        ["aria-hidden", "true"],
      ]),
      element("ul", [["class", "stops"]], ...stops),
    );
  });
  return section(
    "gradient",
    words.guide.gradientHeading,
    element("div", [["class", "panels"]], ...panels),
  );
}

function face(kind: "heading" | "body", pairing: FontPairing, words: Words): HtmlElement {
  const heading = kind === "heading";
  const families = heading ? pairing.display : pairing.body;
  const metrics = [
    ...(heading ? [fill(words.guide.weight, { weight: words.format(pairing.displayWeight) })] : []),
    fill(words.guide.lineHeight, {
      lineHeight: words.format(heading ? pairing.displayLineHeight : pairing.bodyLineHeight),
    }),
    fill(words.guide.letterSpacing, {
      letterSpacing: heading ? pairing.displayLetterSpacing : pairing.bodyLetterSpacing,
    }),
  ];
  return element(
    "div",
    [["class", "face"]],
    element(
      "p",
      [["class", "face-title"]],
      text(heading ? words.guide.headingFace : words.guide.bodyFace),
    ),
    element(
      "p",
      [["class", `sample sample-${kind}`]],
      text(heading ? words.guide.headingSample : words.guide.bodySample),
    ),
    element("p", [["class", "families"]], code(families.join(", "))),
    element(
      "ul",
      [["class", "metrics"]],
      ...metrics.map((metric) => element("li", [], text(metric))),
    ),
  );
}

function typographySection(theme: BrandTheme, words: Words): HtmlElement {
  const pairing = fontPairingFor(theme.kit.typography);
  return section(
    "typography",
    words.guide.typographyHeading,
    element("p", [["class", "pairing"]], text(`${words.guide.pairing}: ${pairing.label}`)),
    themed(
      "div",
      "panel specimen",
      theme.id,
      "light",
      face("heading", pairing, words),
      face("body", pairing, words),
    ),
    note(words.guide.fontNote),
  );
}

function cornersSection(theme: BrandTheme, words: Words): HtmlElement {
  const style = {
    sharp: words.guide.cornersSharp,
    soft: words.guide.cornersSoft,
    round: words.guide.cornersRound,
  }[theme.kit.corners];
  const names = {
    sm: words.guide.radiusSm,
    md: words.guide.radiusMd,
    lg: words.guide.radiusLg,
    pill: words.guide.radiusPill,
  };
  const corners = RADIUS_NAMES.map((name) =>
    element(
      "li",
      [],
      element("div", [
        ["class", `corner-shape corner-${name}`],
        ["aria-hidden", "true"],
      ]),
      element(
        "span",
        [],
        text(fill(words.guide.radius, { name: names[name], value: theme.radius[name] })),
      ),
    ),
  );
  return section(
    "corners",
    words.guide.cornersHeading,
    element("p", [], text(style)),
    themed("div", "panel", theme.id, "light", element("ul", [["class", "corners"]], ...corners)),
  );
}

function toneSection(theme: BrandTheme, words: Words): HtmlElement {
  const tone = {
    calm: words.guide.toneCalm,
    balanced: words.guide.toneBalanced,
    vivid: words.guide.toneVivid,
  }[theme.kit.tone];
  return section("tone", words.guide.toneHeading, element("p", [], text(tone)));
}

function rulesSection(words: Words): HtmlElement {
  const list = (items: readonly string[]) =>
    element("ul", [], ...items.map((item) => element("li", [], text(item))));
  return section(
    "rules",
    words.file.rulesHeading,
    element(
      "div",
      [["class", "rules"]],
      element(
        "div",
        [],
        element("h3", [], text(words.file.doHeading)),
        list([words.file.doUseAsSupplied, words.file.doKeepClearSpace, words.file.doUsePairs]),
      ),
      element(
        "div",
        [],
        element("h3", [], text(words.file.doNotHeading)),
        list([words.file.doNotRedraw, words.file.doNotCrowd, words.file.doNotFailingPairs]),
      ),
    ),
  );
}

function withoutPrefix(token: string): string {
  return token.startsWith("color.") ? token.slice("color.".length) : token;
}

function noteText(entry: BrandNote, words: Words): string {
  const scheme = entry.scheme === "light" ? words.guide.sentenceLight : words.guide.sentenceDark;
  return entry.kind === "status-near-accent"
    ? fill(words.guide.noteStatusNearAccent, {
        scheme,
        role: withoutPrefix(entry.token),
        distance: words.format(entry.distance),
      })
    : fill(words.guide.noteAccentBlends, {
        scheme,
        ratio: contrastText(entry.contrast, words.format),
        against: withoutPrefix(entry.against),
      });
}

function adjustmentText(entry: BrandAdjustment, words: Words): string {
  const origin = {
    primary: words.guide.originPrimary,
    secondary: words.guide.originSecondary,
    generated: words.guide.originGenerated,
  }[entry.origin];
  return fill(words.guide.adjustment, {
    scheme: entry.scheme === "light" ? words.guide.sentenceLight : words.guide.sentenceDark,
    role: withoutPrefix(entry.token),
    origin,
    requested: entry.requested,
    used: entry.used,
    minimum: words.format(entry.minimum),
    against: withoutPrefix(entry.against),
    before: contrastText(entry.contrastBefore, words.format),
    after: contrastText(entry.contrastAfter, words.format),
  });
}

function notesSection(theme: BrandTheme, words: Words): HtmlElement {
  const list = (items: readonly string[]) =>
    element("ul", [], ...items.map((item) => element("li", [], text(item))));
  const notes = theme.notes.map((entry) => noteText(entry, words));
  const adjustments = theme.adjustments.map((entry) => adjustmentText(entry, words));
  return section(
    "notes",
    words.guide.notesHeading,
    ...(notes.length + adjustments.length === 0
      ? [element("p", [], text(words.guide.nothingMoved))]
      : []),
    ...(notes.length === 0
      ? []
      : [element("h3", [], text(words.guide.notesSubheading)), list(notes)]),
    ...(adjustments.length === 0
      ? []
      : [element("h3", [], text(words.guide.adjustmentsSubheading)), list(adjustments)]),
  );
}

/**
 * The brand guide of a theme as one self-contained HTML document, to keep, print or send: the
 * brand's name and tagline, its logo and mark on a light and a dark backing with their clear space,
 * every colour role of both schemes with its value and contrast pairs, the gradient, the type
 * pairing with samples, the corners, the tone, the do and do not rules, and what the generator moved
 * or flagged, in the words `idg-brand-guidelines` uses.
 *
 * The theme is generated again from its kit, as the emitters do, and refused if it was altered, so
 * nothing set on it afterwards is written. The document runs no script and loads nothing: its
 * policy (`default-src 'none'`) allows its one style element by hash and images only as `data:`, and
 * it names no other file. Every text and attribute value is escaped as it is written. The brand's
 * colours, fonts, gradient and radii are only the custom properties of the theme's own stylesheet,
 * as `emitBrandThemeCss` writes it; a logo or mark is the sanitiser's output, drawn through `<img>`
 * from its data address, never inlined. The same theme and options always give the same text.
 */
export function emitBrandGuide(theme: BrandTheme, options: BrandGuideOptions = {}): string {
  const trusted = regenerate(theme);
  // Typed, but set from JavaScript, which checks nothing: read as untrusted data.
  const source: unknown = options;
  const read = (key: keyof BrandGuideOptions): unknown =>
    typeof source === "object" && source !== null && Object.hasOwn(source, key)
      ? (source as Record<string, unknown>)[key]
      : undefined;
  const lang = languageOf(read("lang"));
  const words: Words = {
    guide: merged(BRAND_GUIDELINES_LABELS, read("labels"), "labels"),
    swatch: merged(BRAND_SWATCHES_LABELS, read("swatchLabels"), "swatchLabels"),
    file: merged(BRAND_GUIDE_FILE_LABELS, read("fileLabels"), "fileLabels"),
    format: formatterFor(lang),
  };
  const css = `${cssOf(trusted)}${GUIDE_STYLE}`;
  const policy = [
    "default-src 'none'",
    `style-src 'sha256-${sha256Base64(css)}'`,
    "img-src data:",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
  const head = element(
    "head",
    [],
    element("meta", [["charset", "utf-8"]]),
    element("meta", [
      ["http-equiv", "Content-Security-Policy"],
      ["content", policy],
    ]),
    element("meta", [
      ["name", "referrer"],
      ["content", "no-referrer"],
    ]),
    element("meta", [
      ["name", "viewport"],
      ["content", "width=device-width, initial-scale=1"],
    ]),
    element("meta", [
      ["name", "color-scheme"],
      ["content", "light dark"],
    ]),
    element("title", [], text(fill(words.file.title, { name: trusted.kit.name }))),
    element("style", [], styleSheet(css)),
  );
  const body = element(
    "body",
    [],
    header(trusted, words),
    element(
      "main",
      [],
      logoSection(trusted, words),
      coloursSection(trusted, words),
      gradientSection(trusted, words),
      typographySection(trusted, words),
      cornersSection(trusted, words),
      toneSection(trusted, words),
      rulesSection(words),
      notesSection(trusted, words),
    ),
  );
  return serialiseDocument(
    element(
      "html",
      [
        ["lang", lang],
        ["dir", textDirectionOf(lang)],
      ],
      head,
      body,
    ),
  );
}

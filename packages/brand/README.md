# @identgineer/brand

Brand identity: a brand kit (name, colours, a font pairing, corners and tone) turned into a
complete colour theme for your own project. A generated theme is one more value of `data-theme`,
next to the eight built-in themes of [`@identgineer/tokens`](https://github.com/hynding/identgineer/blob/main/packages/tokens/README.md), and is held to
the same checks they are.

Pure TypeScript: no DOM and no dependency besides `@identgineer/tokens`. Only the
[brand kit store](#storing-a-brand-kit) uses the network: through the `fetch` it is given, and for
its two public reads through `publicFetch`, the global `fetch` unless another is given, always
with `credentials: "omit"`. It runs in Node and in browsers. A kit can also carry a logo and a mark, as SVG that has been through the
[logo sanitiser](#logos).

## Use

```ts
import {
  emitBrandThemeCss,
  emitBrandThemeTokens,
  generateBrandTheme,
  parseBrandKit,
} from "@identgineer/brand";

const result = parseBrandKit(JSON.parse(body)); // untrusted input: a form, a request, a file
if (!result.ok) return respond(422, result.errors); // [{ path: "colors.primary", code, message }]

const theme = generateBrandTheme(result.kit);
const css = emitBrandThemeCss(theme); // write it to themes/acme.css, after the tokens stylesheet
const tokens = emitBrandThemeTokens(theme); // the same theme as a DTCG theme source
theme.adjustments; // every colour the generator had to move, for the brand guide
```

Serve the CSS after the tokens stylesheet and set the id like any theme:

```html
<link rel="stylesheet" href="/tokens/index.css" />
<link rel="stylesheet" href="/themes/acme.css" />
<html data-theme="acme" data-scheme="dark">
  …
</html>
```

The variations runtime only accepts theme ids it knows. Register the generated id before applying
it (see [Generated themes](https://github.com/hynding/identgineer/blob/main/packages/variations/README.md#generated-themes)):

```ts
import { applyVariations, isVariationId, registerThemeIds } from "@identgineer/variations";

registerThemeIds([theme.id]);
if (isVariationId("theme", theme.id)) applyVariations({ theme: theme.id });
```

## The brand kit

`parseBrandKit(input: unknown)` returns `{ ok: true, kit }` or `{ ok: false, errors }`, each error
naming its field (`path`), a `code` and a message that never repeats the refused value. It never
throws, also not on a throwing getter or a revoked proxy. Only a plain object (or one without a
prototype) is a kit; a Map, a Date or a class instance is refused at the root. At most 50 errors are
listed, followed by one `too-many-errors` entry. Lengths are counted in code points.

| Field                | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                 | The `data-theme` value, by the tokens package's added theme id rule: 2 to 32 lower-case letters and digits in words joined by single hyphens, starting with a letter; not a built-in id of any axis, a CSS-wide keyword, `default`, `none`, `auto`, `system`, `light`, `dark`, `brand`, `theme`, `custom`, `constructor` or `prototype` (`RESERVED_BRAND_IDS`, which is `RESERVED_THEME_IDS`)                                                                                                                               |
| `name`               | 1 to 60 characters: letters, marks (at most four non-spacing or enclosing marks in a row, joiners between them included) and digits of any script, single inner spaces (never two in a row), `. , ' ’ & ! ? -`, the Hebrew geresh and gershayim (`׳ ״`) after a letter or mark, the middle dots `·` and `・` between two letters, never repeated, and a zero-width non-joiner or joiner between two letters or marks (as Persian and Sinhala need); other format characters, bidirectional controls among them, are refused |
| `tagline` (optional) | The same, up to 120 characters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `colors.primary`     | `#rgb` or `#rrggbb`, either case                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `colors.secondary`   | Optional, the same                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `colors.neutralTint` | Optional, the same: its hue tints backgrounds, text and borders                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `typography`         | One of `TYPOGRAPHY_IDS`: `system`, `geometric`, `humanist`, `grotesque`, `classic-serif`, `book`, `technical`                                                                                                                                                                                                                                                                                                                                                                                                               |
| `corners`            | `sharp`, `soft` or `round`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `tone`               | `calm`, `balanced` or `vivid`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `logo` (optional)    | An SVG exactly as `sanitiseSvgLogo` returned it (see [Logos](#logos)): one the sanitiser refuses is `invalid-logo`, with its reason and line; one it would still change (an editor's file, or a hostile one) is `unsanitised-logo`                                                                                                                                                                                                                                                                                          |
| `mark` (optional)    | The same, for the compact symbol (a favicon, an avatar)                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

Unknown keys are refused at every level, `__proto__`, `constructor` and `prototype` included.
Colours are kept as numbers (`kit.colors.primary` is `[79, 70, 229]`); no colour string survives
parsing. Only hex is accepted: `rgb()`, `hsl()`, `oklch()` and named colours are refused, which
keeps the parser small and the surface narrow.

Each font pairing (`FONT_PAIRINGS`) is a display, body and mono stack built only from fonts that
ship with common operating systems and ending in a generic family, so nothing is fetched. A kit
names a pairing; it can never give a font-family string of its own.

## How a theme is generated

`generateBrandTheme(kit)` works in OKLCH, a perceptual space, with conversions to and from sRGB
implemented here (Björn Ottosson's OKLab, tested against reference values). For each scheme it
sets the neutrals at fixed lightness levels, tinted with the hue of the neutral tint or the
primary at a chroma set by the tone (none for a grey). Every foreground role then starts from a
colour of its own and, if it fails, moves in lightness only, away from its backgrounds, until it
passes: a search over OKLCH lightness at constant hue (a bisection, or a scan for the band that
passes when both ends fail), each candidate gamut-mapped back to sRGB by reducing chroma alone and
judged after rounding to 8 bits, so it passes exactly as tested.

The requirements are the tokens package's `CONTRAST_PAIRS`, read at run time, plus every pairing
the components draw that all eight built-in themes meet, each at its WCAG level:

| Role                        | Also on                                                   | Level |
| --------------------------- | --------------------------------------------------------- | ----- |
| `text`                      | `bg-subtle`, `accent-subtle` (and 7:1 on every surface)   | 4.5:1 |
| `text-muted`                | `bg-subtle`, `surface-raised`, `accent-subtle`            | 4.5:1 |
| `link`                      | `bg-subtle`, `surface`, `surface-raised`, `accent-subtle` | 4.5:1 |
| `on-accent-subtle`          | `bg`, `bg-subtle`, `surface`, `surface-raised`            | 4.5:1 |
| `focus-ring`                | `bg-subtle`, `surface`, `surface-raised`, `accent-subtle` | 3:1   |
| `border-strong`             | `surface`, `surface-raised`                               | 3:1   |
| `danger`, `success`, `info` | `bg`, `bg-subtle`, `surface`, `surface-raised`            | 3:1   |

The status fills in the last row mark state on the page (an error border, a success icon), so
they must stand out from every page background as well as carry their own text. `warning` is left
out of that row because the built-in themes do not give amber 3:1 on a light page either; danger
used as text is likewise only required at 3:1, as in the built-ins.

The primary is always the accent fill, exactly as given: light yellows, amber, white and
near-black keep their colour. The fill carries a text label, so the page does not constrain it,
only its text. That text is white or a near-black tinted with the primary's hue, whichever reads
better; for the 5.6% of colours on which neither reaches 4.5:1 (mid-tones such as `#777777`;
1,123 of 20,000 seeded random kits), it is pure black, and since white or black reaches 4.5:1 on
any colour, the fill never has to move.

The page constrains the two roles that need it, both held to 3:1 on `bg`, `bg-subtle`, `surface`
and `surface-raised`:

- `accent-indicator`, the accent as a mark of state or selection (a checked box, a switch, a
  progress fill, the current page), with `on-accent-indicator` at 4.5:1 on it. It is also held to
  3:1 on `accent-subtle`, the tint behind the current navigation item that its marker sits on; the
  indicator moves for that and the tint stays, so the brand's subtle wash is untouched;
- `accent-border`, the edge of an accent fill where the fill alone cannot be told apart.

Where the accent already reaches 3:1 on all four (and, for the indicator, on `accent-subtle`)
they are the accent's own colours (and
`on-accent-indicator` is `on-accent`), as in the built-in themes. Otherwise each moves from the
accent in lightness only, keeping its hue, and is reported.

The hover state follows the built-in themes: one hover step further from the page (darker in
light, lighter in dark). Where the text on it would fail there, or the accent is already at the
end of its range, it steps towards the page instead. One of the two always moves away from the
text, so the text keeps passing and the hover always differs from the accent. Links and the focus
ring start from the primary (the focus ring from the secondary when there is one) and move only if
they must. Status colours start from fixed hues (green, amber, red, blue). Tone scales the chroma
of tints, neutrals and status colours, and how far text and strong borders sit from the page; it
never changes the accent.

The gradient starts at the primary exactly as given. It ends at the secondary or, without one, at
an analogous hue: the primary turned 30° or 40°, either way, at its lightness and mapped into
sRGB. Only turns at least 0.08 from the primary in OKLab count, so the two ends can be told apart.
Of those, a hue outside the olive band (OKLCH hue 95° to 135° below lightness 0.85, where green and
amber would otherwise turn muddy) is preferred, and among the rest the one that keeps the most
chroma wins: green ends at teal, amber at coral, indigo at violet. A grey primary, or one with no
turn far enough from it (a near-black such as `#111827`), turns in lightness instead, towards the
middle by at least 0.12 and until the ends differ by 1.5:1, so even black gets a visible gradient.

Every move is reported in `theme.adjustments`: scheme, token, origin (`primary`, `secondary` or
`generated`), requested and used colour, the background that bound the move, the threshold, and
the contrast before and after.

`theme.notes` lists what passes but a brand guide should know about. There are two kinds.
`status-near-accent`: a status colour whose OKLab distance from the accent is below
`STATUS_NEAR_ACCENT` (0.08), so that a red brand's danger, or a green brand's success, reads like
the accent. The status keeps its fixed hue (moving it would make it a worse status colour); the
note names the scheme, the status token, the accent and the distance, so you can pair the status
with an icon or label, or choose a primary further from it.

`accent-blends-with-page`: the accent is below `ACCENT_BLENDS_WITH_PAGE` (1.5:1) against `bg` in
a scheme, as white is in light, near-black in dark and a pale yellow such as `#facc15` in light.
The fill is kept, and the components give a primary button a 2px edge in the theme's
`accent-edge`, but the button then reads as primary by its edge alone; the note gives the scheme
and the contrast, so the brand guide can say so or pick a primary for that scheme's buttons.

The theme comes back as `theme.document`, a DTCG theme source in exactly the shape of the
built-in ones (`common` typography, `light` and `dark` colour and gradient, label and
description), so the tokens package parses, verifies and emits it unchanged.

## Guarantees

Tested on every run:

- **Total.** Every kit `parseBrandKit` accepts gives a theme: white, black, greys, fully saturated
  colours, identical and near-identical primary and secondary all do.
- **Passing.** Every generated theme defines every theme-owned role in both schemes and nothing
  else (`findThemeProblems`), passes the whole contrast suite in both schemes
  (`findContrastFailures`) and meets every pairing in the table above, checked with the tokens
  package's own functions over 2,700 seeded random colour sets and twenty edge sets, for every
  tone and corner style. That includes `accent-indicator` and `accent-border` at 3:1 on `bg`,
  `bg-subtle`, `surface` and `surface-raised` in each scheme, and the indicator on `accent-subtle`
  too, both equal to the accent wherever the accent itself reaches that, and a hover that differs from the accent.
- **The brand's own fill.** The accent is the primary unchanged, in both schemes, for every kit.
- **Recognisable.** The primary is used unchanged unless a move is reported; a moved brand colour
  keeps its hue within 3° while it still has colour (OKLCH chroma of at least 0.04; about 2.4° at
  most over 20,000 random sets, up to 5° for near-greys whose hue barely shows); a moved colour stops
  within 12% of the threshold that bound it.
- **Deterministic in one engine.** The same kit gives byte-identical output in the same JavaScript
  engine, and golden files hold two sample kits. The colour maths uses `Math.cbrt` and `**`, which
  the language does not require to be correctly rounded, so another engine could in principle
  round a colour on the other side of an 8-bit step. The output is still valid there (every
  colour is checked after rounding), but it is not promised to be byte-identical across engines.
  Generate once, on the server, and serve the result.

## Emission

`emitBrandThemeCss(theme)` writes the theme through the tokens package's own theme emitter, so it
is scoped exactly like a built-in theme file: `[data-theme="<id>"]` for light, `[data-scheme="dark"]`
for forced dark, and the `prefers-color-scheme: dark` rule for a page without `data-scheme`. It
never answers to a bare `:root`; only the default theme does. Like the built-in theme files, each scheme also
carries the derived `accent-edge` (see the [tokens README](https://github.com/hynding/identgineer/blob/main/packages/tokens/README.md#accent-fills-and-indicators)):
the accent border where the accent does not stand out on the page, `transparent` where it does.

The corners are a preference, not an override. A separate rule in the `idg.brand` cascade layer
sets `--idg-brand-radius-sm|md|lg|pill` on the element carrying `data-theme`. Radii belong to the
design language: a design that declares `followsBrandCorners: true` (flat, elevated, glass,
outline, soft) resolves each `--idg-shape-radius-*` as `var(--idg-brand-radius-*, <its own value>)`,
so it takes the brand's corners; a design whose identity is its corners declares `false`
(brutalist, editorial, pixel) and keeps its own whatever the brand says. See
[Brand corners](https://github.com/hynding/identgineer/blob/main/packages/tokens/README.md#brand-corners). As with any theme, put `data-design` on the
same element as `data-theme` or on a descendant of it. The preference inherits like any custom property: a built-in theme
nested inside a brand-themed ancestor does not set it, so designs that follow brand corners still
take the brand's corners there.

`emitBrandThemeTokens(theme)` writes `theme.document` as formatted JSON, with `<`, `>`, `&`, U+2028
and U+2029 escaped so it is safe inside an HTML `<script>` element. In the JSON the corners and the
kit's choices are under `$extensions.identgineer.brand`, which the tokens pipeline ignores.

## The brand guide file

`emitBrandGuide(theme, options?)` writes the whole guide to a theme as one HTML5 document, for a
person to keep, print or send: the brand's name and tagline, the logo and the mark on a light and a
dark ground inside their clear space, every colour role in the light and the dark scheme as a table
of its value and the pairs it is checked against with their contrast, the gradient, the type pairing
with samples, the corners, the tone, what to do and not do, and the notes and colour moves of the
generator. `options` takes `lang` (a language tag, written in its canonical form), and `labels`,
`swatchLabels` and `fileLabels` for the words, as `idg-brand-guidelines` and `idg-brand-swatches`
take them; only a string in an option's own property is read, each once, so an inherited or
prototype key (`constructor`, `__proto__`) is never a label and fills no placeholder. A label longer
than 10,000 characters is refused with a `RangeError` that names it (`labels.title`, for one), so a
huge word cannot make a huge file; the notes and colour moves come from the generator, which
regenerates them from the kit, so they are bounded by the kit's own limits. The output is
deterministic: the same theme and options give the same bytes, which golden files hold.
`emitBrandGuide` is exported from the package root as well as from `@identgineer/brand/guide`.

What the file guarantees, and the tests that hold it:

- **No script, and nothing loaded.** The document has no script and no handler attribute, and its
  policy, `default-src 'none'; style-src 'sha256-…'; img-src data:; base-uri 'none'; form-action 'none'`,
  in a `<meta http-equiv="Content-Security-Policy">` with `<meta name="referrer" content="no-referrer">`,
  allows nothing else: the one stylesheet is allowed by its own hash, and images only as data URLs.
  It refers to nothing outside it (the SVG namespace inside a logo's data URL is a name, not an
  address) and has no `<base>`. A browser test opens the file from disk and
  sees no request, no console message, no policy violation and no dialog.
- **Escaped by construction.** The document is built as a tree of elements from an allowlist, each
  with its own allowlist of attributes, and serialised by one function for text and one for attribute
  values, which replace `&`, `<` and `>` (and `"` and `'` in attributes) everywhere and write only
  conforming text: a carriage return, alone or before a line feed, becomes a line feed, and every
  other control but tab and line feed (U+0000 to U+001F, U+007F to U+009F), a noncharacter and a
  lone surrogate become U+FFFD, so a parser reports no input error. No markup is built by joining
  strings.
  A test writes every label as each text of a hostile corpus, parses the file back with an HTML parser
  and finds the same tree as with the default words, with each text where it was put; the browser test
  does the same in Chromium.
- **Colours and fonts as custom properties only.** The style element holds the theme's stylesheet as
  `emitBrandThemeCss` writes it, which refuses an altered theme, followed by the guide's own fixed
  rules, which read the brand's colours, fonts, gradient and radii with `var()` and nothing else. No
  label reaches the stylesheet; of the kit's text only the id does, as the theme's
  `[data-theme="…"]` selector, after passing the id rule and escaped as a CSS string (see
  [Security](#security)).
- **The logo as an image.** The logo and the mark are drawn only through `logoImage`, as an `<img>`
  with the sanitised SVG in a data URL, under the sanitiser's checks and cost limits. A kit with no
  logo shows its name instead, and the guide says so. The hostile SVG corpus is drawn through it.
- **Readable.** One `h1`, headings in order, a `lang`, a `dir` and a title, every colour value as
  text, and tables with a caption, column heads and row heads. The guide's own colours (page, text,
  quiet text, lines) pass AA in light, dark and print, checked with the package's contrast code, and
  axe passes in both schemes. It prints on white on A4 and Letter, a table's caption and head kept
  with its first rows, and at 320 CSS pixels with the text at 200% it cuts nothing off: the colour
  tables stack their cells, their column heads hidden from sight but not from assistive technology.
- **Right to left.** `dir` comes from the language tag by a fixed table (`rtl` for a right-to-left
  script subtag such as `Arab` or `Hebr`, or with no script subtag for a right-to-left language
  such as `ar`, `he`, `fa` or `ur`; `ltr` otherwise), which a test checks against the runtime's
  `Intl.Locale` text info where it has it. The guide's rules use logical properties only, so it
  mirrors, and every hex value and font name is a `<code dir="ltr">`, kept left to right inside
  right-to-left text. A colour role's row header is plain text: its Latin letters and the hyphens
  between them already read left to right. A browser test lays out `ar` and `he` guides.
- **Forced colours.** In Windows high contrast the swatches, the gradient bar and the corner shapes
  keep their own colours (`forced-color-adjust: none`) inside a `CanvasText` border, as a guide to a
  brand's colours must; everything else takes the system colours.

## Security

Colour and font inputs only ever become CSS custom property values, never raw CSS:

- Every emitted value is built from parsed numbers or allowlisted constants: hex colours written
  from numbers, font stacks from `FONT_PAIRINGS`, radii from the corner table, typography values
  from the pairing. No input string reaches the CSS.
- The id passes the slug rule and is then written as an escaped CSS string in the attribute
  selector. The name and tagline never reach the CSS; in the JSON they are escaped as above.
- `generateBrandTheme` and both emitters re-validate the kit, reading a kit built or altered by
  hand once and working only from the frozen copy that reading produced, so a getter cannot pass
  validation and then change, and the emitters regenerate the theme from its kit and refuse one
  whose document or radii were changed after generation.
- The tests feed CSS injection, markup, `url(javascript:…)`, `expression(…)`, `@import`,
  backslash and Unicode escapes, newlines, NULs, bidirectional controls, lone surrogates, very
  long strings and prototype keys to every field and check that parsing refuses them; for valid
  kits, a strict reader of the emitted grammar checks that the CSS holds exactly the expected custom
  properties under the expected selectors and nothing else.

## Logos

A brand's logo and mark are SVG files from the brand's owner: untrusted input that a browser will
draw, and that can carry script, event handlers, links, external loads and denial of service.
`sanitiseSvgLogo` turns an upload into a small, canonical, inert SVG or refuses it:

```ts
import { logoDataUrl, parseBrandKit, sanitiseSvgLogo } from "@identgineer/brand";

const upload = sanitiseSvgLogo(bytes); // a string, or bytes that must be UTF-8
if (!upload.ok) return respond(422, upload.errors); // [{ code: "doctype", message, line, column }]
upload.removed; // what was dropped and why, to show the owner: [{ element, attribute, reason, line, column }]

const result = parseBrandKit({ ...kitFields, logo: upload.svg }); // stored exactly as returned
if (result.ok && result.kit.logo) image.src = logoDataUrl(result.kit.logo);
```

`sanitiseSvgLogo(input, { idPrefix })` never throws, whatever it is handed: bytes are measured
and copied through the language's own typed array getters (`byteLength`, `buffer`, `byteOffset`),
never through anything a subclass or proxy overrides, so a `length` that lies or throws changes
nothing; anything that is not a string or a `Uint8Array`, a proxy or revoked proxy included, is
`wrong-type`; and the options are read once, an `idPrefix` getter that throws or a revoked proxy
being `invalid-option`. It returns `{ ok: true, svg, width, height,
viewBox, drawingCost, overdraw, removed, removedCount }` or `{ ok: false, errors }`, with one located error
whose message never repeats the input. Before it is returned, every output is checked: the
independent checker (below) must find nothing in it, and sanitising it again must give it back
unchanged. One that fails, which only a defect in the sanitiser could give, is refused as
`internal-error` rather than accepted; the check about doubles the time (the costliest file in
the corpora, 164 ms). `svg` is a `SanitisedSvg`, a string branded for the type checker, so a
plain string cannot reach `logoDataUrl` or a kit by accident; `isSanitisedSvgLogo(value)` checks
any value at run time (it is a fixed point of the sanitiser), and `logoDataUrl` and `parseBrandKit`
both do.

A browser bundle that only draws logos imports `@identgineer/brand/logo`, which has `isSanitisedSvgLogo`,
`logoDataUrl` and `logoImage(value)`. `logoImage` checks a logo (one read of the sanitiser, two for a custom id prefix) and gives `{ url, width, height }`:
the data URL and the size the logo draws at, the root's `width` and `height` in pixels (not the view
box). It is what `idg-brand-logo` uses, so a logo change costs one check.

Three more entries are made for a browser bundle. `@identgineer/brand/presets` has the tables the
guide shows (`CORNERS`, `TONES`, `CORNER_RADII`, `RADIUS_NAMES`, `FONT_PAIRINGS`, `TYPOGRAPHY_IDS`).
`@identgineer/brand/emit` has `emitBrandThemeCss` and `emitBrandThemeTokens`: the generator, the
sanitiser and the tokens emitter read no disk, the token sources being JSON the bundler includes, so
a page can emit a theme itself. Tests walk each entry's import graph and fail on any Node built-in.
`@identgineer/brand/edit` has what a page that edits a kit calls: `parseBrandKit`, `generateBrandTheme`,
`sanitiseSvgLogo`, `SVG_LOGO_LIMITS`, `NAME_MAX_LENGTH` and `TAGLINE_MAX_LENGTH`, without the store
or the emitters; `idg-brand-editor` uses it.
`emitBrandTheme(theme)` gives `{ css, tokens, id }` from one regeneration of the theme, so that
nested getters or `toJSON` methods that answer differently each time cannot give a stylesheet of
one theme and tokens of another; it refuses an altered theme as the two emitters do.
`idg-brand-export` uses it.
`@identgineer/brand/guide-model` has the words and the colour roles a brand guide shows
(`BRAND_GUIDELINES_LABELS`, `BRAND_SWATCHES_LABELS`, `BRAND_GUIDE_FILE_LABELS`, `SWATCH_GROUPS`,
`SWATCH_PAIRS`, `contrastText`), which `idg-brand-guidelines` and `idg-brand-swatches` show and the
guide file writes. `@identgineer/brand/guide` has `emitBrandGuide`, described under
[The brand guide file](#the-brand-guide-file); `idg-brand-export` fetches it when it is asked for.

### How it works

Nothing from the input is passed through. A strict reader written for this package (no DOM, no
`DOMParser`, no XML library, so Node and every browser give the same answer) reads the text into a
tree; namespaces are resolved by the rules of Namespaces in XML; every element and attribute is
held to the allowlist and every value to a grammar of its own, which parses it into numbers and
keywords; references between elements are checked; and the SVG is written again from that tree.
The output is always the same for the same input, has the SVG namespace on the root and nowhere
else, attributes in a fixed order, every number it keeps as it was given, ids renamed, no comments, no declaration,
no white space between elements and every character of text escaped. Sanitising it again returns
it unchanged, and it reads back through the same reader without loss.

What is promised of its size is exactly this: the output is never more than `inputBytes` (512 KiB
of UTF-8), the most an input may be, so it can always be sanitised again; one that would be more
is refused (`too-large`). It is not promised to be no larger than its own input: what the
sanitiser adds can make it larger than the document it came from, by a few bytes or by more
(a width, height or view box the root lacked, `fill="none"` for a paint that referred to nothing,
a colour written out as `#rrggbb`, a quote or `>` escaped in text, a clip path rewritten as a
mask, a stretched view box clipped to itself).

### Refuse or drop

The rule: **anything that makes the document ambiguous is refused; anything that is merely not
allowed is dropped and reported.**

Refused, as the whole document (each with its own `code`):

- anything the strict reader does not understand: a `DOCTYPE` with an internal subset (so no
  entity declarations, no billion laughs, no external entities), and any `DOCTYPE` that is not
  exactly `<!DOCTYPE name>` with an optional `SYSTEM "…"` or `PUBLIC "…" "…"` before the root (one
  after the root, a second one, one in lower case, or an identifier holding `<`, `>`, `[` or `]`);
  a processing instruction (an `xml-stylesheet` included) other than a leading XML declaration,
  which must say version 1.0 and, if it names one, encoding UTF-8; an entity other than
  `&lt; &gt; &amp; &quot; &apos;` (with or without a `DOCTYPE`, which is never read); a
  character reference that is malformed, longer than 7 decimal or 6 hex digits, or names a
  character not allowed; a bare `&` or `<`; `]]>` in text; CDATA outside the root; an unclosed,
  mismatched or second root element; an unquoted, valueless or repeated attribute (also the same
  attribute through two prefixes, and `href` with `xlink:href`); attributes not separated by white
  space; a name outside ASCII or with more than one colon; a comment holding `--`, ending in `-` or
  starting with `>` or `->` (which HTML would close at once);
- text that is not UTF-8 (UTF-16 with either byte order mark, invalid UTF-8 bytes) and any
  character that is not allowed, written or as a reference: NUL and the other C0 controls but tab,
  line feed and carriage return, DEL and the C1 controls, an unpaired surrogate, U+FFFE and U+FFFF,
  the bidirectional embedding, override and isolate controls, and a byte order mark anywhere but at
  the very start (one there is removed);
- a namespace declaration XML forbids (rebinding `xml` or `xmlns`, an empty prefix binding), an
  undeclared prefix, and a root that is not `svg` in the SVG namespace;
- duplicate ids, a reference cycle (a `use` of itself or an ancestor, gradients that inherit from
  each other, a clip path or mask that uses itself), and a root with no size (neither a view box
  nor a width and height in absolute units);
- what the sanitiser deliberately does not support, since no rewrite of it is sure to show no
  more than the original (`unsupported-feature`, with a message saying what to change; a brand kit
  passes it on): a clip path that must be written as a mask on a root that has a mask of its own; a
  clip path in object-bounding-box units that must be written as a mask and has a transform or clip
  path of its own; a stretching `preserveAspectRatio="none"` (one the view box fitted into its frame would not show
  to within the half device pixel below, so it must be clipped to its view box) beside a clip path
  or mask on the root; a width or height under one CSS pixel (to within a billionth, so
  `0.264583333333mm` is one pixel), given in any unit or worked out from the view box (no logo has
  a natural size that small; a known limit is
  that a logo with no width or height and a view box under one unit on a side, such as
  `0 0 0.5 0.5`, is refused too, and must be given a size of at least a pixel or a larger view
  box); a width, height or view box the sanitiser must work out (one the root lacks, or a crop)
  that six decimals cannot hold. A root with no width or height is sized from its view box's
  numbers as the view box grammar reads them, so `viewBox="-10-10 100 100"` is 100 by 100. One
  rule decides every view box: the
  output draws its view box fitted into its width and height as written, and what that shows must
  have every edge within half a device pixel (at 4000 device pixels, 2000 CSS pixels twice as
  dense, along the longer side) of what the original showed when drawn at its exact size (the
  width and height as given, converted from their unit exactly, a missing one in the
  view box's proportions): the part a `slice` showed, the whole view box under `none`, or the
  view box fitted into the frame with its alignment. With only one of width and height under
  `none`, Chromium gives the original no proportions of its own and ignores the side given too,
  drawing it at the default natural size of 300 by 150 CSS pixels, but it still shows the whole
  view box, which is all the rule compares; the output is given the other side in the view box's
  proportions. The sanitiser writes the first of these that passes: the view box kept whole (one
  the root lacks, worked out from its width and height, to six decimals, so `width="10mm"` gives
  a view box 37.795276 wide); under
  `none`, the view box clipped to itself; for a `slice`, the part it showed, each edge to six
  decimals. Where none passes, the logo is refused. That covers a crop of a view box a few
  thousandths of a unit across, whose far edges take two roundings; ordinary logos are far from
  it. The position of a `use` moved onto a group (below), given in a unit other than pixels or as
  a percentage, is refused unless six decimals hold it exactly; a cropping `slice` beside any length taken as a percentage of
  the view box in what is drawn (a size, position, radius or stroke width of a shape, a `use`
  position, the region of a mask in user units, written or by default, which is -10% and 120%, and
  a coordinate of a painted gradient in user units, written, inherited through `href` or by
  default: 100% for a linear gradient's end, 50% for a radial one's centre and radius, with the
  focus following the centre), which the crop would change. Each gradient attribute is resolved
  as Chromium 153 resolves it: its own, else the nearest gradient in its `href` chain that has
  it (units from either kind, a coordinate only from the same kind, past any of the other kind
  between), else the default. Percentages of a box (a gradient or mask region in
  object-bounding-box units) are unchanged by a crop, a length of 0% is 0 of anything, and a
  definition nothing draws is left out before the check; all three are kept. A `slice` crops
  nothing when, by that one rule, the view box kept whole and fitted into the frame shows what it
  showed; it is then dropped, as the default it equals, and nothing is refused. On an
  elongated view box a crop of a fraction of a pixel on the short side is a letterbox many times
  larger on the long one (a wordmark of 20 to 1 whose frame is 0.24% shorter, five device pixels
  at each end), so it is cropped, not dropped;
- going over any limit below.

Dropped (and listed in `removed`, with the element, attribute or style property, a reason and a
line and column): an element not on the allowlist, together with everything inside it (children
are never lifted out of a dropped element); an attribute not on the element's list; a value that
fails its grammar; a `use` or a reference whose target is missing or the wrong kind (a missing
paint server becomes `none`, which is what a browser draws, rather than black); character data
outside `title` and `desc`; a `DOCTYPE` with no internal subset, such as the public SVG 1.1 one
older Illustrator versions write (it is read only to find its end: no DTD is fetched and nothing it
would declare is honoured, so `&nbsp;` is refused with or without it); and what is valid but would
make the logo far costlier to draw than its budgets can see, or that browsers ignore (`render-cost`;
see the table below), and a clip path written as a mask (`rewritten`, see clip paths of more than
one shape, below). What is guaranteed of these two, `render-cost` and `rewritten`, is exactly this:
the output never shows anything the original did not. Each one draws the same picture, or less of
it, or the document is refused; the table below says which, removal by removal. No such promise is
made for the other removals: dropping what is not on the allowlist (`unsupported-element`,
`unsupported-attribute`, `styling`, `filter` and the rest) is reported, and can change the picture
either way, showing what the original hid as well as hiding what it showed. A `mix-blend-mode` that
made a shape vanish, a filter that blanked one, a `.st0{display:none}` rule in a `style` element
and a `transform` on the root (which Chromium applies as a CSS transform of the whole image, so
the content is drawn where it was before the move) are each dropped and listed, and the shapes they
hid or moved are drawn plainly where they stand. Filters, blend modes and classes are still
dropped rather than refused, since editors write them into ordinary logos. So is a value that fails
its grammar (`invalid-value`): Chromium takes a gradient coordinate written but invalid (`fx="abc"`)
as its initial value, which stops it being inherited through `href` or following the centre, while
the sanitiser leaves it out, so the value is inherited or follows as though it had never been written.
So a host should show the
owner the sanitised preview, beside the list of removals, before saving it as their logo. The reasons are `active-content`,
`event-handler`, `external-reference` (only on an attribute that takes a reference: a `url(` in
path data is just an `invalid-value`), `styling`, `editor-metadata`, `text`, `filter`,
`foreign-namespace`, `unsupported-element`, `unsupported-attribute`, `invalid-value`, `misplaced`,
`dangling-reference`, `character-data`, `document-type`, `render-cost` and `rewritten`. Script, handlers and
external references can be dropped rather than refused because the output is built only from what
passed, so it is inert whatever the input tried. The first 100 removals are listed and
`removedCount` counts them all.

### The allowlist

Elements, all in the SVG namespace (a prefix bound to it works; an element in any other namespace
is dropped), and the attributes each keeps besides `id`:

| Element                            | Attributes                                                                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `svg` (the root only)              | `viewBox`, `width`, `height`, `preserveAspectRatio`, presentation                                                                            |
| `g`, `defs`                        | `transform`, presentation                                                                                                                    |
| `path`                             | `d`, `transform`, presentation                                                                                                               |
| `rect`                             | `x`, `y`, `width`, `height`, `rx`, `ry`, `transform`, presentation                                                                           |
| `circle`, `ellipse`                | `cx`, `cy`, `r` / `rx`, `ry`, `transform`, presentation                                                                                      |
| `line`, `polyline`, `polygon`      | `x1`, `y1`, `x2`, `y2` / `points`, `transform`, presentation                                                                                 |
| `use`                              | `href` (or `xlink:href`) to `#id` in the same document, `x`, `y`, `width`, `height`, `transform`, presentation                               |
| `linearGradient`, `radialGradient` | `href` to another gradient, `x1`, `y1`, `x2`, `y2` / `cx`, `cy`, `r`, `fx`, `fy`, `fr`, `gradientUnits`, `gradientTransform`, `spreadMethod` |
| `stop` (in a gradient only)        | `offset`, `stop-color`, `stop-opacity`                                                                                                       |
| `clipPath`                         | `clipPathUnits`, `transform`, presentation but `clip-path` and `mask`; holds only shapes and `use`                                           |
| `mask`                             | `x`, `y`, `width`, `height`, `maskUnits`, `maskContentUnits`, `mask-type`, presentation but `clip-path` and `mask`                           |
| `title`, `desc`                    | none; their text is kept and escaped                                                                                                         |

Presentation attributes: `fill`, `fill-opacity`, `fill-rule`, `stroke`, `stroke-width`,
`stroke-opacity`, `stroke-linecap`, `stroke-linejoin`, `stroke-miterlimit`, `stroke-dasharray`,
`stroke-dashoffset`, `paint-order` (`normal`, or `fill`, `stroke` and `markers` each at most once
in any order, as Inkscape writes it; it changes only which is painted first, so it costs what the
same paint costs in the usual order), `opacity`, `color`, `clip-path`, `clip-rule`, `mask`,
`display`, `visibility`, `shape-rendering`; and, on a `mask`, `mask-type` (`luminance` or `alpha`), which a
`style` attribute may also set, as Figma writes it.

Each value has a grammar: numbers and lengths (`px`, `%`, `mm`, `cm`, `in`, `pt`, `pc`);
colours (`#rgb`, `#rrggbb`, `rgb()`, the CSS named colours, `currentColor`, written back as
`#rrggbb` or the keyword); paint (`none`, a colour or `url(#id)` to a gradient); `clip-path` and
`mask` (`none` or `url(#id)` to a clip path or mask); transform lists (`matrix`, `translate`,
`scale`, `rotate`, `skewX`, `skewY`, at most 16); path data (every command, arc flags included);
points, `viewBox` (positive width and height), `preserveAspectRatio` (an alignment such as
`xMidYMid`, then `meet` or nothing), dash arrays (at most 64
lengths, in absolute units only) and the enumerations. The rule throughout is strictness on
the keep side: a value is kept only in a spelling Chromium has been checked to read the same way,
and anything else is dropped and reported (`invalid-value`), never read leniently into a valid
value. A number must be one Chromium's SVG number reader takes: a point must have a digit after it (`100.` and `1.e2` are no numbers to Chromium, so
they are dropped, not read as 100), its exponent may not pass 38 either way (Chromium's SVG
number reader takes no `0e39`, even as zero, though its CSS reader, which reads the root's width
and height, takes it as zero), and in path data only white space comes between a command
and its first number, with at most one comma between two numbers (a comma before the next
command is taken, as Chromium takes it); a dash array likewise takes at most one comma between
lengths, and a transform list white space with at most one comma between functions, none before
the first or after the last. An `rgb()` colour is separated all by commas or all by white space.
The keywords of attributes that are not CSS properties (`gradientUnits`, `spreadMethod`,
`clipPathUnits`, `maskUnits`, `maskContentUnits`) are taken exactly as written, since Chromium
does not trim them, and so is an `href`, which must be `#` and an id with nothing around it
(Chromium does not resolve `" #a"` in an image); CSS properties and `preserveAspectRatio`,
`offset`, `viewBox` and lengths are trimmed, as Chromium trims them. A length that may not be
negative (a width, radius, stroke width or dash length) is dropped when written negative, even
just below zero (`-0.0000004`): Chromium ignores it as an error. A root width or height is kept only as a positive number of pixels or in an absolute unit
(`100`, `100px`, `1e2`, `10mm`), and dropped and reported as a percentage, which an image takes as
no size given, so the logo is sized from its view box. Chromium reads anything else there as a CSS
length, so it is refused rather than dropped: zero or less in any unit, or a number Chromium reads
as zero (`0`, `-1mm`, `0em`, `0e39`, `1e-39`), which Chromium draws at no size, is `missing-size`; a
unit of the viewport (`1vw`), which an image has none of, a unit the sanitiser does not take
(`2em`, which Chromium draws at 32 pixels, or `4Q`), a calculation (`calc(0px)`,
`max(0px,0px)`), a variable or environment value, a keyword (`auto`, `inherit`) or any other
spelling (`10 px`, `5.`) is `unsupported-feature`, and so is one written with more than
`numberLength` characters. Path data outside its grammar is dropped whole, where Chromium would
draw it up to the first error: the output shows less.

Every number the sanitiser keeps is written exactly as it was given, character for character,
with its exponent and its unit as written; only the white space around a whole value is trimmed,
and a tab, line feed or carriage return between numbers is written as a space, which Chromium
reads alike. Chromium reads the numbers of a logo in single precision, by readers of its own (one
for path data and lists, one for lengths), whose results need not be the nearest single-precision
number: a number written in another spelling, however close, can be read as another number, and
where an arc's radii barely fit between its ends, its ends barely meet, a dash is far below a
pixel or a transform magnifies a hair a million times, that shows. Written as given, it is read
the same in the output as in the original, however Chromium rounds it. A number written with more
than `numberLength` (25) characters is dropped with the value that holds it, never rounded: the
longest number JavaScript writes, `-0.0000012345678901234567`, has 25, and no number in the clean
corpus, nor in some 270 further editors' exports the sanitiser was reviewed against, has more than 22. The numbers the
sanitiser works out itself are written to six decimals, refused where six decimals do not hold
what the rules here require: a width or height the root lacks (from its view box) and a view box
it lacks (from its width and height, held to the half device pixel of the view box rule, and
refused as `number-out-of-range` where its six decimals reach a million, as any number that size
is, though the width as written is just under it), the part of the view box a `slice` showed, the region of a
mask a clip path is rewritten as, and the position of a `use` moved onto a group, where given in
another unit or as a percentage (in pixels it is written as given). The sanitiser's own geometry
(the budgets, the overdraw, the view box rule) reads each number as an exact double; the lengths
dashes follow, the boxes paint is bounded by and the dash periods are bounded over every reading
Chromium can make of the numbers (see the drawing cost, below), so dashes far below a pixel count as
many as the stroke is long over their shortest period, and `stroke-dasharray="0.0000004"` is
refused as too costly, whether Chromium draws it dashed or solid. A browser test draws 45 spellings of a number (signs,
points, exponents, leading zeros, hexadecimal, `Infinity`, `NaN`, stray white space and commas) in
each of a length, a plain number, a transform, a view box, path data, points, a dash array and the
root's width, and 18 spellings of a pair in each list, in the original and the output, and holds
the output to drawing what the original drew. Where the sanitiser shows less than Chromium would,
it says so: a number written with more characters than `numberLength` is dropped (and refuses the
logo as the root's width); a dash
array whose numbers run together without a separator (`1.5.5`, `1+2`) is dropped; and so are
points of an odd count, which Chromium draws up to the last whole pair; a root width Chromium
ignores as no length (`50.`, `0x32`, `NaN`) is refused, as above, rather than dropped. A second browser test
holds the keep side to Chromium by generation rather than by list: for every attribute and style
property the allowlist keeps, it writes valid values in a probe where each shows, mutates them at
random (white space of each kind before, after and inside, commas added, doubled and removed,
case, quotes, comments, escapes, exponents, signs, units, trailing junk, nothing at all) and, for
every spelling the sanitiser keeps with nothing reported, requires Chromium to draw the output as
it draws the original, colour for colour, as an image and as a document. In a style it also sets
the declaration among others: marked important or not, beside another of its property (itself
important or not), after comments, and between decoys whose strings, brackets and urls hold a
`;` (each decoy dropped and reported, and nothing else), so the split and the cascade are held to
Chromium's too. It runs six spellings of
each value in CI (`IDG_CONFORMANCE_SPELLINGS` raises it locally). A third generates 3,200 logos of numbers of 8 to
17 significant digits near where the drawing changes (arcs whose radii barely fit, whose ends nearly
meet or whose radii are near zero, chained and relative; ends a hair apart; dashes far below a pixel
beside longer ones; a hair's offset, turn or scale under transforms magnifying it up to a million
times) and requires each one the sanitiser keeps with nothing reported to draw, as an image, exactly
as the original, pixel for pixel. White space inside a value is XML's: space,
tab, line feed and carriage return; a no-break space or a line separator is not white space, and a
value that leans on one is dropped. A reference is only ever to an id in the same document, which
must match `[A-Za-z_][A-Za-z0-9_-]{0,63}` and exist: no URL scheme, no other file, no `data:` URL.

Decisions, with the reason for each:

- **No `script`, `foreignObject`, `image`, `feImage`, `a`, `iframe`, `video`, `audio`, `object`,
  `embed`, `cursor`, animation (`animate`, `set`, `animateTransform`, `animateMotion`,
  `animateColor`, `discard`) or event handler of any casing.** They run code, load other
  resources, navigate or change attributes after the check; SMIL can set `href` or an event
  attribute.
- **No text (`text`, `tspan`, `textPath`).** An image cannot load web fonts, so text in a logo
  draws in whatever font the viewer has; `textPath` adds another reference. Convert text to
  outlines ("Object to Path" in Inkscape, "Create Outlines" in Illustrator) before uploading.
- **No filters.** Filter primitives are a known source of runaway rendering cost (a huge blur, deep
  turbulence) and `feImage` loads other documents; a logo does not need them.
- **No `pattern`, `marker`, `symbol`, `switch`, nested `svg` or `foreignObject`.** Less surface,
  and nothing a logo needs that a group and `use` cannot do.
- **No CSS.** The `style` element and `class` are dropped, with any selector, `@import`,
  `@font-face`, `url()`, `expression()` or `-moz-binding` in them. A `style` attribute is read as
  declarations, each held to the presentation allowlist and the same grammar as the attribute of
  its name (so `fill:url(https://…)` fails like the attribute would), and written out as that
  attribute, overriding it as CSS does; the output never holds a style attribute. The list is
  split as CSS Syntax splits it: comments are skipped, a string in either quote and a bracket
  (`()`, `[]`, `{}` inside one of the others) hold a `;` without ending a declaration, and an
  unquoted `url(` runs to its `)`. Each declaration then stands or falls alone: an unknown property
  (a font, `-inkscape-font-specification`) is dropped and reported, and so is a value outside its
  grammar or holding a comment, quote, escape or bracket the grammar does not take (`fill:/**/red`
  is dropped, not read past). Among declarations of one property the last marked `!important`
  wins, else the last, as the cascade decides. A dropped one CSS may or may not have taken
  (`fill:hsl(…)` is valid CSS the sanitiser does not read, and wins over the attribute;
  `fill:reddish` is not, and leaves it), and may have taken as important where it holds a `!`
  anywhere; so a read declaration is kept only where it wins even with every dropped one taken
  (an important one after them, or any after dropped ones that cannot be important), and otherwise
  the property goes entirely, the presentation attribute of its name included, each reported. An
  alias counts as the property it stands for in this: `-webkit-clip-path` for `clip-path`, and
  `-webkit-mask…` and every `mask-…` but `mask-type` for `mask` (the `mask` attribute sets the
  whole mask shorthand), so one in a style takes the kept `clip-path` or `mask` with it. A dropped
  `color` leaves `currentColor` on the element and inside it to the colour it inherits instead, the
  one case of a drop that recolours what it does not name. A style property Chromium reads as the
  geometry of the element, or as hiding it (`x`, `y`, `width`, `height` and their logical names
  `inline-size`, `block-size`, `-webkit-logical-width` and `-webkit-logical-height`, `rx`, `ry` on
  a rectangle; `cx`, `cy`, `r` on a circle and `rx`, `ry` on an ellipse; `d` on a path; `x`, `y`
  on a `use`; `transform`, `-webkit-transform`, `translate`, `rotate`, `scale`, `offset` and the
  `offset-…` properties on anything drawn, on a gradient and on a clip path; `transform-origin`,
  `-webkit-transform-origin` and its `-x`, `-y` and `-z` parts where the element has a transform,
  and `transform-box` where it has a `transform` attribute; `content-visibility` on the root, a group,
  `defs`, a `use`, a gradient, a clip path and a mask, and `display` on a gradient; on the root,
  every margin, padding, border (its corners' radii and `border-shape` too) and outline, logical
  and prefixed ones and every part of each included, which move, inset, clip or cover what it
  draws, and its `position` and every inset (`top`, `right`, `bottom`, `left`, `inset` and its
  logical parts), which move it once it is positioned; on anything, a `clip-path` or
  `-webkit-clip-path` of a shape or a box rather than a reference, which no clip path attribute can
  say, and a mask of an image (`mask` or `-webkit-mask` other than `none` or a lone reference,
  `mask-image`, `-webkit-mask-image`, `-webkit-mask-box-image` or `-webkit-mask-box-image-source`
  other than `none`), which no mask attribute can say) is never kept, since the sanitiser keeps geometry only as
  attributes, and dropping it alone would draw the element as neither reading does: the element is
  dropped with it, both reported (a gradient dropped so leaves what it painted painting nothing);
  on the root or a clip path, which nothing could stand in for, the logo is refused
  (`unsupported-feature`). A value that draws as if unset is dropped like any other declaration:
  `none` for a transform where the element has no transform attribute for it to undo (and for
  `translate`, `rotate`, `scale` and an offset path), `visible` content, an `inline` display, a
  margin, padding, border or outline every part of which is a zero length or `none`, a `static`
  position, and an inset every part of which is `auto`.
  `-webkit-opacity` is read as the `opacity` it is another name for. A browser test sets every property Chromium's `CSSStyleDeclaration`
  has, prefixed aliases and shorthands included, on each element the sanitiser keeps, and on
  `defs`, a group holding definitions and a group in a mask, and on the root after each of the
  positions `relative`, `absolute`, `fixed` and `sticky` (so an inset is tried where it acts), with
  each of 45 values that would move, resize, hide, clip, mask or border something wherever Chromium
  takes it (so `float` and `vertical-align` on the root are tried too, and draw nothing other), and wherever Chromium
  then draws the logo otherwise, requires the sanitiser to refuse the logo, drop the element, or
  draw the output as the original. Its only exceptions are named in it: an outline, which is not on
  the allowlist and which Chromium paints around a shape or group, is dropped, and so is a dash
  array in percentages, which leaves the stroke solid (see below). Only a list CSS would split by its error recovery
  (an unclosed comment, string, bracket or url, a string across a line, an escape, a stray or
  mismatched closing bracket, a brace or `@` outside every bracket, a declaration that is not
  `name: value`, an unquoted url holding a bracket, quote or inner space) is dropped whole, and
  reported; nothing is put in its place, so like any other drop it may show what it hid. Inkscape writes colours this way, so they
  survive; a logo coloured only by a stylesheet (Illustrator's default "Internal CSS") comes out
  black: export with "Presentation Attributes" instead.
- **A DOCTYPE is skipped only when it has no internal subset.** Older Illustrator files carry the
  public SVG 1.1 one, which declares nothing the reader would use; an internal subset is where
  entities are declared, so a document with one is refused.
- **No `em` or `ex` lengths, no percentage dashes, no `vector-effect`.** Inline, an `em` takes the
  page's font size, and a non-scaling stroke is dashed after the page's transforms, so neither the
  drawing nor what it costs would be the logo's own (see the drawing cost below).
- **A clip path holds shapes and uses of them, and a mask takes no transform, clip path or mask of
  its own.** Browsers leave a group out of a clip path, and apply none of those on a mask, so
  dropping them changes nothing drawn; a mask on a clip path or on what it holds is ignored too
  (Chromium 153.0.8010.12 does not draw it) and dropped as `render-cost`. A clip path on a clip path
  or on what it holds is kept, and the clip path written as a mask (below). A `use` in a clip path
  of anything but a shape is an error in the specification, which makes the clip path invalid;
  Chromium 153.0.8010.12 leaves such a use out and clips to the clip path's other shapes. The
  sanitiser empties the clip path (each child dropped as `misplaced`, a child something else draws
  kept as a definition), so what it clips draws nothing, which is never more than either.
- **Editor metadata goes.** Inkscape, Sodipodi, RDF, Creative Commons, Dublin Core, Adobe, Sketch
  and Serif namespaces and `metadata` are reported as `editor-metadata`; `xml:space`, `version`,
  `baseProfile` and the root's `x` and `y`, which editors also write, are not on the allowlist and
  are reported as `unsupported-attribute`.
- **`xml:base` goes**, so it cannot redirect a fragment reference to another document.
- **Ids are renamed** to `idPrefix` and a number (default `logo-`), in document order, and ids
  nothing refers to are dropped: an inlined logo cannot clobber a page's ids or globals
  (`id="location"`) or collide with another logo's gradient. Give a mark a different prefix if both
  are inlined.
- **An element without a namespace declaration is read as SVG**, as a browser reads inline SVG in
  HTML; an element whose default namespace is changed (to XHTML, MathML, or nothing) is dropped.

### Limits

Each is in `SVG_LOGO_LIMITS`; going over one refuses the document.

| Limit                  | Value         | Why                                                                                     |
| ---------------------- | ------------- | --------------------------------------------------------------------------------------- |
| `inputBytes`           | 512 KiB UTF-8 | Larger than any reasonable logo; checked before anything is read                        |
| `elements`             | 4,096         | Start tags in the input, dropped ones included                                          |
| `depth`                | 32            | Elements open at once; also bounds every walk of the tree                               |
| `attributesPerElement` | 64            | Editors write about 20 on a busy element                                                |
| `attributeValueLength` | 4,096         | One value as written, other than path data                                              |
| `pathDataLength`       | 128 KiB       | One `d` or `points`; traced artwork is long, but not unbounded                          |
| `textLength`           | 2,048         | Code points, as read: one run of text, and a whole `title` or `desc`                    |
| `nameLength`           | 64            | An element or attribute name                                                            |
| `numberLength`         | 25            | One number as written, kept as written; exponents take at most 3 digits                 |
| `integerDigits`        | 6             | Every number is below 1,000,000 in magnitude                                            |
| `fractionDigits`       | 6             | A number the sanitiser works out, rounded half away from zero (exact, in decimal)       |
| `gradientStops`        | 64            | Stops in one gradient                                                                   |
| `referenceDepth`       | 8             | References followed in a row (`use`, gradient `href`, `clip-path`, `mask`)              |
| `renderedElements`     | 20,000        | Elements once every `use`, clip path and mask is expanded: the copies a renderer builds |
| `drawingCost`          | 200,000       | What drawing its geometry costs once every reference is expanded; see below             |
| `overdraw`             | 500           | What painting it costs, in images' worth of solid paint; see below                      |
| `maskApplications`     | 128           | Masks and clip paths applied once every reference is expanded                           |
| `maskDepth`            | 4             | Masks and clip paths applied inside one another, in a row (see below)                   |
| `ids`                  | 1,024         | Elements with an id                                                                     |

`maskDepth` counts masks and clip paths applied while drawing another's content: a mask whose
content has an element with a mask, whose content has one in turn, is three deep, and a clip path
written as a mask counts as one. It does not count masks on an element's ancestors: a masked group
in a masked group is two masks applied one after the other, each one deep, and only
`maskApplications` counts them.

"Billion laughs" by `use` (a definition used ten times, each of those ten times, and so on) is
stopped twice over: by `renderedElements`, for the copies a renderer builds, and by `drawingCost`,
for what drawing them takes, which a count of elements cannot bound: a single 120 KB path drawn a
thousand times is only a few thousand elements.

Transforms are composed as the logo is drawn, and refused (`number-out-of-range`) once any entry
of the result passes a million times a million: no logo magnifies further, and below that no
number the budgets work with can overflow, so neither budget can come out as infinite or as not a
number (every limit is also checked so that a total that is not a number is refused, and every
number reported is checked to be finite).

A logo stored by an older version of this package is held to the limits of the version that reads
it: `parseBrandKit` sanitises the stored logo again, so a logo accepted before a limit tightened (or
before a cost was counted) can fail to parse afterwards. That is intended; the owner uploads it
again, or a simpler one.

The reader works in one pass, in time linear in the input, with no recursion over the input and no
regular expression with nested quantifiers on it. The tests read each of 24 adversarial shapes
(comments, unclosed comments, CDATA sections and attributes, character references, a title split
by comments, long path data, deep and unclosed nesting, a long element name, many uses of one
group or of one masked, dashed path) at two sizes, the larger four times the smaller, with the
limits raised so each is read to its end and accepted or refused only there, and hold the larger
to less than eight times as long, the fastest of five runs of each (linear is about four,
quadratic sixteen). Each shape is sized so its smaller run takes about 9 ms or more on an idle laptop
(9 to 110 ms, from 64 KiB to 2 MiB), the larger 35 to 490 ms; a run under 5 ms is counted as
5 ms, so noise in one too short to time cannot fail it. A ratio, unlike a time, holds on a slow or
busy machine. It catches a quadratic stage costly enough to matter at these sizes, as a
deliberately quadratic name reader is; a quadratic stage cheap enough per step, such as a search
back through the input at `indexOf` speed, can stay under the bound (one gave 7.2) and pass. The drawing cost is measured in the same pass over the expanded references,
each element once, so it is linear too. The overdraw walks every instance a renderer would draw,
which `renderedElements` (checked first) bounds, reading each shape's geometry once.

### Drawing cost and overdraw

A logo inside every structural limit could still hang the tab that draws it, in two ways that one
number cannot bound. Its geometry can be costly whatever size it is shown at: the 120 KB path drawn
a thousand times took from 20 to over 40 seconds to its first frame as an image, inline and opened
as a document. And its paint can be costly in proportion to the pixels it covers: 6 KB that fill and
stroke the whole image 5,373 times with a 64-stop translucent radial gradient took 10.6 seconds at
600 CSS pixels, and 231 seconds at 2000 with a device scale factor of 2. So every accepted logo has
two budgets, measured independently over everything it draws once every `use`, mask and clip path
is expanded: a `drawingCost` for its geometry and an `overdraw` for its paint. Over either, it is
refused, with `drawing-too-costly` or `overdraw-too-large`.

#### Drawing cost

`drawingCost` is the sum of the weights below (`SVG_DRAWING_WEIGHTS`), at most 200,000. The unit
is about one stroked straight segment.

| What is drawn                                                          | Weight                                                                        |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| A line segment (`L`, `H`, `V`, `Z`, a polyline point)                  | 1                                                                             |
| A quadratic curve, a cubic curve, an arc                               | 6, 10, 14                                                                     |
| A `rect`, a rounded `rect`, a `circle` or `ellipse`                    | 4, 44, 40, as their outlines                                                  |
| Any shape, on top of its outline                                       | 32                                                                            |
| Any other element (`g`, `use`, `title`, …)                             | 1                                                                             |
| `opacity` below 1, on any element                                      | 50, a layer                                                                   |
| Each application of a mask or clip path                                | 200, plus what it holds, each time                                            |
| Each dash, in its shape                                                | 1                                                                             |
| Each dash of a stroke, again for the tiles it is worked out in (below) | 4, 5, 9 butt, square, round, by share; 24 round on a stroke wider than a tile |

Definitions (`defs`, gradients, masks and clip paths where they stand) cost nothing until they are
used, and then cost again for every use; a mask inside a mask is applied each time the outer one
is. Masks and clip paths also have limits of their own: 128 applications in all and 4 inside one
another (`too-many-masks`, `masks-too-deep`).

Dashes are counted from geometry: an upper bound of each shape's length in its own user units (a
curve is no longer than the lines through its control points, an arc than its whole ellipse with its
radii scaled up as SVG scales them, an ellipse than pi times the root of twice the sum of its radii
squared, which is a circle's circumference and at most 11% over the flattest ellipse), divided by
the dash period, times the dashes in each repeat (half the lengths of an even dash array, all of an
odd one, which repeats twice over), with a repeat more for each subpath, which starts the pattern
afresh. A shape with a dash array of its own (an attribute, or a property of its `style`, which the
sanitiser writes as one) is counted at that one. A shape that can inherit a dash array, from an
ancestor or from a `use` that draws it (through a chain of `use` and groups, and into a mask's
content from the mask's ancestors), is counted at the shortest period and the most dashes in a
repeat anywhere in the logo; a definition is counted once however many times it is drawn, so it
counts as dashed if any of its instances may be. Every other shape is solid, however finely another
shape is dashed: one dashed ring beside 360 lines no longer makes each line cost dashes, as it did
when every shape was counted at the logo's densest dashing, which refused 13 of 28 logos of curves
or slanted lines with one ordinary dashed border, underline or ring added (a script of 800 cubics, a
hatched emblem, a guilloche of 180 ellipses, 60 contour lines) and a sunburst under dashed rings,
all drawn in 0.3 to 1.1 seconds. The overdraw counts a stroke's dashes with the same function, so
the two cannot disagree. Dashing happens in the shape's own user space, so no transform changes the
count; that is why `vector-effect` (whose non-scaling stroke is dashed after the transforms),
percentage dashes and `em` and `ex` lengths, all of which depend on the page, are not kept. The cost
model reads back only the units a grammar keeps, and refuses anything else rather than reading it as
zero.

Each dash costs one in its shape, wherever it is. On top of that, each instance of a stroked shape
is charged for its dashes again, by the tiles of a large image they are worked out for, everywhere
but along one horizontal or vertical line and round a rectangle: a `line` whose two ends share a
coordinate written the same way, a path of one move and then a single `H` or `V` segment of some
length, or a `rect` without rounded corners. Chromium rasterises a large image in tiles, and works
out every dash of a stroke again for each tile the stroke's box touches; only along one such line,
and round a rectangle, does it cull the dashes to the tile. Anything else pays, even where its
numbers come out horizontal: a slanted line, a line segment written with `L`, a closing `Z`, a
polyline, a shape of two subpaths, a path of more than one `H` or `V` segment however it turns (an
L, a staircase, a serpentine, a square spiral, an open path round a square, or back and forth along
one line), a curve, a rounded `rect`, a `circle` or `ellipse`. The time follows the dashes and the
tiles the box touches, not the dashes alone: shown as an `<img>` 2000 CSS pixels square at twice
the density, 100 circles of 566 dashes each (`3 2` scaled with the radius, 0.4 wide) took 2.2
seconds at a radius of 450, 1.0 at 300, 0.74 at 200, 0.36 at 100, and at 50 or less no more than an
image of nothing (0.26), in the middle or in a corner alike. Across the whole image a dash took 30
to 48 µs butt-capped (`0.5 0.5` the least, `4 2` and `8 4` the most, a wider stroke a little more),
up to 50 square, and round 47 at 0.4 wide, 64 at 5 and 75 at 10 or 20, three runs each on a quiet
four-core machine (50 wide, 107, its paint included, which the overdraw charges). Drawn on a canvas
in one raster, a dash costs 2 to 9 µs, about one stroked line.

So each instance is charged its dashes (counted as for the drawing cost, at the dash array it
inherits) times the share of the tiles its stroke's box can touch times the weight of its caps: 4
butt, 5 square and 9 round, so at most 5, 6 and 10 a dash in all, and 24 round (25 in all) on a
stroke wider, as drawn, than a tile of that grid (below). The box is the shape's own, grown by the
stroke's reach (half its width, the miter limit times that at a miter join) and carried through the
instance's transform, so a shape scaled up touches more tiles and a use of it scaled down fewer.
Chromium's tiles are 256 device pixels square, about 16 across such an image; the share is counted
on a grid of 8 by 8, the columns and rows the box spans and one more of each where it straddles two,
at most all 64, so that it is never short. The share is worked out in the overdraw's walk, which
visits every instance with its transform and paint (bounded by `renderedElements`), and added to the
drawing cost there.

Round caps cost more the wider the stroke, and twice as much again once it is wider than about 525
device pixels in such an image, whatever the dash period: 40 uses of a full-size circle dashed `8 4`
took 1.29 to 1.31 seconds 100 to 130 wide (in a view box 1,000 wide, 4 device pixels a unit) and
2.09 to 2.38 from 132 to 300 wide; dashed `100 50`, 200 uses took 0.96 seconds 130 wide and 1.22 at
132; the circle drawn at half its size stepped between 260 and 264 wide (1.27 against 2.22). Above
the step a round dash took about 200 µs across the image, below it about 110 to 120 from 50 to 130
wide. Butt and square caps showed no step (0.92 and 0.83 seconds for the 40 uses 140 wide). The step
is at about the side of a tile of the grid the share is counted on (an eighth of the view box's
larger side, 500 device pixels), so a round cap weighs 24 on a stroke wider than that after the
instance's transforms (by their largest stretch), and 9 otherwise, for the dearest round dash below
the step. Charged 8 whatever the width, as a draft of this charge was, circles 140 wide round-capped
dashed `8 4` were accepted up to 82 uses, which took 4.2 seconds as such an image (84 at 135 wide
4.2, 78 at 150 wide 3.8, 118 of `12 6` 3.9, 82 of `0 12` 3.7, 29 of `4 2` 3.1). Now 33 are accepted
from 130 to 300 wide (1.09 to 1.10 seconds 130 and 131 wide, below the step, and 1.69 to 1.91 above
it, median of three), and 49 dashed `12 6` (1.70), 33 dotted `0 12` (1.55), 16 dashed `4 2` (1.77),
106 dashed `20 20` or dotted `0 40` (1.66 to 1.75), 11 dashed `2 2` (1.66) and 154 dashed `40 20`
300 wide (1.78); the half-size circle 264 wide, 33 (1.69). Below the step, 81 are accepted from 5 to
125 wide, as before this charge (1.50 to 1.54 seconds 3 or 5 wide, 2.30 to 2.49 from 50 to 125);
dashed `20 20` 100 wide, 205 (2.07); and dashed `1 1` or dotted `0 2`, 100 or 140 wide, the overdraw
stops at one or two (0.49 to 0.54). Butt and square caps 140 and 300 wide stop at the overdraw (0.79
to 1.79 seconds).

The weights put the dearest dashes across the whole image at about 12 µs a unit, so that the
costliest dashed logo alone, 81 circles 100 to 125 wide round-capped, takes about 2.5 seconds as
such an image here (medians 2.35 to 2.49, a single run 2.61; the same logo before this charge 2.36
to 2.46), and with the overdraw at its limit beside it no more than about 2.7: 80 circles 50 wide
round-capped beside 9 full-size radial gradients of 64 translucent stops took 2.61 to 2.70 (a single
run 2.94; the same logo before this charge 2.77), 80 of them 100 wide beside 4 radial gradients 2.45
to 2.47 (2.47 before), 32 circles 140 wide beside 11, 2.13 to 2.19, and 80 circles dashed `4 2`, 3
wide, beside 16, 2.54 to 2.72 (single runs to 3.4). Charged 8 a round dash whatever the width, 90
circles 100 wide were accepted alone (2.68 seconds, against 81 before this charge, 2.37), and 88
circles 50 wide beside 8 radial gradients (2.74 to 2.88, against 2.67 to 2.77).

Charged ten a dash whatever the tiles, as before this, a guilloche of thin ellipses dashed `3 2` was
accepted up to 34 ellipses (0.57 to 0.63 seconds as such an image), though 120 took 1.4 to 1.5 and
200 2.3 to 2.4. Now 106 are accepted, which take 1.40 to 1.45 seconds; the rotated ellipses' boxes
touch fewer tiles than a circle's, and their length is bounded closer. Accepting 200 would need a
butt dash at about half its weight, which would let the costliest butt dashes on full-size circles
(`4 2` 3 wide, or `8 4` 3 or 5 wide) take well over 3 seconds alone: a guilloche's short thin dashes
cost about 30 µs each across the image, theirs 40 to 48, and the weight covers the dearer. The
costliest accepted of the other dashed families, before and after, as such an image (median and
worst of three, on the quiet machine, the capture a JPEG): circles dashed `8 4` by `use`, 3 or 5
wide, 81 of any cap (1.19 to 1.65 seconds) against 158 butt (1.88 to 2.05), 133 square (1.76 to
1.93) and 81 round (1.50 to 1.54); circles 50 wide round-capped, 81 either way (2.30 to 2.44);
circles 140 wide round-capped, 81 (4.01 to 4.28, over the mark before this charge too) against 33
(1.78); circles dashed `3 2`, 0.4 wide, 34 (0.89 to 0.93) against 68 (1.40 to 1.51), and `4 2`, 3
wide, 41 (1.19 to 1.20) against 82 (2.05 to 2.12); 61 concentric rings dashed `3 2` (0.71 to 0.73)
against 154 (1.45 to 1.52); round-capped, 5 wide, an ellipse, 81 uses (0.72 to 0.78) against 154
(1.12 to 1.18); a cubic 280 against 578 (0.59 to 0.68 against 1.01); a line back and forth ten times
11 against 36 (0.37 to 0.40 against 0.73 to 0.74); and, as before, a rounded rectangle 64 (1.16 to
1.35 before, 1.20 to 1.25 now), an arc 82 (0.61 to 0.70, 0.61 to 0.62), a diagonal line 163 (1.15 to
1.20, 1.16 to 1.19), an L 116, a staircase 116, a serpentine 11 and a square spiral 12 (1.09 to
1.23, 1.11 to 1.25), an open path round a square 65 (0.37 to 0.43, 0.39 to 0.40), whose boxes touch
every tile; hairline dashes along a zigzag 4 against 8 (0.33 to 0.37 against 0.43 to 0.47); 584
small dashed circles scattered over the image against 1,891 (0.29 against 0.40 to 0.42); a dashed
circle of radius 10 scaled up 45 times, 34 against 68 (0.95 to 0.97 against 1.63 to 1.67, the same
as the full-size circle), and 50 wide round-capped, 81 either way; circles of radius 1,000 through
the image, 15 against 31 (0.54 to 0.55 against 0.87 to 0.89); small arcs of radius 1,000 with chords
of 0.0001, stroked whole, refused even alone before, are now bounded by the overdraw (206 in one
path, 0.22 to 0.23). Drawn on a canvas, none takes over 0.7 seconds at 2000 twice as dense. Dense
dashed textures that this weight refused although they drew fast are accepted: 240 short diagonal
lines across a disc dashed `1 1` (0.54 to 0.62 seconds; 200 dashed `2 2`, accepted before too, 0.39
to 0.42) and the 200 under a clip path (0.40), and so are 50 circles dashed `4 2`, 3 wide,
inheriting the dash array from a group, a style or a `use` (1.31 to 1.50). The browser tests time
the 240 lines and the circles inheriting from a group as images. The hostile corpus keeps them all
as accepted; dashed circles drawn hundreds of times stay refused.

The length and the period hold over every reading Chromium can make of the numbers, not only the
exact one, and so does the box, to within the few single-precision steps a point can be read away.
Chromium reads each number in single precision, by a reader that adds up the digits in single
precision too, so a number of up to 25 characters can come out about 50 single-precision steps
(2^-24 of its value each) from its value, and two spellings of one number apart; an arc whose radius
is far below that hair is drawn with its radii scaled up by as much as the hair over the radius
(`M0.3 0A1e-12 1 0 0 0 30e-2 2` is 17,695 long in Chromium, where its numbers as written make it
6.28). So every number is taken to be read up to 2^-17 of its value away (more than twice the worst
a reading can be off), a relative point the current point as read plus its offset as read, rounded
once more (2^-23 of the result), and a point Z returns to as read where its subpath began. Each
segment's length is its exact length plus as much as its points' errors can add, taken from where
Chromium reads the current point, so that error cancels from a relative segment, and an offset of
nothing adds nothing. An arc's half chord, in the arc's own frame, is taken longer on each axis by
its points' error plus the turn its angle's error can make (the angle read up to 2^-17 of its value
off, so the half chord turns by at most that share of the angle in radians, and never moves further
than across its circle); each radius squared at its shortest reading; the radii scaled up by the
square root of the largest ratio those give, at least 1; and the arc counted as the whole ellipse of
the larger radius, a thousandth longer for the curves Chromium draws it with, its box reaching that
diameter (and the current point's error) around the current point. A radius whose square single
precision cannot hold as a normal number (below about 1e-19) bounds nothing, and the arc is taken as
the largest radius Chromium can work out, about 3.4e38, so a dashed one is refused. A dash period is
its lengths at their shortest reading, each a step of the smallest single-precision number short, so
a period far below the single-precision range counts as about 1e-45. A rectangle's and an ellipse's
length are taken 2^-17 longer. Where the radii are far larger than any hair, as in every arc an
editor writes, none of this changes the bound by more than a hair: the drawing cost of every
accepted logo in the clean corpus and some 270 editors' exports is unchanged and its overdraw moves
by at most 0.006%. A browser test draws 4,000 paths built to sit on these edges (radii far below a
hair, numbers in two spellings, huge angles, chains of relative segments, segments of no length,
reflected control points) and holds every bound to Chromium's own length (`getTotalLength`) and box
(`getBBox`).

The weights were measured in Chromium, drawing at 600 CSS pixels on a loaded four-core machine:
about 10 µs a unit for stroked lines, and the same per unit for curves (a stroked cubic took about
ten times a stroked line, an arc about fourteen), a dash about one stroked line (more off one
horizontal or vertical line or a rectangle, for the tiles of a large image, above), a full-size mask
1.3 to 1.6 ms. The 32 for each shape covers setting it up, not painting it: what a fill or a stroke
paints is the overdraw's to count. Geometry is weighed the same at every size, and filling is
about a fifth the cost of stroking, so filled art is weighed as if stroked. A real logo is far
below the limit: the logos in the clean corpus cost from 98 to 1,678, under 1% of it.

The limit has little headroom over the busiest real logos: 300 uses of a 60-cubic symbol cost
190,201, 95% of it, yet draw in 9 ms at 600 pixels and 85 ms at 2000 twice as dense, because a
curve weighs ten lines however small it is drawn. Raising the limit is not the fix: the drawing
cost is the only bound on geometry at small sizes, and a wider stroke dashed as finely is what the
overdraw's stroke ends (below) refuse long before this limit. Weighing a curve by its size would make
room; it is left for when a real logo needs it.

#### Overdraw

`overdraw` bounds the pixels a logo paints, and how dear each one is, at most 500
(`SVG_OVERDRAW_WEIGHTS`). The unit is the square on the larger side of the view box painted once in
a solid colour: the whole image, when the logo is shown in a square. Each instance of each shape is
charged on its own, with its own transform and the paint it inherits (from its ancestors, or from
the `use` that draws it):

- **Area.** A fill covers no more than the box of its points (control points included, an arc's
  whole ellipse) and, path by path, no more than the triangles fanned from each subpath's start
  over its control polygon plus each curve's hull. The area is carried through the transform by
  its determinant, and never past the box the transformed box makes. A stroke reaches half its
  width out, up to the miter limit times that at a miter join, and covers no more than its outline
  times its width plus a join or cap at each vertex. Fill and stroke are charged separately, each
  at most the whole image: nothing outside it is painted.
- **Paint.** Each area is weighed by what paints it. Opacity on a shape with one paint is folded
  into that paint; on a shape with two, or on a group or `use`, it takes a layer.
- **Layers, masks and clip paths** are charged over the box of what they apply to, each time they
  are applied, on top of what their content paints (a clip path's content as coverage only).
- **Edges.** Rasterising costs per edge as well as per pixel: a path's edges are charged by their
  length in sides of the image, each segment no more than the image can show (a straight edge its
  diagonal; a quadratic, an arc or a whole shape its perimeter; a cubic three times that), a
  stroke's outline twice over. Edges that cross every row crowd it, and a crowded row costs more
  than in proportion: a path whose edges cross the image `edgesPerRow` times costs twice as much
  per edge, and more beyond.
- **A stroke's curves.** A large image is rasterised in tiles, and Chromium strokes a curve again,
  whole, for every tile its box touches, however little of it the image shows. So the curves of a
  stroke (quadratics, cubics and arcs, a circle's or an ellipse's outline, a rounded rectangle's
  corners, taken as one ellipse of the larger radius) are charged again, both sides of them
  `curvedStroke` less one times over, as edge length in proportion to their whole length as drawn
  (through every transform, with no cap at what the image shows and no crowding of rows). A
  Bézier curve's length is bounded by the control polygons of its eighths, a small arc's (one
  drawn with the small-arc flag, which turns at most half way round its ellipse) by pi over two
  times its chord times the ratio of its radii, so a nearly flat arc of a huge radius, as editors
  write one (a chord of 800 on a radius of 50,000), costs about its chord. That holds only while
  the chord, as Chromium may read it, is at least 2^-16 of the larger radius and of the
  coordinates of its ends (single precision holds a point far out less finely): Chromium works
  an arc out in single precision, and a chord about 2^-24 of the radius can come out turning the
  other way, a whole turn less a hair, so it strokes the whole ellipse
  (`M500 500a999999 999999 0 0 1 0.01 0` paints a line across the image). A shorter chord, like
  a large arc, counts as the whole ellipse.
- **Stroke ends.** Every join and every cap is outline the rasteriser walks, and on a wide stroke
  it is long: a round join or cap is half a circle of the stroke's width, a square cap twice the
  width, a miter join up to the miter limit times it. Each segment is charged a join and each
  piece of the stroke two caps, as edge length in sides of the image (no more than four sides each,
  what the image can show). A dashed stroke has a piece per dash, counted from its length and the
  dash period as for the drawing cost, with an odd dash array counted as repeated; each dash also
  adds its width squared to the area. When the dashes are closer together than the stroke is wide,
  their caps overlap and cross every row, so they crowd it like the edges above.
- **Clip paths.** A clip path is only ever of one shape that is not clipped in turn (any other is
  written as an alpha mask, below, and charged as one), and is charged as a clip over the box of
  what it applies to. A clip path's own `transform` is applied to its content, as browsers do.

| What is painted (once over the whole image)        | 600 px         | 2000 px, ×2      | Weight    |
| -------------------------------------------------- | -------------- | ---------------- | --------- |
| A solid colour                                     | 0.039 ms       | 3.1 ms           | 1         |
| A translucent colour, or opacity on a shape        | 0.08–0.09 ms   | 10.3–10.8 ms     | 4         |
| A gradient of 2, 4, 8 stops, opaque                | 0.39–1.07 ms   | 16–41 ms         | 6–14      |
| A gradient of 16, 32, 64 stops, opaque             | 1.02–1.69 ms   | 43–69 ms         | 15–23     |
| A gradient of 2 to 64 stops, translucent           | 0.48–1.92 ms   | 38–79 ms         | 14–26     |
| Group opacity over two shapes (the layer alone)    | 0.87 ms        | 51 ms            | 16        |
| A luminance mask, an alpha mask                    | 3.0 ms, 1.5 ms | 193 ms, 101 ms   | 64, 32    |
| A clip path                                        | 0.04 ms        | 3.2–3.4 ms       | 1         |
| An edge across the image, filled, stroked, clipped | 47, 6, 54 µs   | 29, 51, 77 µs    | 0.03      |
| 1,500 and 3,000 such edges in one path, each       | 162 and 182 µs | 478 and 1,587 µs | ×4.5, ×15 |

Gradients weigh by their stops, rounded up to the next of 2, 4, 8, 16, 32 and 64, linear and radial
alike (radial measured a little dearer, so both take its figure). Each weight is the larger of what
it measured at the two sizes once the limit is shared out as a second at 600 pixels and 1.75
seconds at 2000 twice as dense, rounded up: 2 ms and 3.5 ms a unit. Paint is dearest at the large
size, edges at the small one. Stops are not limited further than 64: a 64-stop gradient paints
only about a fifth dearer than a 32-stop one, and the weight already charges for it.

A dash costs little while the stroke is no wider than the dash period (100,000 dashes a hundredth
of a unit wide drew in 43 ms at 2000 twice as dense), and a great deal once it is: on a stroke as
wide as the image, 2,000 dashes took 0.25 seconds, 3,000 took 15 and 5,000 took 38, and 3,000 on a
stroke 300 wide took 4.6. 5,000 round dots, subpaths of no length, took 2.4 seconds without any
dash. The stroke ends charge all of these by their outline.

A thin stroke along a curve paints little, but costs a great deal as a large image: charged as one
edge for its length, 2,739 uses of a full-size circle stroked 2 wide, undashed, at the drawing cost
limit and 97% of the overdraw, took 4.8 to 6.4 seconds as an `<img>` 2000 CSS pixels square at
twice the density (0.5 wide 4.4 to 5.3, a full-size ellipse 3.4 to 4.1, and 143 uses of a path of
20 full-size semicircles, at the overdraw limit, 2.0 to 4.5), on two four-core machines, where a
canvas draws a circle's costliest now in one raster in 0.3 seconds. And charged only for what the
image shows of them, 254 circles of radius 999,999 passing through an image 1,000 wide, stroked
0.5 to 10 wide, took 8.4 to 11.1 seconds, as many ellipses 8.5 and large arcs 7.2 (radius 500,000:
2.4; under a device pixel wide, or filled, they are fast): Chromium strokes each whole, for every
tile, and a few huge circles of a radius in the millions took over half a second each. At four
edges for one, by the whole length, the costliest take, three runs each on a four-core machine
shared with other work: 729 uses of the full-size circle 1.5 seconds (0.5 wide, 1.4), 734 of the
ellipse 1.0 (864 since an ellipse's length is bounded closer, 0.91 to 0.95 on a quiet machine), 36 of the semicircles 0.7, a path of 284 full-size cubics 0.65, 1,205 concentric
circles 0.5 wide 2.4 to 2.5; circles passing through the image of radius 600 (551 of them) 1.2 to
1.3, 1,000 (363) 0.9, 2,000 (199) 0.6, 10,000 (43) 0.34 and 100,000 (4) 0.3, and as much for
ellipses, large arcs, rounded rectangles, uses, scaled copies and dashed circles of those radii;
one of radius 450,000 or more in a view box 1,000 wide is refused alone. Concentric circles are
dear for their number, not in proportion to it: 300 take 2.2 seconds already, and the costliest
1,110 a half unit apart 2.6 to 2.7, so no weight that admits a few hundred thin rings brings them
much lower. Spirograph rosettes, one path of thousands of thin quadratics, take 1.0 seconds at
the limit in 37 turns (3,212 quadratics), 2.0 in 7 and 2.5 to 2.7 in one (4,420, each bulging far
out of the ring). Tiny curves scattered over the whole image in one path and drawn again by `use`
are bounded by the drawing cost, not this weight: the costliest took 2.0 to 3.1 seconds. The
hostile corpus keeps huge circles, ellipses, arcs, rounded rectangles and dashed circles through
the image as refusals. Small arcs of radius 999,999 with chords of 0.01, which Chromium strokes as
whole circles, were charged by their chord: 262 in one path took 8.7 to 17.2 seconds (turned by a
transform, the dearest). Over some 170,000 small arcs drawn alone, across radii from 10 to
999,999, radius ratios to 100,000, turned ellipses and paths, chords in eight directions, both
sweeps and starts from 0.5 to 900,000, Chromium drew the whole ellipse only for chords up to
2^-23.6 of the larger radius; at 2^-16, the costliest now accepted (42 of radius 10,000 with
chords of 0.0001, stroked whole, and 262 of radius 999,999 with chords of 16, drawn small) take
0.22 to 0.31 seconds as an `<img>` 2000 CSS pixels square at twice the density, where a trivial image
takes 0.22 to 0.25, and the corpus keeps the slow ones as refusals. Of 9,000 generated dashed logos
in editors' styles, none changed outcome against `main`, counted again once a dash array charged
only the shapes it reaches.
Real logos pay little for it: emblems of 8,000 stroked cubics come to 16% of the overdraw, finely
dashed rings to 9%, and rosettes of 1,500 and 2,000 quadratics in 7 to 37 turns, which take 1.0 to
1.6 seconds, to 21% to 37%.

#### Clip paths of more than one shape

A clip path of several shapes clips to their union, and a renderer that works the union out with
path operations can take minutes over it, at no size the budgets can see. A review found two
zigzags of 69 segments, each edge all but on top of the next, at 30,000 in a view box 60,000 wide,
taking 7.8 minutes to their first frame in Chromium; two of 69 a little further apart at 100,000,
22 seconds; one zigzag beside a square, 16.9 seconds; and the time erratic in the number of
segments. An earlier version counted how often the shapes could cross and refused past a limit;
since the time does not follow the count, no limit on it was safe. So no clip path of more than one
shape is kept.

A clip path of more than one shape, or of one shape clipped in turn (a shape or `use` in it with a
clip path of its own, or a `use` of a shape with one), or with a clip path of its own, is written
as an alpha mask (`mask-type="alpha"`) of the same shapes, under the same id, and reported with
the reason `rewritten`. A mask paints its content and never combines it, and its alpha is 1
wherever any shape covers, so it lets through what the clip path let through:

- **Content.** The mask carries the paint every shape inherits: `fill="#ffffff"`,
  `fill-opacity="1"`, `fill-rule="nonzero"`, `stroke="none"`, `visibility="visible"`. Each shape is
  drawn bare: its geometry, its own `transform`, its clip path if it has one, and `fill-rule` only
  where its clip rule is `evenodd` (its own, or the `use`'s, or the clip path's or what holds it,
  as Chromium inherits it); a clip path takes neither its shapes' paint nor their strokes. A `use`
  stays a `use`, with its `x`, `y` (a percentage taken of the view box, in object-bounding-box
  units too, as Chromium takes it), `transform` and clip path, pointing at one bare copy of its
  shape. The copy is made once for the whole document, however many uses draw it, in a `defs` set
  just before the first clip path that needs it, so the output grows with the input rather than
  with the uses. What a clip path ignores is left out (a shape not displayed or hidden, by itself
  or by the `use` that draws it) and dropped as `render-cost`; a child that something else draws
  (a `use` elsewhere naming its id) is kept, with its id, paint and all, in that `defs`. The clip
  path's own `transform` goes on a group around the content, and its own clip path on a group
  around that, since Chromium applies it outside the transform.
- **Clips in turn.** A clip path on a shape, a `use` or the clip path itself keeps working in the
  mask: if it is of one shape it stays a clip path, and if it needs rewriting it becomes a mask in
  turn, nested in this one, counted in `maskDepth` like any other.
- **Units and region.** `clipPathUnits="objectBoundingBox"` becomes
  `maskContentUnits="objectBoundingBox"`, the region staying in the same box; otherwise the
  region is in user space (`maskUnits="userSpaceOnUse"`). The region is the box of every shape
  through its transforms, grown by a tenth of its larger side on each side, so that antialiasing
  at the edge is kept. Nothing outside the shapes is let through by the clip or by the mask, so
  any region holding them draws the same; a region far larger costs no more (Chromium bounds the
  mask by what it masks: 12 masked squares took the same with a region of the view box and of two
  million units). An element with an empty box (a horizontal line, say) draws nothing under a clip
  path or mask in object-bounding-box units, and draws nothing the same way after the rewrite.
  `display` is copied. The region is held within the largest number a value may be (999,999.999999):
  for shapes near that, far from the origin or spanning most of it, the margin gives way first,
  and only shapes reaching past it lose their edges, which shows less, never more.
- **What used it.** Every `clip-path` that named it, written as an attribute or in `style`, in
  the drawing or in a mask's content, becomes `mask`. An element that has a mask of its own moves
  into a group that takes its id, its `transform` and, for a `use`, its `x` and `y` (as a
  translation after the transform, a percentage taken of the view box), and the new mask, so a
  `use` of it, and the space both masks work in, stay as they were. The root's clip path works in
  the space around the root, in CSS pixels, which only a mask on the root shares: one on a root
  without a mask becomes a mask on the root, and one on a root with a mask of its own is refused
  (`unsupported-feature`). A position in pixels is written as given; in another unit, or as a
  percentage of the view box worked in whole millionths, the group takes it only where six decimals
  hold it exactly; otherwise the logo is refused (`unsupported-feature`), since a rounded position
  would move what it places.
- **Sharing and budgets.** One mask stands for each clip path, however many elements used it, and
  takes an id from the same counter as everything else, so the output is still a fixed point. A
  rewritten clip path counts as a mask: in `maskApplications`, in `maskDepth` (nested inside any
  mask it is applied within), in the drawing cost (200 an application, plus its shapes) and in the
  overdraw (an alpha mask, 32, over the box of what it masks). The budgets are measured after the
  rewrite, on what is written.
- **Known limitation: refused, not rewritten.** A clip path in object-bounding-box units that
  needs rewriting and has a `transform` or a clip path of its own is refused
  (`unsupported-feature`): Chromium applies those in user space, outside the box its shapes are
  drawn in, which no mask shared by everything the clip path clips can stand for. One of a single
  shape, not clipped in turn, is kept as it is, transform and all.

Before rewriting, every definition nothing drawn refers to, directly or through other definitions
(a clip path, mask or gradient no element uses, a `defs` child no `use` draws), is dropped without
being reported, since it changes nothing drawn; so an unused clip path costs no work and no output,
however many uses of however large a path it holds; a `defs` left empty goes too. Dangling
references are dropped and reported before the sanitiser adds anything with an id, and nothing it
adds takes a name the input defines or refers to, so no reference can come to name what it adds.
The output is never larger than an input may
be (`inputBytes`; see what is promised of its size above): one that would be is refused
(`too-large`) rather than returned. Nor may it have
more elements, deeper nesting or a longer attribute value than an input may (the clip to a
stretched view box adds three elements, a group taking a mask adds a level, and a transform list
it joins can be longer than either): those are refused as `too-many-elements`, `too-deep` and
`too-long`. So every output can be sanitised again and gives itself back.

Before and after are drawn as images in the browser test and compared pixel by pixel, for
overlapping circles, compound shapes by the even-odd and the nonzero rule, a clip path with its own
transform, one in object-bounding-box units, uses of shapes with paint and strokes of their own, a
clip under an element's own mask, one on a transformed element drawn again by a `use`, a stroke
reaching far past its shape's box, hidden shapes and a percentage position, one in a mask's
content, a shape clipped in turn, one on the root, a clip child and a hidden clip child drawn by a
`use` elsewhere, a `use` with a position, a mask and a clip path, a percentage position in
object-bounding-box units, a clip path clipped itself under its own transform, a clipped shape and
a clipped `use` (its clip of two shapes) in a clip path, a mask in a clip path, and one shape in
object-bounding-box units with a transform, kept: at most 0.5% of the pixels may differ, by
antialiasing. Every case, and the emptied clip path holding a `use` of a group, is also held to
showing nothing more: at most 0.5% of the pixels may be painted after in a colour that is neither
the original's there nor the transparent background (a check of opacity alone would miss content
shown in place of other opaque content, which a test of the check itself shows). One
departure is Chromium's: with the even-odd rule, a shape with a hole before a shape overlapping it
clips to less than their union, and to the union with the order turned round; the mask draws the
union the specification asks for in either order, which the test checks against Chromium's own
drawing of the turned order.

What each removal for drawing does to the picture, as drawn by Chromium 153.0.8010.12:

| Removed                                                                                            | Reason                                                              | Drawn after                                                                                                                                                                                                            |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `preserveAspectRatio` `slice` on the root                                                          | `render-cost`                                                       | The same: the view box becomes the part that showed (refused where six decimals cannot hold it, or beside a percentage of the view box); one whose view box kept whole shows the same to half a device pixel just goes |
| `preserveAspectRatio` `none` (stretched) on the root                                               | `render-cost`                                                       | Less: drawn to fit, undistorted, clipped to the view box where fitting it alone would show more; refused then beside a root clip or mask                                                                               |
| An element, attribute or style property not on the allowlist, a class or `style` rule, a filter    | `unsupported-element`, `unsupported-attribute`, `styling`, `filter` | Not promised: reported, and may show what the original hid (a blend mode, filter, `display:none` rule or root `transform` that hid or moved a shape)                                                                   |
| A `style` attribute only CSS error recovery could split (an unclosed comment or string, an escape) | `invalid-value`                                                     | Not promised: reported, and may show what its declarations set or hid                                                                                                                                                  |
| A style declaration outside its grammar, and every other one of its property, attribute included   | `invalid-value`, `external-reference`                               | Not promised: reported; the property takes its default (a paint that referred outside paints nothing)                                                                                                                  |
| An element whose style sets geometry Chromium reads (a width, a transform), with the declaration   | `unsupported-attribute`                                             | Less: the element is not drawn (a gradient paints nothing); the root or a clip path is refused                                                                                                                         |
| `mask` on a clip path or on a shape or `use` in one                                                | `render-cost`                                                       | The same: browsers ignore it                                                                                                                                                                                           |
| `clip-path` of `none` on a clip path or on a shape or `use` in one                                 | `render-cost`                                                       | The same: it is what no clip path is                                                                                                                                                                                   |
| A shape in a clip path not displayed or hidden                                                     | `render-cost`                                                       | The same: the clip path ignores it; kept as a definition where something else draws it                                                                                                                                 |
| A clip path holding a `use` of anything but a shape (each child, `misplaced`)                      | `misplaced`                                                         | Less: the clip path is emptied, so what it clips draws nothing; its own clip path goes too                                                                                                                             |
| A clip path of more than one shape, or clipped in turn or itself                                   | `rewritten`                                                         | The same, but for Chromium's even-odd order quirk above, where the mask draws the full union                                                                                                                           |
| Such a one in object-bounding-box units with its own transform or clip path                        | refused                                                             | `unsupported-feature`                                                                                                                                                                                                  |
| One on a root that has a mask of its own                                                           | refused                                                             | `unsupported-feature`                                                                                                                                                                                                  |

A clip path of one shape that is not clipped in turn is kept, however long or self-crossing: it
clips by its outline, with no union. The browser test times the costliest of each form at both of
the reviewer's offsets (31 uses of a near-coincident zigzag of 6,000 segments at 30,000 and at
100,000, alone, turned by its own transform or the clip path's, through a `use`, by the even-odd
rule; 15 inside another such clip path; and 7 in object-bounding-box units of a unit square drawn
at full size): each took 1 to 3 ms at 600 pixels, 26 to 34 ms at 2000 twice as dense and 32 to 50
ms inline. Applied inside another, the two clips are applied one after the other, never combined
by path operations: two near-coincident clips nested took 1, 30 and 49 ms.

The rewrite costs real logos little: a wordmark of eight outlined letters clipping a gradient, as
Illustrator writes text made into a clip (560 cubics), comes to 3.1% of the drawing cost and 7.7%
of the overdraw, four such in one logo to 12.2% and 30.6%, and thirteen fit before the overdraw
limit (each masks the whole image here; a mask over a smaller box costs less).

#### What each term stands for

Each round of review found work that fell between two terms, so each term was attacked on its own:
for each, the input that does the most real work for what it is charged, made as large as the
limits allow and timed the same way as the table that follows. None comes near a second at 600
pixels; the slowest at 2000 twice as dense is paint, as the overdraw intends.

| Term                                   | The work it stands for                                                          | What does the most work for what it is charged                                                               | 600 px     | 2000 px, ×2  | Inline, 600 px |
| -------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | ---------- | ------------ | -------------- |
| Drawing cost: a line, 1                | walking and stroking a segment                                                  | 19 uses of a path of 10,000 tiny segments, filled and stroked with round joins                               | 165 ms     | 1.05 s       | 217 ms         |
| Drawing cost: a curve, 6 to 14         | flattening it into segments                                                     | 9 uses of 2,000 tiny cubics; 7 of 2,000 tiny arcs                                                            | 36, 39 ms  | 0.10, 0.28 s | 47, 50 ms      |
| Drawing cost: a shape, 32              | setting a shape up                                                              | 2,777 tiny circles, filled; stroked                                                                          | 5, 5 ms    | 0.03, 0.04 s | 37, 52 ms      |
| Drawing cost: an element, 1            | walking the tree                                                                | 4,095 empty groups; 4,093 uses of a small square (the element limit)                                         | 2, 13 ms   | 0.03, 0.04 s | 32, 71 ms      |
| Drawing cost: a layer, 50              | setting a layer up                                                              | 2,325 small shapes with opacity on a fill and a stroke                                                       | 8 ms       | 0.04 s       | 52 ms          |
| Drawing cost: a mask or clip path, 200 | applying it                                                                     | 128 small shapes each masked; each clipped (the application limit)                                           | 3, 8 ms    | 0.03, 0.10 s | 34 ms          |
| Drawing cost: a dash, 1                | starting a dash, its caps, along one horizontal or vertical line or a rectangle | 1,680 uses of a horizontal line dashed `8 4`, round-capped                                                   | 251 ms     | 0.30 s       | 131 ms         |
| Drawing cost: a dash's tiles, 4 to 24  | working it out again for every tile of an image                                 | 33 uses of a full-size circle dashed `8 4`, 140 wide, round-capped; 19,000 round hairline dashes on a zigzag | 55, 4 ms   | 0.36, 0.03 s | 65, 32 ms      |
| Overdraw: area by paint                | painting pixels                                                                 | 19 full-size radial gradients of 64 translucent stops, repeating every 0.3% of the image                     | 39 ms      | 1.71 s       | 80 ms          |
| Overdraw: layers and masks             | an offscreen surface, and blending it                                           | 131 group opacity layers over small shapes spread across the image                                           | 14 ms      | 0.69 s       | 19 ms          |
| Overdraw: edges, crowded rows          | rasterising every edge on every row                                             | 4,853 long lines in one path; 1,500 edges in an even-odd clip path                                           | 73, 316 ms | 0.32, 0.71 s | 93, 127 ms     |
| Overdraw: stroke ends                  | walking the outline of joins and caps                                           | 1,047 butt dashes on a stroke as wide as the image; 875 miter joins at a miter limit of 100                  | 319, 4 ms  | 0.12, 0.05 s | 104, 22 ms     |
| Overdraw: a stroke's curves, ×4        | stroking a curve again, whole, for every tile of an image                       | 729 uses of a full-size circle stroked 2 wide; 1,205 thin concentric circles                                 | 33, 12 ms  | 0.29, 0.44 s | 68, 73 ms      |
| Overdraw: clip paths written as masks  | a mask surface, the shapes painted in                                           | 13 clip paths of two near-coincident zigzags of 3,000 segments; 12 of 43 shapes                              | 19, 33 ms  | 0.98, 1.66 s | 33, 33 ms      |

The costliest logos the sanitiser accepts of each kind, rasterised in full as an image on that
machine (load average about 8 on four cores, median of three) at 600 CSS pixels and at 2000 with a
device scale factor of 2, and drawn inline at 600 until a screenshot shows it:

| The costliest accepted                                                            | `drawingCost`             | `overdraw`               | 600 px        | 2000 px, ×2        | Inline, 600 px |
| --------------------------------------------------------------------------------- | ------------------------- | ------------------------ | ------------- | ------------------ | -------------- |
| One path of 4,853 long stroked lines                                              | 4,886                     | 499.9                    | 73 ms         | 0.32 s             | 93 ms          |
| One path of 338 wide stroked arcs                                                 | 4,765                     | 497.8                    | 18 ms         | 0.09 s             | 33 ms          |
| 19,000 round-capped hairline dashes on a zigzag                                   | 191,477                   | 0.4                      | 4 ms          | 0.03 s             | 32 ms          |
| 36,000 hairline dashes of 64 lengths on a zigzag                                  | 183,385                   | 4.6                      | 3 ms          | 0.03 s             | 31 ms          |
| 36,000 hairline dashes of two lengths on a zigzag                                 | 181,225                   | 4.6                      | 3 ms          | 0.03 s             | 31 ms          |
| 158 uses of a full-size circle dashed `8 4`, 3 or 5 wide, butt; 133 square        | 198,765; 198,836          | 116.0–122.3; 103.3–112.4 | 49–59 ms      | 0.17–0.20 s        | 95–100 ms      |
| 81 uses of a full-size circle dashed `8 4`, 3 or 5 wide, round                    | 197,884                   | 61.4–66.0                | 37–40 ms      | 0.14–0.16 s        | 69–79 ms       |
| 33 uses of a full-size circle dashed `8 4`, 140 wide, round                       | 197,935                   | 199.8                    | 55 ms         | 0.36 s             | 65 ms          |
| A guilloche of 106 thin ellipses dashed `3 2`                                     | 199,333                   | 55.2                     | 9 ms          | 0.14 s             | 48 ms          |
| 163 uses of a dashed diagonal line; 64 of a rounded rectangle                     | 199,513; 198,209          | 24.8; 32.3               | 27; 27 ms     | 0.10; 0.14 s       | 65; 55 ms      |
| 154 uses of a dashed ellipse; 82 of an arc; 578 of a cubic                        | 198,195–199,728           | 45.7–123.1               | 20–57 ms      | 0.09–0.22 s        | 47–80 ms       |
| 1,680 uses of a dashed horizontal line                                            | 199,921                   | 182.4                    | 251 ms        | 0.30 s             | 131 ms         |
| 116 uses of a dashed L; 11 of a serpentine; 12 of a square spiral                 | 198,941; 193,524; 188,437 | 25.0; 25.2; 24.5         | 16; 35; 29 ms | 0.05; 0.07; 0.09 s | 44; 54; 53 ms  |
| 116 uses of a dashed staircase; 36 of a line back and forth; 65 of an open square | 199,637; 197,065; 198,706 | 25.7; 73.2; 25.2         | 19; 49; 25 ms | 0.07; 0.12; 0.10 s | 47; 86; 44 ms  |
| 729 uses of a full-size circle stroked 2 wide; 864 of an ellipse 0.5 wide         | 53,218; 63,073            | 499.8; 499.6             | 33; 10 ms     | 0.29; 0.23 s       | 68; 46 ms      |
| 36 uses of a path of 20 full-size semicircles; 1,205 concentric circles           | 11,269; 86,761            | 492.6; 500.0             | 6; 12 ms      | 0.06; 0.44 s       | 33; 73 ms      |
| 363 circles of radius 1,000 through the image; 4 of radius 100,000                | 26,137; 289               | 498.9; 454.6             | 4; 1 ms       | 0.08; 0.03 s       | 46; 33 ms      |
| A rosette of 3,212 quadratics in 37 turns; of 4,420 in one                        | 19,305; 26,553            | 499.7; 499.8             | 4; 4 ms       | 0.34; 0.18 s       | 45; 43 ms      |
| 446 full-size solid fills                                                         | 16,503                    | 499.5                    | 17 ms         | 1.19 s             | 34 ms          |
| 21 full-size 64-stop linear gradients                                             | 778                       | 485.5                    | 34 ms         | 1.41 s             | 42 ms          |
| 19 full-size 64-stop translucent radial gradients                                 | 704                       | 496.3                    | 34 ms         | 1.55 s             | 70 ms          |
| 9 gradient fills under gradient strokes twice the image                           | 334                       | 476.6                    | 33 ms         | 1.48 s             | 96 ms          |
| 29 full-size group opacity layers                                                 | 3,597                     | 496.5                    | 21 ms         | 1.27 s             | 32 ms          |
| Full-size masks four deep                                                         | 986                       | 261.6                    | 17 ms         | 0.82 s             | 53 ms          |
| A clip path of 1,500 crowded edges, even-odd, applied twice                       | 3,543                     | 412.9                    | 316 ms        | 0.71 s             | 127 ms         |
| 5,370 radial gradients on a view box 1,000 wide and 1 tall, `meet`                | 199,765                   | 462.1                    | 79 ms         | 0.48 s             | 156 ms         |
| 1,047 butt dashes on a stroke as wide as the image                                | 1,082                     | 499.4                    | 319 ms        | 0.12 s             | 104 ms         |
| 666 round dashes on a stroke as wide as the image                                 | 701                       | 499.0                    | 25 ms         | 0.12 s             | 50 ms          |
| 523 square dashes on a stroke as wide as the image                                | 558                       | 499.4                    | 3 ms          | 0.04 s             | 34 ms          |
| 2,342 dashes on a stroke a tenth as wide as the image                             | 2,377                     | 499.5                    | 88 ms         | 0.66 s             | 49 ms          |
| 3,512 dashes on a stroke 30 wide                                                  | 3,548                     | 499.6                    | 46 ms         | 0.89 s             | 31 ms          |
| 522 dashes of four lengths on a stroke as wide as the image                       | 1,082                     | 499.4                    | 331 ms        | 0.12 s             | 84 ms          |
| 1,335 round joins on a stroke as wide as the image                                | 1,368                     | 499.4                    | 53 ms         | 0.32 s             | 50 ms          |
| 294 round dots on a stroke as wide as the image                                   | 327                       | 497.9                    | 8 ms          | 0.06 s             | 23 ms          |
| 13 clip paths of two near-coincident zigzags of 3,000, as masks                   | 81,927                    | 473.5                    | 19 ms         | 0.98 s             | 33 ms          |
| 13 of a zigzag crossing itself and a square, as masks                             | 81,979                    | 470.7                    | 19 ms         | 0.93 s             | 33 ms          |
| 12 of five near-coincident zigzags of 3,000, as masks                             | 184,777                   | 436.1                    | 18 ms         | 0.98 s             | 50 ms          |
| 31 clip paths of one near-coincident zigzag of 6,000                              | 194,371                   | 168.0                    | 1 ms          | 0.03 s             | 50 ms          |
| 12 clip paths of a shape clipped in turn, as masks                                | 6,565                     | 469.4                    | 27 ms         | 1.44 s             | 35 ms          |
| 12 clip paths of 43 shapes, as masks                                              | 20,917                    | 467.1                    | 33 ms         | 1.66 s             | 33 ms          |
| 7 masks holding a clipped shape                                                   | 3,830                     | 497.8                    | 28 ms         | 1.47 s             | 52 ms          |
| 19 radial gradients on a shape scaled a million million times                     | 741                       | 497.4                    | 37 ms         | 1.62 s             | 73 ms          |

The rows for clip paths were measured again with the rewrite on the same machine idle (load about
0.3), so they read a little low beside the rest; the clip paths are timed to their first frame.
The rows for dashes on a zigzag, circles (140 wide among them), a guilloche, an ellipse, a rounded rectangle, an arc, a
cubic, a diagonal or horizontal line and paths of horizontal and vertical lines, and for the thin
ellipses, were measured with each dash charged for its tiles, on a quiet four-core machine, the
median of three; the rows for thin circles, concentric circles and the wide stroked arcs with a
stroke's curves charged four times over, on a four-core machine shared with other work, the median
of three. The dashes on a wide
stroke, the round dots and the clip paths written as masks stop at the overdraw limit, and the
hairline dashes, the dashes along curves and lines, the thin view box, the five zigzags and the
clip paths of one zigzag at the drawing cost. The two documents above that took 10.6 and 5.4 seconds at 600 pixels
are refused, as is a single path of 3,000 edges across the image, which took 4.8 seconds at 2000
twice as dense, and so is each of the documents that broke an earlier model: 3,000 dashes on a
stroke as wide as the image (15.2 seconds), clip paths of 43 shapes or of clipped shapes, which
Chromium draws as masks (4.7 seconds), a hairline zigzag with a dash array of 64
lengths, whose dashes were once counted as one a repeat (1.1 seconds as an image at 600 pixels,
3.9 inline, where the same drawing cost in dashes of two lengths takes 30 and 136 ms), a transform
that overflows to infinity, whose `NaN` once turned the overdraw off, and a view box stretched or
sliced past the square the budget assumes, which is now shown whole instead (below). The clip paths
that broke earlier models are accepted now and written as masks, and are fast: two zigzags of 200
segments crossing (14.9 seconds to their first frame as a clip path) took 3 ms at 600 pixels, 0.11
seconds at 2000 twice as dense and 33 ms inline; drawn as one shape beside a square (2.4 seconds,
12.5 on a reviewer's machine), 3 ms, 0.11 seconds and 18 ms; the reviewer's near-coincident
zigzags (7.8 minutes, 22 and 16.9 seconds), 3 ms, 0.11 seconds and 17 to 34 ms.

The browser test rasterises each of these families under a budget of 3 seconds at 600 pixels and 6
at 2000 twice as dense, shows each as an `<img>` 2000 CSS pixels square at twice the density, which
Chromium rasterises in tiles, under 6, and draws each inline at 600 under 3 seconds. Each is timed
until a screenshot of the whole page shows it, encoded as a JPEG of fixed quality: encoded as a PNG,
a page 4000 pixels square full of a dithered gradient took 2 to 3 seconds to encode however little
the logo drew (one full-size gradient 2.1 to 3.1, nineteen 3.5), a cost of the test and not of the
logo, which hid what the budget is for; as a JPEG, about 0.3. Shown that way on a four-core machine
shared with other work, the worst of three runs, the slowest took 1.8 seconds (masks four deep; the
dashed circles 1.3 to 1.8), the gradients 1.0 to 1.4, the other dashed families 0.3 to 1.4, thin
strokes along curves 0.2 to 1.4, and the rest under 1.4; timed with a PNG, the full-size gradients had taken
3.0 to 4.0 and the concentric circles 2.5. A logo with four times the full-size gradients the
overdraw accepts must take more than twice as long as the costliest accepted (3.5 to 3.8 seconds
against 1.1 to 1.4 here, ten runs; with a PNG, 5.8 to 6.1 against 3.4 to 3.6), so the timing cannot
go blind to the drawing. With the overdraw limit raised
tenfold, nine families blew through them (4.5 to 16.5 seconds: the gradients, layers, masks, the
even-odd clip path, the butt and four-length dashes and the scaled shape), and in four more another
limit took over first; and counting one dash a repeat in the drawing
cost, the hairline dashes of 64 lengths ran into the overdraw limit first. Real logos stay inside
both budgets: a Figma export with eight full-size alpha masks and ten gradients under six clip paths
come to about 59% of the overdraw (they take 0.9 and 0.46 seconds themselves at 2000 twice as
dense), emblems of 8,000 stroked cubics to 16%, ten rings dashed a quarter of a unit in a view box 512
wide to 63% of the drawing cost, traced artwork near the input
limit to under 1%.

What the budgets cover: a logo drawn as an `<img>` (or a CSS background) at any size up to 2000 CSS
pixels at a device scale factor of 2, and a logo drawn inline up to 600 CSS pixels at a scale factor
of 1. An `<img>` that large is rasterised in tiles too, which the drawing cost's dashes and the
overdraw's curved strokes allow for (a dash Chromium works out again for every tile weighs ten, and
a stroke's curves, which it strokes again, whole, for every tile, count four times as edges by
their whole length); a dense dashed
texture can be refused for it (above). Inline at larger sizes is not
supported. Chromium draws a large inline SVG tile by tile, and
every tile walks again each path it touches, so long paths cost many times over: seven uses of a
serpentine of 25,000 segments with round joins, at 88% of the drawing cost, took 0.57 seconds as an
image at 600 pixels, 0.64 at 2000 twice as dense and 0.48 inline at 600, but 10.9 seconds inline at
2000 twice as dense. Show a logo at a large size only through `logoDataUrl` in an `<img>` with a
bounded width and height.

What the budgets do not bound: other renderers (Firefox, Safari, librsvg, a design tool), which
were not measured; a GPU rasteriser, which is usually faster; and sizes beyond those measured,
since paint costs in proportion to the pixels covered: a logo shown at 4000 CSS pixels twice as
dense costs about four times what it does at 2000. The budget also assumes the logo is shown
whole: `preserveAspectRatio` `none` and `slice` are dropped (a cropped view box becomes the part
that showed, and a stretched one is clipped to itself), so the view box is always fitted inside
its frame (`xMidYMid meet`), but a host can still stretch or crop it. Drawn as an `<img>`
sized by CSS (with the default `object-fit: fill`, or `contain`) or inline sized by CSS, a logo
1,000 wide and 1 tall stays one line in Chromium; `object-fit: cover`, or a canvas `drawImage`
into a box of another shape, stretches it over the whole box. So show a logo at a logo's size: give
the `<img>` a bounded width and height (a few hundred CSS pixels at most), never `object-fit: cover`
or a stretched canvas, and draw it once rather than at a size a page may grow without limit. Size it
by one dimension, letting the other follow, or keep the frame's proportions (`width` and `height`
from the result): a box of other proportions stretches or letterboxes the logo, which is the host's
choice and outside what the sanitiser promises. Two more limits: Chromium rounds the height of an
`<img>` sized by its width alone down to a sixty-fourth of a CSS pixel, so a very elongated logo
(hundreds to one) whose slice or stretch was rewritten can letterbox by several device pixels at
its automatic height; give it both sizes from the result. And drawing a logo on a canvas lays it
out at its natural size rounded to whole pixels, which is outside the supported scope.

### Rendering: `<img>` first, sanitising always

Show a logo through `<img src>` (or a CSS background), never inline. `logoDataUrl(svg)` returns a
`data:image/svg+xml;charset=utf-8,` URL, percent-encoded: smaller than base64 for SVG's mostly
ASCII text, and free of quotes, angle brackets, ampersands, white space and `#` (which would end
the data), so it is safe in any attribute or CSS string. A page's Content-Security-Policy must allow
it: `img-src 'self' data:` (the strict policy the components are tested under,
`default-src 'self'`, does not). Allowing `data:` for images lets no script run; the choice of
percent-encoding or base64 makes no difference to the policy, which matches the scheme only. If a
policy may not allow `data:`, serve the sanitised SVG as a file from your own origin instead, with
`Content-Type: image/svg+xml`, `X-Content-Type-Options: nosniff` and
`Content-Security-Policy: default-src 'none'` on that response (so it is inert even when opened
directly), and `img-src 'self'` is enough. A `blob:` URL made in the page from the sanitised string
(`URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }))`) also works, with `img-src blob:`
in the policy; it is no safer than a data URL, and must be revoked when the image is gone.

The components package does this for you: `idg-brand-logo` in
[`@identgineer/components`](https://github.com/hynding/identgineer/blob/main/packages/components/README.md#idg-brand-logo) checks the text with
`isSanitisedSvgLogo`, sets the `src` from `logoDataUrl`, gives the image the frame's size before it
decodes, and shows the name in its place for anything that is not the sanitiser's output. It
imports `@identgineer/brand/logo`, an entry of those functions alone, so a bundle that only draws
logos does not take the theme generator. Its colour sibling, `idg-brand-swatches`, takes what
`generateBrandTheme` returns and lists each role, value and contrast pair; `idg-brand-guidelines`
shows a whole kit and theme as a guide, and `idg-brand-export` shows `emitBrandThemeCss` and
`emitBrandThemeTokens` output to copy or download.

An SVG drawn as an image is the second layer: browsers run no script in it, fire no events, follow
no links and load nothing external, whatever it holds. Sanitising is still required, because the
image context is not the only place a logo ends up: it may be downloaded and opened directly (as a
document, where script runs on the origin it is served from), served from a URL someone visits,
inlined into a page by a consumer who wants to style it, pasted into an email or a design tool, or
read by an older or unusual renderer. The sanitised output is inert in all of these: the browser
test renders every accepted output of the hostile corpus and every clean logo both through `<img>`
and inline through `innerHTML`, with no policy at all and under the strict one, and checks that no
script ran, nothing was fetched and no policy violation fired (and, as a control, that the same
checks catch the unsanitised corpus inline; drawn as images, even the unsanitised files run and
load nothing, which is the second layer at work, and why only inline can be the control).

### Threat model

It protects against: script and event handlers in any form (elements, attributes, SMIL, CSS,
`javascript:`, `vbscript:` and `data:` URLs, with entities, control characters, case and white
space used to hide them); external loads and references of every kind (`href`, `url()`, `@import`,
`xml:base`, entities, `xml-stylesheet`); XML attacks (entity expansion, external entities,
encoding confusion); parser differentials (namespace tricks, comments and CDATA HTML reads
differently, markup that changes meaning when re-parsed as HTML, since the output holds nothing but
allowlisted markup and escaped text); DOM clobbering through ids; and denial of service through
size, nesting, numbers, `use` expansion, reference cycles and the cost of drawing (long paths,
curves, dashes, masks and layers, multiplied through `use`).

It does not judge what a logo shows: trademark, offensive or misleading content, a logo that
imitates another brand, or visual spoofing inside the logo's box (a drawn "verified" badge, a fake
button) are out of scope, as is anything a page does with a logo outside it (a logo is drawn where
the page puts it, at the size the page gives it). Text in a `title` or `desc` is kept as escaped
text, so a consumer that shows it must still treat it as text. Colours set only by CSS are lost
(see above).

The tests hold it to that: a hostile corpus of 382 files (`src/__fixtures__/hostile-svg`, one
technique each, with the expected outcome in `expectations.json`: the error code for each of the 180
refused, and every removal, by element, attribute and reason, for each of the 202 accepted, 40 of
them with a clip path rewritten as a mask, 39 of which keep that mask in the output: in the
fortieth, the rewritten clip path was the clip path of another clip path that is then emptied, so
nothing is left to use it) and
generated oversized inputs, each refused or accepted with an output an independent checker finds
inert (its own tokeniser, its own copy of the allowlist, its own grammar for every value and its
own rules for where each element may stand); a clean corpus of logos as Inkscape, Illustrator,
Figma and Sketch export them, with golden outputs and geometry compared number by number; 35,000
seeded random documents, strings, byte arrays and mutated logos, checking that it never throws and
that every output is valid, idempotent, deterministic and within the drawing cost limit; 5,000
random documents of clip paths and masks (clipped in turn and themselves, `use`s of groups, names
the sanitiser gives what it adds, stretched and cropped view boxes), checking every output is valid, a fixed point and no
larger than an input may be; 3,000
random graphs of definitions, uses, masks, layers and dashes whose cost a separate model works out,
checking the sanitiser measures the same cost and refuses exactly what goes over a limit; and 4,000
random chains of linear and radial gradients and masks beside a crop or a slice that crops nothing,
checking the sanitiser refuses exactly those a separate model, resolving `href` and defaults its own
way, finds taking a percentage of the view box; 12,000 random meets, slices and stretches, half of
view boxes a fraction of a unit across, in every alignment and absolute unit, sized from a
thousandth to a thousand times the view box and to six decimals or more, checking against a
separate geometric model of what a browser shows that no output shows more than half a device
pixel past what the original showed; and 6,000 logos as design tools export them (two or three
decimals, ordinary sizes), checking none is refused that these view boxes, the view box kept whole
or the crop written to six decimals, could show. That last check tries the sanitiser's own
candidates, so unlike the geometric model it is not independent of the sanitiser: it finds a
refusal of a logo the sanitiser itself could have written, not one some other view box could.

## Storing a brand kit

`createBrandKitStore` keeps a user's kits in the CMS (the BrandKit content type of
[`cms/`](https://github.com/hynding/identgineer/blob/main/cms/README.md#brand-kits)), each owned by the user who created it:

```ts
import { createBrandKitStore, MAX_BRAND_KIT_PAGE_SIZE } from "@identgineer/brand";

const store = createBrandKitStore({
  baseUrl: "https://cms.example.com",
  fetch: identity.authorizedFetch, // the identity SDK's: the signed-in user's token, refreshed
});

const saved = await store.create(result.kit, { isPublic: false }); // a kit parseBrandKit returned
if (saved.ok) saved.record; // { documentId, isPublic, kit }

// Summaries of the user's own kits, oldest first, without logo and mark. Bounded by construction:
// at most 20 pages of MAX_BRAND_KIT_PAGE_SIZE whatever the server claims.
for (let page = 1, pageCount = 1; page <= Math.min(pageCount, 20); page += 1) {
  const answer = await store.list({ page });
  pageCount = answer.pageCount;
  for (const item of answer.results) {
    if (item.ok)
      show(item.record.summary); // { id, name, colors, …, tone, logos: "not-loaded" }
    else report(item.index, item.documentId, item.errors); // this record only; the others show
  }
}

// To edit or copy a kit, get it whole: update and create refuse a summary (and a kit spread from
// one), which would clear or leave out the logo and mark.
const full = await store.get(documentId); // the whole kit, logo and mark checked
if (full.ok) {
  const renamed = { ...full.record.kit, name: "Harbour Lights" };
  await store.update(documentId, renamed, { isPublic: true });
}
await store.remove(documentId);
await store.getPublic(documentId); // a kit its owner made public, without credentials
```

| Operation                             | Request                                | Answers   | Sends with    |
| ------------------------------------- | -------------------------------------- | --------- | ------------- |
| `list({ page?, pageSize?, signal? })` | `GET /api/brand-kits`, oldest first    | summaries | `fetch`       |
| `get(documentId, { signal? })`        | `GET /api/brand-kits/:documentId`      | a kit     | `fetch`       |
| `create(kit, { isPublic?, signal? })` | `POST /api/brand-kits`                 | a kit     | `fetch`       |
| `update(documentId, kit, { … })`      | `PUT /api/brand-kits/:documentId`      | a kit     | `fetch`       |
| `remove(documentId, { signal? })`     | `DELETE /api/brand-kits/:documentId`   | nothing   | `fetch`       |
| `listPublic({ page?, pageSize?, … })` | `GET /api/brand-kits`, `isPublic` only | summaries | `publicFetch` |
| `getPublic(documentId, { signal? })`  | `GET /api/brand-kits/:documentId`      | a kit     | `publicFetch` |

`fetch` sends the signed-in user's requests; in production it is the identity SDK's
`authorizedFetch`, which this package does not import. `publicFetch` sends the two public reads,
which carry no credentials; it is the global `fetch` when left out. Every request is sent with
`credentials: "omit"`, `redirect: "error"` and `cache: "no-store"`. A page holds 1 to
`MAX_BRAND_KIT_PAGE_SIZE` (10) kits, 10 by default. The base URL is held to the identity SDK's
rules: `https:`, or `http:` on localhost only, with no credentials, query or fragment. The store
keeps no state between calls and caches nothing; every operation takes an `AbortSignal`, which also
stops a body being read when the given `fetch` has let go of it after the headers (as
`authorizedFetch` does).

A list answers summaries (`BrandKitSummary`: the kit without `logo` and `mark`, marked
`logos: "not-loaded"`). It asks the CMS for the other fields only (Strapi's `fields` parameter,
which strapi-php and Strapi's generated controllers both honour for the owner and the public role).
A list never checks logo or mark text: any that arrives anyway is dropped from the record
unchecked. It is still read and parsed with the rest of the page, though, and counts towards the
page's bound, so a page whose logos arrive anyway and push it past that bound is refused as
`malformed-response`. Checking a logo is not free: `get` and `getPublic` pass the logo and mark
through `parseBrandKit`, which sanitises each again to see it is a fixed point, about half a second
for a logo near the sanitiser's limit (ten kits with two 436 KB logos each took 9.2 seconds). Fetch
the full kit only for the one being shown or edited.

A summary is never written back: `update` replaces every field, so a summary, or a kit spread from
one, would clear the logo and mark, and `create` would store a copy without them. Its `logos`
marker does not compile as the kit of either, and both refuse it as `validation`, naming `logo` and
`mark`, before sending anything; edit or copy the kit `get` answers instead.

Everything read from the CMS is untrusted:

- An answer must be `application/json`, UTF-8 and within its bound (4 MiB for a kit, two logos at
  the sanitiser's limit as JSON escapes them; 8 KiB a summary, so about 84 KiB for a page of 10);
  a longer body is cancelled as soon as it goes over, before it is parsed.
- The envelope must be Strapi's `{ data, meta }` and nothing else; a single answer's `data` an
  object, and for `get`, `getPublic` and `update` the kit asked for: a record with another
  `documentId` is a malformed response, never named. A page's `meta.pagination` must give the page and size asked for, a `pageCount` that
  follows from `total`, and no more rows than `total` leaves for that page.
- Each record may hold the kit's fields, `documentId` and `isPublic`; the CMS's own `id`,
  timestamps, `locale` and an `owner` it was not asked to populate are ignored, and any other key,
  `__proto__` and `constructor` included, is an error. Keys are read as own properties only, so
  nothing is polluted.
- A record is mapped to the kit's input and passed through `parseBrandKit` (a summary without its
  logo and mark), so a kit's logo and mark must be exactly what `sanitiseSvgLogo` returns. A
  record that fails comes back as `{ ok: false, index?, documentId?, errors }`, each error located
  by its CMS field (`primaryColor`) and never repeating the value, and at most 50 of them with one
  more (`too-many-errors`) saying there were others; it is never a kit, and one bad record does
  not fail a list. A public read refuses a record that is not public.

Writes take a `BrandKit` that `parseBrandKit` returned, check it again (the type cannot stop a
JavaScript caller), and send its fields in the CMS shape: colours as `#rrggbb`, an absent optional
field as `null` and the logo and mark as text. They never send `owner`; the CMS sets it from the
session. `isPublic` is sent only when given. The answer is compared with what was sent, and a field
the CMS answers otherwise rejects the write as `not-applied`, naming the fields. With a camis
that includes the fix for hynding/camis#122, strapi-php clears an optional field sent as `null`
(`tagline`, `secondaryColor`, `neutralTint`, `logo`, `mark`), as Strapi does, so an update that
clears them is applied; an older camis kept the old value and the update was rejected here. The
check stays as a safeguard against a server that does not apply a write. A write that is not
applied did store a kit, with the other fields saved: the error's `documentId` names it, so `get` it to see what it now
holds, or `remove` it (a `create` that is not applied has still made a new kit). Do not keep
`themeTokens` in the CMS: generate the theme from the kit, which is deterministic.

A request that fails rejects with a `BrandKitStoreError`, never another error, whose message is
fixed per code and never holds a response body, a thrown error's text or a logo. A signal must
have `aborted`, `addEventListener` and `removeEventListener`, or the request is refused as
`validation` before it is sent; anything else odd the given `fetch` answers (no status or headers,
a getter that throws, a body chunk that is not a `Uint8Array`) is a `malformed-response`:

| `code`               | When                                                                                                                               |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `unauthorized`       | 401, or `fetch` rejected with code `unauthorized` (signed out)                                                                     |
| `forbidden`          | 403: the kit can be read but not changed (the public role writing a public kit)                                                    |
| `not-found`          | 404: no such kit, or one the caller may not read (another user's)                                                                  |
| `validation`         | The input was refused before sending, or a 400 `ValidationError`; `fields` names CMS fields                                        |
| `not-applied`        | A write the CMS answered with other values than were sent; `fields` names them, `documentId` the kit it stored                     |
| `rate-limited`       | 429; `retryAfterSeconds` from `Retry-After` (60 when absent, at most 3600)                                                         |
| `network`            | `fetch` failed to reach the CMS (a redirect too, as fetch refuses to follow it), the body could not be read, or the signal aborted |
| `request-refused`    | `fetch` refused the request itself, as `authorizedFetch` does for a URL outside its base URL                                       |
| `malformed-response` | A 2xx answer that is not a brand kit answer (type, size, encoding, JSON, envelope or pagination), or `fetch` answered no response  |
| `unexpected-status`  | Any other status, and a 3xx from a `fetch` that hands redirects back; `status` holds it                                            |

A signed-in user reads other users' public kits with `listPublic` and `getPublic`, as the public
role: `list` and `get` see the user's own kits only (see the CMS README's
[Roles](https://github.com/hynding/identgineer/blob/main/cms/README.md#roles) for why). The live contract test checks the store against
strapi-php, including that an update clears the optional fields, the logo and mark among them,
without a `not-applied` error (this needs a camis with the fix for hynding/camis#122).

The base URL rules are the identity SDK's, restated in `src/store-base-url.ts` since this package
may not depend on that one; with the `Retry-After` reading, they are a candidate for a shared
package.

## Commands

```sh
pnpm --filter @identgineer/brand typecheck
pnpm vitest run --project brand
```

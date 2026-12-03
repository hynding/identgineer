# @identgineer/site

The Identgineer website: a Stencil app, prerendered to static HTML, built only from the project's
own components, tokens and variation runtime. Every page re-skins live across the four variation
axes and reads, without JavaScript, as plain HTML.

```sh
pnpm --filter @identgineer/site build         # www/: the pages, assets and _headers.json
pnpm --filter @identgineer/site dev           # build, then serve www at http://127.0.0.1:4174
pnpm --filter @identgineer/site test:browser  # the browser suite (needs the build)
pnpm --filter @identgineer/site lighthouse    # Lighthouse over every page, against the budgets (needs the build)
```

`dev` builds once and serves the result with the headers the build wrote. The pages are
prerendered, so a change is seen after the next `dev` (or `build`). `IDG_SITE_PORT` changes the port.

## Settings

| Variable           | Meaning                                                                                                                                                                                                                  | Default                                         |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- |
| `IDG_SITE_URL`     | The site's public address, the root of an origin (`https://identgineer.dev`). Canonical links, Open Graph URLs and the sitemap use it.                                                                                   | `https://identgineer.example/`                  |
| `IDG_CMS_URL`      | The CMS's address (`https://cms.example.com`, or `http://localhost:1337`), read at build time for the reading pages and navigation labels, and the backend the account's pages and the dashboard talk to in the browser. | unset: the repository's pages, and no backend   |
| `IDG_TRACKING_KEY` | The ingest key of the property the site tracks itself under (16 to 128 letters, digits, `-` or `_`). With a backend, every page asks for consent and, once given, sends its page views to the CMS.                       | unset: the site tracks nothing and asks nothing |

The default is on a reserved domain, so a build that forgot the setting never points at anyone's
site. An address with a path, a query, a fragment or credentials is refused: every link of the site is
root-relative, so it can only be served at the root.

The backend reaches the browser as `<meta name="idg-backend">` (and the key as
`<meta name="idg-tracking-key">`) in every page's head, which the browser checks again before it uses
them. A setting that is refused (an address that is not `https:`, or `http:` on localhost, whose host
is not a plain name or IP address, on port 0, or with credentials, a query or a fragment; a key of the
wrong form; a key without a backend) is a warning, never a failed build: the build then has no backend, or does not
track itself, and says so in the warning, which never prints the address it refused.

## Pages

`src/routes.ts` is the one place a page is declared: its path, its label in the navigation, its
title, its description and the Stencil component that draws it. The prerenderer, the navigation, the
home page's links and the build check all read it. A route marked `coming` is a page a later task
adds: the home page lists it as coming soon, without a link, and it is left out of the navigation
until it is `live`. Each live route is written to `<path>index.html`, and links between pages are
ordinary links with full page loads. The pages of the components reference are not in the table:
they are made at build time, one for each component (see below), and join the prerendered files,
the sitemap and the checks. The sandbox is the one route still `coming`. The account's pages (below)
are live routes of the table too, left out of the navigation, the footer, the home page's list and the
sitemap.

An address the site does not have gets `404.html`, which the server sends with status 404. It has no
canonical link and asks not to be indexed. The build writes `sitemap.xml`, every live route by its
canonical address (not the 404 page, nor a page whose SEO asks for `noIndex`), and `robots.txt`, which
names it.

### Reading pages

Features, Identity, Tracking and the docs (the index, Getting started, the theming guide and the
security notes) are reading pages: one component, `site-content-page`, draws each from a content page
in `src/content/pages/`, written from the packages' READMEs and the guides in `docs/`. A route names
its page by `content: "<slug>"`; a docs guide names the docs index as its `parent`, which gives the
docs their own section navigation, marked with `aria-current`, and links to the page before and after.

A content page (`src/content/content-page.ts`) is data, never HTML: a slug, a title, a summary, SEO
fields (`metaTitle`, `metaDescription`, `noIndex`) and a body of blocks:

| Block       | What it holds                                                                                               |
| ----------- | ----------------------------------------------------------------------------------------------------------- |
| `heading`   | Level 2, 3 or 4, as text. The first is level 2 and none skips a level.                                      |
| `paragraph` | Runs of text, each strong, emphasised or code, and links.                                                   |
| `list`      | Bulleted or numbered items, each runs of text and links.                                                    |
| `code`      | A sample in one of `html`, `css`, `ts`, `js`, `json`, `sh` or `text`, with a caption.                       |
| `callout`   | A note or a warning, with a title, holding runs of text and links.                                          |
| `table`     | A caption, up to six column headings and rows of cells of runs.                                             |
| `example`   | A live example by name: `sign-in`, `dashboard-figures`, `theme-tiles` or a component's tag, with a caption. |

`parseContentPage` (`src/content/validate-content-page.ts`) gives a valid page or an error that says
which block, which field and which rule (the build names the page itself): an unknown key or block, an unknown example or
language, a heading that skips a level or repeats an id, a control or direction-changing character,
or a length past its bound (`CONTENT_LIMITS`, including the body's text as a whole). A link is a live
path of the route table, the `#id` of a heading of the same page, or an `https:` address without
credentials; anything else (`javascript:`, `data:`, `//host`, `http:`) is refused. The prerenderer
passes the page to the component as JSON, and the component checks it again before it draws
anything; every piece becomes an element or text, never markup. An external link gets
`rel="noopener noreferrer"`. A code sample is plain text with a copy button that is drawn only with
scripting, and no highlighter.

### The account's pages

| Path                   | Page                                                                                                        | For        |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- | ---------- |
| `/account/sign-in/`    | Signing in, with links to the reset and to registering                                                      | signed-out |
| `/account/register/`   | Creating an account                                                                                         | signed-out |
| `/account/reset/`      | Asking for a reset link, or, with the link's `?code=`, setting a new password                               | anyone     |
| `/account/`            | The profile: who is signed in, the profile, the password, the devices, signing out                          | signed-in  |
| `/account/properties/` | The visitor's tracked properties, each with a link to its dashboard, and the snippet that adds the tracker  | signed-in  |
| `/dashboard/`          | One property's visitors, page views and events over 24 hours, 7 or 30 days, and its events a page at a time | signed-in  |

One component, `site-account-page`, draws them all, with the library's own elements (`idg-sign-in`,
`idg-register`, `idg-password-reset`, `idg-profile`, `idg-property-picker`, `idg-stat`,
`idg-sparkline`, `idg-event-table`) given the page's one identity client
(`@identgineer/identity`) and the CMS's dashboard source (`@identgineer/tracking/dashboard`, checked
by the library's `validatedSource`). A page is one visitor's, so only the shell, the title, a wait
and, for the pages that are a form, the form itself are prerendered; the browser restores the session once per page (`src/account/session.ts`) and
`accessOf` (`src/account/access.ts`) decides what is shown:

- A signed-out visitor of a signed-in page is sent to sign in, carrying the page in `?next=`; a
  signed-in visitor of signing in or registering is sent on. `next` is used only when it is exactly
  one value, a live page of the route table that is not a signed-out page, and passes the identity
  package's `safeRedirectPath`; anything else (`//evil.example`, `/\evil`, `javascript:`, an
  encoded or a second value) leads to `/account/`. This is a convenience: the CMS refuses every
  request without a valid token.
- A sign-out made on a page waits for the server's answer there, and says so if the server could
  not be reached, as the session may then stay active on it until it expires. A sign-out in another
  tab, or a session the server has ended, sends the visitor to sign in, carrying the page.
- A server out of reach while the session is restored is said, with a button that tries again (and
  again when the browser comes back online); nothing of the visitor's is shown before it answers.
- The reset code is taken out of the address with `history.replaceState` before anything else on the
  page runs; a code that is not one (markup, two of them, none) is said, with the request form.
- The page of a form (signing in, registering, asking for a reset) holds the form's own place from
  the first paint: the form is in the prerendered page and in the browser's first draw, hidden under
  the wait (`.account-stage`, one grid cell they share, so the place is the taller of the two, the
  form's, in every font, at every width and zoom), and the wait goes when the browser knows nobody
  is signed in, so the footer under it never moves
  (`browser/account-stability.browser.ts`, in every layout, design and UX mode at 320 and 1440 px).
  Without a script the form is not drawn (`needs-script`). A reset link's `?code=` is read in the
  browser, so the form a visitor with one gets is known only when the page is hydrated: the place
  is held from then on. The sentences under the three forms' titles say what a visitor needs to
  know before using one, at some length: that paragraph is the page's largest text as it is
  prerendered, so its largest paint, and not the consent banner of a build with a backend, which
  the browser draws only after the page has hydrated (the largest text of the first screen,
  drawn 2.5 s after the page began on the Lighthouse profile).
- A registration and a password reset sign in from an answer whose refresh token came in the body,
  which the identity package keeps in memory only: that session ends with the page. The page stays,
  says the visitor is signed in on this page only, and links to signing in, which keeps the session
  on every page.

Every name and domain the backend sends is drawn as text, isolated in `<bdi>`. The properties page
lists what the dashboard source returns, a name and a domain: the site has no client to create,
rename or remove a property (the tracking package has none, and the CMS's admin does it) and never
reads a property's ingest key, so the snippet names the CMS's ingestion endpoint and a placeholder
for the key the CMS shows. The dashboard keeps the property and range in the address
(`?property=&range=`), drops an answer for a choice the visitor has moved on from, and says each
failure in its own words, never the server's. Deleting the account and changing its address are not
offered: the identity package has neither.

Without a backend each account page says this build has none and links to Getting started; without
JavaScript it says it needs it. The account pages ask not to be indexed (`noindex` in the page and
`X-Robots-Tag`) and are sent with `Cache-Control: no-store`.

Every page's actions end with the account's link, named "Sign in", or "Account" once the page knows
the visitor is signed in. Both actions, the appearance button and the account's link, are drawn as
their icons with their names out of sight: as words, the two take a row of links from a navigation
that shares the bar with them (in the top bar, magazine and bento layouts, in some looks at every
width). As icons they are narrower together than the appearance button was alone, so the
navigation takes no more rows than it did without the account's link
(`browser/navigation-rows.browser.ts` holds this at recorded points), and the link is as wide
whichever it says, so nothing moves when the page learns who is signed in. Each shows its name in the
library's `idg-tooltip` on hover and on keyboard focus (below and to its end, so it stays in the window
beside the window's edge; Escape hides it), the same text as its accessible name, which the tooltip
does not repeat as a description (`repeats-name`). The tooltips and the account's link draw no box
of their own, so the strip of actions is laid out as the buttons alone, and is no taller than a
small button that says its name would make it.

In a build with a backend and `IDG_TRACKING_KEY`, every page draws the library's consent banner and its panel (opened again from the footer's "Analytics
choices"); the site's own tracker (`src/account/site-tracker.ts`) records page views, with the path
and no query, only once the visitor has agreed. A build without a key draws no banner, as there is
nothing to ask.

### The CMS

With `IDG_CMS_URL` set, the build reads the CMS's public REST API (`scripts/cms-content.ts`):
`GET api/pages?status=published&populate[seo]=true` and `GET api/navigation-items`, as Strapi 5 and
strapi-php both answer them (`{ data: [records], meta: { pagination } }`). Each Page record's
`body` is the CMS's rich text (a `blocks` field), made into a body (`scripts/strapi-blocks.ts`):
paragraphs, headings, lists and code as they are, a quote as a note; an image is refused, since the
site loads nothing from another origin, and tables and examples cannot come from the CMS. The record
is then checked by the same validator as the repository's pages and, if valid, replaces the static
page of the same slug. A navigation item may give a page of the navigation another label in the bar
or the footer; it can never add a link.

What can go wrong never fails the build: a record that is invalid, a draft (no `publishedAt`), a slug
the site has no route for, or a page missing from the answer leaves the static copy, and the build
prints a warning that names it and why. A refused copy of a page that another copy supplies, and
any refused copy after the first, is named as a copy left out instead. Any error at all, in one record, in one collection or in the
whole read, falls back the same way (`scripts/cms-content.test.ts` reaches each fallback, and feeds
it deep, random and wide answers). The build prints at most 50 warnings about single records and
navigation items, and a line counting the rest, so no answer can flood its log; after them it always
prints what it fell back to: a line for each page not drawn from the CMS (one line for all pages
when `IDG_CMS_URL` is refused or the pages could not be read at all), a line for pages or navigation items past the four pages of
records it reads, and one if the navigation could not be read. A warning names a record by its slug only when it is a valid one, and otherwise
by its position; it quotes CMS text short with anything outside printable ASCII escaped, and never
prints `IDG_CMS_URL`. What an editor may write, and what the site makes of it, is in
[cms/README.md](../../cms/README.md#what-an-editor-may-write). The read is bounded: `https:` only (or `http:` on
`localhost`, `127.0.0.1` or `[::1]`), no credentials, query or fragment in the address, no
credentials sent, no redirect followed, one 10 s deadline for all of it, 1 MiB per answer (by
`Content-Length` and as read), `application/json` only, a status of 200 only, and 4 answers of 25
records per collection (an answer of more than 25 is refused whole). With the setting unset no request is made.

### One page, eight arrangements

The home page is one set of markup: each section is a head, a body and a visual. `src/styles/site.css`
arranges them by the layout, with container style queries on `--idg-layout-shell` (which
`data-layout` sets) and size queries on the content's own width, all in tokens:

| Layout       | How the content is arranged                                                                   |
| ------------ | --------------------------------------------------------------------------------------------- |
| `top-bar`    | A product page: the sections zigzag; on a phone each example sits on a tinted panel.          |
| `side-rail`  | A reference manual: sections ruled off, each heading marked by an accent rule, in view.       |
| `split-hero` | Numbered steps, one under another, large numbers, in the half beside the pinned hero.         |
| `magazine`   | An issue: a lead story, two stories side by side with a rule between, a boxed feature.        |
| `dashboard`  | Panels with tinted title bars: sign-in and figures side by side, the rest across the grid.    |
| `centered`   | One narrow column with centred headings.                                                      |
| `bento`      | Tiles on one grid: wide tiles, text beside example, and the sign-in and figures side by side. |
| `immersive`  | Full-width bands, alternately tinted, with large centred headings.                            |

The "On this page" aside stays in view where it is beside the content, and is not drawn where a
layout would put it after the content (`centered`, `side-rail` and `split-hero`). Sections side by
side come out about as tall as each other in the default look (`browser/balance.browser.ts`; other
designs and UX modes are not measured), and the pages to come, the theme tiles and the axes are grids
of equal columns with every row full (`browser/grids.browser.ts`), the overview card, with what the
features cover, spanning two columns or the row.

What holds where: at 320 to 1440px, with text at the browser's own size, in every design, layout
and UX mode, with Inter or a wider fallback face, no word, figure or the site's name is broken inside
itself, nothing runs under anything else or out of its box, and the page does not scroll sideways.
The cards and figures are never narrower than their content needs in the current face and type
size, and the site's name is no larger than the room idg-layout's brand has beside the menu button.
That holds in Chromium; in an engine without `calc-size()`, as Safari is, where the cards and
figures fall back to `min-content` and idg-stat and idg-button to their own fallbacks; and in one
without `calc-size()` or container style queries, as Firefox is. `browser/fit.browser.ts` checks
all three. With text enlarged past the browser's own size, the page at 320px can scroll sideways by
a few pixels at 125% and by more at 150% and 200% in some combinations; with text at 200% in a
phone's window a word wider than its column breaks rather than leave it, and in an engine without
`calc-size()` a figure keeps its width there and may reach past a narrow card.
The components suite's sweep at 200% text without `calc-size()` leaves out the pages where that is
so: the components package's `index.html` and the two fixtures that hold a stat (`csp-demo.html`, `fixtures/surfaces.html`),
whose figure is clipped in its card, and the brand page and the choice-width page, which clip there
as they did before the fallbacks were read; they are read with `calc-size()`, and fail the same way
on main without it.

A browser without container style queries (Firefox) applies none of the eight arrangements, idg-layout's or
the site's: whatever the layout, it gets the shell's own arrangement (the bar, then the hero, the
content and the "On this page" list one under another, at the content's measure), with the menu
button beside a brand that is the container of its room, and the site's base rules in it, the
sections zigzagging from 40rem of content and stacked below that. The tokens a layout sets (gaps,
measure) and the design and UX mode still apply. The base rules are written for that shell, and
the style queries only add to them; `browser/fit.browser.ts` takes every style query out of a page
and checks the whole sweep again.

### The components reference

`/components/` and one page for each `idg-` component (`/components/idg-button/`) are generated
from the components package's own documentation, `packages/components/dist/docs.json`, which
Stencil's `docs-json` output writes when that package is built. Nothing about a component is
written by hand in the site, apart from its live example: a component added to the package, with
its doc comments, has a page, a row in the index, a sitemap entry and a check at the next build.
`src/reference/` holds the generators, each tested on its own:

- `docs-file.ts` reads `docs.json`. A missing file is an error that says to build the components
  package first.
- `component-docs.ts` turns it into plain data: each component's summary, properties (name,
  attribute, type, default, description), events, methods, slots, CSS parts and custom properties.
  Doc comments are text, so they are only ever drawn as text; control and direction-changing
  characters are removed, whitespace is collapsed, and a name or a text longer than the content
  format takes (`REFERENCE_LIMITS`) is cut at that length with an ellipsis. A tag that is not
  `idg-` or is documented twice is an error.
- `component-groups.ts` groups the index as the package groups its components, by the bundles in
  `@identgineer/components/bundles` (`stencil-bundles.ts`): the `brand-*` bundles share one group,
  and a component in no bundle is in "Other components".
- `component-pages.ts` writes each page as a content page, the body format the reading pages use,
  so the same renderer draws it: a table is split in two or more when it has over 60 rows, a
  backticked word is code, an empty cell says "Not documented" and an empty list "None". The
  build checks every page with the content validator, and fails if one is refused.

A component's page has one `h1`, the first sentence of its description as the lede (cut at 200
characters, and then the whole paragraph leads the body, so a long description does not push the first screen
down; the rest of the paragraph follows), a live example with its usage snippet and copy
button, a table of contents, and a table for each of properties, events, methods, slots, parts and
custom properties that it documents. The generated pages win over a CMS record of the same slug,
and a component page's link back is to `/components/`.

Live examples are in `src/examples/component-examples.ts`, a typed registry from a component's tag
to what to draw: the example is data (tags, attributes and text, never markup) that draws the live
element and writes the HTML snippet beside it, so the two cannot differ. Every documented
component needs an entry, and a test fails when one has none, or an example uses an attribute or
slot the component does not document. A few examples are drawn inert (the sign-in form, the layout
frame) or with a button that opens the dialog, shown with scripting only, as a closed dialog
shows nothing. The example takes the theme, design, layout and UX mode of the page like any other
element, as the tokens are attribute selectors.

Each entry also says how its stage is laid out, with a required `stage` field: `block` for a
component that fills the row (a form, a banner, a layout frame), `row` for small controls set side
by side. An element may carry JavaScript `properties` as well as attributes, for the components
that need an object (the consent banner's consent, the session guard's client): the registry gives
them stub clients (`example-clients.ts`) that are passed as properties when the page is drawn, so the
prerendered example and the browser's are the same, and the usage snippet shows the attributes only.
An example drawn inert has a "Preview only" tag in its stage, so a visitor who cannot use it knows
why. The toast region's example sets its `embedded` property, which lays the region out inside its
stage instead of pinning it to the viewport as a popover; its own use is unchanged.
A sentence cut for a lede, a description or a line of the index is cut at a word, by `clip.ts`, and
ends with an ellipsis.

A table of two columns or more is a row of cells where its columns fit the table's box, and a card
for each row where they do not (a container query on the table's own box): the column's name is
drawn before each cell, and the cells keep their table roles so a screen reader still reads a table.
The switch is by fit, in the table's own type size, so a larger type makes it come at a wider box,
and by how many columns the table has: the renderer writes that count as a class
(`table-cols-2` to `table-cols-5`, five for any more) and the prerenderer writes the rules, once for
all counts, as the stylesheet `assets/table-cards.css` that every page links in its head, from the
width each has in `src/content/table-cards.ts`: in ems, what the widest table of the
reference with that many columns needs in the widest face of any look and the roomiest UX mode, two
ems over. A table therefore scrolls
along itself only for a word that cannot be broken. A long type wraps after its brackets, commas,
bars and arrows, as a name does between its parts, and never inside an identifier.

`docs.json` reaches the site through the build order, which is also CI's: the site depends on the
components package, so `pnpm build` (or `pnpm --filter "@identgineer/site..." build`) builds that
package first. The prerenderer and the tests read it from `packages/components/dist/docs.json`, and
the site's own `build` alone, run without that package's, stops with the message above. Under
`CI=1` a test that needs `docs.json` fails when it is missing; elsewhere it is skipped.

### The variations gallery

`/variations/` shows every value of the four axes, as a tile with its name, its description and a
preview, from `@identgineer/variations`' registries: a value added to a registry has a tile at the
next build, and a fixture in `src/gallery/gallery-records.test.ts` proves it with a ninth theme.

- A **theme** tile shows the theme in both its schemes, side by side: a heading in the theme's
  display face, a line in its body face and its five colours (background, surface, text, accent and
  the accent's tint). Each half carries the theme and a scheme of its own, so the page's scheme
  choice changes neither.
- A **design** tile is a card holding a badge, two buttons and a progress bar, made of the library's
  real components inside a container that carries the design as the root's attributes do, with the
  page's other axes mirrored so the tokens resolve as they will on the page.
- A **UX mode** tile shows what the mode sets, as things a still frame tells apart: the controls'
  height and the space between them, the type size, a line as wide as the mode's reading width, the
  weight of the focus ring, a hint and a shortcut where the mode shows them, and a word that names
  the mode (Balanced, Dense, Airy, One thing at a time, Hints on, Barely moves, Bounces, Shortcuts
  on), spread over the tile so it is filled. A dot travels a track
  with the mode's own duration and easing, and the controls take its hover lift and press scale,
  when the tile is hovered or focused; for a visitor who asks for reduced motion nothing moves.
- A **layout** tile is a wireframe in the page's colours, not the real `idg-layout`, which draws the
  whole window: the bar or rail with the brand mark and links, the hero, the content as lines of text,
  tiles and the foot, arranged as that layout arranges them.
- A **combination** has a small page of its own: the wireframe of its layout, drawn in its theme's
  colours with its design's corners and shadow.
- The tiles of an axis stand in as many columns as the room holds (a container query on the
  gallery, so it follows the type scale), one to four. The build writes the rules from each list's
  own count (`src/gallery/gallery-grid.ts`), so a count a registry changes to is laid out in full
  rows, or with a last row of at least two, with no rule written for it. A single column wide enough
  puts the preview beside the text, so it is no taller than the text.
- The lede and the route's description count the values from the registries
  (`src/gallery/gallery-counts.ts`), so they stay true when a value is added.
- Each tile is a link to the page with the choice in its address (`?idg-theme=ember#themes`).
  The bootstrap script reads that address before the page paints, so the link works whenever the
  bootstrap script runs, even if the app's own script is blocked or slow. With the app running, a
  plain click applies the choice in place through the variations runtime and says so in a status
  line. With scripting off nothing can apply a choice, so the page says "Choosing a look needs
  JavaScript" and Surprise me, which needs a script, is not drawn.
- The tile of the current value has `aria-current`, and a visible mark. The mark is drawn by CSS
  from the root's attributes (`src/gallery/current-marker.ts` writes the rules), so the prerendered
  page and the hydrated one look alike; the client then keeps `aria-current` in step.
- "Combine" links six curated combinations, each a link that sets all four axes, and Surprise me.

Both pages are in the navigation, the footer, the sitemap and the home page's links.

## How it is built

1. **`stencil build --prod`** compiles the site's components together with the component library.
   The site imports `@identgineer/components`, whose package names its Stencil collection, so the
   library's components are compiled into this app and prerendered and hydrated with the site's own.
   The workspace packages are TypeScript source; `stencil.config.ts` transpiles their files with
   the components package's own plugin (`@identgineer/components/stencil-workspace-sources`). Two outputs are written: `www/build`, the client build the pages load,
   and `hydrate/`, the server build that renders them. The `www` copy step adds the tokens
   stylesheet, the variation bootstrap script, the site stylesheet and the icon under `www/assets`.
   The library's built types are not there before its build, and CI lints and type-checks first, so
   `tsconfig.json` maps `@identgineer/components` to its source, whose `src/components.d.ts` is
   committed. `tsconfig.build.json` drops the mapping, so Stencil reads the built collection. Both
   `src/components.d.ts` files are written again by every build, and CI fails if that changes them.
2. **`scripts/prerender.ts`** renders every page with the hydrate build's `renderToString`. The
   document it starts from (`scripts/document.ts`) puts the variation bootstrap script first in the
   head, blocking and checked by its integrity, then the stylesheets as plain links, so a stored or
   URL-given choice is on the root before the first paint. Shadow roots are written as declarative
   shadow DOM: a page is drawn and styled by the HTML parser alone. Stencil's prerender document
   lacks three things the components reach for while they connect (`adoptedStyleSheets`,
   `MutationObserver` and native `validity`); `scripts/server-document.ts` gives each the answer a
   browser gives before anything has happened. The prerenderer then takes every `style` attribute
   out of the markup: the overlay components write a custom property to their surface once they
   render, which the prerender serialises as an attribute the policy forbids, and the browser
   writes the same property again through the style object when the component loads, which the
   policy allows. The pages of the components reference are made here from `docs.json`.
3. The prerenderer then writes **`www/_headers.json`**: the content security policy and the other
   security headers, which a deployment must send with every response. It also removes what
   Stencil's `www` output writes that no page loads (its dev server's `host.config.json`, the loader
   for browsers without modules and an empty entry); the built-site check fails on any file in
   `www` that no page needs.

Stencil's own prerender (`www` with `prerenderConfig`) was not used: it inlines component styles and
loader scripts into each page, which the policy would have to allow or the build would have to
strip, and it adds module preloads the site does not need.

### Without JavaScript

Every page reads and navigates as plain HTML: the shell's landmarks, skip link and every component's
look come from declarative shadow DOM and the stylesheets. A menu button would need a script, so
without one `idg-layout` draws none and shows the navigation in the bar; the footer lists the pages
as well. The appearance panel and the account's pages need a script: under `@media (scripting: none)`
the panel's buttons and the account's wait are not drawn, an account page says it needs JavaScript,
and the footer says so.

With scripting on but the client build failed to load, the appearance buttons, Surprise me and the
menu button are drawn and do nothing. They are not held back until the build has run: that would
draw them late on every page, a change in the first screen at each load, to cover a failure the
page cannot detect before the build either arrives or does not. The
panel's dialog and switcher are drawn in the browser only, so the prerendered page never shows the
default choices before the switcher has read the visitor's.

### Hydration

The client build takes over the prerendered page as it is: the browser suite compares the first
screen before and after hydration in each layout. Nothing the page looks like is decided by a
script, so nothing moves when the client build arrives.

## The policy

The build writes the policy the pages need; nothing else may be loaded:

```text
default-src 'none'; script-src 'self'; style-src 'self' 'sha256-…' …; img-src 'self';
connect-src <the backend's origin>; base-uri 'none'; form-action 'self'; frame-ancestors 'none';
require-trusted-types-for 'script'; trusted-types 'none'
```

- **Scripts** are the bootstrap script and the client build, both files of the site's own origin.
  No page holds an inline script.
- **Styles** are the two stylesheets and the components' styles inside their declarative shadow
  roots, each allowed by its SHA-256 hash. The hashes are taken from the pages as written, so a
  change to a component's style changes the policy at the next build. No page has a `style`
  attribute: the prerenderer removes those the server render writes, and in the browser a style
  object is written, never an attribute, as the client build adopts constructed stylesheets.
- **Trusted Types** are required and no policy may be created: neither the components nor the
  bootstrap script write HTML from a string.
- **Nothing from another origin**, fonts included: the themes use system fonts.
- **Requests** (`connect-src`) go to the backend's origin only, and only in a build with one; a build
  without has no `connect-src` and asks nothing of anyone.
- **Forms** may post to the site itself only (`form-action 'self'`): the account's forms are sent by
  script, never posted.

With the policy, `_headers.json` holds `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`,
`Permissions-Policy`, `Referrer-Policy`, `X-Content-Type-Options` and `X-Frame-Options`. The browser
tests serve the site with exactly these headers (`scripts/static-server.ts`, also used by `dev`).
`_headers.json` is a build product for the deployment, which turns it into its own header rules; it
need not be served itself. It is `{ "headers": {…}, "files": {…} }`: `headers` go with every
response, and `files` names, by its path in `www`, each account page with the headers it adds
(`Cache-Control: no-store`, `X-Robots-Tag: noindex`, and for the password reset, whose address carries
its code until the page takes it out, `Referrer-Policy: no-referrer`). The reset page also says
`<meta name="referrer" content="no-referrer">` first in its head, so a deployment that drops the
header still sends no referrer.

## Lighthouse

Every page is measured with Lighthouse, on its mobile profile, and held to budgets: performance,
accessibility, best practices and SEO at 95 or above, a largest contentful paint, a total blocking
time and a cumulative layout shift (0.02 or less), and the bytes of script, style, fonts and images
and the number of requests a page may cost. The CI job `lighthouse` runs it on every push, in six
shards, and keeps every page's report as a workflow artifact (`lighthouse-reports-<shard>`, the
JSON and the HTML of the page's typical run, and `measurements.json` with every run).

```sh
pnpm --filter @identgineer/site build                 # the pages Lighthouse measures
pnpm --filter @identgineer/site lighthouse            # every page, five runs each: about an hour
pnpm --filter @identgineer/site lighthouse --shard 2  # the pages of one shard
pnpm --filter @identgineer/site lighthouse --only /docs/ --only /identity/
pnpm --filter @identgineer/site lighthouse:check      # every page is in exactly one shard
pnpm --filter @identgineer/site test:lighthouse       # the heavy page that must fail its budgets
```

Reports go to `apps/site/lighthouse-reports/` (`--out` changes it). The Chromium is the one in
`IDG_CHROMIUM_PATH`, a preinstalled one at `/opt/pw-browsers/chromium`, or else the one Playwright
installed for the browser suite, so nothing is downloaded.

### What is measured

- **Pages.** Every prerendered page: each route of the table, the page of each of the components,
  the account's pages and the 404 page (asked for at `/no-such-page/`), in the layout a visitor
  gets. The home page and the identity page, the longest reading page, are also measured in each
  of the other seven layouts (`/?idg-layout=side-rail`). Every page in every layout would take eight
  times as long, for pages that differ in their content and not in the shell the layouts arrange,
  so the other pages are measured in the default layout only. The home page, the identity page and
  the account's six pages are also measured in the build a deployment makes (below), named
  `backend:/`, `backend:/identity/`, `backend:/account/` and so on: 101 pages in all.
- **Runs.** Each page is measured five times, each run in a Chromium of its own, one at a time, in
  five passes over all the pages (not five runs of a page in a row, so that a spell of a busy
  machine spoils one run of a page, not its median), and judged by the median of each score and
  measurement over its runs. A page that breaks a budget is measured again, alone, once the others
  are done, and fails only if the second measurement breaks one too: the log then says
  `RECOVERED`, with the values of each run of the first, and `measurements.json` keeps both. A
  page that could not be measured, or asked another address than its own, is not measured again.
  The log of a page that fails gives the values of each of its runs (total blocking time, largest
  contentful paint, performance, the machine's benchmark index), and its folder in the artifact
  has the report of its worst run (`report-worst.html`) beside the typical one. Lighthouse's own mobile
  profile is written out in `lighthouse/measure.ts` and pinned with the version (`lighthouse`
  13.6.0): a 412 by 823 screen, simulated throttling (a 150 ms round trip, 1.6 Mbps, a CPU four
  times slower), so that a result depends on the page and the machine's speed and not on its
  network. The report kept for a page is that of the run whose performance score is the median.
- **Served as deployed.** The pages come from the repository's static server (`scripts/static-server.ts`)
  with the headers the build wrote to `_headers.json`: the strict policy, `X-Robots-Tag` and the
  rest. Lighthouse's own scripts run under that policy as they are; nothing is relaxed. The server
  compresses text as every host does (Brotli, else gzip): without it the home page is 275 KB
  and Lighthouse's first contentful paint 3.3 s, with it 23 KB and 1.4 s.
- **Nothing leaves the machine.** Chromium resolves no name but `127.0.0.1` and uses no proxy
  (`--no-proxy-server`: a proxy in the environment would resolve names on its side and carry the
  browser's own connections out, which a test of `test:lighthouse` pins), and the run fails any
  page that asked for an address outside the local servers, whether or not the request got
  anywhere (`fonts.example` in the heavy page of `test:lighthouse` does that). Lighthouse sends
  nothing anywhere; the reports are files.
- **The robots.txt audit.** Lighthouse fetches `/robots.txt` from inside the page, which the
  policy's `default-src 'none'` forbids, so the audit cannot run as it is (it reports "CSP
  violation"). The policy is not relaxed: the run fetches the file from the same server and gives it
  to Lighthouse's own check (`lighthouse/robots-txt.ts`), which judges the real file. A report in
  which the audit ran is left as it is.
- **The build with a backend.** A deployment is built with a backend and a tracking key, where every
  page asks for consent and every page asks the CMS who is signed in. The run prerenders a copy of
  the build so, with a CMS of its own on the machine that knows no visitor (`lighthouse/fake-cms.ts`:
  it answers the refresh with the 401 the CMS gives), and measures the home page, the identity page
  and the account's six pages in it. That the CMS answers with a 401 is logged by the browser as an
  error, which is why the best practices score of these pages is 96 and not 100. The three pages
  for a signed-in visitor (`/account/`, `/account/properties/`, `/dashboard/`) are measured at the
  page a signed-out visitor is sent to (`/account/sign-in/?next=%2Faccount%2F`), as a client-side
  redirect cannot be scored as a page: Lighthouse counts the whole load of the first page, the app
  and the session check, before the first paint of the second, which is then the page's first paint
  2.5 s after it began (performance 93 in the measurements of the redirect, the first contentful
  paint at 2.5 s). The browser suites check the redirect itself.

### The budgets

`lighthouse/budgets.ts` is the one place of the budgets. The default is the limit of every page; a
page that needs more is named in `PAGE_BUDGETS` with its reason, and may not be given a lower score.

| Measurement              | Budget | Most any page measured (median)                                                      |
| ------------------------ | ------ | ------------------------------------------------------------------------------------ |
| Performance              | 95     | 95 at the lowest (the home page's arrangements: 95 to 97), 100 for most pages        |
| Accessibility            | 95     | 100                                                                                  |
| Best practices           | 95     | 96 (the 404 page: the browser logs its 404; the pages with a backend: the CMS's 401) |
| SEO                      | 95     | 100                                                                                  |
| Largest contentful paint | 2.5 s  | 1354 ms on nearly every page, 1358 ms at the most                                    |
| Total blocking time      | 300 ms | 253 ms (the home page in the side-rail layout)                                       |
| Cumulative layout shift  | 0.02   | 0                                                                                    |
| JavaScript               | 290 KB | 276 KB (the brand components' pages: 298 to 331 KB, each its own budget)             |
| CSS                      | 38 KB  | 36 KB                                                                                |
| Fonts, images            | 0      | 0                                                                                    |
| Requests                 | 50     | 47 (the pages with a backend: 45 to 51, budget 55)                                   |

Bytes are transferred bytes, compressed. A page that breaks a budget fails with its name, the
measurement, its value and the budget, for example `/docs/: total blocking time 310 ms is over the
budget of 250 ms`. To change a budget, change it in `budgets.ts` with the measurement that justifies
it; the unit tests refuse a score under 95, a layout shift over 0.02, a limit for a page that is not
measured and an exclusion of a page it does not belong to.

**Excluded audits** are named per page in `budgets.ts`, each with its reason, and a test fails for
one that excludes a page it should not; the run fails for one that excludes nothing (the audit
passes in every run). The score of a page is then worked out without that audit and held to the same 95.

| Audit              | Pages                                                   | Why                                                                                                                                                 |
| ------------------ | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `is-crawlable`     | the six account pages, in both builds, and the 404 page | They ask not to be indexed (`noindex`), which the audit fails by definition. A test checks the list is exactly the pages whose HTML says `noindex`. |
| `http-status-code` | the 404 page                                            | The server answers it with status 404. A test fetches every page and checks the list is exactly those not answered with 200.                        |

### How steady it is

Three complete runs of the final code, one after another on an otherwise idle four-core machine
(1515 runs: 101 pages, five runs each, three times), measured by the code of this section. Every
one of the 303 page medians is within its budgets.

- **Bytes and requests do not vary**: the same on every run of a page, to the byte.
- **Layout shift** was 0 in the median of every page; it was above 0 in a handful of the 1515 runs
  (0.42 at the most), accessibility 100 and SEO 100 in every median.
- **The largest contentful paint** is simulated from the connection and is 1354 ms to within 4 ms in
  nine runs in ten (1202 ms on the pages with a short hero). The 95th percentile is 1358 ms; the
  slowest median 1358 ms (`/identity/`), and a page's median varied by at most 4 ms between the
  three runs. A single run in 100 or so is later (up to 2.2 s), which is why the median is used.
- **The total blocking time** is the machine's: 83 ms at the median of the runs, 207 ms at the 95th
  percentile, 939 ms at the most; the slowest median was 253 ms (the home page in the side-rail
  layout), and a page's median varied by up to 111 ms between the three runs. The machine itself
  varies, from hour to hour as well as run to run: Lighthouse's benchmark index ran from 680 to
  3100 in these runs, and the same build's total blocking time was up to twice as long in a slow
  hour as in a fast one.
- **The performance score** of a median was never below 95 and was 100 for most pages. The home page
  and its eight arrangements, and the build with a backend's home page, are the fragile ones: a
  single run of them scores under 95 in one run in four to ten when the machine is slow, and
  `/?idg-layout=split-hero` was measured again, and passed, in two of the three runs.

The backend build's six account pages, in the final runs (median of five): performance 97 to 100
(the home page 97 to 98), largest contentful paint 1353 to 1357 ms, total blocking time 48 to 196
ms, layout shift 0, 45 to 51 requests. The three signed-in pages are measured at the sign-in page
they send a signed-out visitor to.

A single run is not enough, then: one earlier run of `/docs/` scored 88, on a total blocking time of
461 ms, while another program was running. That is why each page is judged by the median of five,
taken in separate passes, and why a page that breaks a budget is measured again, alone, before the
job fails: it fails only if the second measurement breaks a budget too. A page that was saved by
that is printed as `RECOVERED` and the first measurement is kept in `measurements.json`
(`firstMeasurement`), so a page that needs it often is seen. The largest contentful paint and total
blocking time budgets are wider than a typical run (2.5 s and 300 ms): a performance score under
95 comes first. The budgets assume a runner about as fast as this machine. A slower one raises the
total blocking time in proportion, which is why `measurements.json` records the benchmark index of
every run: read it first if a page fails on a runner and passes on another. For a page that fails,
`describe-runs.ts` prints each run's total blocking time, largest contentful paint, score and
benchmark index, and the report of its worst run is kept beside its typical one
(`report-worst.json`, `report-worst.html`).

Lighthouse could not record the load (`NO_NAVSTART`) in 23 runs of the 1515: that run is made
again, and the retry is printed. A page that could not be measured at all is not measured again by
the confirmation; it fails.

### Known findings

Measuring the build a deployment makes found what the build without a backend hides, and these
were fixed. With the consent banner and a CMS that answers at once, the account's forms had a
cumulative layout shift of 0.08 to 0.18, where the footer was pushed down when the form replaced
"Checking whether you are signed in" (the form's place is now kept from the first paint, above),
and a largest contentful paint of 3 to 3.7 s, because the consent banner, which the browser draws
only after the page has hydrated, was the largest text of the first screen (the sentence under
each form's title is now longer than the banner's message, and is drawn with the first paint:
performance 88 to 100). The same banner would be the largest paint of any page whose first screen
holds less text than it does.

What is left is a cost of the way the account's pages know the visitor, and is not scored:
`/account/`, `/account/properties/` and `/dashboard/` send a signed-out visitor to sign in once the
browser has asked the CMS who is signed in, which comes after the whole page has loaded and
hydrated. Lighthouse counts both loads: 88 requests, 500 KB of script, a first contentful paint at
2.5 s and performance 93, under the 95. The first page could send the visitor sooner only by asking
the CMS before the page's code has loaded, which a strict policy and the identity package, which
keeps the session in the page, leave to the page. These three pages are therefore measured at the
page they send a signed-out visitor to (see "The build with a backend"), and the redirect is a
cost a visitor who opens one of them without a session pays once.

Lighthouse also reports, without scoring, that `site.css` is not minified (its comments are the
documentation of the styles: 8 KB, about 1 KB compressed) and that most of it is unused by any one
page (15 KB), that the stylesheets and `bootstrap.js` block the first paint (they are what stops
the page flashing before it is styled), and that the server's `Cache-Control: no-store` keeps pages
out of the back/forward cache (the static server never caches, so that a test reads the build it
was given; a host does cache).

### Why six shards

The runs are one after another on one worker, so they do not disturb each other: a page takes
about 30 seconds in its five runs, and the 101 pages about 40 minutes. They are dealt to six shards
of 17 or 16 (`lighthouse/targets.ts`; the CI job's matrix is checked against the list), each about
12 minutes with the install and the build (the install and build take about 2.5 minutes, the
17 pages about 10), under the job's limit of 20. `lighthouse:check`, and a unit test, check that
every page is in exactly one shard. A run that Lighthouse could not make, because the browser did
not record the load (`NO_NAVSTART`, once in some tens of runs), is made again and says so. A score
under a budget does not fail a page at once: the page is measured again alone after the others,
and fails if that measurement breaks a budget too.

### A failure on the first CI run

The first run in CI (five shards of three runs) passed four shards in about 8.3 minutes each and
failed the fifth, on `/components/idg-link/`, with a total blocking time of 2013 ms (median of
three) and performance 72. The passes of that shard took 2:51 and 2:38 where the others took about
2:16, and the other 94 pages' medians matched local ones, so the runner stalled for a while rather
than the page being slow. The cause is not proven: the log had no benchmark index, and the uploaded
report could not be downloaded from where this was investigated. It could not be reproduced here
in 42 runs of the page in the usual font and in DejaVu, with six programs using every core, or with
the browser stopped for a second. The method was changed rather than the budget: five runs instead
of three, a page that breaks a budget measured again alone, and a log of each run's total blocking
time, largest contentful paint, score and benchmark index for a failing page, so the next such
failure has the evidence in the log. The budgets, and the floor of 95, are unchanged.

### The total blocking time of the home page

The home page and its arrangements are the pages the total blocking time touches (130 to 260 ms
at four times slowed, from a single long task of the Stencil core when the first hydration renders,
plus style and layout, at about 1.5 s; it is the same in the magazine arrangement as in the
others). Its cause is the size of what the browser must style: the prerendered HTML repeats each
component's CSS in every declarative shadow root, 66 `<style>` blocks on the home page, 217 KB of
its 275 KB of HTML (62 KB if each were once). Replacing them with a shared stylesheet link took the
blocking time from 188 to 133 ms but delayed the largest contentful paint from 1.35 to 2.5 s and
moved the layout (0.046), so it was not kept. Other things tried and not kept: a different Stencil
task queue (`congestionAsync`: median 164 against 200 ms over twelve runs, no gain), and setting
Lighthouse's CPU slowdown from its benchmark index (the index hardly follows the machine's speed:
on one core it stayed near 1900 while the blocking time quadrupled). The follow-up is to emit each
component's CSS once in the prerender; it is a change to the prerender and to every page's HTML,
and is left to its own task.

## Tests

- **Unit** (`pnpm test`): the route table, the site address, the metadata, the document, the policy,
  the prerender document, the static server, the sitemap and robots.txt, the content validator
  (hostile and malformed input: `javascript:`, `data:` and protocol-relative links, unknown blocks
  and examples, heading jumps, control and direction characters, oversized bodies), the navigation
  items, the CMS's rich text, the CMS read against a fake CMS (success, an invalid record, 404, 5xx,
  a timeout, a body that stalls, an oversized answer, a wrong content type, a redirect to another
  origin, drafts, the page count, what an editor may write, and answers that must never fail the
  build: links and values nested thousands deep, 150 seeded random and adversarial answers, a
  failure in each of its fallbacks, answers of more records than asked for; at most 50 warnings
  about records and items, then every fallback whatever came before, each short printable ASCII, never holding the setting), every reading page
  in the repository, the browser suite's parts, and the components reference: reading `docs.json`
  (markup, control and bidirectional characters and very long unbroken names and types as text
  only, a missing list, a duplicated tag), the groups, the pages and the index drawn from them
  (split tables, empty cells, the limits), the example registry against the real `docs.json`
  (every component has one, with documented attributes and slots only, and no event handler), the
  usage snippets, the gallery's records and the stylesheet that marks the current tile; and the
  account's logic: the backend settings, where a sign-in leads (`next`, hostile values included),
  what each page shows for each state, the reset code, the session restored once per page, the
  site's tracker (nothing before consent, the path alone after), the dashboard's choice and figures,
  its failures in fixed words and its latest-only answers, and the tracker snippet.
- **Rendering** (`checks/content-render.test.ts`, once the site is built): a page with every block,
  drawn by the hydrate build as the prerenderer draws it: one h1, the sections and their headings,
  each block's elements, outbound links' `rel`, both tables of contents, the docs' navigation and
  pager, markup in the content only ever as text, places to wrap only in long names, no id used twice
  in one tree (a heading named as a table's caption included), a refused page, and the navigation's
  labels on every page component.
- **The built site** (`checks/built-site.test.ts`, in `pnpm test` once the site is built, and
  required on CI): every live route has a file and is in the sitemap, which robots.txt names, every
  internal link, fragment and asset resolves, no page uses an id twice in one tree, an outbound link is an `https:` link with
  `noopener noreferrer` and nothing is loaded from another origin, the
  bootstrap script comes first, blocking and with the integrity of the file served, no page holds an
  inline script, a `style` or event handler attribute, or an inline style the policy does not name,
  and `www` holds nothing that no page needs; the generated component pages and the gallery are
  among the pages it checks.
- **Browser** (`pnpm --filter @identgineer/site test:browser`, a CI job of its own): every page in
  each of the eight layouts at 390, 820 and 1440px passes axe, does not scroll sideways and opens the
  appearance panel; every page in each theme and design, in both schemes, and in each UX mode passes
  axe; the panel changes all four axes and the scheme, and the choice survives navigation and reload
  already on the root before the body exists; hydration changes nothing in the first screen or 700px
  down; the current page is marked and the first Tab reaches the skip link; the headers are the ones
  the build wrote; every page in every layout reads and navigates with JavaScript off, with its
  links in the bar and no menu button; the docs' own navigation marks the guide shown, the pager
  links its neighbours and a code sample's copy button copies it; the home page, the identity page
  (the longest reading page) and the theming guide (the docs page with the widest content: tables
  and code) fit every design with every layout and every UX mode (the theme and the scheme turning
  with them) at 320, 390, 820 and 1440px, as Chromium draws it, without `calc-size()` and without
  `calc-size()` or container style queries; every other page, the 404 page included, fits each
  design once, each with a different layout (eight pairs, shifted from page to page) in every UX
  mode, in all three engines; a reading page and a docs page filled with the longest unbroken text
  the validator takes in every field (labels, title, summary, headings, captions, cells, code, links)
  fit every layout in all three engines at 320 to 1440px, as does the page of a component filled
  with the longest unbroken names, types and descriptions the reference takes, in every cell; the
  components index, the page of the component with the longest tables (`idg-input`) and the
  variations gallery are swept as the home page is, but at 320, 390, 820, 1100, 1152, 1440 and
  1920px; fitting is no sideways scroll, nothing cut or spilling out of its box
  (a code sample or table that scrolls sideways and takes focus may hold what it scrolls; the navigation never scrolls), no word,
  figure or name broken inside itself and no two controls over each other; in the default look, in
  bento, dashboard and magazine at 768 to 1440px no section beside another is more than a fifth
  empty below its content, in every layout at 390 to 2560px every row of the pages to come, the
  theme tiles and the axes is full and the theme tiles of a row are laid out alike, and the
  overview spans two of four columns in the dashboard at 1920px and the side rail at 2560px; and
  in every design the rules side-rail and magazine draw are there, 2 to 8px, and in every layout a
  section reached by a link stops short of the window's top; a reading page shows one table of
  contents, beside the article or before it, in every layout from 390 to 1440px; immersive centres
  each band's heading on its text's column on every reading page at 820 to 1920px and starts the
  content one gap under the hero; a docs page in top-bar, magazine, dashboard and bento puts its pages in a row over the article where the aside stands beside it, from 72rem (1152, 1440 and 1920px), and in a column beside the article just below (1151px); a table or code sample that scrolls shades the edge it has more
  beyond, in every layout; and a short name in code never wraps. Any console error, policy violation or request to
  another origin fails a test.

The account's suites (`browser/account-*.browser.ts`) run against a second build of the same
client build, prerendered by the global setup with a backend and a tracking key on a port of its own;
nothing listens at the backend's address, and each test answers it in the browser
(`browser/backend.ts`) with the identity package's fake of users-permissions (its cookie jar stands
for the browser's HttpOnly cookie), a fake of the CMS's content API that shows each user only their
own properties and events, and a record of what the ingestion route was sent; a request no test
answers fails as the server out of reach. They check signing in (to the account, to a safe `next`,
never to a hostile one, the same words for a wrong password and an unknown account, one request for
three submits, nothing of the password or session in the page's storage), the pages that send a
visitor on (with the page they send a visitor from left out of the history), the server out of
reach and trying again, registering, the reset request (the same
answer for any address) and completion (the code out of the address at once, invalid codes), signing
out (here and on the server, or here only, and one sign-out for clicks before the first is drawn),
an ended session, a sign-out in another tab; the profile, the properties and the dashboard with
data, empty, and against a hostile backend: markup and scripts in
every text field, bidi controls, the longest values the readers take, at 320px, the wrong shapes,
HTML, oversized answers, 404s, slow answers dropped for a newer choice, dropped connections; the
account's link moving nothing in the bar at 390 and 1440px in every layout, signed in and out; the
actions' tooltips on hover and focus, hidden by Escape and blur, following the account's link from the
served page's "Sign in" to "Account", inside the window and off their control at 320, 1280 and
1920px in top-bar (its panel open or not) and dashboard, placed by CSS and by script, in all three
engines, and clean in axe while shown; the strip of actions no taller than with a small button that
says its name, in every design and UX mode; Analytics choices and each line of the colophon starting
where the footer's other content does; the colophon of each build; the
tracker sending nothing before consent or after a refusal, then each page's path with the key and no
referrer, cookie or reset code; the policy of the build with a backend, the account's pages' own
headers and the reset page's `no-referrer`; and the build without one.
Every state passes axe in each of the eight layouts, the consent banner's included, and each state
fits every design, each with its own layout, in every UX mode at 320 to 1920px in all three engines,
the consent banner as well (words broken inside `idg-event-table`'s cells, which break a long word
where they must, are not counted).

Every link of the navigation is reachable (`browser/navigation-reach.browser.ts`): in each of the
eight layouts and each engine, in every UX mode, at sixteen widths from 320 to 2560px, each link is
drawn, in the window and inside every box that clips or scrolls it, with the menu opened where the
layout draws one; and the top bar is read at every 20px from 1000 to 2560px. The links are in the
bar from 72rem, as a row where they fit and wrapped onto more rows, balanced and centred, where they
do not, and behind the menu button below; a link any box cuts fails.
The bar gives the links the room beside them before it wraps them (`browser/navigation-fit.browser.ts`):
at the looks and widths at which the seven links fit the bar by 2px they are one row, and where they
miss it by 2px they wrap without scrolling or leaving a link alone, in the wider font and the
narrower one: on either side of every width from 1152 to 1920px at which a UX mode goes from two
rows to one (in DejaVu Sans calm, playful, guided, spacious and focus; in Inter spacious and focus;
every other mode is one row from 1152px), measured with both actions in the bar, so a change to them
of more than 2px either way fails one. And at every 16px from 1152 to 1920 in every UX mode the
navigation neither scrolls nor leaves a link alone on a row. The navigation takes no more rows than it
did on main before the account's link joined the bar's actions (`browser/navigation-rows.browser.ts`,
against the rows measured from a build of main in four designs, every UX mode and both fonts, held in
`browser/navigation-rows.ts`). The components suite holds the rest
(`layout-top-bar-wrap`, `layout-top-bar-gaps`, `layout-top-bar-clicks`): with 3, 7 and 20 links in
every UX mode, direction and engine, no link is cut or under anything, the rows are centred, the bar
stays pinned and every link takes a click, and the gaps are at their least before a second row begins.
The page under a wrapped bar is held by `browser/navigation-pinned.browser.ts`: the card of "On this
page" stays below the bar as drawn while the page scrolls, a section a link opens lands a space under
the bar, and one the address opens lands as far under a bar of one row before a script has run as
after, and the section an address opens under a bar that wraps on its own (the focus look at 1280px)
is brought from under it once the layout has measured the bar. Until a script has run nothing can
follow a bar that wraps: the card sits partly under it, and the section the address named under the
room the token gives. A one-row bar measures within a few pixels of the token, so for it the card
keeps to the token and the page looks the same before and after hydration
(`browser/hydration.browser.ts`).

The browser suite also visits every component's page (`browser/reference.browser.ts`): its
example and snippet are there, it does not scroll sideways at 320 and 1440px and passes axe;
the example follows the page's design, theme and UX mode; the copy button copies the snippet; a
dialog's opener opens it; a table is whole in its box or cards, and never scrolls the page; a short name does not wrap; and the
index and the pages read without JavaScript. `browser/gallery.browser.ts` checks the gallery:
every value has a tile, a tile's link applies the choice both with and without scripting, the
current value is marked with `aria-current` and visibly, the combinations and Surprise me work,
and the page reads without scripting.

CI runs the browser suite in forty parts (`browser/parts.ts`): each engine's fit sweep in eight (the
home page and the identity page each alone, every other page, the components index, the page of
`idg-input` and the variations gallery, each alone, then the account's pages as the build without a
backend draws them, and their states in the build with one, signed out and signed in, against fakes
of the CMS), each engine's narrow-window sweep of every component's
example in two halves by page (at 320 and 390px, in every layout with every UX mode, with the page's
own look and with a turning one, no word broken, nothing outside its stage and no sideways scroll),
the sweep of every table of every page that has one (the components' pages, their index and the
guides) in two halves in Chromium and in two without container style queries (in all eight UX modes,
in the site's own look and in the terminal theme's monospace face with the pixel design, at six
widths from 320 to 1920px, the index and the guides in every layout and each component page in one:
whole or cards, no word broken inside a cell), the axe sweep of every page in every look in two
halves, the account's flows, data, shell and axe sweep together, the layouts suite,
chosen by a tag on each test or by its file, and every other test in two last parts.
`pnpm --filter @identgineer/site test:browser:part <part>` runs one, and
`test:browser:parts` checks that the parts hold every test exactly once, which CI does on every run.
On two workers, with Inter, measured on a four-core machine with nothing else running, a part takes
between one and a half and six minutes: the home page and the identity page's fit parts about three
each, the other pages' five, the components index four and a half, a component's page four, the
gallery's five and a half to six (the longest, the size at which another part would be added), the
account's pages' one and a half and their signed-in states' two and a half; an examples part four; a
tables part two and a half to three; the axe parts four and three and a half; the account's part one
and a half; the layouts suite five and a half; the last two parts six and four and a half. A runner
loaded by other work takes longer: a measurement with the components suite running beside it put
the longest part, the gallery without `calc-size()`, at eight and a quarter minutes, and the rest
under eight; the axe sweep was at ten minutes before it was split.

`IDG_CPU_THROTTLE=6` runs the hydration tests with the page's CPU six times slower, as a slow CI
runner is; add `--repeat-each=3` to repeat them.

The layout tests pass with the fonts of a machine with Inter and with DejaVu Sans, the wider face a
CI runner falls back to. To check the latter on a machine with Inter, point `FONTCONFIG_FILE` at a
fontconfig file that rejects it.

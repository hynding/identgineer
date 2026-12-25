# @identgineer/site

The Identgineer website: a Stencil app, prerendered to static HTML, built only from the project's
own components, tokens and variation runtime. Every page re-skins live across the four variation
axes and reads, without JavaScript, as plain HTML.

```sh
pnpm --filter @identgineer/site build         # www/: the pages, assets, _headers.json and .htaccess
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
they are made at build time, one for each component (see below), and join the prerendered files, the
sitemap and the checks. No route is `coming` now; the field stays for the next page a task adds. The
navigation, the footer and the 404 page's list are the same eight pages, the sandbox last. The
account's pages (below) are live routes of the table too, left out of the navigation, the footer,
the home page's list and the sitemap.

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
| `/account/email/`      | With the link's `?code=`, confirming the account's new address                                              | anyone     |
| `/account/`            | The profile: who is signed in, the profile, the password, the address, the devices, signing out, deletion   | signed-in  |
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
  browser, so the page is prerendered with what it draws for each: the warning for a code that is
  not one, the form for a new password (drawn with a code, as it is when the page has one, so
  without the field for one) and the form that asks for a link, each hidden but the last. A script
  inlined into the head (`src/account/reset-mark.ts`) reads the query as the page does and marks the
  root `data-reset-code="code"` or `"invalid"` before the first paint, and the site's stylesheet
  draws what the mark names, so the form for a new password, which is taller, or the warning is in
  the first paint where the page will draw it; the page takes the mark off once it has drawn the
  same, and the footer does not move (`browser/account-stability.browser.ts`, with a code and with
  one that is not, and a unit test holds that the script and the page read every query alike).
  Without scripting the page asks for a link, as before.
- The confirmation of a new address (`/account/email/`) takes its link's `?code=` out of the address
  as the page starts (`src/account/email-code.ts`), as the reset does, and sends no referrer. It has
  no mark: its prerendered page is drawn as for a link with a code, the case a visitor opens, so
  only a link without one changes what is drawn. It confirms when the button is pressed, not on
  load, as some mail filters open links and run their scripts; the outcome takes focus. A confirmed
  change ends every session of the account, this tab's too, and the page says to sign in with the
  new address.
- A registration and a password reset sign in from an answer whose refresh token came in the body,
  which the identity package keeps in memory only: that session ends with the page. The page stays,
  says the visitor is signed in on this page only, and links to signing in, which keeps the session
  on every page.

Every name and domain the backend sends is drawn as text, isolated in `<bdi>`. The properties page
lists what the dashboard source returns, a name and a domain, and creates, renames and removes the
visitor's properties with the tracking package's `createCmsPropertyManager`. It shows a property's
ingest key in a complete snippet when the property is created or when the visitor asks for it, and
drops it from the page once they are done. A removal asks to be confirmed, and the confirmation
counts the property's events as it opens and says, in a status a screen reader announces, how many
go with it, with the consent its visitors gave; when they cannot be counted it says they go however
many there are, and the removal works either way. The dashboard keeps the property and range in the
address (`?property=&range=`), drops an answer for a choice the visitor has moved on from, and says
each failure in its own words, never the server's. The account page (`idg-profile`) also changes
the account's address, which `/account/email/` confirms from the mailed link, and deletes the
account, its properties and their events with it.

Without a backend each account page says this build has none and links to Getting started; without
JavaScript it says it needs it. The account pages ask not to be indexed (`noindex` in the page and
`X-Robots-Tag`) and are sent with `Cache-Control: no-store`.

Every page's actions end with the account's link, named "Sign in", or "Account" once the page knows
the visitor is signed in. Both actions, the appearance button and the account's link, are drawn as
their icons with their names out of sight: as words, the two take a row of links from a navigation
that shares the bar with them (in the top bar, magazine and bento layouts, in some looks at every
width). As icons they are narrower together than the appearance button was alone, so the
navigation took no more rows than it did without the account's link (measured from main at the
time), and the link is as wide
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

The banner is in every page's HTML, last in the shell, drawn by the prerender with its question
(the library's `asking` property) and hidden by `site.css`. The head script (`assets/bootstrap.js`,
below) ends with the tracking package's own reading of whether the tracker will ask
(`consentAskingStatement`: no valid choice of this consent version stored, and no Global Privacy
Control or Do Not Track): when it will, the script sets `data-idg-consent-asking` on the root
before the first paint, and `site.css` shows the banner. A visitor the tracker will ask sees the
banner in the first paint, where it stays when the page hydrates; a visitor who has chosen, or whose
browser sends a privacy signal, never sees it; without JavaScript it is never shown, as nothing is
tracked (`browser/consent-first-paint.browser.ts`, and `checks/consent-banner-build.test.ts` for the
markup of every page). A build without a key has no such statement in its head script, and each
build's pages carry the integrity of their own script.

The statement decides the first paint only. Once the tracker exists, the site's wiring
(`src/account/site-tracker.ts`, with the tracking package's `followConsentAsking`) keeps the mark
following the tracker's consent through its `onChange`: a visitor who withdraws on a page loaded
with a choice stored, or whose choice is cleared in another tab, sees the banner again, and a choice
removes the mark. The banner leaves the mark to the page, as it is the page's stylesheet that hides
it.

Until the page hydrates, the banner's three buttons are drawn unavailable (`aria-disabled`, faded,
at the same size and place and still focusable), as none of them can do anything before the
tracker's consent object arrives; a press then stores nothing. When it arrives they become
available in place, keeping focus, and nothing moves (both states are checked with axe). Drawn late by the browser, the banner was the largest text of the first
screen of the account's forms, painted 2.5 s after the page began on Lighthouse's profile.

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

What can go wrong never fails the build: a record that is invalid, a draft (no `publishedAt`), or a
page missing from the answer leaves the static copy, and the build prints a warning that names it
and why; a record whose slug the site has no route for is left out with a warning. When the answer
holds a page more than once, the first copy that is valid is drawn, a copy after it is named as there
again, and a refused copy is named as a copy left out, except the first refused copy of a page drawn
from its static copy, whose warning says so. Any error at all, in one record, in one collection or in the
whole read, falls back the same way (`scripts/cms-content.test.ts` reaches each fallback, and feeds
it deep, random and wide answers). The build prints at most 50 warnings about single records and
navigation items, and a line counting the rest, so no answer can flood its log; after them it always
prints what it fell back to: a line for each page not drawn from the CMS (one line for all pages
when `IDG_CMS_URL` is refused or the pages could not be read at all), a line for the pages and one for the navigation items when
either goes past the four pages of records it reads, and one if the navigation could not be read. A warning names a record by
its slug when that is a valid one, with its position too when it is a page of the site (so copies of
one page are told apart), and otherwise by its position; it quotes CMS text short with anything outside printable ASCII escaped, and never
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

A page's heading in its hero is never smaller with the text enlarged than at the browser's own
size, from 320px up (`browser/text-size-floor.browser.ts`): a media query in rem tells a larger text
from a narrow window, and the heading is held at the largest it is at 100% in any layout and UX mode
there, breaking inside a word, hyphenated where the language allows, rather than leave the hero up
to 450%. What it leaves: a window of 224 to 319px is not held between 100% and the size at which it
is narrower than 14rem; just above 100% the heading of a layout with wider gutters grows to that
cross-layout size (in the focus UX mode, 24.29px at 100%, 31.68px at 106%); and at 450% the hero's
eyebrow and lede are wider than the hero, which they were before the heading was held.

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

### The sandbox

`/sandbox/` lets a visitor try every component of the library live. Its catalogue is generated at
build time from `docs.json` (`src/sandbox/catalogue-build.ts`): for each component, its group, its
summary, a control for each property by its type (a choice of its literal values, on or off, a
number, or text, with a property that is an address checked as one), the default the documentation
gives, the events it declares, each of its slots with the content its editor takes or the reason
it has none (`src/sandbox/slot-editors.ts`), and the state its reference example starts in, its
slots' content included. A property no control can set (an object, a function, a type that mixes
kinds) is listed with the reason, as is one without an attribute. A test fails if a component of
`docs.json` is missing from the catalogue, a property of one has neither a control nor a reason, or
a slot of one neither an editor nor a reason.

The page draws the catalogue, each name a link to the component's reference page, and a workbench:
a picker, the preview, the controls, an editor of each slot's content and a log of the events the
component fires (the last 50, the newest last). The controls show what the visitor set, not what the
element made of it, as the frame's messages carry nothing from the element but its events, which
the log shows; but an element opened by its `open` property and closed inside the preview (its
`idgClose`) has that property read back, as a dialog has nothing in the preview to open it again:
its control is unticked, and ticking it draws the dialog open again.

- **The preview runs in a frame of its own.** `/sandbox/frame/` is a page of the site loaded in an
  `<iframe sandbox="allow-scripts">`, without `allow-same-origin`, so the frame's document has an
  opaque origin: it cannot read the site's storage, cookies or page, and its requests carry no
  cookie. It builds the preview with `createElement`, attributes and text nodes only (no HTML
  string is parsed), and a link or form in the preview is not followed, so the frame stays on its
  page.
- **They talk by messages only**, a typed and versioned protocol (`src/sandbox/protocol.ts`,
  `idg-sandbox`, version 2). The page sends `render`: the variation to draw in (the four axes and
  the scheme: the page's, with each axis the preview sets itself, below), the preview as a tag,
  property values and each slot's content (`slots`, below), the render's number, and whether to
  draw a new element (`fresh`) or update the one drawn; and
  `measure`, a number alone,
  which asks for the frame's height again and changes nothing in it. The frame answers `ready`,
  `rendered`, `size` (the height its preview needs, its own height and the number of the last
  message it answers), `event` (the detail written out as bounded text,
  `src/sandbox/detail-text.ts`) and `refused`. Each side reads the other's messages as untrusted:
  the page hears only its frame's window from the origin `null`, the frame only its parent from the
  site's origin, and each message is checked whole against the catalogue (the component, each
  property's control, the bounds), or ignored.
- **Slot content is a small tree of data, never markup** (`src/sandbox/slot-content.ts`). A node is
  text or an element of an allowlist: `strong`, `em`, `code`, `span`, `br`, `p`, `ul`, `ol`, `li`
  and a few of the library's components (`idg-icon`, `idg-badge`, `idg-button`, `idg-link`, and the
  items a component holds: `idg-accordion-item`, `idg-menu-item`, `idg-radio`,
  `idg-breadcrumb-item`, `idg-avatar`). Each slot takes a kind of content (a label takes text and
  the inline elements, a card's body paragraphs, lists and a few components, an accordion its items
  alone), and each element its own children. A component in the tree takes only the properties its
  own controls take, by the same rules (an address as a link, a picture one of the samples); no
  element is ever given `slot`, `style`, `is`, `id`, `class`, `srcdoc` or an `on…` attribute, or any
  other, since only the listed properties are set. The tree is bounded, all the slots of a component
  together: 4 elements deep, 64 nodes, 1000 characters in one text and 2000 in all, counted as a
  script counts a string, so a character outside the first 65,536 of Unicode, as most emoji are,
  counts as two (500 such emoji fill a text, and the editor's message says so), and no text
  holds half of a character (a lone surrogate, which an address writes as the replacement
  character, so it would not come back as it went) or a control character other than the tab and
  the line feed (a NUL, a carriage return, the rest of the C0 controls and the delete character: a
  parser of markup drops the first and turns the second into a line feed, as a template compiler
  does that makes a long static tree a string, so a snippet could not say what the frame draws).
  Each is refused where the other is: in the address, in every edit, with a reason the editor
  announces, and on both sides of the frame's protocol. A boolean property is set on the element as
  the property, true or false, since a component made as a form control reads the attribute
  `"false"` as true; a boolean with no default (the one such property is `accessibleExpanded` of
  `idg-button`) has no false to be set to, since the component reads it unset and false apart: it
  is true or unset, unticking its box unsets it, and an address that says `=false` for it is read as
  unset and counted among the settings it did not use. One function
  (`checkSlots`) checks it against the catalogue in the catalogue, the fragment, the editor's every
  edit and the frame, which refuses the whole message for a tree it does not take. A slot without an
  editor says why: a native `<option>` or table, the paired slots of `idg-tabs`, a form control,
  media, a chart, the toasts or consent panel the element draws, and the slots shown only to someone
  signed in or signed out, as the frame gives no client. The frame builds the tree with
  `createElement` and assigns each named slot's top-level nodes to it itself (text in a `<span>`,
  hidden while the text is empty, so a named slot whose one block of text is typed away draws
  nothing, and the slot is left out of the address; the other blocks of a slot, empty ones too,
  stay as the visitor left them).
  On an update (not `fresh`) it replaces only the slots that changed, and changes the text of a slot
  whose blocks kept their shape in place, so what the visitor did in the rest of the preview stays.
- **The editor** shows a slot's top-level nodes as blocks, each with its text (a list's items one
  per line), its properties folded away for a component, and buttons to move it up or down and
  remove it, named with the block and slot; a choice and an Add button add a block of any kind the
  slot takes. An empty slot that takes text shows an empty text block, so typing a button's label is
  as it always was. A move or removal is announced and keeps the focus on the moved block, or the
  next one, in words that name the block, its kind and what is left, and are announced again when
  the same words come twice. An edit that would pass a bound (the tree's, or an address longer than
  the 8,000 characters of a fragment that are read, which multibyte text reaches first) is refused
  whole, never cut: the field goes back to the value the state holds, and a message beside it,
  announced, names the bound. Text holding half of a character, in a block's text or in any
  property's field, the component's or a block's, is refused the same way, and the property keeps
  its value. A field sets no length of its own, as a cut text would be one the
  visitor did not type. A kind of block there is no room for, with the text it is added to hold, is
  not offered: its Add button is unavailable, and says why.
  Each block has a key of its own, which every edit names, so a control fired before the editor is
  drawn again (a key typed just after Add, a button pressed twice quickly) edits the block it was
  drawn for wherever it is now, or none once it is gone. The state opened is the one to show: the
  page counts each state it opens (an address, a component chosen, "Start again"), every control
  keeps the count it was drawn at, and an edit from any control drawn before the latest opening, a
  property's or a block's, a field, a box, a choice or a button, is dropped whole, even where the
  state opened has a control of the same name or a block of the same kind in its place. So no edit
  made to the state before is written over the one opened; once the page has drawn the state
  opened, its controls edit it. The same component's blocks keep their keys where a slot holds as
  many as before, so a block's properties left open stay open where the same element is in its
  place; over another element they start folded away.
- **The variation bar and the width** (`src/sandbox/preview-look.ts`, the bar in
  `site-sandbox-page`). Above the preview, a group named "Preview look" (the `<details>`, named
  once) with a labelled choice for each of the four axes (the eight values the registry of
  `@identgineer/variations` has for each) and the scheme (system, light, dark), each starting at
  "Follow the page", which sets nothing; "Follow the page" as a button puts every choice back at
  once. The bar is a native disclosure, closed until opened, at every width: closed it is one row
  whose summary says the look in words ("Preview look: following the page, Fit"; "Preview look:
  theme Ember, 768 pixels wide"), and in the default look it adds 56 to 61px above the stage (the
  row, 44 to 47px, and the gap after it: 61px at 1440x900, 58px at 1024x768, 56px at 390x844;
  `browser/sandbox-bar.browser.ts` holds it to 64px at 1440x900, 1536x864, 1366x768, 1280x800,
  1280x720, 1024x768 and 390x844). In another design, layout or UX mode of the page the closed bar adds
  from 50 to 100px at 390px and 51 to 76px at 1440px, with the default preview look; a long preview look
  wraps it further, and so does text at 200%. The page's heading is in its content, not a hero, and
  the links to the demos come after the workbench, so the previewed component is whole in the window
  as the page loads at 1280x720, 1280x800, 1366x768, 1440x900, 1536x864, 1920x1080 and 390x844
  (`browser/sandbox.browser.ts`, issue 114). Opened, its eight controls are two rows of four from 64rem of window where
  the sandbox's column is 40rem or more (so each cell holds the follow button's longest word and its
  padding: four columns fit, each control within its cell, from a column of 37.4rem in the widest
  design, Brutalist in the focus mode, its capitals measured without the site's fonts, 36.4rem with
  the text at 200%, and from 32.4rem or less in every other design, so 40rem leaves 2.6rem), with
  their labels a step smaller, and below that, or in a narrower column (a split hero's, at a window
  of 64 to 80rem), in as many columns as fit, one at a phone's width. Open, the bar is taller than
  on main, as the Compare switch takes a line of its own under "Follow the page" where the row has
  no room for both: in the flat design, by 4 to 22px in the top-bar, side-rail, dashboard,
  centred, bento, immersive and magazine layouts at some widths from 1024 to 1920px, 13px in a
  dashboard at 768px and 48px in bento at 320px; in a split hero by 4px at 1440px and 22px at
  1920px, and by 241 to 588px at 1024 to 1280px, where its column is under 40rem and the controls
  take fewer columns. The stage
  is pushed down by their height (156px at 1440px, 155px at 1024px), which is the visitor's own
  doing. The bar is above the stage, in the page and on the screen, so a change of the stage's height
  (a width, a UX mode) cannot move a control in use. Open, the summary is only "Preview look", not
  the look in words, so a look that wraps a closed row cannot move a control in use either (closed,
  an address that changes the default look to a long one moves the stage 50px at 390px, 25 to 26px
  at 600px, 27px at 768px and nothing at 1024px and 1440px, and 153 to 205px at 390px and 49px at
  1024px with the text at 200%, the larger without Inter; `browser/sandbox-bar.browser.ts` holds
  these as the most); the words are for the closed bar, and the stage
  does not move with any choice made with the bar open. A test holds that with a card of long text at
  1440x900, 1280x720, 1024x768 and 390x844, in a long look (graphite, brutalist, split-hero,
  comfortable, light) and at 200% text. Typing in a field of the properties
  leaves as much of the preview in view as the page did, less the closed bar's height. The served
  page and the hydrated one draw the bar at the same height (the summary of the default look is
  known at build time), and a layout-shift observer sees nothing of the bar move; but a shared
  address that sets a look is served with the summary of the default look, which becomes the
  address's words once hydrated, and the row can wrap then (the stage moves by the figures above,
  27px at 600 to 768px for that long look; main moves more for the same address). A control of a closed bar is out of the focus order, and
  the browser's find in the page opens the details itself. Whether it is open is
  the visitor's and is not in the address. The labels say "Preview theme", "Preview design", "Preview layout",
  "Preview UX mode" and "Preview scheme", so none is the name of a control of the site's own
  Appearance panel on the same page. The options are made from the registry, so a value added to it
  is in the bar, and a test names every value of it and the "Follow the page" before. The choice
  is the preview's alone: the page sends the frame the variation to draw in, which is the page's
  (`getVariations()`) with each axis the preview sets, so an axis left to follow the page follows a
  change made with the Appearance control, and one the preview sets does not; a value set to the
  registry's default (the system scheme included, which the frame draws as no `data-scheme`, where
  the page may be dark) is set, not followed. The frame gets no new message and no new field: the
  render carries the variation as before, and the preview in it is the component alone, without the
  look the page keeps beside it in its state. The width is a choice of 320, 390, 768, 1024, 1280 and
  Fit (the default: the frame fills the stage as it always did), and a field for any whole number of
  CSS pixels from 240 to 2560, set when it is committed (Enter, or leaving the field) and never as it
  is typed, so that no prefix of a width is taken for one (from 500, typing 2561 passes 256 and
  would have left the preview at 256); nothing is applied, refused or announced while typing; a
  width committed is set and announced once, and a text that is no width (a number past the range,
  one with a sign, a zero before it, a fraction, an exponent, any other text) is refused whole,
  kept in the field as a draft with the reason beside it and `aria-invalid`, and the preview and
  the address keep the width they had; an empty field is Fit. The page sets the frame element's width, so the frame's window is that wide, to within a device pixel at a fractional zoom, where the browser rounds a window to device pixels, and the media
  and container queries inside the preview answer to it. The stage (`.sandbox-stage`) scrolls
  sideways inside itself where the frame is wider than it, and the page never does: from the first
  width chosen the stage is a region the keyboard reaches (`tabindex="0"`, named "Preview stage"),
  with its scrollbar always there, wide enough to scroll or not, so the stage is as tall at every
  width and the width moves nothing below it; from Fit to a width it gains the scrollbar's thickness
  once, where scrollbars take room (overlay scrollbars take none). What is above the stage (the
  heading and the picker) and the stage's own width do not move with any choice. A width is a
  structural change, measured from the most like a property (above): the page sends the frame the
  state again, measured, with the frame at its new width, and the frame's own reports of its window
  and its content, which it makes whenever either changes, give the height; nothing is inferred
  from when they arrive. Choosing another component, or trying one from the catalogue, keeps the
  look (the viewport is the visitor's, not the component's); "Start again", and any address opened,
  give the look they hold, which is none unless the address names it.
- **No flash of another look.** The frame is hidden until it says it has drawn what the page sent,
  in the page's variation; until then a note says the preview is loading, or that it could not draw
  the settings. The frame's own note goes in the same change that draws the preview, by its
  stylesheet, so the preview never moves up as it goes, out of view too, where the browser puts the
  frame's renders off. A frame that says nothing at all for eight seconds after the page has
  hydrated (its script never ran) leaves a note that the preview has not started, needs a browser
  that runs scripts in a sandboxed frame, and that each component's reference page shows it; a
  message from the frame later puts it right. It follows a change of the page's variation at once.
- **Browsers.** The suite runs in Chromium only. Firefox and Safari are not run: what the sandbox
  relies on there (a sandboxed frame with an opaque origin, `postMessage` with its `origin`, CORS
  from `null`, `Cross-Origin-Resource-Policy`, and the frame's policy) they have had for years, but
  that is not checked by a test. The fit sweep's engines without `calc-size()` and container style
  queries stand for their CSS, as everywhere on the site (below). Trusted Types is a second guard
  only: an engine without it ignores that part of the policy, and the frame parses no HTML string in
  any browser.
- **Its height is its content's, within two bounds** (`src/sandbox/frame-height.ts`): at least
  128px, which a button's preview fits in every look, and at most four fifths of the window's
  height, so the whole frame fits in the window with the site's bar above it, a phone on its side
  included; a preview taller than that scrolls inside the frame. The frame reports the height its
  preview needs once the element has rendered the state (an element drawn before renders a changed
  property after it is ready, so the frame waits until the renders the components have queued by
  then are done; not for one queued later, as by a child whose code first loads after a change of
  the same element, by an asynchronous lifecycle hook, or by a render the components' queue puts off
  to a later frame when it runs out of time in one; the report that render's resize brings is then
  taken as any later one) and whenever it or the frame's own height changes: the preview's box and,
  below it, the sideways scrollbar of a preview wider than the frame (a word longer than a line).
  The height shown is a function of the last report and the bounds alone, with no state inferred
  from how reports follow each other, so content that grows or shrinks by itself (a text area that
  grows as lines are typed, a transition, text added in steps) moves the frame by as much and can
  hold it nowhere; there is no feedback to run away, since a preview that takes the frame's height
  (a cover as tall as the screen, `idg-layout`) only reaches the most and stops there. So that such
  a preview has one height however it was reached, the page measures every new state (another
  component, a property, the variation, a block added, moved or removed, but not a slot's text
  alone), and asks the frame for its
  height again (`measure`) when the most changes, from one known height: it gives the frame the
  most, keeps the stage at the height it showed and cuts the frame to it, marks the stage as
  measuring (`is-measuring`), and takes the first report of that render or request made with the
  frame nearer the most than the height it had before. A report made before the frame was given the
  most, as it can be when the frame renders before its own resize, is not taken, so the measure ends
  at the report its resize brings, which a slow or loaded machine may make some way after the frame
  said it had drawn; a test that reads the frame's height brings it into view and waits for that
  mark to go, not for the draw. Nearer, not at: the browser lays a frame out in whole device pixels
  and gives its height in whole CSS pixels, so on a zoomed page or a dense screen the frame given
  the most says a few pixels off it, and a change smaller than a device pixel is never reported. So
  a report within 8px of the most always ends the measure, one within 8px of the height before never
  does while the two are more than 16px apart, and while they are 16px apart or less, which no
  report can tell apart, the first report ends it; no measure waits for a height the frame cannot
  say. A change of the most never sends the state again, and a later state sets only the properties
  that differ from the one before, so what the visitor did in the preview (an item opened, a box
  ticked, a dialog closed) stays through both. So setting a control to the value it already has, a
  text, a choice or a switch, does nothing, even where the visitor has changed that property inside
  the preview. Opening a state ("Start again", Try on the component already open, or an address of
  the same state) draws a new element instead (`fresh` in its `render`), so it restores the example
  and undoes what the visitor did. A preview that takes the frame's height is then the most in one
  visible step, from any height before at least 16px from it, and the same at that state opened
  directly; text typed into it moves nothing. Limits: a preview that takes a fraction of the frame's
  height less than all of it (none in the catalogue does) shrinks towards a height its fraction and
  padding settle at, in steps; the browser may put off rendering a frame of another origin while it
  is out of view (Chromium does once the page has been laid out), so a state drawn then is rendered,
  reported and measured when the frame comes into view, in one step from the height shown before;
  and a menu or tooltip opened near the bottom of a short preview has only the frame's height to
  open in.
- **The state is in the address's fragment**:
  `#v=1&component=idg-button&prop.variant=danger&slot=Save` (`src/sandbox/state.ts`). A default slot
  of one text is `slot=`, as before slots held trees, so older links open as they did; any other
  content is the slot's tree in a compact JSON form (an element is its tag, its properties if it
  has any, then its children), in `content=` for the default slot and `content.<name>=` for a named
  one: `content.header=[["strong","Hi"]]`. It is read as untrusted text: an unknown component opens
  the first one, and a property the component has not, a value its control refuses, or a slot's
  content it does not take or past the bounds is left out, and the page says how many settings it
  left out. A property-based test writes and reads back 2000 random trees exactly. `component=`
  alone opens that component as its example starts. The preview's look follows the content, only
  where it is set: `preview.theme`, `preview.design`, `preview.layout`, `preview.ux` and
  `preview.scheme` (each a value the registry has for it) and `preview.width` (a whole number from
  240 to 2560, written as digits alone: `0320`, `320.0`, `3e2`, `+320` and ` 320` are not widths),
  as in `#v=1&component=idg-card&preview.design=glass&preview.width=390`. Fit and following the
  page are the default and are not written; the format is still version 1, and an older link opens
  as it did. Each key is read on its own, as every other: one given twice, with a value the registry
  has not (another axis's, or in another case), or out of range is left out and counted in the note
  of settings that could not be used, and the rest are kept; a hostile value never throws, and
  nothing read is written back in another spelling, so the address a state writes reads back as the
  state. Every control of the bar goes through `tryEdit` with the opening it was drawn in, so a
  control drawn before an opening edits nothing, and an edit that would take the address past its
  length is not made and says so beside the control. The width field's refused text is an edit of
  the kind `width-refused`, which changes nothing in the state and is made or dropped by the same
  rule, so that a field drawn before an opening leaves no draft in the one opened, and an opening
  clears the draft. A link shares
  a state. The fragment is read in the browser, so the page is prerendered with the first
  component's workbench, and a link that names another component replaces it as the page hydrates,
  which moves what is under it once (a layout shift of 0.011 to 0.038 at 320px and 0.002 to 0.026 at
  1440px, measured with `idg-card`, `idg-accordion`, `idg-input` and `idg-table` in the address; a
  link to another state of the first component moves nothing, and Lighthouse measures the page
  without a fragment). Each component's controls take a height of their own, so holding the tallest
  one's place would leave every other a gap. Every edit from a control names the component it
  belongs to and goes through one function (`tryEdit`), which drops an edit for a component no
  longer open, refuses one past a bound or whose address would be longer than is read, and says
  which, and throws rather than make a state the address would refuse, so a control drawn for the
  last component cannot write into the next and every state the editor makes opens from its link
  (a property-based test of random edits at the bounds, with multibyte text, `"` and `\`, holds
  each address within the bound and reads it back exactly).
- **Addresses.** A property that is a link (`href`) takes `http:`, `https:` and relative addresses.
  Other schemes (`javascript:`, `data:`, `blob:`…), control-character tricks and `//host` are
  refused, in the controls, in the fragment and in the frame; text typed into a field is drawn only
  while the field holds a value it takes, and the property is unset while it does not, so the part
  typed before a refusal (`javascript` before `javascript:`) is not kept.
- **Pictures.** A property that is a picture the element loads (`src`) is a choice of three sample
  pictures served for the sandbox (`src/sandbox/pictures/`, copied to `assets/sandbox/`), or none,
  and the catalogue, the fragment and the frame take exactly those paths, so the preview asks no
  other origin and loads nothing a visitor names. An identity element's picture (`avatarSrc` on
  `idg-profile` and `idg-user-menu`) has a reason instead of a control: the element draws it only
  for someone its client has signed in, and the frame gives it no client.
- **Without JavaScript** the workbench is not drawn: the page says the preview needs JavaScript, and
  the catalogue's links lead to each component's reference page, which shows it with an example.
- **Snippets** (`src/sandbox/snippets/`, the panel in `src/components/site-sandbox-snippets/`). Under
  the workbench, the component and settings that are open are written as HTML, React, Vue and
  Angular, in the tabs of `idg-tabs`, with a Copy button. Each writer takes the state, the
  catalogue's entry and the catalogue, and returns the code and short notes on the framework's
  versions (React 19 sets a prop of a custom element as a property where the element has one,
  earlier versions only set attributes; Vue needs `isCustomElement`; Angular needs
  `CUSTOM_ELEMENTS_SCHEMA`). A note under the tabs says that React, Vue and Angular use the custom
  element directly until the wrapper packages exist. The snippets cover the whole of what the
  slot editor can set: text in the default slot, text and elements in the named slots (an element
  of a named slot carries `slot="name"`, text in one is in a `span` that does, as the preview draws
  it), elements inside elements as deep as the editor allows, the properties of an `idg-` element
  inside a slot by the same rules as the element's own (an Angular property bound where Angular
  remaps its name is written as an attribute), `br`, and lists. Text is escaped at every depth by
  the syntax it lands in, and white space is kept as the preview keeps it: JSX, Vue and Angular
  drop a line break between elements, so a run of elements is written one to a line and a run with
  text in it stays on its line. A snippet pasted is meant to give the DOM the preview draws, and the
  tests hold that with stand-ins for the frameworks, written for them: random slot content built
  from the catalogue (texts that split a delimiter across two included) is written by each writer
  and read back to the tree the frame draws, the HTML by happy-dom's parser, JSX by the TypeScript
  compiler's transform run with a factory that builds elements, and the Vue and Angular templates
  by a small reader that follows their interpolation, whitespace and binding rules (and fails on
  an interpolation that is not a string, or on a block or brace Angular would read). These are not
  the frameworks: the snippets were also run by hand, during review, in real React 18 and 19, Vue
  with and without `isCustomElement` and Angular, with nested and named slots and hostile text at
  depth, and that check is not part of the suite or of CI. Texts side by side are one text before a
  writer sees them (a `{` ending one and `{ x }}` starting the next would be an expression in
  Vue), and a text is written as it is only where every character is inert beside any neighbour: in
  Vue and Angular no brace, and in Angular no `@`. The one-line HTML snippet of a tree is left as
  it is: a line break between elements would add a text node to the DOM it gives.
  The panel is mounted by `site-sandbox-snippets-gate` when it comes within 1200px of the
  window (or at once without `IntersectionObserver`, or at the "Show snippets" button, which then
  moves focus to the open tab; a visitor who reached the button or the stand-in's region while the
  scripts were on their way is moved, as the stand-in goes, to the open tab or to the snippet's
  region, and one who is elsewhere is left there); the heading and the note are always in the page. Until the panel
  is mounted the page draws four labels with the measures of the tab list (`.skeleton-*` in
  `sandbox.css`), a box and the Copy row (the real button, disabled). The box the snippet and its
  notes scroll in has one block size (`--sandbox-snippets-box`: 12rem at least, more as the text
  size grows), whatever the panel holds, and the tab list and the Copy row take whatever height the
  design, layout, UX mode and text size give them outside it, so no design can squeeze the snippet
  away; it is a region the keyboard reaches, and a line of the snippet scrolls sideways in its own
  region inside it. Mounting therefore changes nothing outside the panel: the mounted panel is
  drawn out of the flow, unseen, until it and its tabs are drawn, and only then does the stand-in
  go. Tests hold the box at 12rem or more, clear of the tab list and the Copy row and scrollable to
  its last line, in every design and UX mode (and the layouts in turn) at 320, 390, 768 and 1920px
  and at 100% and 200% text; hold the skeleton's list, box and Copy row where the mounted ones are
  in every design, layout and UX mode; hold the page's height through mounting and every tab at
  three widths and two text sizes; and count no layout shift where a stand-in observer reports the
  panel near while it is in view. A find in the page does not find a snippet before the panel is
  mounted. Every value is written by one of the functions of `escape.ts` for the syntax it lands in
  (an HTML attribute, HTML text, a script's string literal, JSX, a Vue or Angular template, where
  `{{ }}`, `{` and `@` are read before the text is), and a value the syntax takes as it is stays as
  it is. The snippet is drawn as text in `pre`, never as markup, and copied with
  `navigator.clipboard.writeText`; where that is missing or refused the snippet is selected and the
  status says to copy by hand. The tab is the visitor's own preference, kept in `localStorage` and
  not in the address (a link to a state does not choose a framework for whoever opens it); it is
  read after the first render, since tabs given another tab than the first as they are first drawn
  keep the first tab's `aria-selected` (issue 103). Its limits: the framework facts are those of the versions named
  in the notes, and the snippets are not compiled by those frameworks here. A text with a character
  that the writers still write as an escape (the line and paragraph separators, the C1 controls,
  a space a template would condense) is kept, as the state holds it. An empty text of a named slot
  is written as the hidden empty span the frame draws for it (`<span slot="header" hidden>`),
  which a component counts as the slot's content as it does in the frame.
- **Accessibility notes.** Each component's source says, in four tags of its doc comment, its role
  and semantics (`@a11yRole`), its keyboard use (`@a11yKeyboard`), how it is named (`@a11yName`) and
  what its author supplies (`@a11yAuthor`). Stencil carries a custom tag of a component's comment
  into `docs.json` as `docsTags`, with no step of ours; `readComponentDocs` reads them, the reference
  page writes them under "Accessibility" after the example, and the catalogue carries them to the
  sandbox, which shows them beside the controls (the frame's copy of the catalogue leaves them out).
  `packages/components/checks/accessibility-notes.test.ts` fails a component without all four. The
  text was written from reading each component's code, and a change to a component's behaviour is
  a change to its notes.
- **Token inspector** (`src/components/site-sandbox-inspector/`, `src/sandbox/inspector/`). The last
  thing on the page, a native `details` ("Token inspector", closed) under a "Tokens" heading, lists
  every design token of `@identgineer/tokens` (140) with the value it has in the look the preview is
  in now, in the groups the package gives them (its generated `./manifest`, made by
  `pnpm --filter @identgineer/tokens generate` from the same sources as the token names, which a
  test holds equal), with a filter by name (every word, in any case, a pasted `var(--idg-…)` taken as
  its name; the text is not in the address), the number shown, a swatch for a colour or gradient, and "Copy"
  for a name as `var(--idg-…)`, announced in a status region, with the name selected to copy by hand
  where the clipboard is missing or refuses. A value is read where the browser resolves it: a hidden
  element in the page carries the preview look's five attributes (`data-theme`, `data-design`,
  `data-layout`, `data-ux`, and `data-scheme` unless the preview's scheme is the system's) and each
  token is read from its computed style, so the values are the preview's and not the site's own
  (the page's attributes are the visitor's). It reads the look it is given (`readTokenValues(host,
look, tokens)`), so another look can be read the same way. The tokens' stylesheets select by those
  attributes and every token that is set from another is set on the same element as the one it is
  taken from, so none is only to be had on a document's root: all 140 resolve on the element (a
  design's brand corners resolve their `var()` fallback in the browser), and one that is empty would
  be listed as "not set". What is resolved and what is shown as written: a custom property's
  computed value is the text its look writes with `var()` replaced, so `light-dark(a, b)` and
  `color-mix()` would still be there, and a reader could not tell which colour the preview's scheme
  makes of them. The manifest therefore says which tokens are a colour (the 35 of type colour and
  four typed `string` that hold one colour in every design: the border, control border, surface
  background and surface border colours), a shadow or a gradient (a `kind`, generated with the
  list), and the probe puts each through the property that takes such a value (`color`,
  `box-shadow`, `background-image`) and shows what the browser makes of it, under the probe's own
  scheme (the look's, whatever the site's is). A colour the browser gives as `color(srgb …)` (a mix,
  or the pick of a `light-dark()`) is written `rgb(R G B / a)` with whole numbers and an alpha of at
  most three decimals, inside a shadow or a gradient too (`readable-colours.ts`; other colour spaces
  and the browser's own `rgb()` stay as given); a colour written as a plain hex is shown as it is
  written; and "written as" is added, muted and read once after a comma as "…, written as …", only
  where what the look writes has a function in it (`light-dark()`, `color-mix()`, `calc()`), not
  where it is the same colour in another notation. A value breaks at its own punctuation, after
  `(`, `,`, `/` and the hyphen of a word (`with-breaks.ts`), before it breaks inside a word. Every other token (a length with `clamp()` or `vw`, a font, a duration, a
  number) is shown as written with `var()` replaced, since what it comes to depends on where it is
  used; the section says so in a line. The filter is by name only, as the issue asks, and does not
  look in the values. Tests hold every shown colour, shadow and gradient equal to the frame's own
  document's resolution of the same property in four looks in both schemes, with the site's scheme
  and the visitor's set the other way, and none containing `light-dark(`, `color-mix(` or `var(`;
  and every written form equal to a value worked out independently from the built stylesheets.
  A test reads the same values independently, from the built stylesheets by
  hand, for eight looks in light and dark. The look is the bar's (or the page's, while the preview
  follows it), so the list changes as the bar, the address and back and forward do, and says which
  combination it shows ("theme Ember, design Flat, layout Top bar, UX mode Comfortable, scheme as the
  system sets it"); the visitor's own colour scheme is followed where the preview's is the system's.
  Open or closed is the address's `inspect=1` (only that spelling; anything else is dropped and
  counted with the other unusable settings; it is not part of what the frame is sent, so opening it
  asks the frame to draw and measure nothing). A swatch's colour is set on a custom property with
  `style.setProperty` once the element is in the page, so no markup of the page has a `style`
  attribute and the policy is as it was; every text is a text node (no `innerHTML`, no `eval`);
  nothing is stored or sent, and the clipboard is touched only on a press. To browse: a row is a
  name, its value and Copy on one line where the room is, and wraps by the room it is given (an
  intrinsic flex layout, no query), a name breaks after a hyphen (`wbr`) before it breaks inside a
  word, the filter has the count beside it where there is room and its band is a line or two, and
  at 1440x900 more than eight whole rows are in view at once and at 390x844 four or more, which
  tests hold.
  Nothing moves as it opens: the box the list is in (a region the keyboard reaches, 70% of the window's
  height between `24rem` and `48rem`, on the box's own surface) is drawn by the page at its one block size with the loading words, with
  the tokens, and with the few a filter keeps; the section is the last of the page, so what arrives
  is below everything drawn; and the closed disclosure is in the prerendered page at its final size.
  Its code and its stylesheet (`sandbox-inspect.css`, written by the prerender without its comments
  and linked by nothing) are fetched as it is first opened, by the component itself, with a failure
  said and one more try on closing and opening again. Its limits: with scripts on but the component's
  file not arriving, "Loading the token inspector…" stays; the values under the visitor's own
  reduced-motion, more-contrast or forced-colors setting are those the browser gives with it on, as
  the preview has them, and are not read for a setting the visitor has not made.
- **Compare** (`src/sandbox/frame-sides.ts`, `src/sandbox/inspector/differing.ts`, the compare
  parts of `src/sandbox/state.ts`). A "Compare" switch in the look bar's panel, beside "Follow the
  page", draws the preview a second time in a second look: a second bar ("Second look", with the
  same five choices and its own "Follow the page") and a second stage, showing the same component,
  properties and slots. Where the preview's column is `44rem` wide or more (a container query on
  the sandbox, in rem) the two stages stand side by side, each under its own bar; under it the
  second bar and stage are stacked below the first. The width is shared: both frames take the bar's
  width, or fit. The second frame is the same document as the first (`/sandbox/frame/`,
  `sandbox="allow-scripts"`, no `allow-same-origin`, the policy as it was) and is not in the page,
  and nothing of it is fetched, until Compare is on; turning it off takes the element out. Its code
  is in the page's own chunk (the state, the side keying and the second bar), and the inspector's
  part is in the inspector's chunk, fetched as before when it is opened.
  The page hears the frames through one handler and the same typed messages: `sideOf` takes the
  message's `event.source` and its origin, which must be `null`, and finds the side whose frame's
  `contentWindow` it is; a message from any other window (a third frame of the same document, the
  page itself, a frame removed) is dropped before it is read. Each side has its own view (shown,
  refused, silent, and its height in the same bounded design, `reported` and the measure), so a
  frame's `ready`, `rendered`, `refused`, `size` and `event` change only its own side: one frame
  cannot draw, size, refuse or log for the other. Each frame is sent only its own look
  (`frameState(state, side)`), never the other's or the compare setting. While comparing, each
  logged event says its side ("First look: …", "Second look: …"). The page's one log keeps the
  last 50 events of each look, so a side that logs many in a row pushes out only its own older
  entries.
  In the address, `compare=1` turns it on, and `compare.theme`, `compare.design`,
  `compare.layout`, `compare.ux` and `compare.scheme` are the second look's choices, read like the
  `preview.*` keys (one value the registry has, given once; any other spelling, `compare=0` or
  `compare=true` among them, is dropped and counted); `compare.*` without `compare=1` is dropped and
  counted too. They are written after `preview.width` and before `inspect=1`, so a state's address
  reads back as the state; reload, a shared link, and back and forward restore both looks.
  The token inspector, while comparing, shows the values of either look (two radios, "the first
  look" and "the second look", and the look in words), marks each token whose shown value differs
  between the two with a bordered mark whose text is ", differs between the two looks" (read by a
  screen reader, not a colour alone), and has a switch to list only the tokens that differ, with
  their number. Turning Compare off returns it to the single look.
  Nothing above the stage moves as Compare is turned on or off (turning it on by hand moves what
  is below the first stage, as the second look is drawn there). A link with `compare=1` moves
  nothing as the page loads, the two looks stacked or side by side: the arrangement follows the
  root's compare mark, `data-sandbox-compare`, and not the page's markup. A script inlined into the
  sandbox page's head (`src/sandbox/compare-mark.ts`, written there by the prerender, 373
  bytes, held under 400 by its unit test) sets the mark before the first paint when the address's fragment turns the view on, and
  the page keeps it equal to its state from then on (set or removed at each render, and removed
  when the page goes), so a change of the address before or after hydration, back and forward
  among them, leaves no place held for a look that is not drawn. Until the page has drawn the
  second look, its place is held by the preview's own `::before` and `::after`, each as large as
  what the page then draws there: the second bar closed (its name alone; the second bar's words
  are hidden whenever it is closed, in every arrangement) and the second stage at its frame's least
  height, 128px, inside the stage's border (the border width taken as a length through a registered
  property, as a design may give it as a bare `0`, which a sum in `calc()` refuses), or around the
  note, whichever is the more. Stacked, they are the preview's third and fourth rows; side by
  side, they share the second bar's and stage's cells. They are there only once the first stage
  has arrived whole, its note (its last part) with it: a browser paints a page that is still
  arriving, and stacked, a place held under a first stage not yet there, or not yet its full
  height, would move down as the stage came. Their text is there for its size only and is not
  read: the bar's is hidden, and the stage's has an empty alternative (`content: "…" / ""`), so
  assistive technology reads the first stage's loading note once (a browser without alternative
  text for `content` keeps the declaration before it and reads the note twice until the page
  hydrates). The script reads the fragment as the page's
  state does for the one key it needs: at most 8,000 characters, `component` given once, `v` once
  as `1`, `compare` once as `1`; a unit test runs it against the state's own reading over one
  table of fragments. It does not know the catalogue (its 62 names would cost every visit to the
  page bytes for a link that is wrong), so a link naming a component the sandbox does not have is
  marked, and the page removes the mark as it hydrates: that link, and only a malformed one, moves
  what is under the preview, once. The browser tests hold that case too, so the place is never
  left held.
  The panels under the preview (properties, content, events and the accessibility notes) take as
  many columns as the width holds, up to four, and the same number however many of them the browser
  has yet (`auto-fill`, each column at least the wider of `--idg-size-m` and a quarter of the row),
  so a page painted while it is still arriving, as on a slow connection, puts each panel where it
  stays; an `auto-fit` grid spread the first two across the row, then moved them as the third came.

The frame's page is prerendered like the 404 page, outside the route table: it is not in the
sitemap, asks not to be indexed, and opened on its own says what it is for. Its document has no head
script and loads its stylesheets with `crossorigin`, as its opaque origin needs (below). The
sandbox's code and stylesheet load on its two pages only.

### The identity demo

`/sandbox/identity/` runs the whole account flow with the library's own elements (`idg-sign-in`,
`idg-register`, `idg-password-reset`, `idg-profile`, `idg-user-menu`, `idg-session-guard`) and the
real `@identgineer/identity` client, against a backend that is a function in the page. The route has
the sandbox as its `parent`, so it is not in the navigation, the footer or the home page's list (a
ninth link would change every layout's rows); the sandbox page and the features page link to it (a test of the reading
pages requires a link to every live page from their text), and it is in the
sitemap, the prerender, every sweep and Lighthouse. Its stylesheet, `src/styles/demo.css`,
is linked by this page alone (`assets/demo.css`); the tracking demo's is that file's rules followed by its own, in one file. The page is served under the site's usual
policy: no header of its own, `default-src 'none'` and no `connect-src`, so it could not reach a
server if it tried.

**The mock** (`src/sandbox/mock-backend/`, a TypeScript module of the site, not a package). The page
uses `createMockBackend()`, which gives a `fetch`-shaped function, `reset`, the request log, the
mail outbox and a demo helper to sign in another device. The client is given that function as its
`fetch` option (`src/sandbox/identity-demo/demo-client.ts`); the page's own `fetch` is never replaced
or patched, and no request is opened. It serves the routes the identity package is tested against:
register, sign-in, refresh (by cookie or body), sign-out, the session list and revoking a session,
password reset by mailed code, password change, `users/me` and the profile routes. It answers as
the identity package's fake of users-permissions does, step by step (below), with these known
differences and no others:

- a body over 65,536 characters is refused with 413 (the fake has no limit);
- the throttle is on by camis' defaults (the fake's own default is no throttle);
- a reset code runs out after 10 minutes (the fake's never does; both take it once and replace it by
  a newer one);
- it does not serve the email-confirmation routes (404; the fake does when asked to) and every
  provider route answers "This provider is disabled" (the fake's providers are a setting; with none,
  the same);
- it does not keep a device id: a sign-in's `deviceId` is ignored, the session list does not carry
  one and a sign-out by device is not a scope it knows (the fake keeps and honours them);
- it holds at most 20 accounts, and 20 sessions for an account (below);
- the identifiers of its sessions and tokens, and the dates, are its own, and an access token is not
  a JWT (the fake's is, in one mode): the tests compare them by shape and by whether they change, not
  by value.

- _Rules it enforces:_ the validation of each field (including the 72-byte password limit and the
  length limits in characters), taken names, a bearer token that is checked on each route, sessions
  that belong to one account (another account's session id is a 404), and a refresh that is refused
  from another origin. Access tokens live 600 seconds. A reset code is eight characters, lives 10
  minutes, works once, and a newer code to the same address replaces it. Throttling, as camis'
  defaults are (`CAMIS_AUTH_THROTTLE_PER_MINUTE`, and the identity package's fake for refreshes and
  the address): 10 a minute for one name on each of sign-in, registration, recovery, reset and
  password change, 50 for one address, and 60 failed refreshes, answered 429 with `Retry-After`. They
  are not smaller than a real backend's, so a wait a visitor sees is one a real backend would ask
  for; the client throttles itself too, with a backoff after three wrong passwords, so reaching a
  server's limit takes right ones or other routes (a test says why).
- _What it keeps, and how much:_ a refresh opens a successor session as the fake and camis do (a new
  id and secret, the device and sign-in time of the first, the access tokens issued for the first now
  acting for it; the replaced session is no longer listed, its refresh token is refused, and ending
  its id still answers 200 and ends nothing, as on the real API), and an account's sessions,
  replaced ones included, are kept to 20, the replaced dropped first and then the oldest, with their
  access tokens, but never the session that is in use: a sign-in or a refresh that would go over the
  limit drops another (a refresh moves the access tokens to its successor first), and the page's
  "Sign in on another device" is refused at the limit, with the button marked unavailable and the
  reason said beside it; the access tokens that ran out are dropped whenever one is issued; the page holds at
  most 20 accounts, and a registration past that is refused with a 507 `InsufficientStorageError`. The client maps a status
  it does not know to "Something went wrong. Try again later." and never passes on what a server
  says, so the page says the rest itself: by the register form, "the demo holds 20 accounts" and to
  choose Start again (a 400 `ApplicationError` would have been read as "check your email", which
  would say something false). The page lists the limits.
- _Hostile input:_ a body over 65,536 characters is refused with 413, a body sent as something
  other than JSON to one of the writes camis' `StrapiJsonBody` guards with 415, and a body of any
  type that does not parse is read as an empty one, so the route names the fields it lacks (400
  `ValidationError`), as the fake does; every other route reads the body whatever its type, as the
  fake does, a route the backend does not have, or a known route under another method, with a 404, and
  every account name, address and throttle key a visitor can choose is a key of a `Map`, never of an
  object, so `__proto__` is a name. (Fields are also read as the body's own properties; since no field
  the backend reads is named like a member of `Object.prototype`, no test can tell that from a plain
  read, and none claims to.)
- _Memory only:_ accounts, sessions, tokens, mails and counters are in the closure of the backend
  and are gone with the page. A password is kept as a salted SHA-256 digest (`crypto.subtle`), never
  in clear. That is a stand-in for the demo, which only keeps it from ever holding what a visitor
  typed; it is not how a backend should store passwords (it has no work factor: a real one uses a
  slow password hash such as bcrypt or argon2), and the page says so. The request log keeps the method, the route template (`/api/auth/sessions/{sessionId}`)
  and the status of the last 100 requests, and the page lists 30; no body, header, token, code or
  address is in it. Time and identifiers are injectable (a manual clock and counters in the tests),
  and throttling waits and code expiry use that clock.
- _What the client persists, and how the demo is cut off from it._ The identity client stores
  nothing in the browser itself (its tokens are in its closure), and reaches outside it in four
  places: the refresh cookie (a `fetch` with `credentials: "include"`), a `BroadcastChannel` (named
  `identgineer-identity` by default, which every client of the origin shares), `navigator.locks` (the
  lock that serialises cookie requests across tabs) and the window's `online` event. The demo's client
  has the mock's `fetch`, so its cookie is the mock's own in-memory jar and no browser cookie is set
  or read; a channel name of its own with a random part (`identgineer-sandbox-identity-demo-<uuid>`),
  so that no other client, in this tab or another, hears it or is heard; `locks: null`, so nothing of
  the demo can hold up a real session's refresh; and `onOnline: null`. A visitor's real session and
  the demo never touch.
- _What the page shows._ A notice that this is a demonstration and nothing is sent anywhere, the
  demo account's credentials (`demo`, `demo@example.test`, `demo-password-1`: public), the forms
  while nobody is signed in, the profile with its sessions while somebody is, a button that signs in
  another device (an extra session with a name such as "Safari on iPhone"), the mails (each code
  with its state: usable, expired, replaced or used), the requests, and "Start again", which
  disposes the client, resets the backend and starts a new client. Third-party sign-in and passkeys
  are listed as not in the demo, with the reason: the first sends the browser to another site and
  back to a real backend, which the page's policy cannot reach, and the second has nothing to run
  on (the client only detects support, the CMS has no such endpoints, and a function in the page
  cannot honestly stand in for the device that holds a passkey, or for a server).
- _In a build with a backend,_ the shell's own account link and tracker still make their requests
  (restoring the real session, the consent), as on every page; they are not the demo's. The browser
  test that no request leaves the page runs on the build without a backend.

**What the tests cover.**

- `src/sandbox/mock-backend/*.test.ts`: each rule above, with the whole answer asserted; hostile
  input (wrong methods, malformed JSON, huge bodies, prototype keys, missing, forged and another
  account's tokens and session ids, bodies that are not objects, unknown routes, aborts and a reset
  during a request); the real identity client run against the mock; and a differential test that
  sends one scenario of about a hundred requests to the mock and to the identity package's fake
  (`createFakeIdentityApi`) and expects the same statuses and bodies, errors in every word, and
  sequences (`mock-backend.sequences.test.ts`) that compare, after each step, the session list as
  the client sees it (how many, which is current, whether each is the one listed before or a new one)
  besides every status: a sign-in, refresh, list, ending the id from before the refresh and a call
  with the new token; two sign-ins and ending the other; a refresh token used twice; a refresh while
  a second device is signed in; a reset, with and without a refresh before it; a password change.
  That is how the mock is held to the identity package's contract: the differential tests against
  the package's fake, and the real identity client run against the mock. The mock is therefore held to the CMS only through the fake.
  The package's own contract test (`camis-contract.test.ts`) reads the strapi-php contract in a
  checkout of camis (`CAMIS_DIR`) and checks the fake against it, and its live agreement test needs a
  running server. Both are written against the fake's inspector API and a test harness the package
  does not export, and the first needs a camis checkout, so neither is run against the mock.
- `src/sandbox/identity-demo/*.test.ts`: the client touches no global `fetch`, `BroadcastChannel`,
  `navigator.locks`, storage, `document.cookie` or window listener; the channel name differs for each
  client; and the states of the mails.
- `checks/identity-demo-build.test.ts`: the built page, its stylesheet that no other page loads, the
  link from the sandbox, no header of its own and no `connect-src`.
- `browser/identity-demo*.browser.ts` (the `identity-demo` part): the whole flow (register, sign out,
  sign in, edit the profile, add and end a session, reset with the mailed code, the old and the new
  password) with Playwright's request events on the context, which see every request the browser
  makes, the site's own origin included. After the page has loaded, the first flow makes only
  requests that are each a `GET` to the page's own origin for a script `/build/p-<hash>.js` or
  `/build/p-<hash>.entry.js` (the code of a component, fetched the first time it is drawn), with no
  query, no body, no `Authorization` or `Cookie` header and the type "script", and there is at least
  one; a second round of the flow, with every component loaded, makes none at all. The page's notice
  says the same: nothing is sent to a server, and the browser may still fetch more of the site's own
  script files the first time it draws a part of the page. Nothing is preloaded to remove those
  requests, since the build splits one chunk for each component; no password, code or token in the address, the log,
  the storage or the console; the code's ten minutes, replaced codes, "Start again"; the channel,
  locks and storage; a hostile name drawn as text; the fit at 320px and at 200% text in every design
  with every layout and two UX modes of each pair, in the states that fill the page most; the fit at
  320px, and at 390px for half of the pairs, with the text at 200% as the browser's setting makes it
  (`setBrowserTextSize`, the default font size, which is how the repository defines 200% text; the
  sweep above sets the size on the root element, which a rule in `rem` follows and a browser setting
  is not), for every UX mode in every layout with a design, a theme and a scheme turned with the
  pair, and for every design in the narrowest column (bento with focus), where no word is broken inside itself and nothing is
  cut, spilled or overlapped in what the demo draws (the words inside the library's own alerts, the
  forms, the profile and the menu are the components' reflow suite's); the notice that another
  device signed in, which is derived from the sessions the account has and so goes when the device's
  session is ended, is not shown to another account after a sign-out and not after a password reset
  (`identity-demo-state.browser.ts`); and "Start again" by keyboard: the focus stays on the button,
  and each restart is announced in a status line made anew, so the same words are heard again; and
  axe in every layout, light and dark, in five states.

The headings are sized to their column (`17cqi` at most), the lists of what the demo leaves out have
no indent, and the steps give theirs up for the same rule once the text is enlarged on a phone (a column under 12rem wide, which follows the browser's text size and not a UX mode's), with their text sized to the column where a UX mode's type scale makes a word wider than it, text breaks with `overflow-wrap: break-word` (which, unlike `anywhere`, does not narrow a
box until its words are cut) and a route or an address offers places to break at (a route after `/` and `-`, an address after `@`
and each `.`, a time at its space; the reset code, eight characters, at none), the grids and the
notice may shrink below their longest word, so a word is broken inside itself only where it cannot stand alone on a line, and then rather
than left to run out of its box. At 320px with
the browser's text at 200% the whole page, the site's footer, still scrolls sideways (by 31px on
`/sandbox/`, 92px on `/features/` and 14px on this page); that is the site's and is the same on the
main branch (a74c93b: 31px and 92px on the two pages that exist there), so it is not held here.

Not covered: Firefox and Safari, and the identity package's contract against a real CMS, which the
mock is held to only through the fake.

**Its bytes** (`node lighthouse/run.ts --only /sandbox/identity/`, full Chromium, five runs, bytes as
gzip transfers them): 265,307 of JavaScript in 45 requests (the default allows 295,000 and 55), 43,892
of CSS, a layout shift of 0, performance 100 and TBT under 70 ms. The CSS is over the default 40,000, so
the page has its own entry in `PAGE_BUDGETS` (44,000), with the reason beside it: the page loads a
fourth stylesheet, `demo.css` (named `identity-demo.css` until the tracking demo shared it), 1,161 bytes as gzip (served without the comments of its source, which saved about 1,000 bytes of gzip), and each file cost the site's response
headers, about 4 KB then (a page's; other files now have short headers of their own, "Shared hosting"), on top of the three stylesheets' 38.5 KB. The table cards' stylesheet is linked
by every page of the shell (a build check holds that), and a rule added to `site.css` would be loaded
by every page, so the page keeps its own. Two things keep the script small: the prerendered page
draws none of the forms, the profile or the menu (they are drawn in the browser once the client has
asked who is signed in, so the page's HTML is 72 KB, not 137 KB, and does not repeat their styles),
and the page asks for the session through `restoreSession`, as the account's pages do, which keeps
that module in the chunk it shares with the identity client: the page's first version imported the
client without it, the bundler split that module into a chunk of its own, and every visit to
`/sandbox/` fetched one more file (50 requests and 295,060 bytes, over its 295,000). The sandbox is
now 291,016 bytes of JavaScript in 49 requests and 61,977 of CSS, against 290,485, 49 and 61,977
before the demo: the 531 bytes are the demo's route in the route table every page's code shares,
the sandbox's link to it, and the dialog's and the consent banner's rules, which this branch changed
in the library (40 of them). No budget was changed.

Because the prerender leaves the account block to the browser, the block (`.demo-account`, the menu
and the forms or the profile) has a minimum height of 30rem (480px at the browser's size), which is
a little more than the sign-in form takes at 1280px in the comfortable UX mode (under 480px) and less
than it takes in the soft and spacious ones (502px) and in glass and focus (600px), where the forms
arrive a little taller than the minimum and move what is below by the difference, which is below the
first screen (the layout shift measured is 0 in all eight modes). Where the minimum is enough, the mail, the requests and the rest below it are where they will be once the
forms arrive. The hydration test (`browser/hydration.browser.ts`) masks `.demo-account` as it masks
the sandbox's preview, since that is drawn only by a script by design; the mask's place is still
compared, so a block that grew or moved on hydration fails it. In a narrower column or at larger
text the forms are taller than the minimum, and the content below them moves down when they arrive.

Mutation checks made by hand (a change to the source, the tests run, the change undone): taking
out `locks: null`, `onOnline: null`, the channel name, the sign-in throttle, the code's expiry
instant, the single use of a code, the replacing of an older code, the marking of a used code, the
digest, the body limit, the refresh cookie's origin check, the used, replaced and expired states of
a mail, and the rule that a request under way when the backend is reset fails, each made a test fail.
So did, for the later changes: a refresh that keeps the session id, a replaced session that can
still refresh, access tokens not moved to the successor, the list showing replaced sessions, no
purge of expired access tokens, no cap on an account's sessions, a cap that drops the sessions in
use before the replaced, a reset that leaves the replaced sessions, no account limit (checked before
the digest and again after it), the limit off by one, the refresh cookie kept from a request that
did not include credentials, every route insisting on JSON, no route insisting on it, malformed JSON
refused again, the other-device notice not tied to the account or to the browser's own session, a
throttle limit of 11, 60 for an address or 30 for refreshes, and in the browser the Start again button
inside what is remounted, a restart status that is not a new node, a notice that is never cleared,
headings not sized to their column, code that breaks anywhere, routes with no places to break at, and
the lists with their indent (the last seven by the browser tests). Four of those survived at first
and a test was added for each: the reset that leaves the replaced sessions, the account limit checked
before the digest (a registration past the limit costs no salt), the cookie jar and the second check
for a taken name (two registrations of one name that arrive together make one account). Two kinds are
not caught, and cannot be: the own-property reads of fields noted above, which no input can tell from
plain reads, and each of the four places that check a reset alone, which the others cover (removing
all of them is caught).

### The tracking demo

`/sandbox/tracking/` runs the library's tracker behind its consent components, against an ingest
endpoint and a dashboard source that are functions in the page. It is built as the identity demo is:
the route has the sandbox as its `parent` (in no navigation, footer or list of the home page), the
sandbox, the identity demo and the features page link to it, and it is in the sitemap, the prerender,
every sweep and Lighthouse. It is served under the site's usual policy (no header of its own,
`default-src 'none'`, no `connect-src`).

**What is real.** `createTracker` from `@identgineer/tracking` records, queues, batches, retries and
withdraws; `idg-consent-banner` and `idg-consent-preferences` ask and record the choice;
`createCmsDashboardSource` reads the figures and the events; `idg-stat`, `idg-sparkline` and
`idg-event-table` draw them. **What is a stand-in** (`src/sandbox/mock-collector/`, a module of the
site): the endpoint judges a batch in the order the CMS's ingest does (media type, size, batch, key),
against the package's 120 shared batch vectors; keeps the events it accepts, de-duplicated by id (it remembers the newest 1,000 ids it has seen, and the real endpoint refuses every id it ever stored), with
the time corrected for the sender's clock, the visitor's `user` never kept, a referrer's host only where the CMS keeps one (a name of the shape of a domain, never an address), and only the declared
events and properties; and answers the dashboard's three reads in the CMS's shapes, with its
summary's buckets and counts. The tracker is given the endpoint's `fetch` and `sendBeacon`, its own
in-memory storages and page environment (`src/sandbox/tracking-demo/`), no cross-tab channel and a
clock it is told about: it never touches the page's `fetch`, `sendBeacon`, `localStorage`,
`sessionStorage`, `BroadcastChannel`, locks or cookies, and the site's own consent choice and tracker
are neither read nor changed. A browser privacy signal (Global Privacy Control, Do Not Track) is the
visitor's own and is honoured, read where the tracker's own page reads it (the navigator's `doNotTrack` and
`msDoNotTrack`, the window's `doNotTrack`, the navigator's `globalPrivacyControl`). The page's address is fixed
(`https://shop.demo.example/shop/`). Both consent components are given every label (`consent-labels.ts`), so
none of them says "this site" or "your browser" of what the demo keeps in its own memory, and the demo's
buttons are named so that they differ from the site's own banner's in a build that tracks itself.

**What the page shows is read, not inferred.** The waiting events are those in the tracker's stored
queue, which `queue-view.ts` reads back from the key the tracker writes; the events in flight are those
of requests the endpoint has received and not answered (the answer is delayed by a fixed 600 ms of the
tracker's clock); the delivered are those the endpoint holds that are no longer in the queue; the
drops are what `onDrop` reported. The visitor can take the network down (the tracker holds events and
does not try), have the endpoint answer 429 with `Retry-After: 10` (the tracker waits as told, even if
the throttle is lifted at once), withdraw consent (the queue and everything stored go, and nothing
waiting is sent), call the endpoint by hand with text that is not JSON, a batch over the cap and a key
it does not know (each answered as the real endpoint does, and the answer said once in a status under the
buttons, or that the call failed while the network is down), and "Start again". The dashboard is
fixed to one property and the last 24 hours, since the events are minutes old.

**Caps** (stated on the page): the endpoint holds 100 events, remembers 1,000 ids and lists 50 requests, the
tracker queues 25 events or 12,288 bytes in a storage of 20,000 characters, and the page lists 20 drops.

**Hydration.** The page is drawn on the server as a new session shows it (`initial-state.ts`, held equal
to what a new session says by `initial-state.test.ts`): the consent question (the library's `asking`), the
network and event buttons, the empty lists, the three figures at zero and the table with no row. The script
then finds what is there, so no block holds room for what comes later and none moves when it runs. The
preferences are a dialog (the banner's "Choose" and the page's "Demo choices" open it) drawn by
the script alone, out of the section's flow, so they take no room. Two things are not the same before and
after the script, and are not hidden: the consent question's three buttons are drawn unavailable until the
tracker gives them a consent object (the same size, so the hydration screenshot test masks those buttons and
nothing else), and under a browser privacy signal (Global Privacy Control or Do Not Track) the question is
replaced by a line saying the signal is honoured. That line is shorter, so the banner keeps the height it was
drawn with (its own, not its block's, so that the "Demo choices" button beside it stays where it was drawn;
set through the style object, as the policy forbids a style attribute), and nothing below it moves. The hold
is let go only when the window's width changes, which lays the page out again; a change in height alone, as a
phone's address bar makes, keeps it, since the shell does not anchor the scroll and a release above the view
would move what is in it. Start again draws a new banner and gives it the same height. The site's head script
could draw the line from the first paint
instead, but it reads the signals only in the build that tracks itself and only to withhold the site's own
question, so a page that relied on it would move in the other build, and reading them in every build would
add bytes to every page's head script and so to every page's budget. The cost is blank space under the line:
about 190 to 210px at 100% text (about 360px in the pixel design's focus mode), 361px at 1440x900 at 200% text, and 695 to 798px at 200% text on a phone. The shift test holds the
page's script back until the page has been painted and scrolled to the top, the consent block, the dashboard
and the bottom of the page (each of which it checks has scrolled), and, with each of the two signals on, to
the network section and the consent block. It then counts every layout-shift entry of the whole page,
whatever its source, from the moment the script is let go (what the shell moves while it loads before that is
issue 112's), at 390x844, 1024x768 and 1440x900.

**Tests.** `src/sandbox/mock-collector/*.test.ts` and `src/sandbox/tracking-demo/*.test.ts` (judgement
against the shared vectors and hostile input: huge bodies, malformed JSON, the wrong media type,
prototype keys, lone surrogates and control characters; the session with a manual clock);
`checks/tracking-demo-build.test.ts`; and `browser/tracking-demo*.browser.ts` (the `tracking-demo`
part, about five minutes on two workers): the flow with a frozen page clock moved by the test, what
the page leaves alone (from before its first script, in both builds: the storage methods and getters,
cookies, channels, locks, history, console, `fetch`, `sendBeacon` and XHR are wrapped and listed, the only
use being the variations bootstrap's one read, the privacy signals' reads, and in the build with a backend
the site tracker's own, named; and no request but the site's own files), the consent components' words in
every state, the site's own consent in the build with a backend, status
regions that are in the accessibility tree while empty and announce each press once, focus, axe in
every layout, light and dark, before a choice and after a visit, the fit at 320px in every design
with every layout (and at 200% text) and in every layout with every UX mode at the browser's 200%
text size, that the narrow-column rules (the steps, the notes, the names and the headings) are in force
nowhere at 100% text in any of the 512 looks at 320px, and a layout shift of 0.

The consent components return focus to the page's main landmark after a choice, and look for it with
`document.querySelector`, which does not see into the layout's shadow tree; so focus fell to the
body. The page puts it on the heading of its consent section instead, after a choice made in the
banner and after one saved in the preferences dialog that the banner opened. The library's defect is
not fixed here.

**Its bytes** (`node lighthouse/run.ts --only /sandbox/tracking/`, full Chromium, five runs): 274,624 of
JavaScript in 47 requests, 44,100 of CSS, a layout shift of 0. The CSS is over the default 40,000, so the
page has its own entry in `PAGE_BUDGETS` (44,200) with the reason beside it: it loads one stylesheet of its
own (7,305 bytes: the identity demo's rules followed by its own, built in one file when the page is
prerendered, so that the page costs the response headers of four files, as the identity demo's does).

## How it is built

1. **`stencil build --prod`** compiles the site's components together with the component library.
   The site imports `@identgineer/components`, whose package names its Stencil collection, so the
   library's components are compiled into this app and prerendered and hydrated with the site's own.
   The workspace packages are TypeScript source; `stencil.config.ts` transpiles their files with
   the components package's own plugin (`@identgineer/components/stencil-workspace-sources`). Two outputs are written: `www/build`, the client build the pages load,
   and `hydrate/`, the server build that renders them. The `www` copy step adds the tokens
   stylesheet, the site stylesheet and the icon under `www/assets`.
   The library's built types are not there before its build, and CI lints and type-checks first, so
   `tsconfig.json` maps `@identgineer/components` to its source, whose `src/components.d.ts` is
   committed. `tsconfig.build.json` drops the mapping, so Stencil reads the built collection. Both
   `src/components.d.ts` files are written again by every build, and CI fails if that changes them.
2. **`scripts/prerender.ts`** first takes out the chunk Stencil writes for global scripts, which
   the site has none of: a function that does nothing, which every page fetched, and which the
   entry now declares itself (`scripts/empty-chunks.ts`; a build that names it any other way is
   refused). It renames each chunk of the client build by a digest of the
   bytes it is served with (`scripts/content-names.ts`, below under the headers), then writes the
   stylesheets and the head script, so that every page can give the integrity of each file it
   loads, and renders every page with the hydrate build's `renderToString`. The document it starts
   from (`scripts/document.ts`) puts the head script, `assets/bootstrap.js`,
   first in the head, blocking and checked by its integrity, then the stylesheets as plain links, so
   a stored or URL-given choice is on the root before the first paint. The prerenderer writes that
   script (`scripts/head-script.ts`): the variation bootstrap's text
   (`@identgineer/variations`' `bootstrapScript()`), then the statement that marks a visitor the
   consent banner will ask (above, "The account's pages"), which a build without a tracking key
   leaves out. Shadow roots are written as declarative
   shadow DOM: a page is drawn and styled by the HTML parser alone. Stencil's prerender document
   lacks three things the components reach for while they connect (`adoptedStyleSheets`,
   `MutationObserver` and native `validity`); `scripts/server-document.ts` gives each the answer a
   browser gives before anything has happened. The prerenderer then takes every `style` attribute
   out of the markup: the overlay components write a custom property to their surface once they
   render, which the prerender serialises as an attribute the policy forbids, and the browser
   writes the same property again through the style object when the component loads, which the
   policy allows. The pages of the components reference are made here from `docs.json`.
   Every page gives the integrity (SHA-384) of each file it loads: its head script, its
   stylesheets and the client build's entry carry an `integrity` attribute, and an import map
   (`<script type="importmap">`, the first script of the head, `scripts/subresource-integrity.ts`)
   gives that of every chunk the entry imports, at once or later, and of the token inspector's
   stylesheet, which the inspector adds as it is opened and checks by it
   (`src/sandbox/inspector/load-stylesheet.ts`). A browser refuses a file whose bytes differ.
3. The prerenderer then writes **`www/_headers.json`**: the content security policy and the other
   security headers, which a deployment must send with every response. It also removes what
   Stencil's `www` output writes that no page loads (its dev server's `host.config.json`, the loader
   for browsers without modules and an empty entry); the built-site check fails on any file in
   `www` that no page needs. Last, it writes each page with the policy it is served with stated in
   its own markup (below, "The policy").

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
script, so nothing moves when the client build arrives. The one thing only a script draws is the
sandbox's preview, which the frame draws once the page tells it what to; the check masks it, so its
place is still compared.

The first paint waits until the shell's header is whole: every page's head says
`<link rel="expect" href="#header-end" blocking="render">`, after its scripts, and the shell draws
an empty element with that id right after the last of the header's items (`src/shell/first-paint.ts`).
The shell's own tree comes before what is slotted into it, so without the wait a slow connection or
a slow CPU paints the header without its brand, navigation and actions, which then push the page
down as they arrive (issues 112 and 140; `browser/parse-steps.browser.ts` holds the document before
each step the parser can stop at and allows no layout shift). Past the element the page paints as
it arrives. Chrome and Edge wait, from version 124; a browser that knows neither `rel="expect"`
nor `blocking` (Firefox, Safari) ignores the link and paints as it did without it. A page whose
marker is missing is painted when its parsing ends, and Chromium sets no time limit on the wait: a
connection that stalls before the marker leaves the window blank as long as it stalls, as one that
stalls on a stylesheet does. The marker is about 17 to 19 KB into each page as gzip transfers it
(68 to 85 KB of HTML), and 46 KB into the sandbox's, after its catalogue.

The home page's first paint also waits for its hero's actions: its head names a second element,
`#hero-end`, which the hero draws right after them. Each action is a button whose icon comes before
its label, and a button painted with its icon alone is narrow, then widens and may move to the next
row as its label arrives (issue 149; the button's own rule keeps one that has nothing in it yet
unseen, and `browser/parse-steps.browser.ts` holds the page before the icon and before the label).
The hero is the first of the page's content, so the paint waits for little more than its text.

What comes after the marker is laid out where it will stay. The home page's hero has its columns
before its showcase arrives (at most two, so its text keeps the one it has beside the showcase), and
a hero still arriving starts where it will once whole rather than centred on what has come (the
immersive layout), its showcase laid out unseen until the hero is whole (beside the text it is
centred on the row, so it would move up as each card came). The content's and the related items' regions are not drawn until their own
content has come, nor the footer's: empty, under a hero still arriving, they would be pushed down
the window as it came (issue 140).

## The policy

The build writes the policy the pages need; nothing else may be loaded:

```text
default-src 'none'; script-src 'self' 'sha256-<the import map>'; style-src 'self' 'sha256-…' …; img-src 'self';
connect-src <the backend's origin>; base-uri 'none'; form-action 'self'; frame-ancestors 'none';
require-trusted-types-for 'script'; trusted-types 'none'
```

- **Scripts** are the bootstrap script and the client build, both files of the site's own origin,
  each checked by its integrity. Every page holds one inline script, its import map, which runs
  nothing and is allowed by its SHA-256 hash; the sandbox's page holds one more, its compare mark
  (above), and the reset page one more, its code's mark (above), each allowed in that page's policy
  alone by its hash (below). The `Integrity-Policy` header
  (`blocked-destinations=(script)`) has a browser refuse any script without an integrity, or asked
  for without CORS, so the bootstrap script is a CORS request (`crossorigin="anonymous"`). Browsers
  enforce it for scripts alone: Chrome and Edge from 138 and Firefox from 145, with partial support
  in Safari 26, by [caniuse](https://caniuse.com/mdn-http_headers_integrity-policy_blocked-destinations_script),
  which lists no browser that enforces it for
  [stylesheets](https://caniuse.com/mdn-http_headers_integrity-policy_blocked-destinations_style)
  (Firefox has it behind a setting). Chromium 153 and 157, as the suites run them here, refuse a
  script without an integrity and say that `style` is not supported. So the header names no
  stylesheets, whose links are checked by their integrity all the same. `require-sri-for` is not sent: it was dropped
  from the specification and no browser enforces it.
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

Every page also states the policy it is served with in its own markup, in a
`<meta http-equiv="Content-Security-Policy">` right after its charset and before anything it loads,
all of it but `frame-ancestors`, which a meta element may not carry (`metaPolicy`). Where the header
is sent, a browser enforces both and the statement refuses nothing the header allows; on a host that
drops the headers, a page still refuses an injected script, a script or frame of another origin and
any inline content it does not name (`docs/GOING-LIVE.md` says what it loses there). The browser
suite serves pages without any header to hold that (`browser/stripped-headers.browser.ts`).

With the policy, `_headers.json` holds `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`,
`Integrity-Policy`, `Permissions-Policy`, `Referrer-Policy`, `Strict-Transport-Security` (`max-age=63072000`, two years;
`includeSubDomains` and `preload` are decisions for going live, `docs/GOING-LIVE.md`),
`X-Content-Type-Options` and `X-Frame-Options`. The browser tests serve the site with exactly these
headers (`scripts/static-server.ts`, also used by `dev`), and Apache on shared hosting sends them from
the `.htaccess` the build writes beside it (below, "Shared hosting"). It is
`{ "headers": {…}, "assets": {…}, "files": {…} }` (`responseHeaders` reads it):

- `headers` go with every page (every `.html` file, the 404 page included);
- `assets` go with every other response, a redirect included: a script, a stylesheet, a picture, a
  text file. A policy governs a document, so the page's (about 3.5 KB, with every inline style's
  hash) is of no use on a script or a stylesheet, whose response a browser transfers for every file
  a page loads, and neither is an opener policy, a permissions policy or a frame option. Such a file
  is a document when it is opened by itself (an SVG, the sitemap), so it gets a policy under which it
  may run, load and be framed by nothing: `default-src 'none'; frame-ancestors 'none'`, with
  `Cross-Origin-Resource-Policy`, `Referrer-Policy`, `Strict-Transport-Security` and
  `X-Content-Type-Options` as a page has them;
- every response may be kept and is asked for again before it is used (`Cache-Control: no-cache`),
  but each chunk of the client build (`build/p-<hash>.js`) is kept for a year
  (`max-age=31536000, immutable`). Stencil names a chunk by a hash of its code before it minifies
  it, so its name would not follow a change of the minifier or of anything else that runs after:
  the prerender renames every chunk by a digest of the bytes it is served with, after the chunks it
  names are renamed (`scripts/content-names.ts`). Chunks that import each other cannot each hold
  the other's digest, so they are named together, by a digest of their bytes with their names of
  each other taken out and each one's place among them, a place that depends on their bytes and on
  which of them names which alone, so the same chunks are named the same whatever Stencil called
  them; a name still stands for one content, and two contents given one name, or two names that
  differ only in case, fail the build. A name is the first 8 characters of the digest in base64url,
  48 bits. The entry (`build/site.esm.js`) keeps its name, holds the new names, and is asked for
  again. Those names cost bytes: the entry's loader map names every lazily loaded bundle, which
  Stencil had named by 32 bits in hex, and 48 bits do not compress (54 more bytes of the entry as
  gzip sends it, on every page). Names in lower case, which would keep 48 bits only by being longer,
  cost more, not less: 4 to 36 bytes more JavaScript on a page as 10 characters of base32, 102 to
  208 as 12 of hex.
  Components used together are bundled together instead (`stencil.config.ts`): a parent with the
  children it holds and the layout primitives as one family, eight bundles and their names fewer,
  which keeps every page's JavaScript within the budget it had before (below, "The budgets"); the
  pages of the six layout primitives load the family, about 1.5 KB more each;
- `files` names, by its path in `www`, each account page with the headers it adds
  (`Cache-Control: no-store`, `X-Robots-Tag: noindex`, and for the password reset, whose address carries
  its code until the page takes it out, `Referrer-Policy: no-referrer`). The reset page also says
  `<meta name="referrer" content="no-referrer">` first in its head, so a deployment that drops the
  header still sends no referrer.

A header that `files` names for a file replaces the one of the same name in `headers` for that file;
the others still apply. The reset page has the site's policy with the hash of its code's mark
beside the import map's, as the sandbox's page has its compare mark's. The sandbox uses that:

- `sandbox/index.html` has the site's policy with `frame-src 'self'`, so it may frame the site's own
  pages and no other origin's, and with the hash of its one inline script, the compare mark, in
  `script-src` (`'self' 'sha256-…'`). The hash is taken by the prerender from the exact text it
  writes into the page (`contentSecurityPolicy`'s `inlineScripts`), so a change of one byte of the
  script changes the policy at the next build, and a page whose script was changed after the build
  is refused by the browser and fails `checks/built-site.test.ts`. It is a hash, not
  `'unsafe-inline'`, `'unsafe-hashes'` or a nonce: no other inline script runs on the page, an
  injected one included, and no other page's policy, nor the frame's, names a hash of a script but
  its import map's, but the reset page's, its mark's. The script takes nothing from the address but the fact that the view is on, and
  writes only the one attribute: it writes no HTML, runs no text and reads no storage, which a
  unit test holds of its source.
- `sandbox/frame/index.html`, the preview frame, has a policy of its own: `default-src 'none';
script-src 'self' 'sha256-<the import map>'; style-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none';
frame-ancestors 'self'; require-trusted-types-for 'script'; trusted-types 'none'` (`style-src` would
  name the hash of an inline style, as the site's does; the frame's page has none; `data:` images are
  allowed in the frame alone, for a brand's logo, which `idg-brand-logo` takes as a sanitised data
  address, and a data image asks no origin and runs no script), with `X-Frame-Options: SAMEORIGIN`
  (only the site may frame it; every other page still says `DENY` and `frame-ancestors 'none'`) and
  `X-Robots-Tag: noindex`. It has no `connect-src`, and its forms post nowhere.
- Every file the frame loads (the client build's files in `build/`, `assets/tokens.css` and
  `assets/sandbox-frame.css`) has `Access-Control-Allow-Origin: *`. The frame's document has an
  opaque origin, so the browser asks for its module scripts and its stylesheets (linked with
  `crossorigin`) as cross-origin requests from `null`, which need that header; they never carry
  credentials, and the header allows no credentials. `Cross-Origin-Resource-Policy: same-origin`
  stays on them, as it does not apply to such requests. No page and no other file has the header.
  The value is `*`, not `null`: a frame's opaque origin is always `null`, whatever page it is and
  whoever framed it, so `null` would admit every sandboxed document on the web just as `*` admits
  every origin, and be no stricter. Nor need it be: these are the site's public static files, the
  same for every visitor, and the header is never sent with credentials or on a page.
- The sample pictures the frame shows (`assets/sandbox/*.svg`) have
  `Cross-Origin-Resource-Policy: cross-origin`. An image is asked for without CORS, so from the
  frame's opaque origin `same-origin` would block it; no other file of the site has that value.

A visitor's logo comes in through the brand editor's file fields and is drawn by `idg-brand-logo`
as an `<img>` whose address is `data:`, holding the sanitised SVG. The pages that take one have a
policy of their own as well, the site's with `img-src 'self' data:` in place of `img-src 'self'`
and nothing else changed: no `blob:`, no other origin, and `script-src`, `style-src`, `connect-src`
and `default-src` as the site's. They are chosen by a rule, not a list (`scripts/prerender.ts`):

- `sandbox/brand/index.html`, the brand demo, which draws its editor when a visitor asks for it, so
  its markup holds none;
- every other page whose markup, shadow roots included, holds `idg-brand-editor`
  (`drawsVisitorsLogo`). Today that is `components/idg-brand-editor/index.html`, whose live example
  is an editor with a logo and a mark field.

The other brand components' pages (`idg-brand-logo`, `idg-brand-guidelines`, `idg-brand-swatches`,
`idg-brand-export`) have no file field and no example with a logo, so no visitor's logo can reach
them, and they keep the site's policy. So does every other page, byte for byte, and no page states
a policy in its markup. `checks/built-site.test.ts` holds that a page has the logo policy if and only
if its markup holds the editor or it is the demo, and that the files with a policy of their own are
exactly the sandbox's page, its preview frame and those two.

`data:` images add no script and no network reach. An SVG drawn through `<img>` is a picture in a
document of its own, which runs no script and requests nothing, not even what it names by address
(an `<image>`, a `<use>`, a stylesheet, a font), and a `data:` address holds its picture, so showing
it sends nothing. The brand package's sanitiser is still the first defence: `idg-brand-logo` draws
only text that the sanitiser returns unchanged, and the policy is the second. The browser suite
uploads the package's whole hostile corpus (382 files) through the demo's editor, each file the
sanitiser cleans drawn; draws, through images of the demo's page and without the sanitiser, the
corpus's files that try a way out (about 130: a script, a handler, an outside address, a style, a
font, a foreign object, an animation; those refused for what drawing them would cost are left out)
and hand-written drawings that try every other; and uploads a clean SVG and hostile ones (a script,
an outside image, an outside `<use>`) to the editor on each page that holds one. Each run holds that
nothing runs, no request leaves the page, no dialog opens, the page does not navigate and the
console says nothing.

A deployment (Feature 14) must send these per-file headers as written.

## Shared hosting

The build writes `www/.htaccess` (`scripts/htaccess.ts`) from the same headers file the local server
reads, so the two cannot drift: Apache, as shared hosting runs it, sends the same headers for every
page, every other response and each file `files` names (in `<FilesMatch "\.html$">` and in one
`<If "%{REQUEST_URI} in { … }">` per set of headers, naming a folder's page by both its addresses),
with the same types and charsets (`AddType`, from the local server's `CONTENT_TYPES`), the same
`ErrorDocument` for anything missing, no expiry of the host's (`ExpiresActive Off`, held with
`mod_expires` on), and the same refusals and redirects, written with
`mod_rewrite`:

- a file or folder whose name starts with a dot (`.htaccess`, a version control folder) but
  `.well-known`, a source map, a copy an editor or a deployment leaves beside a file (`~`, `.bak`,
  `.orig`, `.swp`) and `_headers.json` are the deployment's, not the site's: both servers answer
  them with the 404 page (`refusedFile`);
- a folder asked for without its slash is redirected to it (308, its query dropped, as the local
  server does), and a folder without an index is missing, so no folder is ever listed;
- a request for the site's own host (`IDG_SITE_URL`, in any case, with its port 80 or its final dot)
  over plain HTTP is redirected to the same address over HTTPS (308): the path as the visitor sent
  it, read from the request line (`THE_REQUEST`) with its escapes kept, since the decoded path
  (`REQUEST_URI`) would turn an escaped `?`, `#`, quote or line break into the real one, then its
  query.

The file needs `mod_headers`, `mod_rewrite`, `mod_mime` and `mod_dir`. Without one, it refuses every
request (`Require all denied`, 403) rather than serve the site without its policy, its types, its
refusals or its folders' pages; a host that refuses one of its directives answers 500 to every request,
which fails closed too. A host that ignores `.htaccess` altogether serves the site without its
headers: `docs/GOING-LIVE.md` lists what to ask of a host.

`apache/htaccess.apache.test.ts` runs a real Apache (Ubuntu's 2.4) over a copy of the build with the
file and nothing else of its own (`apache/apache-server.ts`: `AllowOverride All`, no type list but the
file's), and holds every answer to the local server's (`apache/compare.ts`): every file of the build
by its address, every folder's page by its folder's address with and without its slash, and the
paths a site is probed by (a hidden file, an escaped name, a source map, a folder without an index, a
query, a path that climbs out of a folder and back). Their statuses must be equal, and so must every
header but those of the transfer (date, server, length, encoding, `Vary`, `ETag`, `Last-Modified`,
the connection's own); a header sent twice is a difference, and a redirect's address is compared
as a path on the server that sent it, while its body's type is the server's own note. It also holds
the HTTPS redirect, and that Apache without each of the four modules refuses every request. A few
requests are the comparison's exceptions (`ANSWERED_BEFORE_HTACCESS`), each asserted as Apache
answers it: Apache answers them itself before it reads any `.htaccess`, with its own short page (or
none) and none of the site's headers, where the local server adds them. They are an escaped slash
(`/a%2fb`, 404), an escaped NUL (`/x%00y`, 404), a path that climbs out of the root (`/../x`, 400),
`TRACE` (echoed, 200, unless the host sets `TraceEnable Off`) and `OPTIONS *` (200, empty). None
serves anything of the site.

The same job grades every page as Apache serves it (`apache/grade.ts`), by the published rules of
MDN's HTTP Observatory, version 1.7.2 (npm `@mdn/mdn-http-observatory`, published 2026-10-26,
scoring algorithm 6): its tests and score table, read from the package's `src/analyzer/tests` and
`src/grader/charts.js`, are followed test by test in `apache/header-grade.ts` (100, less each
penalty, plus each bonus when the penalties leave 90 or more; A+ from 100). Each page is asked for
as it is, with the Observatory's `Origin` header, and over plain HTTP by the site's own host, whose
redirect is the route graded; Apache answers over HTTP alone, so its answer stands for the HTTPS one,
which carries the same headers. The grade does not consult the HSTS preload list (a preloaded host
scores 5 more, never less), and refuses, rather than scores wrongly, what it does not combine (two
policies, or a policy in a `<meta>` other than its header's, which the Observatory reads with the
header's to the same effect) and what the site never does (a cookie, a script of another
origin). The 404 page is not graded, as the Observatory grades no page served as missing. Every page
scores 145, and the job fails a page under A+ (100).

```sh
pnpm --filter "@identgineer/site..." build
pnpm --filter @identgineer/site test:apache    # Apache against the local server, and without each module
pnpm --filter @identgineer/site grade:headers  # every page's grade, failing under A+
```

Both run `/usr/sbin/apache2` with the modules in `/usr/lib/apache2/modules` (Ubuntu's `apache2-bin`,
which CI installs with `.github/actions/install-apache`, after removing the Microsoft package source
as the browser install does), on port 6476 beside the local server on 6475 (`IDG_APACHE_PORT`,
`IDG_SITE_PORT`). `IDG_APACHE`, `IDG_APACHE_MODULES` and `IDG_APACHE_LIBRARIES` name another: an
Apache unpacked from Ubuntu's packages with `dpkg -x`, without installing it, runs with its folder's
`usr/lib/x86_64-linux-gnu` as `IDG_APACHE_LIBRARIES`. Run as root, Apache serves as `nobody`, so the
copy of the build is made readable by every user.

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
pnpm --filter @identgineer/site lighthouse --list     # the pages, measuring nothing
pnpm --filter @identgineer/site lighthouse:check      # every page is in exactly one shard
pnpm --filter @identgineer/site test:lighthouse       # the heavy page that must fail, and more
```

Reports go to `apps/site/lighthouse-reports/` (`--out` changes it). The Chromium is the one in
`IDG_CHROMIUM_PATH`, a preinstalled one at `/opt/pw-browsers/chromium`, or else the one Playwright
installed for the browser suite, so nothing is downloaded. The run exits with 0 when every page is
within its budgets and 1 when any is not; in GitHub Actions each broken budget is also an error
annotation, each page that needed a second measurement a warning annotation, and both are written
to the job's summary.

### What is measured

- **Pages.** Every prerendered page as a deployment builds it: with a backend and a tracking key,
  so that every page asks for consent and asks the CMS who is signed in. The run prerenders a copy
  of the build so (`scripts/build-with-backend.ts`, which the browser suite uses too), with a CMS
  of its own on the machine that knows no visitor (`lighthouse/fake-cms.ts`: it answers the
  session refresh with the 401 the CMS gives). Each route of the table, the page of each of the
  components, the account's pages, the sandbox's preview frame and the 404 page (asked for at
  `/no-such-page/`) are measured in
  the layout a visitor gets; the home page and the identity page, the longest reading page, also in
  each of the other seven layouts (`/?idg-layout=side-rail`). Every page in every layout would take
  eight times as long, for pages that differ in their content and not in the shell the layouts
  arrange. Five pages are also measured in the build without a backend, which a developer's
  `pnpm build` makes and a deployment does not: the home page, the identity page, a component's
  page, the sign-in page (which says there is no backend) and the 404 page, named
  `no-backend:/` and so on. 100 pages in all.
- **The pages for a signed-in visitor** (`/account/`, `/account/properties/`, `/dashboard/`) are
  measured at the page they send a signed-out visitor to (`/account/sign-in/?next=%2Fdashboard%2F`),
  as a client-side redirect cannot be scored as a page: Lighthouse counts the whole load of the
  first page, the app and the session check, before the first paint of the second, which is then
  the page's first paint 2.5 s after it began (performance 93 in the measurements of the redirect).
  The browser suites check the redirect itself.
- **Runs.** Each page is measured five times, each run in a Chromium of its own, one at a time, in
  five passes over all the pages (not five runs of a page in a row, so that a spell of a busy
  machine spoils one run of a page, not its median). Lighthouse's own mobile profile is written
  out in `lighthouse/measure.ts` and pinned with the version (`lighthouse` 13.6.0): a 412 by 823
  screen, simulated throttling (a 150 ms round trip, 1.6 Mbps, a CPU four times slower), so that a
  result depends on the page and the machine's speed and not on its network. The report kept for
  a page is that of the run whose performance score is the median.
- **What is judged in every run, and what by the median.** What does not depend on the machine is
  judged in every one of the five runs, and a page fails if any run breaks it: the accessibility,
  best practices and SEO scores, the bytes of each kind, the number of requests, a request to any
  address outside the local servers, and a run that ended at another address than the page's (the
  failure names the runs: `in run 4`, `in runs 3, 4`, `in every run`). The times depend on the
  machine and are judged by their median: the performance score, the largest contentful paint and
  the total blocking time, and the layout shift. A value that is not a finite number fails the
  page, as does a report that lacks one.
- **Measured again.** A page whose median broke the performance score, the largest contentful paint
  or the total blocking time, and nothing else, is measured again, alone, five more runs once the
  others are done, and is judged by that second measurement. A page that broke anything else, or a
  layout shift, fails at once. A page that was saved by a second measurement is printed as
  `RECOVERED` with every run of the first, is a warning annotation in CI and is listed in the job's
  summary, and `measurements.json` keeps both measurements (`earlierMeasurements`), so a page that
  needs it often is seen.
- **The machine's speed.** Before the first pass and after each one, the run measures a page of
  fixed work (`lighthouse/calibration.ts`: twenty scripts of the same computation and sixty shadow
  roots each, served by the same server), whose main-thread work is the machine's. It was 440 to 858
  ms on GitHub's runners and 571 to 908 ms on the four-core machine the budgets were set on; held to
  one core (`taskset -c 0`), 1183 to 1881 ms on one machine and 1294 to 2060 ms on another, where
  the pages blocked several times as long. A measurement during which it took more than 1100 ms
  (about one and a half times the usual median) was made on a machine too slow or busy to measure
  by. A page that is still slow in its second measurement is measured a third time only if the
  machine was too slow during the second, and if the third is slow too it fails saying so, with the
  calibrations ("the machine was too slow or busy to measure by: the calibration page's main-thread
  work was 1569 1501 1554 1704 1936 1781 ms (usually 440 to 860, at most 1100)", from a run held to
  one core). Being taken as too slow never passes a page: it buys a slow page its third measurement
  and the message, nothing else (a unit test pins this). The detection is best effort: a slow or
  busy machine can calibrate under the limit on some passes and be taken for a usual one, and its
  pages then fail with their budgets alone. The log prints each measurement's calibrations, and the
  log of a page that fails gives each of its runs' total blocking time, largest contentful paint,
  performance, main-thread work and the benchmark index, and its folder in the artifact has the
  report of its worst run (`report-worst.html`) beside the typical one.
- **Served as deployed.** The pages come from the repository's static server
  (`scripts/static-server.ts`) with the headers the build wrote to `_headers.json`: the strict
  policy, `X-Robots-Tag` and the rest. Lighthouse's own scripts run under that policy as they are;
  nothing is relaxed. Lighthouse asks for gzip alone (`Accept-Encoding: gzip`), the compression
  every shared host gives, and the byte budgets are gzip's. **A host must compress HTML, CSS,
  JavaScript and JSON with gzip at least**: without it the home page is 275 KB and its first
  contentful paint 3.3 s, with it 28 KB and 1.4 s. A host that sends Brotli does better than
  the budgets.
- **Nothing leaves the machine.** Chromium resolves no name but `127.0.0.1`
  (`--host-resolver-rules`), uses no proxy (`--no-proxy-server`: a proxy in the environment would
  resolve names on its side and carry the browser's own connections out, which a test of
  `test:lighthouse` pins), and its error pages make no DNS probes
  (`alternate_error_pages.enabled` off: before, a page that could not be reached sent four UDP
  packets to 8.8.8.8, seen with `strace`; `test:lighthouse` reads the preference back from the
  launched Chromium's `chrome://prefs-internals`, so a launch without it fails). The run fails any page that asked for an address
  outside the local servers in any run, whether or not the request got anywhere (`fonts.example`
  in the heavy page of `test:lighthouse` does that), and a run that ended at another address, such
  as the browser's error page for a host it may not reach, fails with that, not with what the
  error page lacks. Lighthouse sends nothing anywhere; the reports are files.
- **The robots.txt audits.** Lighthouse fetches `/robots.txt` from inside the page, which the
  policy's `default-src 'none'` forbids, so its `robots-txt` audit cannot run as it is (it reports
  "CSP violation") and `is-crawlable` would judge the page as if there were none. The policy is
  not relaxed: the run fetches the file from the same server and gives it to Lighthouse's own
  checks (`lighthouse/robots-txt.ts`): the file's validity, and `is-crawlable` run again on the
  run's own artifacts with the real file. `robots.lighthouse.test.ts` measures pages served with a
  robots.txt that allows everything, disallows everything, disallows the measured page and is
  invalid, in a real browser. A report in which the audits ran is left as it is.

### The brand demo

`/sandbox/brand/` lets a visitor build a brand with the library's own generator and see the theme it
makes on real components. It is built as the identity and tracking demos are: the route has the
sandbox as its `parent` (in no navigation, footer or list of the home page), the sandbox, the identity
demo, the tracking demo and the features page link to it, and it is in the sitemap, the prerender,
every sweep and Lighthouse. It is served under the site's usual policy (no header of its own,
`default-src 'none'`, no `connect-src`, no inline style or script), and the page says, always, that it
is a demonstration and nothing is saved or sent.

**What is real.** `parseBrandKit`, `generateBrandTheme`, the SVG sanitiser and the CSS emitter of
`@identgineer/brand`; `idg-brand-editor`, `idg-brand-logo`, `idg-brand-swatches`, `idg-brand-export`
and, inside the editor, `idg-brand-guidelines`; and, in the preview, `idg-card`, `idg-alert`,
`idg-field`, `idg-input`, `idg-progress`, `idg-stat`, `idg-button` and `idg-badge`. **What is a
stand-in** (`src/sandbox/brand-demo/demo-kit-store.ts`): the kit store the editor saves to, a function
in the page that implements the package's `BrandKitStore` as the CMS does (it checks a kit with the
package's validation, refuses a theme id already held and answers a read and a write in the package's
error shapes), in memory, starting with one example kit (Harbour Coffee) and handing the package's
own errors to the editor. It never touches `fetch`, storage, cookies, the address or the console.

**How a theme reaches the preview, and why that is safe.** The saved kit's theme is read from the
package's own emitter (`emitBrandThemeCss`) by a strict line reader (`theme-properties.ts`: the header
and the layers exactly as the emitter writes them, each selector and each property name from a fixed
list, each value from the grammar of its property, the font stacks only from the package's
`FONT_PAIRINGS`; anything else throws), and is set on the preview region one custom property at a time
with `element.style.setProperty`, the region's own `data-theme`, `data-design`, `data-layout`,
`data-ux` and `data-scheme` choosing what the page's stylesheet and the tokens draw. No CSS text and no
constructed stylesheet is made from anything a visitor typed: only values the package's emitter wrote,
that the reader has accepted, reach the browser, through the style object, which the policy allows. A
logo goes through the package's sanitiser and is handed to the component, which draws it through an
`<img>` alone. Nothing uses `innerHTML` or `eval`. The preview's look controls (design, layout, UX mode,
colour scheme) set attributes of the region and nothing else: the site's own appearance choice is neither
read nor changed (a test lists every use of storage from before the first script, and the one it finds
is the variations bootstrap's read).

**The first paint.** The server draws the region in the example kit's theme: the page's stylesheet
(`assets/brand-demo.css`, built at prerender from `demo.css`, `brand-demo.css` and
`emitBrandThemeCss(EXAMPLE_THEME)`, through the one comment stripper `scripts/strip-css-comments.ts`)
holds the emitted rules, so the script sets the same values on the region and moves nothing. The page
draws on the server what a new session shows, and nothing that the brand components would write as a
style attribute: the editor's place (its heading, a sentence and the button "Edit this brand"), the
saved kit's logo, and the preview, with the saved kit's colours (68 chips) and its export drawn on
request inside closed `<details>`. The prerender refuses any style attribute it would drop, so none
can reach the page unnoticed. Hydration moves nothing a visitor is looking at: the shift test holds the page's script
back until the page is painted and scrolled to each of five places (the top, the editor, the preview
region, the saved kit, the bottom), at 390x844, 1024x768 and 1440x900, checks that each place really
scrolled, lets the script run, and counts every layout shift of the whole page from then on, which is 0. (The preview first drew a table, whose cell rules the component adopts only when it has loaded, so
the server drew it about 100 px shorter than it ended up; a stat, whose size is the same before and
after, is drawn in its place. The hydration screenshot test needs no mask on this page.)

**The editor on request.** The editor is not in the page until a visitor presses "Edit this brand",
"Edit" on a kit or "New kit", and the generator is not loaded either. The page's component holds no
value import from `@identgineer/brand`: the example kit it draws is written out
(`initial-state.ts`, held equal to the parsed example kit by a test), the limits it states are in
`demo-limits.ts` (the logo limit held equal to the sanitiser's), and the session, the generator and the
strict reader of themes are one module (`brand-demo-live.ts`) that the page fetches with `import()`
when it is first asked for the editor, the export or the colours. Until then the generator, the
editor's script and the session cost the page nothing: a test lists the site's scripts the page asks
for at load and after the press, and holds that neither the editor's nor the generator's is among the
first. While it loads the button shows it is working and the status says "Loading the editor."; then
the editor is drawn and focus moves to its heading ("Brand kit editor", drawn from the first, with
`tabindex="-1"`). If the module cannot be fetched the status says so, and says that a reload is what tries again:
the browser keeps a module whose fetch failed, so pressing the button again cannot fetch it, and the page does
not pretend it can (a test aborts the real request, and a reload then works). The status sits under the
heading, the sentence and the button, so that its words, which make room for themselves, do not push the
button that was pressed from under the pointer; while the editor loads the button gets its spinner, which
widens it, to the right of where it began. (`themeGuard`, a property of the page for a test, makes a
theme be refused.) The editor appearing pushes the preview down, which
the visitor's press caused; the hydration shift test above holds 0 at load.

**The logo.** The package hands a logo to `idg-brand-logo` as an image whose address holds the
cleaned file (`data:`), and the page's policy is the site's with `img-src 'self' data:` (see "The
policy": the demo and the editor's component page are the pages that carry it, as the two that take
a visitor's logo), so an uploaded logo or mark is drawn, in the editor's preview, the live guidelines and the
saved kit, with no console message. The guide's third step uploads a logo with a script in it: the
sanitiser removes the script and lists what it removed, and the cleaned logo is drawn, inert.

**The saved kit's logo and mark** wear the saved kit's theme, as the preview does, in its light
scheme and on a surface of their own (`data-theme` and `data-scheme="light"` on the block, with the
values set on it as on the region), whatever the page's scheme: following the page's scheme as it
changes would need script that loads with the page. The server draws the example kit's from the
page's stylesheet (`browser/brand-demo.browser.ts`, in both schemes of the page).

**Caps** (stated on the page): the store holds 5 kits, and a logo or mark is at most 512 KB
(the sanitiser's limit); the editor's own limits on names and taglines apply. "Start again" restores the
example kit and the preview's look. The editor's live guidelines are drawn on request ("Show the
live guidelines"), as the editor is: the editor and the preview drawn at load were about 160 ms of the page's
blocking time on a phone, which kept its performance score below the budget.

**Tests.** `src/sandbox/brand-demo/*.test.ts` (the example kit, the strict reader of the theme with one
refusal for each of its value rules and structural checks, the store with its caps and refusals, the
region's look, the session, including a theme its reader refuses, and the first-paint state held equal
to a new session); `scripts/brand-demo-stylesheet.test.ts`; `checks/brand-demo-build.test.ts`; and
`browser/brand-demo*.browser.ts` (the `brand-demo` part, about ten minutes on two workers, since the fit and axe
sweeps run twice, in the page as a visitor finds it and with the editor asked for): a save
reaching the region, the list, the export and the download (the stylesheet byte for byte as the
package emits it), the cap, the region's own look leaving the page's alone and starting again
bringing it back, the contrast of every pair of colours as the browser draws them (computed colours,
in both schemes, for extreme primaries), the editor on request (none in the page at load, none of its scripts or the generator's asked for, then
drawn with focus on its heading, a status while loading and when loading fails, the export and the colours
without it), the guide's whole flow (the press that draws the editor, a pale colour, the guidelines, an SVG
with a script in it, a second kit, the preview's four controls, the download) touching nothing of the
page's, sending no request but the site's own files and giving no console message at all, with the
uploaded logo drawn in the editor's preview, the live guidelines and the saved kit, the package's 382
hostile SVG files through the editor (cleaned or refused as its corpus says, each it cleans drawn, and
nothing run, loaded or drawn as markup: every request is routed and one that is not for the site's own
files fails the test, as does a dialog, a navigation, a policy violation or a call to a tripwire), its
files that try a way out (about 130, those refused for what drawing them would cost left out) and
hand-written drawings that try every other drawn through images of the page without the sanitiser,
under the same watch, a clean and three hostile SVGs uploaded to the editor of each other page that
holds one (`/components/idg-brand-editor/`), drawn under the same watch, axe in every
layout, light and dark, and in the preview in every design with the example kit and extreme kits, the
hydration shift test above, and the fit at 320px at 100% and at the browser's 200% text size in every
one of the 512 combinations of design, layout and UX mode (one page load for each design and text
size, the root's attributes turned through the layouts and UX modes), in every layout and design with
the preview's look turning, in the preview with every design and UX mode, and that the narrow-column
rules are in force nowhere at 100% text.

**Its bytes and its time** (`node lighthouse/run.ts --only /sandbox/brand/`, full Chromium, five runs
each): 295,112 of JavaScript in 46 requests, 45,269 of CSS (a stylesheet of 13,018 bytes of its own), a
layout shift of 0, a largest paint at 1,355 ms. In six invocations of five runs each, before the logo was
drawn (when the page had 295,213 of JavaScript), the median performance score was 100 every time and the
median total blocking time 50, 75, 75, 64, 68 and 76 ms; in three since, 100, 100 and 98, and 74, 81 and
144 ms (the last on a busy machine, its calibration page above its usual range).
The page has its own entry in `PAGE_BUDGETS` (295,300 of JavaScript, 300 over the default's
295,000, and 45,300 of CSS) with the reason beside it; its scores are the default's. Before the editor
was drawn on request the same page transferred 349,905 bytes in 50 requests and its median performance
score was 93 to 95 with a blocking time of 238 to 311 ms, below the budget in three of six invocations:
the editor and the generator behind it, hydrated and evaluated at load, were what blocked the main
thread. Each component the server draws also repeats its own stylesheet in the page (155 KB of
the page's 194 KB of HTML, `idg-button` alone 10 times 6 KB), which is the follow-up the sandbox's
notes name. `/sandbox/` is as before, plus a link.

### The budgets

`lighthouse/budgets.ts` is the one place of the budgets. The default is the limit of every page; a
page that needs more is named in `PAGE_BUDGETS` with its reason, and may not be given a lower score.

| Measurement              | Budget        | Most any page measured                                                                                                                                                                                                                               |
| ------------------------ | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Performance              | 95            | 98 at the lowest median (the home page), 95 in the lowest single run; the brand demo's medians are 100 (see its section)                                                                                                                             |
| Accessibility            | 95            | 100 in every run                                                                                                                                                                                                                                     |
| Best practices           | 95            | 96 in every run of the pages with a backend (the CMS's 401) and of the 404 pages (their 404)                                                                                                                                                         |
| SEO                      | 95            | 100 in every run, the noindex pages without `is-crawlable` (below)                                                                                                                                                                                   |
| Largest contentful paint | 2.5 s         | 1356 ms at the slowest median but the sandbox's 1653 ms; a single run up to 3.5 s                                                                                                                                                                    |
| Total blocking time      | 300 ms        | 165 ms at the slowest median (the home page in the bento layout); 256 ms in a run; the brand demo's medians are 50 to 76 ms                                                                                                                          |
| Cumulative layout shift  | 0.02          | 0 in every median; 0.048 in the worst run                                                                                                                                                                                                            |
| JavaScript               | 135,200 bytes | 133,778 (the home page, in every layout); each its own budget (below): the sandbox 166,798, the brand demo 168,359, the identity demo 144,104, the tracking demo 142,078, the profile's page 135,979, the brand components' pages 155,974 to 182,536 |
| CSS                      | 19,400 bytes  | 19,199 (every page of the shell); each its own budget (below): the sandbox 30,488, the brand demo 22,176, the identity demo 20,793, the tracking demo 21,001, the account's pages 20,132                                                             |
| Documents                | 43,900 bytes  | 43,699 (`/variations/`; the home page 43,282); its own budget (below): the sandbox 93,654, its frame's document with its own                                                                                                                         |
| Fonts, images            | 0             | 0                                                                                                                                                                                                                                                    |
| Requests                 | 55            | 49 (the home page in a layout; the brand demo 46)                                                                                                                                                                                                    |

The byte budgets are a little over the most any page measured: about 1%, rounded up to the
hundred, from all 104 pages measured with `node lighthouse/run.ts` in full Chromium, five runs each
(the bytes are the same in every run), and a test holds each limit to its measurement
(`lighthouse/budgets.test.ts`). No limit is raised but for a page that gained a feature it shows,
by that formula, with the reason in its entry; the test's `RAISED_FOR` lists each such limit with
its old and new value, and fails on any other that rose. The change of address and the account's
deletion in `idg-profile` (issue 89) raised the identity demo's JavaScript from 140,900 to 145,000
and the sandbox's document, whose catalogue describes the profile's new parts, from 93,500 to
94,600, and gave the profile's own page a JavaScript limit of 136,800 over the default's; the
profile's second look at that change (issue 164) then cost each of those two pages 559 bytes,
144,104 and 135,979, within the limits as they were. The account's own forms (issue 89: asking for
the confirmation link again, and adding, renaming and removing a property with its key) have their
rules in `assets/account.css`, which only the account's pages link, after the shell's three: each of
those pages has a style limit of its own, 20,400, and every other page keeps the default's 19,400.
The default's JavaScript came down to its formula, 135,200, and the brand demo's style to 22,400.
Where 1% over the measurement is more than the limit was (the default's document, and the JavaScript
of the sandbox, the brand and tracking demos and the brand component pages), the limit stays where
it was. A page over the default has its own limits in `PAGE_BUDGETS`:

| Page                                                                                                                                                 | JavaScript (measured) | CSS (measured)  | Documents (measured) |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------- | -------------------- |
| the default                                                                                                                                          | 135,200 (133,778)     | 19,400 (19,199) | 43,900 (43,699)      |
| `/sandbox/`                                                                                                                                          | 168,100 (166,798)     | 30,800 (30,488) | 94,600 (93,654)      |
| `/sandbox/brand/`                                                                                                                                    | 168,700 (168,359)     | 22,400 (22,176) | the default          |
| `/sandbox/identity/`                                                                                                                                 | 145,000 (143,545)     | 21,100 (20,793) | the default          |
| `/sandbox/tracking/`                                                                                                                                 | 143,100 (142,078)     | 21,300 (21,001) | the default          |
| `/components/idg-brand-editor/`, `/components/idg-brand-export/`                                                                                     | 183,400 (182,536)     | the default     | the default          |
| `/components/idg-brand-guidelines/`, `-logo/`, `-swatches/`                                                                                          | 156,300 (155,974)     | the default     | the default          |
| `/components/idg-profile/`                                                                                                                           | 136,800 (135,420)     | the default     | the default          |
| the account's pages (`/account/sign-in/`, `register/`, `reset/`, `email/`, `/account/`, `properties/`, `/dashboard/`, and sign-in without a backend) | the default           | 20,400 (20,132) | the default          |

The site's stylesheet and the preview frame's are now served without their comments, as the
sandbox page's own one was (below; `checks/built-site.test.ts` holds each to its source less its
comments), which took every page of the shell to 18,982 bytes of style, 9,004 fewer, and the
sandbox to 30,223; the CSS limits above were lowered to it once the minified stylesheets were
measured. The same change
of the shell (the header the first paint waits for, a section the address names brought into view
as its shell renders) costs every page 152 to 233 bytes of JavaScript and 76 to 154 of document,
and the reset page, which draws both of its forms and the warning for a link that is not one,
hidden, from its first paint, 2,487 and 2,750: 131,852 and 28,377 bytes, within the default.

No limit is higher than before the client build's chunks were named by their bytes (above, "The
policy"), which a test holds (`lighthouse/budgets.test.ts`): the names cost each page 40 to 65
bytes of JavaScript, and regrouping the bundles gave more back. The documents were first measured
then, and each page's is 5.9 to 8.6 KB larger than before as gzip sends it (8.9 to 12.5 KB of
HTML): the import map, about 5.0 KB, which gives the integrity of each of the build's files and
is the same on every page, and the policy each page states, about 2.3 KB, which repeats the header's
so that a host that drops the headers serves it too. Neither can be shorter without weakening it: a
page may load any chunk of the build (its loader names every component), so its import map names
them all, and the policy holds the hash of every inline style.

The figures in the rest of this section, and in the sections above, were measured when each change
was made, against the budgets of the time, while every response carried a page's headers, its
policy of about 3.5 KB among them. Since the site was given an `.htaccess` (below, "Shared hosting"),
only pages are sent that policy, and every other file gets about 300 bytes of headers of its own;
what each page transfers fell, measured with `node lighthouse/run.ts` in full Chromium over five
runs, before and after (bytes as gzip transfers them), and the budgets were lowered to the table
above:

| Page                 | JavaScript before | after   | CSS before | after  | Requests |
| -------------------- | ----------------- | ------- | ---------- | ------ | -------- |
| `/`                  | 279,635           | 133,637 | 38,723     | 27,986 | 50       |
| `/sandbox/`          | 291,196           | 166,539 | 60,995     | 39,521 | 48       |
| `/sandbox/brand/`    | 295,188           | 166,990 | 45,269     | 30,953 | 46       |
| `/sandbox/identity/` | 264,096           | 139,458 | 43,892     | 29,576 | 45       |
| `/sandbox/tracking/` | 273,428           | 141,670 | 44,100     | 29,784 | 47       |

The sandbox's snippets and accessibility notes, with the slot editor, are held to the default 295,000
bytes of JavaScript and the sandbox's own 62,000 of CSS. Built whole into the page, the writers,
the panel and `idg-tabs` with its two elements took its JavaScript from 281 KB to 294,706
bytes (CSS from 60 KB to 60,527) over five Lighthouse runs, so the panel is mounted only when it
nears the window (`site-sandbox-snippets-gate`: the heading, the note and a stand-in with a "Show
snippets" button for a visitor who asks), or at once where the browser has no
`IntersectionObserver`, and a visit that does not scroll down to it does not fetch its scripts.
Measured with `node lighthouse/run.ts --only /sandbox/` on the merged head (bytes as gzip
transfers them, the same in every run; the slot editor alone: 288,619 and 60,414), the sandbox's
JavaScript is 290,485 bytes in 49 requests and its CSS 61,977, so no budget was changed (the
stand-in's list, which has the tabs' own measures, and the panel's fixed box are most of what the
CSS gained). The variation bar and the preview width (above, in the sandbox's workbench) took the script to 293,467 bytes (2,647
more than main's 290,820, still in 49 requests: they import nothing of the registry's package that the page and the frame
did not already) and the style's rules 174 bytes further, which was 151 over the sandbox's 62,000,
so the page's stylesheet is now shipped without its comments (`scripts/strip-css-comments.ts`, the one stripper of the site, checked against the source by `checkShipped`: they are for
whoever edits it, and each was transferred to every visitor), which took the style to 60,367 bytes with the bar's two layouts in it,
with no budget changed; the script is within the default. A panel built whole into the page, with the real `idg-tabs` and the Copy row there
from the first paint, was measured first and cost 296,845 and then 296,739 bytes of JavaScript,
over the budget, so the tabs are drawn as labels until the panel mounts, and a test holds them to
the real list's measures. Requests, not code, are what the snippets cost here: each script the
page fetches adds its response headers to its transfer (a page's, about 4 KB, until other files got short ones of their own), and the frame fetches the
page's shared scripts again. A module that the panel shares with the page, or with the gate, is a
chunk of its own that every visit fetches, once more for the frame: the first merge with the slot
editor made two of them (the catalogue's checker, and the tab list) and measured 303,298 bytes.
The writers therefore take the properties of an element from the catalogue directly (the tree was
checked when the state was made) and the gate hands the panel its tabs, so the panel imports
nothing the page and the gate also import, and a test of the writers over random content holds
what they write. The notes stay in the catalogue the page carries, since a page of this site may
fetch nothing but its own scripts (the policy has `default-src 'none'` and no `connect-src`). A
page with more code of its own on the sandbox's page needs its own limit, argued from a
measurement, in `PAGE_BUDGETS`. A component's reference page, with its accessibility notes (words
of its page, no code), measured the same: 215,880 bytes of JavaScript and 38,559 of CSS.

Bytes are transferred bytes, as gzip compresses them, and the same in every run of a page. They
are measured as CI's lighthouse job measures them: the site and its packages built with
`pnpm --filter "@identgineer/site..." build`, and Lighthouse run with the full Chromium that
Playwright installs (`node lighthouse/run.ts` takes `/opt/pw-browsers/chromium` where it is
preinstalled). Chromium's headless shell, named with `IDG_CHROMIUM_PATH`, counts a few hundred
bytes more of most transfers (the sandbox without the snippets: 289,993 bytes of script and 62,142 of style against
288,619 and 60,414), so the byte budgets are checked with the full browser. A page
that breaks a budget fails with its name, the measurement, its value and the budget, and for what
is judged in every run the runs it broke it in, for example `/docs/: CSS 41210 bytes is over the
budget of 40000 bytes in every run` or `/docs/: total blocking time 310 ms is over the budget of 300
ms`. To change a budget, change it in `budgets.ts` with the measurement that justifies it; the unit
tests refuse a score under 95, a layout shift over 0.02, a limit for a page that is not measured and
an exclusion of a page it does not belong to.

The sandbox's page does less as it loads: its catalogue's 62 Try buttons are native buttons in a
small ghost `idg-button`'s look, not components that each hydrate: the look is the components
package's `button-look.css`, which its build makes from the component's own stylesheets and a test
there holds equal to the component in every state and look, and the prerender writes its small ghost
rules at the head of the page's own stylesheet, and it gives its preview frame its address once it
has hydrated and is idle, not in the prerendered page, so the frame's document, script and first
drawing come after the page's own work. In five local runs its median total blocking time went from
205 to 63ms and its performance from 96 to 99 (the Try buttons alone: 180ms and 97; the idle frame
alone: about the same as before). With the look from the components package written at the head of
the page's own stylesheet (a file of its own would carry the site's headers, which are larger than
the look), five runs on a busier machine (its calibration page's work 634 to 1065ms) gave a median
of 120ms and 98, and 60 KB of style. It still counts the load of the frame, a document of its own
whose script and stylesheets are transferred again: the frame asks for them anonymously from its
opaque origin, and the browser keeps what such a document loads apart from what the page loaded,
from any host, cached or not: 64 KB of script and 15 KB of style of the page's 293 KB and 60 KB. Its
script is within the default budget, and the most of any page held to it (293,467 bytes with the
bar and the snippets; the slot editor alone took it from 282,857 to 288,619); its style has a budget of its own,
62 KB, and is 60,367 bytes (61,977 before the comments left it, 60,414 with the slot editor alone, the snippets' stand-in and box the rest). The frame's page,
measured alone, is within the default, at 53,733 bytes of script where it was 52,896 before the variation bar (837 more): the page and the frame share one chunk of the sandbox's code, the state's among it, which now holds the look's address, checks and edits, and the frame, which does not use them, loads it too; a split to keep them from the frame would be a request of its own, with the site's headers (about 4 KB), which is more than they weigh. Its style is 16,406 bytes as before. The sandbox's two components show and follow the variation
with the registry of `@identgineer/variations` alone (`src/sandbox/variation-root.ts`), and its
summaries' wrap points are written at build time: a part of a shared package that the sandbox alone
took would be split by the bundler into a chunk of its own on every page, each one a request with
the site's headers (about 4 KB), as an earlier version of the sandbox did to the home page.

A new lazily loaded component adds about 62 bytes of JavaScript to every page of the site, the
entry for it in the loader map of `site.esm.js`, which the pages share: the inspector's are +61 to
+65 on each page measured. `/sandbox/brand/` (limit 295,300, measuring 295,177 on the head that has the inspector, with main
merged in: 123 bytes of room) is the page with the least room, so another lazy component, or a
change to a module the pages share, needs that page's limit looked at first; the inspector's code
and stylesheet change nothing on it, as they are fetched only when it is opened.

The token inspector (above) is held to the same budgets with no change to any: `/sandbox/` measured
288,518 bytes of JavaScript and 60,367 of CSS before it and measures 289,505 and 60,498 with it, in
48 requests, a layout shift of 0, performance 99 to 100 and total blocking time 56 to 115 ms over
several sets of five runs (full Chromium, `node lighthouse/run.ts --only /sandbox/`); the frame, measured
alone, is 54,062 bytes of script where a branch from just before it measured 53,835, the 226 being the
address's `inspect=1` in the state's chunk that the page and the frame share, and 16,406 of style as
before. Three things held the page to that: the inspector's own stylesheet is fetched with its code
(the page's grew by 131 bytes of style and 987 of script for the box, the closed disclosure and its note); a component that nothing else
uses is bundled alone (`bundles` in `stencil.config.ts`; without it Stencil put it in the snippet
gate's chunk, and the page fetched it at once, 305,704 bytes); and it imports no library component
and no module the page and the frame also import (`idg-field` and `idg-input` regrouped the button
and alert chunks, and `variation-root.ts` became a chunk of its own, 268 bytes and 4 KB of headers
more), so the page hands it the look and its words as properties. `lighthouse/` should be run on the
build whole when the inspector's imports change.

The compare view (above) is held to the same budgets with no change to any. The compare mark
(above) put `/sandbox/` at 291,187 bytes of JavaScript (33 more: the page keeping the mark) and
60,951 of CSS (218 more: the place held), in 48 requests, performance 99, TBT 100 ms and a layout
shift of 0 (five runs); the script itself is in the page's HTML, not a file, as a file of 200 bytes
cost a request's headers, about 4 KB, which put the page at 295,401, over its 295,000. The other
pages were unchanged (3 bytes fewer of JavaScript each, as their headers measured, and the same
CSS). Holding the place only once the first stage is whole, its text silent, added 44 bytes of
CSS: after main's latest, `/sandbox/` is 291,196 of JavaScript and 60,995 of CSS (of 295,000 and
62,000), 48 requests, performance 99, TBT 104 ms, and `/sandbox/brand/` 295,188 and 45,269. Before
it, measured with
`node lighthouse/run.ts --only <path>` (full Chromium, five runs) on the branch that adds it:
`/sandbox/` 291,154 bytes of JavaScript (289,505 before, 1,649 more: the second bar, the side keying
and the state's compare keys, in the page's chunk and the state's) and 60,733 of CSS (60,498 before,
235 more, the bar's and the panels' columns among them), a layout shift of 0; `/sandbox/brand/` 295,189 of its 295,300 (12 more, the loader map's
entries for the page's and the inspector's changed members), leaving 111 bytes; `/` 279,633 and
38,723; `/sandbox/identity/` 264,091 and 43,892; `/sandbox/tracking/` 273,426 and 44,100. It adds no
component, so no entry to the loader map but those members. The second frame costs nothing until
Compare is on, as it is not in the page before.

**Excluded audits** are named per page in `budgets.ts`, each with its reason, and a test fails for
one that excludes a page it should not; the run fails for one that excludes nothing (the audit
passes in every run). The score of a page is then worked out without that audit and held to the
same 95.

| Audit              | Pages                                                                                                                   | Why                                                                                                                                                 |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `is-crawlable`     | the six account pages, the sign-in page without a backend, the sandbox's preview frame, and the 404 page in both builds | They ask not to be indexed (`noindex`), which the audit fails by definition. A test checks the list is exactly the pages whose HTML says `noindex`. |
| `http-status-code` | the 404 page, in both builds                                                                                            | The server answers it with status 404. A test fetches every page and checks the list is exactly those not answered with 200.                        |

### How steady it is

Three complete runs of the final code, one after another on an otherwise idle four-core machine
(1470 runs: 98 pages, five runs each, three times), each in 57 to 59 minutes. Every one of the 294
page medians is within its budgets, and no page needed a second measurement.

- **Bytes and requests do not vary**: the same on every run of a page, to the byte.
- **Accessibility** was 100 in every run, best practices 96 or 100, and SEO 100 once `is-crawlable`
  is left out of the pages that ask not to be indexed.
- **Layout shift** was 0 in every median, and above 0 in 3 of the 1470 runs (0.043 at the most, on
  `/components/idg-grid/`).
- **The largest contentful paint** is simulated from the connection and is 1354 ms to within 4 ms
  (1202 ms on the pages with a short first screen) in 1413 of the 1470 runs. The slowest median was
  1356 ms, and a page's median varied by at most 3 ms between the three runs. 27 runs were later
  than 2 s (3.5 s at the most), which is why the median is used.
- **The total blocking time** is the machine's: 55 ms at the median of the runs, 151 ms at the 95th
  percentile, 251 ms at the most. The slowest median was 207 ms (the home page in the bento layout),
  and a page's median varied by up to 84 ms between the three runs (`/variations/`).
- **The performance score** of a median was never below 97. 11 single runs were below 95 (90 at the
  lowest), each outvoted by the page's other runs.
- **The machine**: the calibration page took 577 to 826 ms in the 18 calibrations, and Lighthouse's
  benchmark index ran from 1680 to 3486.
- **The fragile pages**, the home page in its eight layouts and the brand editor's page, had medians
  of 96 to 207 ms of blocking time and performance 97 to 99 over the three runs. With each page's
  fifteen runs resampled, a single measurement of five breaks a time budget in at most 0.3 % of
  resamples for these pages; the most for any page was 1.5 % (`/components/idg-cluster/`, from two
  late paints in its fifteen runs), under the 2 % aimed at.

Lighthouse could not record the load (`NO_NAVSTART`) in 5 to 13 runs of each full measurement: that
run is made again, and the retry is printed. A page that could not be measured at all is not
measured again; it fails.

### Known findings

Measuring the build a deployment makes found what the build without a backend hides, and these
were fixed. With the consent banner and a CMS that answers at once, the account's forms had a
cumulative layout shift of 0.08 to 0.18, where the footer was pushed down when the form replaced
"Checking whether you are signed in" (the form's place is now kept from the first paint, above).
The consent banner, which the browser drew only once the page had hydrated, was the largest text of
the first screen of a page with little text, such as the account's forms: their largest contentful
paint was 3 to 3.7 s. The banner is now drawn by the prerender and shown before the first paint to
a visitor the tracker will ask ("The account's pages"), and those pages paint at 1.35 s.

What is left is a cost of the way the account's pages know the visitor, and is not scored:
`/account/`, `/account/properties/` and `/dashboard/` send a signed-out visitor to sign in once the
browser has asked the CMS who is signed in, which comes after the whole page has loaded and
hydrated. Lighthouse counts both loads: 88 requests and 500 KB of script when it was measured, a
first contentful paint at 2.5 s and performance 93, under the 95. The first page could send the
visitor sooner only by asking the CMS before the page's code has loaded, which a strict policy and
the identity package, which keeps the session in the page, leave to the page. These three pages are
therefore measured at the page they send a signed-out visitor to (see "What is measured"), and the
redirect is a cost a visitor who opens one of them without a session pays once.

Lighthouse also reports, without scoring, that the stylesheets and `bootstrap.js` block the first
paint (they are what stops the page flashing before it is styled, and the banner showing late), and
that the server's
`Cache-Control: no-store` keeps pages out of the back/forward cache (the static server never
caches, so that a test reads the build it was given; a host does cache).

### Why six shards

The runs are one after another on one worker, so they do not disturb each other: a run takes about 7
seconds here, a page about 35 seconds in its five runs, and the pages about an hour with the
calibrations (57 to 59 minutes in the three runs above, of 98 pages). They are dealt to six shards
of 17 or 16 (`lighthouse/targets.ts`; the CI job's matrix is checked against the list), each about
10 minutes of measuring on a machine like this one after the install and the build (about 1 minute
in CI), and the first shard runs `test:lighthouse` too (about two and a half minutes). The job's
limit is 40 minutes, room for a runner half as fast, or for a second measurement of every page of a
shard. `lighthouse:check`, and a unit test, check that every page is in exactly one shard. A run
that Lighthouse could not make, because the browser did not record the load (`NO_NAVSTART`), is made
again and says so.

The CI job installs Playwright's Chromium without its system packages, which came from a mirror
that took 6.5 to 7.8 minutes, and the runner's image already has what Chromium links to: it
installs them only if the browser does not start (`lighthouse/chromium-starts.ts`, which starts it
with `--version`).

### A failure on the first CI run

The first run in CI (five shards of three runs) passed four shards in about 8.3 minutes each and
failed the fifth, on `/components/idg-link/`, with a total blocking time of 2013 ms (median of
three) and performance 72. The passes of that shard took 2:51 and 2:38 where the others took about
2:16, and the other 94 pages' medians matched local ones, so the runner stalled for a while rather
than the page being slow. The cause is not proven: the log had no benchmark index, and the uploaded
report could not be downloaded from where this was investigated. It could not be reproduced here
in 42 runs of the page in the usual font and in DejaVu, with six programs using every core, or with
the browser stopped for a second. The method was changed rather than the budget: five runs instead
of three, a slow page measured again alone, a page of fixed work measured before and after each
pass so that a slow or busy machine shows in the log, and a log of each run's values for a failing
page, so the next such failure has the evidence in the log. The budgets, and the floor of 95, are
unchanged.

### The total blocking time of the home page

The home page, its arrangements and the brand editor's page are the pages the total blocking time
touches most: a median of 96 to 207 ms at four times slowed, and performance 97 to 99. It comes
from the Stencil core's first hydration of the page's components and the style and layout that
follows. The prerendered HTML repeats each component's CSS in every declarative shadow root, 66
`<style>` blocks on the home page without a backend, 215 KB of its 275 KB of HTML (61 KB if each
were once); Stencil takes each prerendered sheet over as it hydrates rather than adding its own.
Things tried and not kept: replacing the shadow roots' styles with a shared stylesheet link took the
blocking time from 188 to 133 ms but delayed the largest contentful paint from 1.35 to 2.5 s and
moved the layout (0.046); a different Stencil task queue (`congestionAsync`: no gain, as Stencil
does not split the first hydration across frames whatever the queue); setting Lighthouse's CPU
slowdown from its benchmark index (the index hardly follows the machine's speed: on one core it
stayed near 1900 while the blocking time quadrupled); and leaving the two reads of computed style
made as the page hydrates (the layout's navigation mode and the consent banner's reserved space) to
the first ResizeObserver callback, which left the long tasks as they were in a profile of five
loads. In thirty runs of each of these nine pages, a single measurement of five runs broke a time
budget in at most 8 of 20,000 resamples (0.04 %), so they are within their budgets with margin as
they are; emitting each component's CSS once in the prerender is the follow-up, a change to the
prerender and to every page's HTML left to its own task.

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
  usage snippets, the gallery's records and the stylesheet that marks the current tile; the
  sandbox: its catalogue from the real `docs.json` (every component, and every property a control
  or a reason), the catalogue as a page reads it (a bad tag, attribute, control or default refused
  whole), the controls' values and the addresses each kind of property takes, the state in the
  address (hostile fragments: markup, unknown properties, `__proto__`, refused schemes, oversized
  text), both sides' reading of the messages, and the detail text (cycles, getters that throw,
  deep and wide values, elements); and the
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
  bootstrap script comes first after the import map, blocking and with the integrity of the file
  served, every script and stylesheet carries the integrity of its file and the import map that of
  every chunk, every chunk is named by its final bytes, each page states the policy it is served
  with, no page holds an inline script but its import map and the sandbox's mark, a `style` or event
  handler attribute, or an inline style the policy does not name,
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
do not, and behind the menu button below; a link any box cuts fails. The bar gives the links the
room beside them before it wraps them (`browser/navigation-fit.browser.ts`): at the looks and widths
at which the eight links fit the bar by 2px they are one row, and where they miss it by 2px they
wrap without scrolling or leaving a link alone, in the wider font and the narrower one: on either
side of every width from 1152 to 1920px at which a UX mode goes from two rows to one (in DejaVu Sans
every mode but power; in Inter every mode but compact and power, which are one row from 1152px),
measured with both actions in the bar, so a change to them of more than 2px either way fails one.
And at every 16px from 1152 to 1920 in every UX mode the navigation neither scrolls nor leaves a
link alone on a row. The navigation takes no more rows than recorded
(`browser/navigation-rows.browser.ts`, against the rows of the eight links measured from a build of
this site in four designs, every UX mode and both fonts at every 16px from 640 to 1920px, held in
`browser/navigation-rows.ts`). An eighth link, the sandbox's, wraps the bar's links where seven fit:
in the top bar it is two rows of four up to 1473px in Inter and 1547px in DejaVu Sans in the focus
mode. The navigation never takes more than two rows: the record holds no third
(`browser/navigation-rows.test.ts`), and a sweep of every 16px from 640 to 1920px in every row
layout, design of the four and UX mode fails on one (a part of its own in CI). The eighth link would
have taken a third row in magazine from 640 to about 784px and in bento's focus mode from 1152 to
about 1216px, so magazine gives its links the strip's whole width below 56rem, and bento's brand
tile takes at most a fifth of the header's row, not a third (the components' README). The components
suite holds the rest (`layout-top-bar-wrap`, `layout-top-bar-gaps`, `layout-top-bar-clicks`): with
3, 7 and 20 links in every UX mode, direction and engine, no link is cut or under anything, the rows
are centred, the bar stays pinned and every link takes a click, and the gaps are at their least
before a second row begins. The page under a wrapped bar is held by
`browser/navigation-pinned.browser.ts`: the card of "On this page" stays below the bar as drawn
while the page scrolls, a section a link opens lands a space under the bar, and one the address
opens lands as far under a bar of one row before a script has run as after, and the section an
address opens under a bar that wraps on its own (the focus look at 1280px) is brought from under it
once the layout has measured the bar. Until a script has run nothing can follow a bar that wraps:
the card sits partly under it, and the section the address named under the room the token gives. A
one-row bar measures within a few pixels of the token, so for it the card keeps to the token and the
page looks the same before and after hydration (`browser/hydration.browser.ts`).

The sandbox's suite (`browser/sandbox.browser.ts`) draws every component of the catalogue in the
frame, as its example starts and with every controlled property set to a value its control takes,
with nothing logged in error; sets each kind of property through its control, unsets one, and
reopens the address to the same state; keeps every edit fired before the page has drawn the one
before it, drops one from a control drawn before an address opened between them, and drops an edit
to a property or the slot of a component no longer open; shows each sample picture painted in each
picture property and a brand's logo drawn from data; draws every Try button in the button's look,
whose rules the browser reads at the head of the sandbox's stylesheet; logs events with their detail
as text; shows the preview where it stays from the moment it is shown, with no note of the frame's
above it, out of view too; and keeps what the visitor did in `idg-accordion-item`, `idg-checkbox`
and `idg-dialog` (an item closed, a box unticked, a dialog closed with Escape) through a window
height change, which sends the frame `measure` alone, and through an edit of another property; and
draws `idg-accordion-item` and `idg-checkbox` as their example starts again, a new element, after
the visitor changed them, by "Start again" (the visitor left on the button, the page unscrolled), by
Try on the component open and by another address of the same state. The frame's height has a file of
its own, run twice, with scrollbars hidden as Playwright has them and shown as most desktops do
(`browser/sandbox-height.browser.ts`, in the sandbox's part), and one of its tests a third time on a
screen of two device pixels to a CSS pixel, set for the page and its frame alike (Playwright's
emulation and the screen's forced scale, since each reaches the frame in only one of Chromium's
whole browser and its headless shell), which watches every height the visitor sees, not only the
last: a card in one step from the least; the stage marked as measuring exactly while the frame is
measured; a card's text typed key by key never giving the frame the most; no report said twice as
the window's width changes; a card one each way as the window narrows to 360px and widens (two
narrowing where a scrollbar goes); a cover as tall as the screen and `idg-layout` at the most in one
step, a cover after a card too, unmoved as its text is typed; a cover made as tall as the screen by
its property while the frame is out of view, at the most in one step once in view; each measure
ended on a page zoomed to 0.67, 0.33 and 0.25, and with the frame at half a device pixel to a CSS
pixel (its page zoomed to 0.25 on that screen, the page at two device pixels and the frame at half
of one, as the test checks) at each window height from 600 to 640px; every report of a state made
after the element rendered it, changed in the same element while the frame had the most; a report of
a new state made before the frame had its most height, as a frame in a process of its own could
send, and a late one of the state before, not taken; each least height of a cover the same opened
directly and after one as tall as the screen, at 360 by 500 and 1280 by 900; a cover measured again
as the window's height changes, a step each way; a report of a new most made at the frame's height
before the window shrank not taken; a request for the height made while a new element's code still
loads answered only once it has rendered; a growing text area with forty lines typed 20 to 33ms
apart, a card whose padding grows through a transition, and text added in twenty steps a frame
apart, each followed to its height or the most and back; a word wider than the frame drawn whole
with its sideways scrollbar; and every component settled at its height within the bounds, with no
report for a second, at 360 by 640 and 1280 by 900. It checks that the page loads the frame once,
that a link in the preview leaves the frame on its page, and that Try brings the workbench's heading
into view below the bar, focused. Against the isolation: the frame has the origin `null` and reading
the site's storage, cookies or page throws; hostile messages to the frame (the wrong shape or
version, a tag, attribute or address the catalogue refuses, an oversized text, an own `__proto__`
property, a message from the frame itself, a slot tree with an element, an attribute or an address
it refuses, a slot without an editor, or past a bound) and to the page (from the page itself,
undeclared events, the wrong component, heights out of bounds) are ignored, and markup in a valid
one is drawn as text; a hostile fragment sets nothing it refuses and opens no dialog; the frame's
and the assets' headers are the ones above, the sandbox page may frame only its own origin and no
other page may frame the frame. Without JavaScript the page says the preview needs it and links
every component; and the page with its preview drawn passes axe in each of the eight layouts, light
and dark. The fixture fails any test on a console error, a policy violation or a request to another
origin, from the page or the frame.

The slot editor's suite (`browser/sandbox-slots.browser.ts`, tagged `@sandbox-slots`, in the
sandbox's part) edits a card's slots and an `idg-button`'s icon through the editor, moves and
removes blocks by keyboard with the announcement and the focus, sends edits from controls not yet
drawn again (a block moved, then its old field typed into; two keys in an empty slot's field; a
block removed and another added, then the removed one's field typed into) to the block each was made
in or to none, drops every edit and press from a control drawn before an address of the same
component opened (a block's text field where the block in place is text again, an element with text,
an element without or one holding more; a component's property field, box and choice; a block's
property field where the same element is in place, or another; a block's Remove, Move up and Move
down where the blocks in place are of the same kinds; Add; a key in an empty slot's field) and makes
one from a control drawn after, keeps a block's properties open across an opening where the same
element is in its place and folds them away over another, refuses a property's value, a saved
block's text, a new block's text and a box past a bound whole with the reason beside the field or
announced (the address's bound with Russian text, whose link opens the state it holds; a text of
emoji, each counted as two, with the message that says so), refuses half of a character in the
component's property field and in a block's whole with the reason beside it, the value kept, offers
no block there is no room for and says why in the Add button's description, announces each move and
removal once, the same words too, draws nothing for a named slot whose text is typed away, keeps an
empty block beside text typed away, keeps a block's open properties with it as it moves, keeps a
closed accordion item and an unticked box through slot edits and measures a structural edit but not
a text edit, restores the example's content with "Start again", draws every slot editor's content in
its slot in the frame, sets nothing from a hostile fragment and draws nothing from a hostile
message, and passes axe and fits at 320px, its text at 100% and 200%, in each of the eight layouts,
light and dark.

The sandbox's sweep (`browser/sandbox-fit.browser.ts`) opens the sandbox on `idg-input`, the
component with the most controls and the longest names, at 320px in every design with every layout
and every UX mode, with the general fit sweep's checks, and with the text at 200% in one UX mode of
each pair (each UX mode meeting each design and each layout at that size across the sweep). With
the text enlarged only what the sandbox draws is held, nothing of it past the window, and its words
may break where a phone's line cannot hold them: the site's footer is wider than a phone in some
looks at that size, on every page alike (a component's page scrolls sideways by the same amount).

The variation bar's suite (`browser/sandbox-look.browser.ts`, tagged `@sandbox-look`, a part of
its own, `sandbox-look`) holds that the bar offers every value the registry has for each axis and the scheme
after "Follow the page"; that each choice sets the frame's root attribute and not the page's, and
no other axis; that the system scheme is the frame's no `data-scheme` where the page is dark; that
an axis left to follow follows a change made with the Appearance control and one the preview sets
does not, until "Follow the page"; the live region's words; the keyboard alone; each preset and the
field (typed key by key, applied on Enter or on leaving it, and nothing while typing, whatever the prefixes: 2561, 3000 and 99999 over 500) setting the frame element's width and its window's, Fit filling the stage, a text that is no
width refused whole and kept as a draft beside the reason with the width unchanged and no draft over an address opened; a media query and a container
query inside the preview (`idg-card`, `idg-layout`) answering to the width; the stage scrolling
sideways to the frame's end, by keyboard too, with the page never scrolling, at 320px with the text
at 100% and 200%; the address written only where set, opened as shared, changed by another address,
and 19 hostile settings refused and counted; an edit from a control drawn before an opening
dropped, the bar's, the field's and "Follow the page"; an edit past the address's length undone
with the reason beside the control; "Start again" and the look kept across another component;
nothing above the stage or the stage's own width moving with any choice made with the bar open (the closed bar's words can wrap its row); a width change measured
from the most, and one height however a width was reached; the bar and a scrolling stage fitting at
320 and 1920px in every design and UX mode; and axe in the eight layouts. The closed bar's height above the stage, the controls in use not moving, the eight controls in two rows of four, the hydration and the disclosure (`browser/sandbox-bar.browser.ts`) are held in a file of their
own, and the fit sweep runs with the disclosure closed and open, in every layout and UX mode of every design at 320px, with the text at 100% and 200%, and at 1920px. A file of its own
(`browser/sandbox-stage.browser.ts`) runs with scrollbars hidden and shown and holds that nothing
under the stage moves between widths. The unit tests (`preview-look.test.ts`, `state-look.test.ts`,
the render message in `protocol.test.ts`) hold the width's range and spelling, the check of a
variation, the registry's values in the bar's choices, the address read and written key by key, the
edits and the generation rule, and the render message's variation and its preview without a look.

The snippets' suite (`browser/sandbox-snippets.browser.ts`, tagged `@sandbox-snippets`, in the
sandbox's part) holds the whole snippet of a button in each framework against the writers and in
HTML and React by the letter; the tabs by mouse and by the arrow keys, Home and End; the snippet
following a property's, a flag's and the slot's edit with the page where it was (in a window tall
enough that nothing scrolls it); Copy, with the clipboard's permission granted, giving the snippet
shown, and the fallback where `navigator.clipboard` is missing or refuses; the tab kept across a
reload, out of the address, and a page whose storage throws; markup, quotes and braces in the slot
shown as text in all four tabs with no console error or policy violation; the panel at 320px with
the text at 100% and 200%; the four notes of every component of the catalogue; and axe in every
layout, light and dark, after a tab switch and a copy.

The token inspector's suites (`browser/sandbox-inspect.browser.ts` and
`browser/sandbox-inspect-fit.browser.ts`, tagged `@sandbox-inspect`, a part of their own,
`sandbox-inspect`) hold that the list has every token the package has, in its groups, and nothing
else; that every token's value is the one worked out independently from the built stylesheets for
eight looks in light and dark; that neither the inspector's script nor its stylesheet is fetched before it is opened, and each
once after; the box's
size before and after the stylesheet arrives and for the loading words, the tokens and a filter's few;
a stylesheet that does not arrive said, and the second try; the address (`inspect=1` written and
removed, bad spellings dropped and counted, opened as shared, changed by another address, kept
through Try and Start again, and the frame hearing nothing and the stage staying as it is); the
filter (words, case, a pasted `var()`, none matching, hostile text shown as text, the text not in the
address); the copy (the name copied as `var()` on a press only, one button for each name, and the
fallback where the clipboard is missing or refuses); the look it follows (the bar's choices, "Follow
the page", the page's own look, the system's scheme as it changes) and says; that the page's own
root, the frame's and its probe are left as they were; the swatches (those that paint, and that no
element has a `style` attribute but a swatch, and the served page none); that nothing above it
moves as it is opened, filtered and closed, at four window sizes; that no layout shift touches its
section as the page loads with `inspect=1` at four window sizes and one that shows the page down to
its row; that it fits at 320px in every design, layout and UX mode at 100% text and at 200% (set as
the browser's own text size), no box of it scrolling sideways, nothing cut or spilled, and no word
broken inside itself at 100% (at 200% names, values, the look in words and the headings may break
inside a word where the column Bento leaves, under 11rem, cannot hold it whole, the look in words
and the group headings at a syllable with a hyphen, as `hyphens: auto` breaks them in a window under
14rem); and axe in the eight layouts, light and
dark. The preview stage's note ("Loading the preview…",
`p.sandbox-stage-note`) is set at the top of the stage, where the frame's measuring does not move it
(issue 127; `browser/sandbox.browser.ts` holds its place through every change of the stage's
classes). The shift tests therefore count only those
that touch the inspector's section. The unit tests hold the filter, the look in words, the probe (every value of
the registry, its element taken out again, equal to `showVariation`'s attributes), the address's
`inspect` and the manifest against the token names, and that the inspector's stylesheet has no rule
for a narrow window or box (a row is laid out by the room it is given) and its code none that
writes markup or runs text.

The compare view's suite (`browser/sandbox-compare.browser.ts`, with `browser/sandbox-compare-page.ts`,
tagged `@sandbox-compare`, a part of its own, `sandbox-compare`) holds that both frames draw the
same markup in their own looks, read from each frame's own root; that a property's and a slot's
change reaches both; that each bar changes its own frame only, an axis not set following the page,
and the width both; that a checkbox's event in either frame is logged with its side; that a frame's
`ready`, `rendered`, `refused`, `size` and `event` act for its own side only, in both directions,
and that a third frame of `/sandbox/frame/` and the page's own window are not heard; that the second
frame is not in the page or fetched until Compare is on and is gone when it is off; the address
(written, reloaded, shared into a new context) and back and forward; that nothing above the stage,
fixed and sticky elements and the shell's shadow root among them, moves in window coordinates as
Compare is turned on and off, at six window sizes; that the page has no layout shift at the preview
or below as it loads with `compare=1`, at seven window sizes, counting the preview's own box and every shift that names no element; the inspector's marks,
equal to the values read from each frame's own document, its list of only those that differ, and
either side's values equal to a page of that look alone; that it fits from 320 to 1920px in every
design, layout and UX mode at 100% and 200% text with both bars open; and axe in the eight
layouts, light and dark. Unit tests hold the address (`state-compare.test.ts`), the side keying and
each side's view (`frame-sides.test.ts`) and the differing tokens (`differing.test.ts`). The same
suite serves the page in two parts, split just before the events panel, from a server of its own in
front of the suite's (`browser/served-in-two.ts`), and holds that the two panels painted first keep
their boxes once the rest arrives, that no layout shift touches the panels and that the panels fill
their row, in four layouts at four window sizes, with the compare view off and on. With it, the
compare mark's tests hold that the mark is on the root at the first paint for a link that compares
and kept once the page hydrates, not there for one that does not, and there then gone for one
naming a component the sandbox does not have, with no place held left behind; that a change of
the address before hydration, either way, and the switch, the address and back and forward after
it keep the mark equal to the state; that the script runs under the page's real policy with no
violation and that another inline script, injected into the page, is refused; and that the place
held is the second look's, the panels painted before hydration where they are after it and the
held boxes where the second bar and stage are drawn (to within 1px, as they are summed from the
grid's tracks), in every design, each UX mode in turn, at 100% and 200% text, stacked and side by
side. They hold too that the place is where it stays when the document stops anywhere in the
preview (before the bar, the stage, its frame, its note, or the panels), in a split hero at
1024x768 and 1440x900 and a top bar at 390x844 and 1440x900, with no layout shift in the preview,
and that assistive technology reads the loading note once while the place is held. The load test with `compare=1` also runs in a split hero (1024x768, 1440x900, 390x844), a
side rail, a dashboard, a centred and a magazine layout. The script's unit tests
(`src/sandbox/compare-mark.test.ts`) run it against the state's reading over one table of
fragments, and the policy's and the document's (`scripts/security-headers.test.ts`,
`scripts/document.test.ts`) its hash, its place in the head, and that the document refuses a
script whose text holds `</` or `<!--`, which could end it early.

The look bar's fit at the widths between a phone's and a wide desktop's
(`browser/sandbox-bar-fit.browser.ts`, tagged `@sandbox-bar-fit`, a part of its own,
`sandbox-bar-fit`) opens the bar with the compare view off at windows of 320, 480, 768, 1024, 1280,
1440 and 1920px (no others), in every design, layout and UX mode, at 100% and 200% text, and holds
that nothing in it is cut, spilled or over another, that every control is within its cell, with no
sideways scroll and no word broken at 100%. At 200% text none of those windows is 64rem wide, so
the four columns are not reached there; a second test sets the sandbox's column itself, in a
window of 1440px (2200px at 200% text), to 37.25, 39.75 and 40.25rem, in every design and UX mode
at both text sizes, and holds that the bar has four columns at 40.25rem and fewer at the other two,
everything in it fitting at all three. The misfits' walk alone does not see a control wider than
its cell where nothing around it is drawn or clips it, which is why a 30rem condition passed it;
the cells' own widths are compared with their content's now. Main's sweeps of
the bar ran at 320 and 1920px only; at 1024px in a split hero, Brutalist's follow button (its
capitals at the focus mode's size, 137px at least without Inter) reached 2px past the window from
a 100px cell, which the bar's 40rem condition (above) ends.

The browser suite also visits every component's page (`browser/reference.browser.ts`): its
example and snippet are there, it does not scroll sideways at 320 and 1440px and passes axe;
the example follows the page's design, theme and UX mode; the copy button copies the snippet; a
dialog's opener opens it; a table is whole in its box or cards, and never scrolls the page; a short name does not wrap; and the
index and the pages read without JavaScript. `browser/gallery.browser.ts` checks the gallery:
every value has a tile, a tile's link applies the choice both with and without scripting, the
current value is marked with `aria-current` and visibly, the combinations and Surprise me work,
and the page reads without scripting.

CI runs the browser suite in forty-seven parts (`browser/parts.ts`): each engine's fit sweep in eight
(the home page and the identity page each alone, every other page, the components index, the page of
`idg-input` and the variations gallery, each alone, then the account's pages as the build without a
backend draws them, and their states in the build with one, signed out and signed in, against fakes
of the CMS), each engine's narrow-window sweep of every component's example in two halves by page
(at 320 and 390px, in every layout with every UX mode, with the page's own look and with a turning
one, no word broken, nothing outside its stage and no sideways scroll), the sweep of every table of
every page that has one (the components' pages, their index and the guides) in two halves in
Chromium and in two without container style queries (in all eight UX modes, in the site's own look
and in the terminal theme's monospace face with the pixel design, at six widths from 320 to 1920px,
the index and the guides in every layout and each component page in one: whole or cards, no word
broken inside a cell), the axe sweep of every page in every look in two halves, the account's flows,
data, shell and axe sweep together, the sandbox's sweep (below), the navigation's rows at every 16px
from 640 to 1920px (at most two), the layouts suite, chosen by a tag on each test or by its file,
and every other test in two last parts. `pnpm --filter @identgineer/site test:browser:part <part>`
runs one, and `test:browser:parts` checks that the parts hold every test exactly once, which CI does
on every run. On two workers, with Inter, measured on a four-core machine with nothing else running,
a part takes between one and a half and six minutes: the home page and the identity page's fit parts
about three each, the other pages' five, the components index four and a half, a component's page
four, the gallery's five and a half to six (the longest, the size at which another part would be
added), the account's pages' one and a half and their signed-in states' two and a half; an examples
part four; a tables part two and a half to three; the axe parts four and three and a half; the
account's part one and a half; the sandbox's sweep three; the navigation's rows three; the layouts
suite five and a half; the last two parts six and four and a half. A runner loaded by other work
takes longer: a measurement with the components suite running beside it put the longest part, the
gallery without `calc-size()`, at eight and a quarter minutes, and the rest under eight; the axe
sweep was at ten minutes before it was split.

`IDG_CPU_THROTTLE=6` runs the hydration tests with the page's CPU six times slower, as a slow CI
runner is; add `--repeat-each=3` to repeat them.

The layout tests pass with the fonts of a machine with Inter and with DejaVu Sans, the wider face a
CI runner falls back to. To check the latter on a machine with Inter, point `FONTCONFIG_FILE` at a
fontconfig file that rejects it.

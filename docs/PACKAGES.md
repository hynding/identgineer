# Packages

Eight packages are meant for user projects. This page lists what each one publishes, what its
tarball holds, how the repository resolves it while you work on it, and how CI holds the tarball to
that list. Nothing is published yet: every package is `private: true`, and
[`PUBLISHING.md`](./PUBLISHING.md) says how a release works and the steps to go live.

## The scope is a placeholder

`@identgineer` is a placeholder. The maintainer has not confirmed an npm scope, and nothing here
reserves or publishes one. Changing it later touches every `name`, every import specifier in the
repository and every example in the guides; until then do not announce the names.

## What each package publishes

An entry point is what a user can import. A package lists them in `exports`; the tarball's
`exports` is the only one users see. Every entry is a built file under `dist` (or Stencil's
`loader`), and every JavaScript entry has its declarations first (`types`, then `default`).

| Package                   | Entry points                                                                                                                                                                                                                                                                                                                                                                                                               | Side effects                                                          |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `@identgineer/tokens`     | `@identgineer/tokens`, `@identgineer/tokens/contrast`, `@identgineer/tokens/theme-pipeline`, `@identgineer/tokens/manifest` (the generated `TOKEN_MANIFEST`); stylesheets `@identgineer/tokens/css`, `@identgineer/tokens/tokens.css`, `@identgineer/tokens/preferences.css`, `@identgineer/tokens/themes/*.css`, `@identgineer/tokens/designs/*.css`, `@identgineer/tokens/layouts/*.css`, `@identgineer/tokens/ux/*.css` | Stylesheets only (`"sideEffects": ["**/*.css"]`)                      |
| `@identgineer/variations` | `@identgineer/variations`, `@identgineer/variations/bootstrap-tag`, the script `@identgineer/variations/bootstrap.js` and its `@identgineer/variations/bootstrap.sri.json`                                                                                                                                                                                                                                                 | `dist/bootstrap.js` runs when loaded; the modules are pure            |
| `@identgineer/brand`      | `@identgineer/brand`, `@identgineer/brand/logo`, `@identgineer/brand/presets`, `@identgineer/brand/emit`, `@identgineer/brand/edit`                                                                                                                                                                                                                                                                                        | None                                                                  |
| `@identgineer/identity`   | `@identgineer/identity`, `@identgineer/identity/testing`                                                                                                                                                                                                                                                                                                                                                                   | None                                                                  |
| `@identgineer/tracking`   | `@identgineer/tracking`, `@identgineer/tracking/consent-bootstrap`, `@identgineer/tracking/dashboard`, `@identgineer/tracking/wire`, `@identgineer/tracking/testing`                                                                                                                                                                                                                                                       | None (a test pins that importing it does nothing)                     |
| `@identgineer/components` | `@identgineer/components`, `@identgineer/components/loader`, `@identgineer/components/custom-elements`, `@identgineer/components/custom-elements/idg-*` (one module for each of the 62 elements), `@identgineer/components/docs.json`, `@identgineer/components/button-look.css`                                                                                                                                           | Yes: defining the elements is the point (`"sideEffects": true`)       |
| `@identgineer/react`      | `@identgineer/react` (one component for each of the 62 elements, and its props type)                                                                                                                                                                                                                                                                                                                                       | None (`"sideEffects": false`; a wrapper's module defines its element) |
| `@identgineer/vue`        | `@identgineer/vue` (one component for each of the 62 elements, its props type, and `toast`)                                                                                                                                                                                                                                                                                                                                | None (`"sideEffects": false`; a wrapper's module defines its element) |

Every entry of the components has `types` first and `default` second, as the others have:
`import` would have named the same file, and a CommonJS `require` of an ES module (Node 22.12 and
later can do it) sees the same module either way, so nothing is lost by the common spelling.

`@identgineer/components/custom-elements` defines no element: it exports the helpers
(`setAssetPath`, `setNonce`, `setPlatformOptions`, `render`, `toast`, `parseTrackedEvents`, and
the types). An element comes from its own module, which exports the class and a
`defineCustomElement()` that registers it and the elements it uses:

```ts
import { defineCustomElement } from "@identgineer/components/custom-elements/idg-button";

defineCustomElement(); // <idg-button> is now registered
```

The pattern `./custom-elements/idg-*` exposes the 62 `dist/components/idg-*.js` modules and their
declarations, and nothing else: the shared chunks beside them (`button.js`, `aria-reflection.js`,
and the like) do not start with `idg-`, so a project cannot import them and their names may change.
The modules still need a bundler to resolve `@stencil/core`; the gate imports one of them in a DOM
(see below).

The narrow entries exist so that a page takes only what it uses: `brand/logo` is the logo check
without the theme generator, `tokens/contrast` the two contrast functions without the registries,
`tracking/consent-bootstrap` the one statement a page prints before the tracker loads. The
`./testing` entries of `identity` and `tracking` are in-memory fakes that each package's README
documents for an app's own tests; they are published on purpose (see the open decisions below).

### Entries only this repository resolves

These are in each package's workspace `exports` and not in the tarball's. They are build scripts,
a generator and helpers the browser suites share, and nothing a user should import:

- `@identgineer/components/button-look`: the script that makes the button look from the component's
  own stylesheets (they are in `src`, which is not shipped; the finished result is
  `@identgineer/components/button-look.css`).
- `@identgineer/components/bundles`: the list of lazy bundles, read by the site's tests and build.
- `@identgineer/components/stencil-workspace-sources`: the rollup plugin the site's Stencil build
  shares with this package's.
- `@identgineer/components/browser/without-calc-size` and
  `@identgineer/components/browser/without-style-queries`: browser-suite helpers.

`tests/package-manifests.test.ts` lists them too: a workspace entry that is not published has to be
named there, so a script cannot reach users by being added to `exports`.

## How the repository resolves a package, and what users get

While you work in the repository, `exports` points at TypeScript source (`src/index.ts`, and so
on), so the site, the tests and the other packages see an edit without a build and there is no
stale `dist` to trip over. Each package also has a `publishConfig` with the `exports`, `main` and
`types` of the tarball, and `pnpm pack` writes those over the manifest it packs. The packed
`package.json` therefore points at `dist`, has no `publishConfig`, and has its `workspace:`
dependencies turned into versions: `workspace:*` (between the components and their wrappers) into
the exact version, `workspace:^` (every other one) into `^<version>`. Nothing in the tarball points
at source.

The `sideEffects` flags are for the bundlers of the projects that install a package. The site's
Stencil build (`apps/site/stencil.config.ts`, and only that one) bundles the workspace source
through two plugins of `stencil-workspace-sources.ts`: `transpileWorkspaceSources`, and
`keepWorkspaceSideEffects`, which resolves those modules as ones that may have side effects, as
they were before the flags existed. Stencil groups its lazy bundles after the modules a bundler
keeps, and a bundler that read `sideEffects: false` regrouped them and made `/sandbox/` and
`/sandbox/brand/` load 12 to 16 kB more JavaScript, over their budgets. The components' own build
does not use the second plugin, so what it emits is tree-shaken by the flags. A change to that
plugin is a change to the bytes the site loads; run the site's Lighthouse check before and after.

The one exception is `@identgineer/components`, whose `.`, `./loader`, `./custom-elements`,
`./custom-elements/idg-*`, `./docs.json` and `./button-look.css` entries already point at built
files in the workspace, because Stencil's output is what the site and the browser suites consume.
Their workspace and tarball `exports` are the same.

## What a build produces

`pnpm build` builds the packages in dependency order, then the site.

| Package      | Build                                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| `tokens`     | `scripts/build-package.ts` (tsc), then `scripts/build.ts` writes the stylesheets under `dist`                |
| `variations` | `scripts/build-package.ts`, then `scripts/build.ts` writes `dist/bootstrap.js` and `dist/bootstrap.sri.json` |
| `brand`      | `scripts/build-package.ts`                                                                                   |
| `identity`   | `scripts/build-package.ts`                                                                                   |
| `tracking`   | `scripts/build-package.ts`                                                                                   |
| `components` | `stencil build --prod`, then `scripts/finish-declarations.ts`, the button look, and the SDK fixtures         |
| `react`      | `scripts/generate.ts` writes the wrappers (committed), then `scripts/build-package.ts`                       |
| `vue`        | `scripts/generate.ts` writes the wrappers (committed), then `scripts/build-package.ts`                       |

`scripts/build-package.ts` empties `dist`, then runs `tsc -p tsconfig.build.json`. The build config
lists the published entry files and nothing else, so tsc emits only the modules they reach: test
files, test harnesses, fixtures and golden files are never written. Relative imports are written
with `.ts` in the source; the emitted JavaScript is rewritten to `.js` by the compiler
(`rewriteRelativeImportExtensions`) and the declarations by `scripts/rewrite-declaration-specifiers.ts`.
Stencil writes extensionless relative imports in its declarations, which a project resolving modules
the way Node does cannot follow, so `scripts/finish-declarations.ts` gives them the extension of the
file they mean.

**No source maps are written.** A map's `sources` would name files that are not in the tarball, and
the build machine's absolute path is the easy way for them to end up there. With no maps there is
nothing to leak and nothing to explain; the gate also rejects any `*.map`.

A package that imports a sibling at build time (`brand` imports `tokens`) resolves it to the
sibling's built declarations through `paths` in its `tsconfig.build.json`, so the build order is
what makes `brand` build: a workspace link would resolve to source, which tsc would try to emit.

## The tarball gate

`pnpm tarball-gate` (CI job `tarballs`, after `pnpm --filter "./packages/*" build`) runs
`pnpm pack` for each package into a temporary folder, unpacks it, and fails on:

- **Allowlist.** The files must be exactly those in `scripts/tarball-gate/allowlists/<package>.txt`,
  sorted, with a diff naming each file that was added or is missing.
- **Limits.** The tarball and the unpacked files must be under the sizes the allowlist states.
- **Deny patterns**, whatever the allowlist says: test and spec files, `__fixtures__`, `__golden__`,
  a `browser/` folder, dotfiles, source maps, lockfiles, TypeScript source (`.d.ts` is fine),
  tsconfigs and `node_modules`.
- **Text scan.** Every packed text file is searched for absolute paths of the build machine
  (`/home/<name>/`, `/Users/<name>/`, `/tmp/`, `C:\Users\`, and the working copy's own root) and
  for likely secrets (private keys, AWS, GitHub, npm, Slack and API key formats, and a long literal
  assigned to a name such as `apiKey` or `secret`).
- **Manifest.** No install-time or pack-time lifecycle script (`preinstall`, `install`,
  `postinstall`, `prepare`, `prepack`, and the others npm runs); a description, licence, repository,
  `engines`, `files` and `sideEffects`; a `LICENSE` file; `types` before the other conditions;
  `main` and `types` agreeing with the root export; every `exports` target a built file that is in
  the tarball; no dependency still written as `workspace:` or `file:`; no dependency on a
  `@identgineer/*` package that is not one of the eight.
- **Imports.** Every package that the packed JavaScript or declarations import (`from`, `import`,
  `import()` and `require()`) must be in
  `dependencies` or `peerDependencies`, never only a `devDependency`.
- **Entry points.** A clean project is made with only the unpacked tarballs in its `node_modules`.
  Node's ESM resolution (`import.meta.resolve`) must find each entry (a wildcard entry is expanded
  to the files it matches) at the file the manifest names, and every module entry of the six
  packages that run without a browser is imported (`@identgineer/react` and `@identgineer/vue` too: their import under Node
  must not throw, which is their server-rendering promise). A compiler with `module: nodenext` then imports
  every typed entry with `skipLibCheck: false` (once with `nodenext` and once with `bundler`
  resolution), so declarations are checked too, together with a consumer file for the components, and **any**
  compiler error fails the gate, as does a compiler that exits non-zero without printing one.
  The wildcard `custom-elements/idg-*` entries are expanded like any other, and one of them
  (`idg-button`) is imported in a DOM (`happy-dom`, from this workspace) and its
  `defineCustomElement()` called: the gate fails unless `<idg-button>` is registered afterwards.
- **Packed README links.** A relative link in a packed `.md` file must name a file the tarball
  holds, so one that leaves the package (`../tokens/README.md`) fails: write the repository's
  absolute URL. Links in code blocks and code spans are examples and are not read.

With `--record <file>`, once every tarball has passed, the gate writes the SHA-256 of each tarball it
checked to that file; the release packs again and publishes only tarballs with those bytes
([`PUBLISHING.md`](./PUBLISHING.md)).

The entry check needs no network. The third-party packages the tarballs declare (`@stencil/core`, a dependency of the components, and `react` and `@types/react`, the
peers of `@identgineer/react`, and `vue`, the peer of `@identgineer/vue`) are linked into the clean project from this
workspace's installation, and nothing else is: a tarball that imports a package it does not declare
fails to resolve it, instead of finding a copy the workspace happens to provide. The scripts run
with a resolution hook (`module.registerHooks`, Node 22.15 or newer, two minors above the repository's floor of 22.13: this is repository tooling run by CI on the current Node 22, so the gate fails with a message naming 22.15 on an older Node instead of using a slower API) that fails any import from a tarball's file that resolves outside the clean
project and the linked packages, so a `node_modules` above the temporary folder cannot satisfy an
import either. This does not check that the declared version range matches the version installed
here.

One thing is held weaker than it could be, on purpose: the entries of `@identgineer/components`
are resolved and given types, but only one element module is imported under Node (and in a DOM, not
a browser); the others are imported by the browser suites.

The declarations Stencil generates for the components pass that check without any exemption. They
did not at first, for two reasons:

- `RadioGroupOrientation` was named in a prop of `idg-radio-group` and never exported. It is now
  declared in `radio-group-options.ts` and exported from the package.
- `idg-input` and `idg-textarea` declare `spellcheck` and `autocapitalize` as strings, as the
  attributes are, and `HTMLElement` types them otherwise (`boolean`, and `string`), so Stencil's
  `interface HTMLIdgInputElement extends Components.IdgInput, HTMLStencilElement` cannot be
  written. The runtime API is left as it was. `scripts/finish-declarations.ts` rewrites those two
  interfaces (in `dist/types/components.d.ts` and in `dist/components/idg-input.d.ts` and
  `idg-textarea.d.ts`) to extend `Omit<HTMLStencilElement, "spellcheck" | "autocapitalize">`
  (`Omit<HTMLElement, ...>` in the per-element files), and fails if it does not find the
  declaration exactly once.

What changes for a user of the components: nothing at run time. In declarations, `el.spellcheck` and
`el.autocapitalize` are the component's strings, which they already were for a consumer who skips
the check of libraries, and `HTMLIdgInputElement` and `HTMLIdgTextareaElement` are not assignable to
`HTMLElement`, which they were not before either (the same two properties differ). For the same reason `if (el instanceof HTMLElement)` narrows such an element to `never`: write `el instanceof Element`, or check `el.localName === "idg-input"`, instead. `RadioGroupOrientation`
is a new export. The gate holds a consumer file to this under both resolutions: it reads and
assigns the strings, takes the element from `document.querySelector`, and builds the `JSX`
and `Components` props. It does not check Stencil's `JSX.IntrinsicElements`, which is declared in
`@stencil/core`'s own declarations, and those do not pass `nodenext` themselves.

### Changing an allowlist on purpose

An allowlist is a statement about what users receive, so a change to one is reviewed as that.

Per-chunk bounds are about 10% over the size the chunk has now, so an ordinary edit of a component
will grow its chunks past them, and `pnpm tarball-gate --update` does not move bounds: raise the
`pattern` line of the chunk that grew (the gate names it and its size) and say why in the commit.

1. Build the packages: `pnpm --filter "./packages/*" build`.
2. Run `pnpm tarball-gate --update`. It rewrites each file list from the tarball (sorted) and keeps
   the limits and patterns as they are.
3. Read the diff of `scripts/tarball-gate/allowlists`. Every added line is a file that will ship.
   Change a `limit` line by hand when a package really grew.
4. Run `pnpm tarball-gate` and commit the allowlist with the change that caused it.

The lazy bundles of the components carry a content hash in their names, so listing them would change
with every edit. A `pattern` line holds them instead: `pattern <glob> <min files> <max files> <max
bytes>`, where `*` is any characters inside one folder, `{hash}` is the eight characters of a
rollup chunk hash and `{hex}` the eight hexadecimal characters of a Stencil bundle. A shared chunk
has a pattern for its stem, in `dist/esm` and in `dist/cjs` each, that matches exactly one file
(`dist/esm/focus-{hash}.js 1 1 <bytes>`), so a chunk that is added, renamed or gone is a diff to
review, and a file merely named like a chunk (`evil-abcdefgh.js`) is unexpected. The two
patterns whose names are only hashes have their counts pinned too: `p-{hex}.entry.js` is the number
of groups in `stencil-bundles.ts` (13) and `p-{hash}.js` is 27. `scripts/tarball-gate/components-allowlist.test.ts`
holds the committed allowlist to these three cases.

## The React wrappers

`@identgineer/react` has one entry and no side effects of its own. Its manifest differs from the
others in three ways: `@identgineer/components` is a dependency (written `0.0.0` in the tarball),
`react` is a peer dependency of `^18.2.0 || ^19.0.0`, and `@types/react` is an
optional peer of the same range. `react-dom` is not a peer: no file of the package imports it, so
it is a development dependency, for the tests that render. A wrapper takes its props from `JSX.<Element>` of the components'
declarations and defines its element through that element's own entry
(`@identgineer/components/custom-elements/idg-*`), so the two packages cannot drift in types, and an
unused wrapper takes its element out of a bundle with it.

The wrappers are generated from the committed `packages/components/src/components.d.ts` and
committed themselves (`packages/react/src/generated`). `pnpm --filter @identgineer/react generate`
rewrites them, the package's build does the same, and a test fails when a committed file differs from
what the declarations generate. Its `typecheck` reads the components' types from source (as the site's
does), so it runs before the components are built; the build and the gate read the built ones.

The gate holds the package to what a project writes against it, in the clean consumer project:

- `react-usage.ts` (in `scripts/tarball-gate/run.ts`): refs typed with `HTMLIdgInputElement`, a typed
  event handler, `spellcheck="false"` and `disabled={false}`, the host's `spellCheck` accepted on an
  element that has no `spellcheck` of its own, and lines that must be errors (`@ts-expect-error`: a
  boolean for the string `spellcheck`, the host's `spellCheck` on the input, an event the element
  lacks, a ref of another element, a string for a boolean).
- `react-wrapper-checks.ts`, written from the components' declarations
  (`scripts/tarball-gate/react-wrapper-checks.ts`): for every one of the wrappers, that the component,
  its props, a property, an event's detail and its ref are not `any`, and that the ref is the
  element. A wrapper that decays to `any` accepts every prop, so each one is held to this.
- Every `ts` and `tsx` block of `packages/react/README.md`, as a file of its own
  (`scripts/tarball-gate/readme-snippets.ts`), so what the README shows cannot stop compiling.

`@identgineer/react` also exports `toast`, which defines `idg-toast-region` and `idg-toast` before it
calls the components' own `toast`, so an app needs no import from `@identgineer/components`. A form
control's `form` (and the button's `name`) is set as an attribute, because the element has no
property for it: React 19 would otherwise set the read-only `form` property, which does nothing.

The example app under `examples/react` installs the tarballs and is built and driven in a browser by
the `react-example` CI job; see its README. It installs with no lockfile, with a minimum release age
of three days (`--config.minimum-release-age=4320`), so a package published in the last three days
is not picked up, and `pnpm audit --audit-level=high` blocks the job. **A new high advisory in the
example's toolchain therefore fails that job, by design**: the example installs what a user would, so
a user would see the advisory too. Fix it by moving the example's pinned version, not by relaxing
the audit.

## The Vue wrappers

`@identgineer/vue` is built like the React package: one entry, no side effects of its own, the
components as a dependency (written `0.0.0` in the tarball), and `vue`, `^3.5.42`, as its only peer.
The floor is 3.5.42 because every earlier Vue (3.4 included, which has no fix) carries a high
advisory in `@vue/server-renderer`, GHSA-g2v6-rqmx-r4w6, fixed from 3.5.42, which the example's
audit (blocking at high) reports; Vue 3.4 also has no Trusted Types support. Vue's Trusted Types policy needs naming in a policy of `trusted-types 'none'` (`trusted-types vue`),
which lets Vue's own markup from strings, `v-html` included, through; the Vue README and the example
README say what that means for an integrator. The range is tested at
its floor and at the newest version pinned (3.5.42 and 3.5.47) by the example app, which `vue-tsc`
type-checks and a browser drives against each; the unit tests run against 3.5.47. The wrappers are
generated into `packages/vue/src/generated` by the same reader of the components' declarations as the
React wrappers (`scripts/wrapper-generator/read-elements.ts`, one file both generators import, which
is repository tooling and is in neither tarball), so the two packages cannot disagree about which
elements, properties, events and boolean properties there are; a test holds the two lists of files
equal.

What is Vue's own, and tested:

- **`v-model` on eight elements**, from a reviewed table (`packages/vue/scripts/models.ts`) that the
  generator checks against the declarations: `idg-input` and `idg-textarea` (`value`, from
  `idgInput`), `idg-select`, `idg-radio-group`, `idg-tabs` and `idg-property-picker` (`value`, from
  `idgChange`), `idg-checkbox` and `idg-switch` (`checked`, from `idgChange`). A test holds the
  table to the rule behind it (a `value` or `checked` property and an `idgChange` or `idgInput`
  event): a new element that fits the rule fails until it is decided. On the two text controls
  `.trim`, `.number` and `.lazy` work as on an `<input>`, and keep what the user types.
- **Typed props, emits, slots and a typed `$el`** (the element, `HTMLIdgInputElement`, which is not
  assignable to `HTMLElement`): each wrapper is a constructor type with `$props`, `$emit` (one
  overload for each event), `$slots` and `$el`. Properties are set as properties and `form` (and the
  button's `name`) as attributes, as in the React package; a bare attribute is `true` for a boolean
  property.
- **Server rendering**: importing in Node does not throw and defines nothing; `renderToString` renders
  the tag, its slots and the attributes passed on; properties, `class` and the model are applied in
  the browser. Hydrating that markup raises no warning: unit-tested in happy-dom
  against Vue's development build (with an element that adds a class and an attribute to itself, as
  Stencil's do), and smoke-tested in Chromium on a development build of the example that hydrates
  server-rendered markup.

The gate holds it to what a project writes, as for React, with `vue-tsc` where a template is
involved:

- `vue-usage.ts`: a ref typed `InstanceType<typeof IdgInput>` with an `$el` typed as the element,
  props objects, the emit, and lines that must be errors (`@ts-expect-error`).
- `vue-usage.vue`: a single-file component checked with `vue-tsc` and `strictTemplates`, with the
  same facts in a template (`@vue-expect-error`).
- `vue-wrapper-checks.ts`, written from the declarations
  (`scripts/tarball-gate/vue-wrapper-checks.ts`): for every wrapper, that the component, its props,
  `$props`, `$emit`, `$slots`, a property and an event's detail are not `any`, that `$el` is the
  element, and that a model has the type of its property.
- Every `ts` block and every `vue` block (a single-file component, with `<script setup lang="ts">`)
  of `packages/vue/README.md`, as a file of its own. What is not covered: a block in any other
  language, a template that is not in a `vue` block, and the runtime behaviour of what a block
  shows (the unit tests and the example's smoke test cover the behaviour).

Both wrapper packages are also held to a fact about `toast`: its parameter is the components'
`ToastOptions`, its result their `ToastHandle`, and none of them is `any`, which a declaration that
decayed to `any` would pass.

The example app under `examples/vue` is the same page as the React one, installed from the tarballs
and driven by the `vue-example` CI job. Both examples share their scripts (`scripts/example`): the
installer, the audit, the static server with the site's policy, the check of the built page, and
the smoke tests that both pages answer (each example has a spec of its own for what only it has).

## What the tarballs hold

Measured on the build in this repository (`pnpm tarball-gate`), the files in a tarball and its
sizes:

| Package      | Files | Packed (bytes) | Unpacked (bytes) |
| ------------ | ----: | -------------: | ---------------: |
| `tokens`     |   158 |         62,375 |          432,338 |
| `variations` |    41 |         28,180 |           98,411 |
| `brand`      |   119 |        171,763 |          573,438 |
| `identity`   |    87 |         72,624 |          248,401 |
| `tracking`   |   107 |         65,828 |          219,155 |
| `components` |   840 |      1,619,040 |        6,924,446 |
| `react`      |   135 |         18,881 |           83,789 |
| `vue`        |   135 |         24,203 |          102,584 |

Each tarball holds `package.json`, `README.md`, `LICENSE` and the built folder. The components
tarball also holds Stencil's `loader` folder and keeps the CommonJS output (`dist/cjs`, 27 chunks
and the entries) that Stencil's loader and `dist/index.cjs.js` use; the manifest's `exports` do not
expose them.

## Open decisions

For the maintainer, before the first publish:

1. **The npm scope and registry.** `@identgineer` is a placeholder (see above).
2. **The licence.** The repository's `LICENSE` is MIT, copyright 2026 Steve Hynding, and every
   package's `license` and `LICENSE` file say so (a test keeps the copies equal to the root file).
   Confirm that holder and licence are what you want published; nothing else was invented.
3. **The `./testing` entries of `identity` and `tracking`.** They are in-memory fakes the READMEs
   document for an app's own tests, so they are published. If you would rather not support them as
   public API, move them to the workspace-only list in `tests/package-manifests.test.ts` and drop
   them from `publishConfig`; the site and the components import them by the same names.
4. **How `workspace:` is written in the tarball.** Settled with the versioning rule: exact within
   the components and their wrappers, which are released together, and a caret range across the
   others ([`PUBLISHING.md`](./PUBLISHING.md#the-versioning-rule)).
5. **`private`.** Left `true` on all eight; removing it is a step of going live
   ([`PUBLISHING.md`](./PUBLISHING.md#going-live)), and the release refuses a real publish until then.
6. **The CommonJS output of the components.** Stencil always writes `dist/cjs` and the loader's
   `index.cjs.js`; they ship but no `exports` entry reaches them. Add a `require` condition, or
   drop them from `files`, when you decide whether CommonJS is supported.
7. **How the wrappers relate to the components.** `@identgineer/components` is a dependency of
   `@identgineer/react` and `@identgineer/vue`, so installing the wrappers installs the elements, at the exact version the wrappers were generated
   from. Two different copies of the components in one app would each carry the `idg-` elements: the
   copy that defines a tag first keeps it, with no error, so an app that also installs
   `@identgineer/components` itself keeps it at that version. Make it a peer if a project should choose the components' version itself.
8. **The `toast` code is in both wrapper packages.** `packages/react/src/toast.ts` and
   `packages/vue/src/toast.ts` hold the same logic, each with its own tests and gate facts. Lift it
   into a shared package, or leave it, before a third wrapper is added; adapters never import each
   other, so it cannot be shared sideways.
9. **Fields not set:** `homepage`, `bugs` and `keywords`; `repository` names
   `github.com/hynding/identgineer`.

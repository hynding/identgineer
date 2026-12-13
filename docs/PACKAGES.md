# Packages

Six packages are meant for user projects. This page lists what each one publishes, what its
tarball holds, how the repository resolves it while you work on it, and how CI holds the tarball to
that list. Nothing is published yet: every package is `private: true` until the release task.

## The scope is a placeholder

`@identgineer` is a placeholder. The maintainer has not confirmed an npm scope, and nothing here
reserves or publishes one. Changing it later touches every `name`, every import specifier in the
repository and every example in the guides; until then do not announce the names.

## What each package publishes

An entry point is what a user can import. A package lists them in `exports`; the tarball's
`exports` is the only one users see. Every entry is a built file under `dist` (or Stencil's
`loader`), and every JavaScript entry has its declarations first (`types`, then `default`).

| Package                   | Entry points                                                                                                                                                                                                                                                                                                                                              | Side effects                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `@identgineer/tokens`     | `@identgineer/tokens`, `@identgineer/tokens/contrast`, `@identgineer/tokens/theme-pipeline`; stylesheets `@identgineer/tokens/css`, `@identgineer/tokens/tokens.css`, `@identgineer/tokens/preferences.css`, `@identgineer/tokens/themes/*.css`, `@identgineer/tokens/designs/*.css`, `@identgineer/tokens/layouts/*.css`, `@identgineer/tokens/ux/*.css` | Stylesheets only (`"sideEffects": ["**/*.css"]`)                |
| `@identgineer/variations` | `@identgineer/variations`, `@identgineer/variations/bootstrap-tag`, the script `@identgineer/variations/bootstrap.js` and its `@identgineer/variations/bootstrap.sri.json`                                                                                                                                                                                | `dist/bootstrap.js` runs when loaded; the modules are pure      |
| `@identgineer/brand`      | `@identgineer/brand`, `@identgineer/brand/logo`, `@identgineer/brand/presets`, `@identgineer/brand/emit`, `@identgineer/brand/edit`                                                                                                                                                                                                                       | None                                                            |
| `@identgineer/identity`   | `@identgineer/identity`, `@identgineer/identity/testing`                                                                                                                                                                                                                                                                                                  | None                                                            |
| `@identgineer/tracking`   | `@identgineer/tracking`, `@identgineer/tracking/consent-bootstrap`, `@identgineer/tracking/dashboard`, `@identgineer/tracking/wire`, `@identgineer/tracking/testing`                                                                                                                                                                                      | None (a test pins that importing it does nothing)               |
| `@identgineer/components` | `@identgineer/components`, `@identgineer/components/loader`, `@identgineer/components/custom-elements`, `@identgineer/components/docs.json`, `@identgineer/components/button-look.css`                                                                                                                                                                    | Yes: defining the elements is the point (`"sideEffects": true`) |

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
`package.json` therefore points at `dist`, has no `publishConfig`, and has its `workspace:*`
dependencies turned into version ranges (exactly `0.0.0` today). Nothing in the tarball points at
source.

The `sideEffects` flags are for the bundlers of the projects that install a package. The site and
the components build bundle the workspace source through `stencil-workspace-sources.ts`, which
resolves those modules as ones that may have side effects, as they were before the flags existed:
Stencil groups its lazy bundles after the modules a bundler keeps, and a bundler that read
`sideEffects: false` regrouped them and made `/sandbox/` and `/sandbox/brand/` load 12 to 16 kB more
JavaScript, over their budgets. A change to that plugin is a change to the bytes the site loads;
run the site's Lighthouse check before and after.

The one exception is `@identgineer/components`, whose `.` and `./loader` entries already point at
built files in the workspace, because Stencil's output is what the site consumes.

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
  `@identgineer/*` package that is not one of the six.
- **Imports.** Every package that the packed JavaScript or declarations import must be in
  `dependencies` or `peerDependencies`, never only a `devDependency`.
- **Entry points.** A clean project is made with only the unpacked tarballs in its `node_modules`.
  Node's ESM resolution (`import.meta.resolve`) must find each entry (a wildcard entry is expanded
  to the files it matches) at the file the manifest names, and every module entry of the five
  packages that run without a browser is imported. A compiler with `module: nodenext` then imports
  every typed entry, and any error that says a module or file cannot be found fails the gate.

The entry check needs no network. The third-party packages the tarballs declare (today only
`@stencil/core`, a dependency of the components) are linked into the clean project from this
workspace's installation, and nothing else is: a tarball that imports a package it does not declare
fails to resolve it, instead of finding a copy the workspace happens to provide. This does not check
that the declared version range matches the version installed here.

Two things are held weaker than they could be, on purpose:

- The entries of `@identgineer/components` are resolved and given types but not imported under Node:
  they define custom elements and need a browser. The browser suites import them.
- The declarations Stencil generates for the components (`dist/types/components.d.ts`) have errors of
  their own kind when a project does not skip the check of libraries (a type named in a prop but not
  imported, and a `HTMLIdgInputElement` that does not extend cleanly). A project with
  `skipLibCheck`, which is almost every project, never sees them. The gate fails on unresolved
  modules and files, not on these; they are not fixed here.

### Changing an allowlist on purpose

An allowlist is a statement about what users receive, so a change to one is reviewed as that.

1. Build the packages: `pnpm --filter "./packages/*" build`.
2. Run `pnpm tarball-gate --update`. It rewrites each file list from the tarball (sorted) and keeps
   the limits and patterns as they are.
3. Read the diff of `scripts/tarball-gate/allowlists`. Every added line is a file that will ship.
   Change a `limit` line by hand when a package really grew.
4. Run `pnpm tarball-gate` and commit the allowlist with the change that caused it.

The lazy bundles of the components carry a content hash in their names, so listing them would change
with every edit. A `pattern` line holds them instead: `pattern <glob> <min files> <max files> <max
bytes>`, where `*` is any characters inside one folder, `{hash}` is the eight characters of a
rollup chunk hash and `{hex}` the eight hexadecimal characters of a Stencil bundle. The count of
`dist/identgineer/p-{hex}.entry.js` is the number of groups in `stencil-bundles.ts` (13), so it changes
only when that list does.

## What the tarballs hold

Measured on the build in this repository (`pnpm tarball-gate`), the files in a tarball and its
sizes:

| Package      | Files | Packed (bytes) | Unpacked (bytes) |
| ------------ | ----: | -------------: | ---------------: |
| `tokens`     |   156 |         59,258 |          403,282 |
| `variations` |    41 |         28,156 |           98,074 |
| `brand`      |   119 |        171,722 |          573,076 |
| `identity`   |    87 |         72,595 |          248,272 |
| `tracking`   |   107 |         65,807 |          219,094 |
| `components` |   838 |      1,648,188 |        7,199,029 |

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
4. **How `workspace:*` is written in the tarball.** `pnpm pack` turns it into an exact version
   (`0.0.0`). `workspace:^` would give `^0.0.0` ranges. Choose with the versioning scheme.
5. **`private`.** Left `true` on all six, as the release task will remove it.
6. **The CommonJS output of the components.** Stencil always writes `dist/cjs` and the loader's
   `index.cjs.js`; they ship but no `exports` entry reaches them. Add a `require` condition, or
   drop them from `files`, when you decide whether CommonJS is supported.
7. **Fields not set:** `homepage`, `bugs` and `keywords`; `repository` names
   `github.com/hynding/identgineer`.

# examples/angular

A small page built with `@identgineer/angular`: the same page as `examples/react` and `examples/vue`
(a form with input, textarea, checkbox, radio group, select and buttons, an alert, a dialog opened
through a typed query, a toast from `toast` of `@identgineer/angular`, a second form its controls join
through `form=`, and the four variation attributes switched at run time), with `ngModel` on each
control of the contact form and a button that resets them, and a reactive form (`formControlName` on
an input and a switch) that is disabled, enabled and filled from code. Its styles are the tokens CSS of
`@identgineer/tokens`. The page does not import `@identgineer/components`: the directives bring it.

The app is zoneless (`provideZonelessChangeDetection`), its one component is `OnPush` and its state is
signals; the directives' unit tests cover a zone app. It is compiled ahead of time by the Angular CLI
with `strictTemplates`, and type-checked with `ngc` (declaration files checked too).

It is not a workspace member and does not resolve workspace source. It is installed the way a user
installs the packages: `scripts/example/example.ts` packs the packages (`angular`, and what it depends
on: `components`, `brand`, `tokens`, `variations`), copies this folder to a temporary one outside the
repository, and installs them there from the tarballs. No install script runs, there is no lockfile,
the install uses `--config.minimum-release-age=4320`, and `audit` fails on a high advisory in the
example's toolchain. Nothing is published, and the example is never deployed.

```sh
pnpm --filter "./packages/*" build
node scripts/example/example.ts angular install     # ANGULAR_VERSION=22.1.1 for the floor (22.3.3 is the default)
node scripts/example/example.ts angular audit
node scripts/example/example.ts angular typecheck   # ngc, strict templates, declaration files checked
node scripts/example/example.ts angular build       # ng build
pnpm exec playwright test -c scripts/example/playwright.angular.config.ts
```

For the floor, the framework's packages and `@angular/compiler-cli` are pinned to 22.1.1; the
toolchain (`@angular/build` and `@angular/cli`) stays at 22.3.1 for both, the release whose
dependencies pass the audit, and it builds 22.1.1 as well. The floor is 22.1.1, not 22.0.2, because
22.0.2 still carries two moderate advisories, GHSA-hh8m-fm6v-7cvg and GHSA-p297-fm68-3q8c, which the
audit (blocking at high) lets through; 22.1.1 audits clean at every level.

The copy is `$TMPDIR/identgineer-angular-example-<version>` (or `ANGULAR_EXAMPLE_WORK`). The smoke test
serves its `dist` on port 5777 (`ANGULAR_EXAMPLE_PORT` changes it) with the site's own policy,
`contentSecurityPolicy([])` of `apps/site/scripts/security-headers.ts`, unchanged: Angular makes its
Trusted Types policies only when it first needs one, and a page compiled ahead of time that binds no
markup needs none, so `trusted-types 'none'` reports nothing. The policy is pinned as a string in the
tests. The page has one `[innerHTML]` binding, behind the "Show the note" button, to show what an
integrator meets: under `'none'` the browser refuses Angular's `angular` policy and the markup, and the
note is empty; with `trusted-types angular` added it renders what Angular's sanitiser kept. Allowing
that name lets every `[innerHTML]` binding of a string set markup, sanitised; `angular#unsafe-bypass`
(for `bypassSecurityTrust…`) would let through anything given to it, and `angular#unsafe-jit` is made
only by a compiler in the browser, which this build does not hold (a test checks that). The policy
needs no `unsafe-eval`; the test also checks that the built files hold no `eval`, no `new Function`, no
inline script and no handler or script-scheme URL.

The test also checks the build for what it bundles: the elements the page uses are in it, and elements
it never imports (`idg-sparkline`, `idg-event-table`) are not, because each directive is an entry of
its own. There is no development build and no hydration check: server rendering is covered by the
directives' unit tests, and hydration is not claimed. `ng build` prints a warning that
`import("./**/*.entry.js*")` matched no files (`[empty-glob]`, in `@stencil/core/internal/client`): it
is harmless, as the package's README explains, and the test checks that the page never asks for a
`.entry.js` file. CI runs the smoke test for Angular 22.1.1 (the
floor of the range) and 22.3.3 (`angular-example` in `.github/workflows/ci.yml`). `IDG_CHROMIUM_PATH`
points it at another Chromium.

# examples/react

A small page built with `@identgineer/react`: a form (input, textarea, checkbox, radio group, select
and buttons), an alert, a dialog opened through a typed ref, a toast (`toast` of `@identgineer/react`), a second form that its controls join through `form=`, and the four variation
attributes (`data-theme`, `data-design`, `data-layout`, `data-ux`) switched at run time. Its styles
are the tokens CSS of `@identgineer/tokens`.

It is not a workspace member and does not resolve workspace source. It is installed the way a user
installs the packages: `scripts/example/example.ts` packs the packages with `pnpm pack`
(`react`, and what it depends on: `components`, `brand`, `tokens`, `variations`; the page imports only `react`, `tokens` and `variations`), copies this folder
to a temporary one outside the repository, and installs them there from the tarballs, with the
`@identgineer/*` names overridden to the files because no registry holds them. No install script
runs (pnpm 10 skips them, and nothing here allows one). There is no lockfile and the install uses
`--config.minimum-release-age=4320` (three days: nothing newer than that is picked up), and `audit`
fails on a high advisory in the example's toolchain, by design (a user installing it would have it).
Nothing is published, and the example is never deployed.

```sh
pnpm --filter "./packages/*" build
node scripts/example/example.ts react install      # REACT_MAJOR=18 for React 18 (19 is the default)
node scripts/example/example.ts react audit
node scripts/example/example.ts react typecheck     # strict, declaration files checked
node scripts/example/example.ts react build         # vite build, then the development build for the hydration check
pnpm exec playwright test -c scripts/example/playwright.react.config.ts
```

The copy is `$TMPDIR/identgineer-react-example-<major>` (or `REACT_EXAMPLE_WORK`). The smoke test
serves its `dist` on port 5775 (`REACT_EXAMPLE_PORT` changes it) with the site's own policy, the one
`contentSecurityPolicy([])` of `apps/site/scripts/security-headers.ts` gives (pinned literally in
`static-server.test.ts`: `default-src 'none'`, `script-src 'self'`, `style-src 'self'`,
`require-trusted-types-for 'script'`, `trusted-types 'none'` and the rest), and fails on any console
error or violation. It checks that the elements are defined, that a typed event handler fires, that
a boolean `false` and the string `spellcheck="false"` arrive as properties, that each variation
attribute changes a token, that a form can be filled in and sent, that a control outside a form
joins its data through `form=` and a button submits it, that a listener goes with its component,
that server markup hydrates in both majors with no warning, and that the built files hold no `eval`,
no `new Function`, no inline script and no handler or script-scheme URL.

Hydration is checked on a second, development build (`dist/dev`, from the script `build:development`, which only the test tooling calls: `example.ts build` runs it after `build`; `.env.development` makes it React's development build, because React reports a mismatch only in development) served under `/dev/`. Only that
path gets a different policy: the site's, plus `trusted-types server-markup`, the one policy name the
page needs to hand server markup to `innerHTML`. CI runs the smoke test for React 18 and 19
(`react-example` in `.github/workflows/ci.yml`). `IDG_CHROMIUM_PATH` points it at another Chromium
(CI's is Playwright's headless shell).

The page is not linted by the repository's ESLint (its imports resolve only after the install); its
`typecheck` is strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, unused code
refused, `skipLibCheck: false`).

# examples/react

A small page built with `@identgineer/react`: a form (input, textarea, checkbox, radio group, select
and buttons), an alert, a dialog opened through a typed ref, a toast, and the four variation
attributes (`data-theme`, `data-design`, `data-layout`, `data-ux`) switched at run time. Its styles
are the tokens CSS of `@identgineer/tokens`.

It is not a workspace member and does not resolve workspace source. It is installed the way a user
installs the packages: `scripts/react-example/example.ts` packs the packages with `pnpm pack`
(`react`, and what it depends on: `components`, `brand`, `tokens`, `variations`), copies this folder
to a temporary one outside the repository, and installs them there from the tarballs, with the
`@identgineer/*` names overridden to the files because no registry holds them. No install script
runs (pnpm 10 skips them, and nothing here allows one). Nothing is published, and the example is
never deployed.

```sh
pnpm --filter "./packages/*" build
node scripts/react-example/example.ts install      # REACT_MAJOR=18 for React 18 (19 is the default)
node scripts/react-example/example.ts audit
node scripts/react-example/example.ts typecheck     # strict, declaration files checked
node scripts/react-example/example.ts build
pnpm exec playwright test -c scripts/react-example/playwright.config.ts
```

The copy is `$TMPDIR/identgineer-react-example-<major>` (or `REACT_EXAMPLE_WORK`). The smoke test
serves its `dist` on port 5775 with the policy of the site, `default-src 'self'; style-src 'self';
script-src 'self'; require-trusted-types-for 'script'`, and fails on any console error or violation.
It checks that the elements are defined, that a typed event handler fires, that a boolean `false`
and the string `spellcheck="false"` arrive as properties, that each variation attribute changes a
token, that a form can be filled in and sent, that a listener goes with its component, and that the
built files hold no `eval`, no `new Function` and no inline script. CI runs it for React 18 and 19
(`react-example` in `.github/workflows/ci.yml`). `IDG_CHROMIUM_PATH` points it at another Chromium
(CI's is Playwright's headless shell).

The page is not linted by the repository's ESLint (its imports resolve only after the install); its
`typecheck` is strict (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, unused code
refused, `skipLibCheck: false`).

# examples/vue

A small page built with `@identgineer/vue`: the same page as `examples/react` (a form with input,
textarea, checkbox, radio group, select and buttons, an alert, a dialog opened through a typed ref, a
toast from `toast` of `@identgineer/vue`, a second form its controls join through `form=`, and the four
variation attributes switched at run time), with `v-model` on each control kind and a button that
resets them. Its styles are the tokens CSS of `@identgineer/tokens`. The page does not import
`@identgineer/components`: the wrappers bring it.

It is not a workspace member and does not resolve workspace source. It is installed the way a user
installs the packages: `scripts/example/example.ts` packs the packages (`vue`, and what it depends on:
`components`, `brand`, `tokens`, `variations`), copies this folder to a temporary one outside the
repository, and installs them there from the tarballs. No install script runs, there is no lockfile, the
install uses `--config.minimum-release-age=4320`, and `audit` fails on a high advisory in the example's
toolchain. Nothing is published, and the example is never deployed.

```sh
pnpm --filter "./packages/*" build
node scripts/example/example.ts vue install      # VUE_VERSION=3.5.42 for the floor (3.5.47 is the default)
node scripts/example/example.ts vue audit
node scripts/example/example.ts vue typecheck    # vue-tsc, strict templates, declaration files checked
node scripts/example/example.ts vue build        # vite build, then the development build for the hydration check
pnpm exec playwright test -c scripts/example/playwright.vue.config.ts
```

The copy is `$TMPDIR/identgineer-vue-example-<version>` (or `VUE_EXAMPLE_WORK`). The smoke test serves its
`dist` on port 5776 (`VUE_EXAMPLE_PORT` changes it) with the site's own policy,
`contentSecurityPolicy([])` of `apps/site/scripts/security-headers.ts`, with one change: Vue's runtime
creates a Trusted Types policy called `vue` as it loads, which the site's `trusted-types 'none'` reports
as a violation, so the example is served with `trusted-types vue`: the site's policy plus that one
name (React's example is served with the site's policy exactly). The policy is pinned as a string in
the tests. Two things follow for an integrator under the site's policy. First, the name is not
optional: the page loads without it, but Vue sets markup from a string for a run of 20 or more
static elements (the "Show the notes" list of this page), and under `'none'` the browser refuses it
and the list is not rendered; one test shows that, and another that the list renders under
`trusted-types vue`. Second, the `vue` policy passes every string through, so once it is allowed
`v-html` and any other markup Vue sets from a string is no longer held by Trusted Types: sanitise
what you give to `v-html`, or do not use it. The example uses neither.
The app is built with the runtime-only Vue (the templates are compiled
at build time), so the policy needs no `unsafe-eval`; the test also checks that the built files hold no
`eval`, no `new Function`, no inline script and no handler or script-scheme URL.

Hydration is checked on a second, development build (`dist/dev`, script `build:development`, which only
the test tooling calls) served under `/dev/`, because Vue reports a mismatch only in development; its
policy also allows `server-markup`, the name of the policy that hands server markup to `innerHTML`.
CI runs the smoke test for Vue 3.5.42 (the floor of the range) and 3.5.47 (`vue-example` in `.github/workflows/ci.yml`).
`IDG_CHROMIUM_PATH` points it at another Chromium.

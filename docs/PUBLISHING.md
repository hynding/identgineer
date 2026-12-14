# Publishing

The user packages (the ones `scripts/tarball-gate/packages.ts` lists, each with an allowlist in
`scripts/tarball-gate/allowlists`) are published by the **Release** workflow
(`.github/workflows/release.yml`), with npm trusted publishing and provenance. **Nothing has been
published.** The scope and the registry are placeholders and every package is `private`, so today
the workflow runs only as a dry run, and a real publish is refused before npm runs. This page says
how a release works, what is a placeholder, and the steps to go live.

## How a release works

1. **Changesets.** A pull request that changes a package adds a changeset (`pnpm changeset`): which
   packages it releases, and whether as `major`, `minor` or `patch`. To release, run
   `pnpm changeset version` on a branch: it turns the pending changesets into new versions and a
   `CHANGELOG.md` entry for each package, and updates the ranges between them. Review and merge that
   pull request; the version in `main` is what is published.
2. **Dispatch.** Start the Release workflow by hand from `main` (Actions → Release → Run workflow).
   The `dry-run` box is checked by default; a dry run publishes nothing.
3. **Pack** (`.github/workflows/release-pack.yml`, job `pack`, read access only). It installs from
   the lockfile with no restored cache, builds the packages, and runs the tarball gate
   (`pnpm tarball-gate --record`), which packs and checks every package and records the SHA-256 of
   each tarball it checked. Then `scripts/release/run.ts pack` packs every package once into the
   release folder and keeps a tarball only if its bytes are the ones the gate checked, writes a
   CycloneDX SBOM beside each, and writes `SHA256SUMS` over all of them. The folder is uploaded as
   the run's artifact `release` (30 days). The SHA-256 of `SHA256SUMS` is the job's output, so it does
   not travel in the artifact it vouches for.
4. **Dry run** (same workflow, job `dry-run`, read access only). It downloads the artifact, checks
   `SHA256SUMS` against the pack job's output and every file against `SHA256SUMS`, and has npm do a
   dry-run publish of each tarball (`--dry-run --offline`: npm lists the files and contacts no
   registry). It then prints every reason a real publish would be refused now. Every pull request
   runs the pack and this dry run (the `release-dry-run` job of `ci.yml`).
5. **Publish** (`release.yml`, job `publish`), only when `dry-run` is unchecked and the run is on
   `main`. It is the only job with `id-token: write`, it runs in the `release` environment, and it
   installs nothing: it sets up Node 24.24.0 (whose npm, 11.21.3, is newer than the 11.5.1 trusted
   publishing needs; Node 22 ships npm 10), downloads the artifact, checks the checksums as above,
   runs the guard (`scripts/release/guard.ts`), and publishes each tarball, in build order, with
   `--provenance --access public`. No token is read: npm exchanges the job's OIDC token for a
   short-lived publish credential.
6. **GitHub release** (job `github-release`, `contents: write`), after the publish: a release
   tagged `release-<run number>` at the commit the run built, with every tarball, SBOM and
   `SHA256SUMS` attached.

The guard refuses a real publish while any of these holds, and the dry run lists them: a placeholder
remains in `scripts/release/settings.ts`; a tarball's `package.json` is `private`; a package is not
in the configured scope; the run is not on `refs/heads/main`; npm is older than 11.5.1; an npm token
variable (`NODE_AUTH_TOKEN`, `NPM_TOKEN`, or an `npm_config_…` setting ending in `_auth` or
`_authToken`) is set. The publish also stops when a
file differs from the checksums, when the release does not hold exactly one tarball for each shipped
package, or when a tarball's file name is not its package's name and version. `DRY_RUN` is a dry
run unless it is exactly `false`.

### The versioning rule

The components and their wrappers (every shipped package that depends on
`@identgineer/components`: today `react` and `vue`) are released together and always share one
version (`fixed` in `.changeset/config.json`), because a wrapper is generated from the components'
declarations and depends on exactly that version. Every other package has a version of its own.
`tests/release-versioning.test.ts` derives the wrappers from the workspace, so a new wrapper fails
until it is added to the group.

How a dependency between two of the packages is written (open decision 4 of
[`PACKAGES.md`](./PACKAGES.md)): `workspace:*` inside the group, which packs as the exact version;
`workspace:^` across groups (`brand` → `tokens`; `components` → `brand`, `tokens`, `variations`),
which packs as `^<version>`, so a project can share one copy of a lower package. Before 1.0 a caret
range still allows only patch releases of `0.x` (and only the exact version of `0.0.x`).

Changesets versions the packages although they are `private` (`privatePackages.version`), and tags
nothing (`privatePackages.tag: false`); the workspace packages that do not ship (the site) are
ignored. The Release workflow publishes; `changeset publish` is not used.

### Reproducible tarballs

Packing the same tree twice gives the same bytes, which is what lets the release compare the
tarballs it publishes with the ones the gate checked. pnpm 10 rewrites the `workspace:` ranges of
the manifest it packs asynchronously and wrote each dependency field's keys in the order those
rewrites finished, so the packed `package.json` of the components (three workspace dependencies)
changed order, and size by a few bytes, between runs. `.pnpmfile.cjs` (a `beforePacking` hook) puts
every dependency field back in the order of the workspace manifest. `tests/reproducible-tarballs.test.ts`
packs every package four times and compares the bytes.

### The SBOM

`scripts/release/sbom.ts` writes one CycloneDX 1.6 JSON file per package from `pnpm-lock.yaml`, read
by `scripts/release/lockfile.ts`, so no tool or service is added. It lists the package (with the
SHA-512 of its tarball and its licence), everything installing it brings (its dependencies and
optional dependencies, through the workspace packages it depends on, each with the lockfile's
SHA-512), and the dependency graph. Peer and development dependencies are not installed with a
package and are not listed. There is no timestamp and no random serial number, so the same lockfile
gives the same file. The test holds it to the rules of the CycloneDX 1.6 JSON schema for every
property it writes.

### The actions

Every action is pinned by the full commit its version tag names, and `tests/release-workflow.test.ts`
holds each to that commit. To move one, read the tag's commit from the action's repository
(`git ls-remote https://github.com/<owner>/<action> refs/tags/<tag> 'refs/tags/<tag>^{}'`; an
annotated tag's commit is the `^{}` line), read the release notes, and change the workflow and the
test's `PINS` together.

| Action                      | Version | Commit                                     |
| --------------------------- | ------- | ------------------------------------------ |
| `actions/checkout`          | v7.0.1  | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `pnpm/action-setup`         | v6.1.1  | `73e46992e05b19abd31f2f3c20e0e7370d762115` |
| `actions/setup-node`        | v7.1.0  | `949feb2413d6458794dcd2491c4babbbce0c15c1` |
| `actions/upload-artifact`   | v7.0.1  | `043fb46d1a93c77aae656e7c1c64a875d1fc6a0a` |
| `actions/download-artifact` | v8.0.2  | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |

`actions/download-artifact` from v8 fails when a download does not match the digest recorded at
upload; the release checks its own checksums as well.

## Placeholders

| Placeholder                                  | Value                       | Where it lives                                                                                                                                                                                                        |
| -------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The npm `scope`                              | `@identgineer`              | `scripts/release/settings.ts` (`scope`, named in `placeholders`); every package's `name`; `packageName` in `scripts/tarball-gate/packages.ts`; `.changeset/config.json`; every import specifier and guide (see below) |
| The `registry`                               | `https://registry.invalid/` | `scripts/release/settings.ts` (`registry`, named in `placeholders`); `.invalid` is reserved, so nothing can answer there                                                                                              |
| `private: true`                              | on every shipped package    | each `packages/*/package.json`; held by `tests/package-manifests.test.ts` and `tests/workspace-conventions.test.ts`                                                                                                   |
| The `release` environment                    | named, not created          | `environment: release` of the `publish` and `github-release` jobs in `.github/workflows/release.yml`                                                                                                                  |
| The trusted publisher of each package on npm | not configured              | the registry's package settings                                                                                                                                                                                       |

No token, secret, registry account or real scope appears anywhere in the repository, and none is
needed: publishing is by OIDC only.

## Going live

Do these in order. Until the last one, every run stays a dry run or is refused.

### 1. Choose the scope and the registry

Choose the npm scope (an organisation or user you own on the registry) and the registry
(`https://registry.npmjs.org/` for the public npm registry; trusted publishing and provenance are
npm's, so another registry must support both). Confirm the licence holder (open decision 2 of
[`PACKAGES.md`](./PACKAGES.md)).

### 2. Rename

If the scope is not `@identgineer`, replace it everywhere: `git grep -l "@identgineer"` lists about
500 files. It touches every package's `name` and the workspace dependencies between them; every
import specifier in `packages/`, `apps/site`, `examples/`, `cms/tests` and `scripts/`; the wrapper
generator and the generated wrappers (`pnpm --filter "./packages/{react,vue}" generate`);
`packageName` and the scope check of the tarball gate (`scripts/tarball-gate`); the allowlist
headers (`pnpm tarball-gate --update` rewrites them); the ESLint rule that keeps `tokens` from
importing `brand`; `.changeset/config.json`; the tests that name packages; and every guide under
`docs/`. Then run `pnpm install`, `pnpm build`, `pnpm test` and `pnpm tarball-gate`.

In `scripts/release/settings.ts`, set `scope` and `registry` to the chosen values and empty
`placeholders`. Check that each package's `repository` still names this repository exactly
(provenance requires it to match, case and all).

### 3. Remove `private`

Delete `"private": true` from each shipped package's `package.json` (not from the site), and change
the two tests that hold it (`tests/package-manifests.test.ts`, "is still private", and
`tests/workspace-conventions.test.ts`, "is private") to hold the opposite for the shipped packages.
Then version with changesets (`pnpm changeset`, `pnpm changeset version`) and merge to `main`.

### 4. Create the `release` environment

In the repository's Settings → Environments, create `release` before any real run: GitHub creates an
environment that a job names on first use, without protection. Give it required reviewers (the
maintainer), allow only the `main` branch to deploy to it, and add no secrets. Every real publish
then waits for an approval.

### 5. First publish

npm's trusted publishing cannot publish a package's first version (npm/cli issue 8544), and a
trusted publisher can be set only on a package that exists. So each package is published once by
hand, from the tarballs a dry run packed and gated:

1. Run the Release workflow from `main` with `dry-run` checked, and download its `release` artifact.
2. In that folder, `sha256sum -c SHA256SUMS`, and compare the SHA-256 of `SHA256SUMS` with the
   `sums` output of the run's pack job.
3. Signed in to the registry with two-factor authentication, publish each tarball in build order
   (the order of `scripts/tarball-gate/packages.ts`): `npm publish <tarball> --access public`.

These first versions have no provenance. To give every real version provenance, publish a
placeholder pre-release here instead (for example `0.0.0-reserved.0` under a dist-tag that is not
`latest`) and the first real version from the workflow.

### 6. Trusted publishing

For each package, add a trusted publisher on the registry: GitHub Actions, this repository
(`hynding/identgineer`), the workflow file `release.yml`, and the environment `release`. With npm
11.15.0 or newer this is
`npm trust github <package> --file release.yml --repo hynding/identgineer --env release --allow-publish`.
Then, in each package's settings, choose "Require two-factor authentication and disallow tokens":
trusted publishing keeps working, and no token can publish. A trusted publisher that has not
published within two days expires and has to be added again.

### 7. Publish from the workflow

Run the Release workflow from `main` with `dry-run` unchecked, and approve the `release`
environment. The guard runs again; if it refuses, the run says why and nothing is published.

### 8. Check a provenance attestation and an SBOM

- Provenance is generated only when the repository and the package are public. On the registry's
  page of each package version, the provenance names this repository,
  `release.yml` and the commit. In a project that installs the packages, `npm audit signatures`
  checks the registry signatures and the provenance attestations.
- From the GitHub release (or the run's artifact), `sha256sum -c SHA256SUMS` checks every tarball and
  SBOM. An SBOM's `metadata.component.hashes` is the SHA-512 of its tarball
  (`sha512sum <tarball>`), and its components are the lockfile's packages at the commit the run built.
  A CycloneDX tool can validate the file against the 1.6 schema.

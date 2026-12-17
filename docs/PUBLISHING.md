# Publishing

The user packages (the ones `scripts/tarball-gate/packages.ts` lists, each with an allowlist in
`scripts/tarball-gate/allowlists`) are published by the **Release** workflow
(`.github/workflows/release.yml`), with npm trusted publishing and provenance. **Nothing has been
published.** The scope and the registry are placeholders and every package is `private`, so today
the workflow runs only as a dry run, and a real publish is refused before npm runs. This page says
how a release works, what is a placeholder, and the steps to go live.

The site and the backend are deployed the same way, by a workflow that is a dry run by default and
refuses to go live while a placeholder remains: see [Deploying](./DEPLOY.md).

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
   short-lived publish credential. Before publishing anything it asks the registry, with no
   credentials, for each version's integrity (`npm view <name>@<version> dist.integrity`): a version
   that is not there is published; one already there with this tarball's SHA-512 is skipped, and the
   log says so; one there with other contents, or one the registry cannot answer for, refuses the
   whole release before anything is published. A dry run asks the registry nothing.
6. **GitHub release** (job `github-release`, `contents: write`, no environment: it runs only after
   the publish that the environment's reviewers approved in the same run), after the publish: a release
   tagged `release-<run number>` at the commit the run built, with every tarball, SBOM and
   `SHA256SUMS` attached. `gh release create` uses a tag that already exists, whatever commit it
   names, so the script first asks GitHub for the tag (`gh api repos/<owner>/<name>/git/ref/tags/<tag>`):
   if it already exists, or GitHub cannot say, the job fails and nothing is created. Right after
   creating the release it asks again, and fails loudly, naming the release to delete, unless the tag
   points at the commit the run built.

Every npm command of the publish runs in an empty folder of its own (a `package.json` of `{}` and
nothing else, so npm reads no project `.npmrc` from the checkout or above it), which is also its
home, with `--userconfig` naming a file that holds only the configured registry and
`--globalconfig` an empty file. npm is given no environment but `PATH`, that home as `HOME`, and
what npm 11 reads in GitHub Actions to exchange the job's OIDC token and write the provenance
statement (read from npm 11.21.3's own code, `lib/utils/oidc.js`, `libnpmpublish` and
`@sigstore/sign`, since npm's documentation does not list them): `ACTIONS_ID_TOKEN_REQUEST_TOKEN`,
`ACTIONS_ID_TOKEN_REQUEST_URL`, `GITHUB_ACTIONS`, `GITHUB_EVENT_NAME`, `GITHUB_REF`,
`GITHUB_REPOSITORY`, `GITHUB_REPOSITORY_ID`, `GITHUB_REPOSITORY_OWNER_ID`, `GITHUB_RUN_ATTEMPT`,
`GITHUB_RUN_ID`, `GITHUB_SERVER_URL`, `GITHUB_SHA`, `GITHUB_WORKFLOW_REF` and
`RUNNER_ENVIRONMENT`. No `npm_config_…` variable reaches npm; that matters because npm reads them
before any file, and `npm_config_globalconfig` even beats `--globalconfig`. So no `.npmrc` and no
variable chooses where npm publishes or what it publishes with. It also means no proxy or CA
variable (`HTTPS_PROXY`, `NODE_EXTRA_CA_CERTS`, `npm_config_cafile`) reaches npm: the publish job
runs on GitHub-hosted runners only, which reach the registry directly. When a publish fails, the job
prints npm's debug log (written in that home, which is removed afterwards, with npm's secrets
redacted) before it stops.
The guard refuses a real publish while any of these holds, and the dry run lists them: a placeholder
remains in `scripts/release/settings.ts`; a tarball's `package.json` is `private`, has a `publishConfig` (pnpm applies it while packing and leaves none, and one left would
still set npm's registry or dist-tag), or has a pre-release version (the release sets
no dist-tag, so it publishes no pre-release); a package is not in the configured scope; the run is
not on `refs/heads/main`; npm is older than 11.5.1; npm, run as the publish runs it, reports a
`registry` or a `<scope>:registry` other than the configured registry (compared as parsed URLs); a
variable that sets the registry (`npm_config_registry` or `npm_config_<scope>:registry`, in any
case) is set; an npm credential variable is set (`NODE_AUTH_TOKEN`, `NPM_TOKEN`, or an
`npm_config_…` setting ending in `_auth`, `_authToken`, `_password` or `username`, in any case); any
other `npm_config_…` variable is set. npm would never see one, but one being set means the job is not
what the release expects, so the publish stops instead of carrying on quietly.
The publish also stops when a
file differs from the checksums, when the release does not hold exactly one tarball for each shipped
package, or when a tarball's file name is not its package's name and version. `DRY_RUN` is a dry
run unless it is exactly `false`.

### If a publish stops part way

The tarballs are published one at a time, so a publish that fails at the third tarball has published
the first two. Run the Release workflow again from `main` with `dry-run` unchecked, before anything
else merges to `main`: the pack gives the same bytes from the same commit, so the run reports each
version already published with
`<name>@<version> is already on the registry with this tarball's integrity: skipped`, and publishes
the rest. If `main` has moved on and a package's tarball changed without a new version, the run
refuses (`is already on the registry with other contents`) before publishing anything; release a
new version of that package with a changeset instead. If only the `github-release` job failed,
re-run that job: the publish it needs has already succeeded in that run.

### The versioning rule

The components and their wrappers (every shipped package that depends on
`@identgineer/components`: today `react`, `vue` and `angular`) are released together and always share one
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
packs every package four times and compares the bytes. Editing `.pnpmfile.cjs` changes the
lockfile's `pnpmfileChecksum`, so run `pnpm install` and commit `pnpm-lock.yaml` with it, or the
frozen install in CI fails.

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

Every action is pinned by the full commit its version tag names, in `ACTION_PINS`
(`tests/workflow-rules.ts`), and `tests/release-workflow.test.ts` and `tests/deploy-workflow.test.ts`
hold the release's and the deploy's to it. To move one, read the tag's commit from the action's
repository (`git ls-remote https://github.com/<owner>/<action> refs/tags/<tag> 'refs/tags/<tag>^{}'`;
an annotated tag's commit is the `^{}` line), read the release notes, and change the workflows and
`ACTION_PINS` together.

| Action                      | Version | Commit                                     |
| --------------------------- | ------- | ------------------------------------------ |
| `actions/checkout`          | v7.0.1  | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `pnpm/action-setup`         | v6.1.1  | `73e46992e05b19abd31f2f3c20e0e7370d762115` |
| `actions/setup-node`        | v7.1.0  | `949feb2413d6458794dcd2491c4babbbce0c15c1` |
| `actions/upload-artifact`   | v7.0.1  | `043fb46d1a93c77aae656e7c1c64a875d1fc6a0a` |
| `actions/download-artifact` | v8.0.2  | `9000827ccba6bdab643e8b6fd33ac0654aef8333` |

`actions/download-artifact` from v8 fails when a download does not match the digest recorded at
upload; the release checks its own checksums as well.

Every other workflow and the local action are held to the same rule by `tests/workflow-rules.ts`,
whose `ACTION_PINS` lists each action the repository uses with its commit and tag, and refuses one
that no workflow uses. Besides the five above, it holds:

| Action                                                                                           | Version | Commit                                     |
| ------------------------------------------------------------------------------------------------ | ------- | ------------------------------------------ |
| `github/codeql-action/init`, `github/codeql-action/analyze`, `github/codeql-action/upload-sarif` | v4.39.4 | `1bd86f2fdb4b86187fa4059f16f31a3202acc9ea` |
| `ossf/scorecard-action`                                                                          | v2.6.0  | `23f22cd43608bae7a1f1fa2603d7314dee9538a5` |
| `actions/dependency-review-action`                                                               | v5.0.1  | `bbc44d14a204704ccc493733616cd1e93a0321ec` |

To move one, change the workflow and `ACTION_PINS` together, as above. The threat model
(`docs/SECURITY-MODEL.md`) and the repository settings a maintainer must change (`SECURITY.md`)
cover the rest of CI.

## Placeholders

| Placeholder                                  | Value                       | Where it lives                                                                                                                                                                                                        |
| -------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The npm `scope`                              | `@identgineer`              | `scripts/release/settings.ts` (`scope`, named in `placeholders`); every package's `name`; `packageName` in `scripts/tarball-gate/packages.ts`; `.changeset/config.json`; every import specifier and guide (see below) |
| The `registry`                               | `https://registry.invalid/` | `scripts/release/settings.ts` (`registry`, named in `placeholders`); `.invalid` is reserved, so nothing can answer there                                                                                              |
| `private: true`                              | on every shipped package    | each `packages/*/package.json`; held by `tests/package-manifests.test.ts` and `tests/workspace-conventions.test.ts`                                                                                                   |
| The `release` environment                    | named, not created          | `environment: release` of the `publish` job in `.github/workflows/release.yml`                                                                                                                                        |
| The trusted publisher of each package on npm | not configured              | the registry's package settings                                                                                                                                                                                       |

No token, secret, registry account or real scope appears anywhere in the repository, and none is
needed: publishing is by OIDC only.

## Going live

Do these in order. Until step 9, every run stays a dry run or is refused.

The order matters because of three rules of npm's. npm's trusted publishing cannot publish a
package's first version (npm/cli issue 8544), and a trusted publisher can be added only to a package
that exists, so each package is first published by hand. npm never publishes a version that is
already on the registry, so the workflow's first publish has to be a new version of every package.
And, in npm's words, "A newly created trusted publisher configuration must complete its first successful publish within 2 days."
So the version change is prepared before the trusted publishers are added, and merged and
published right after.

### 1. Choose the scope and the registry

Choose the npm scope (an organisation or user you own on the registry) and the registry
(`https://registry.npmjs.org/` for the public npm registry; trusted publishing and provenance are
npm's, so another registry must support both). Confirm the licence holder (open decision 2 of
[`PACKAGES.md`](./PACKAGES.md)).

### 2. Rename

If the scope is not `@identgineer`, replace it everywhere: `git grep -l "@identgineer"` lists about
500 files. It touches every package's `name` and the workspace dependencies between them; every
import specifier in `packages/`, `apps/site`, `examples/`, `cms/tests` and `scripts/`; the wrapper
generator and the generated wrappers (`pnpm --filter "./packages/{react,vue,angular}" generate`);
`packageName` and the scope check of the tarball gate (`scripts/tarball-gate`); the allowlist
headers (`pnpm tarball-gate --update` rewrites them); the ESLint rule that keeps `tokens` from
importing `brand`; `.changeset/config.json`; the tests that name packages; and every guide under
`docs/`. Then run `pnpm install`, `pnpm build`, `pnpm test` and `pnpm tarball-gate`.

In `scripts/release/settings.ts`, set `scope` and `registry` to the chosen values and empty
`placeholders`. Check that each package's `repository` still names this repository exactly
(provenance requires it to match, case and all). Merge this to `main` through a pull request.

### 3. Remove `private`

Delete `"private": true` from each shipped package's `package.json` (not from the site), and change
the two tests that hold it (`tests/package-manifests.test.ts`, "is still private", and
`tests/workspace-conventions.test.ts`, "is private") to hold the opposite for the shipped packages.
Merge this to `main` through a pull request. The versions on `main` are now the ones the hand
publish of step 6 publishes. Nothing can publish them yet: the trusted publishers do not exist, and
there is no token anywhere.

### 4. Protect `main` and the release tags

The `release` environment of step 5 lets only `main` deploy to it, which is only as strong as
`main`: anyone who can push to `main` can change what the publish job runs. On 2026-12-14, when this
guide was written, `main` had no branch protection and the repository had no rulesets (checked through
GitHub's API); this step adds them. In Settings → Rules → Rulesets, add:

- a **branch ruleset** for the default branch, active, with no bypass: require a pull request before
  merging (with at least one approval if more than one person maintains the repository), require the
  status checks of `ci.yml` to pass (`release-dry-run` among them), block force pushes, and restrict
  deletions;
- a **tag ruleset** for `release-*` (the tags the `github-release` job creates), active: restrict
  updates, restrict deletions and block force pushes, so a release's tag cannot be moved or removed
  once made. Restricting creations as well would stop the job's own token from creating the tag
  unless the ruleset lets it bypass; that has not been checked here, so leave creations open. The
  `github-release` job refuses a tag that already exists and checks the tag it made (see "How a
  release works"); step 10 takes a second look.

### 5. Create the `release` environment

In Settings → Environments, create `release` before any real run: GitHub creates an environment that
a job names on first use, without protection. Give it required reviewers (the maintainer), allow
only the `main` branch to deploy to it, and add no secrets. Only the `publish` job runs in it, so a
real release asks for one approval; the `github-release` job runs only after that approved publish,
in the same run, and has no environment of its own.

### 6. First publish, by hand

Publish each package once, from the tarballs a dry run packed and gated:

1. Run the Release workflow from `main` with `dry-run` checked, and download its `release` artifact.
   Its dry run should print no refusal; if it prints one, fix what it names first.
2. In that folder, `sha256sum -c SHA256SUMS`, and compare the SHA-256 of `SHA256SUMS`
   (`sha256sum SHA256SUMS`) with the `sums` output of the run's pack job.
3. Signed in to the registry with two-factor authentication, from an empty folder with no `.npmrc`,
   publish each tarball in build order (the order of `scripts/tarball-gate/packages.ts`):
   `npm publish <path to the tarball> --access public --registry <the registry>`.

These first versions have no provenance; every later version does. Publish no pre-release this way
or any other: the release sets no dist-tag, npm 11 refuses to publish a pre-release version without
`--tag`, and the guard refuses a pre-release version so that a release fails safe rather than
publishing one.

### 7. Prepare the next version

On a branch, add a changeset that releases every shipped package as a patch, for example
a new file `first-workflow-release.md` in `.changeset/` (with the chosen scope):

```md
---
"@identgineer/tokens": patch
"@identgineer/variations": patch
"@identgineer/brand": patch
"@identgineer/identity": patch
"@identgineer/tracking": patch
"@identgineer/components": patch
"@identgineer/react": patch
"@identgineer/vue": patch
"@identgineer/angular": patch
---

The first release from the Release workflow, with provenance.
```

Run `pnpm changeset version`, check that every shipped package's version went up by one patch
(`git diff -- packages/*/package.json`), commit, and open the pull request. Let CI pass. Do not merge
it yet.

### 8. Trusted publishing

Do this and step 9 on the same day. For each package, add a trusted publisher on the registry:
GitHub Actions, this repository (`hynding/identgineer`), the workflow file `release.yml`, and the
environment `release`. With npm 11.15.0 or newer this is
`npm trust github <package> --file release.yml --repo hynding/identgineer --env release --allow-publish`.
Then, in each package's settings, choose "Require two-factor authentication and disallow tokens":
trusted publishing keeps working, and no token can publish.

Once the workflow has published (step 9), sign out on the computer that did the hand publish of step
6 with `npm logout` (with `--registry <the registry>` when it is not npm's), and revoke the token that
sign-in made in the registry's access tokens page, so no credential from the hand publish is left.

### 9. Publish from the workflow

Within the two days, merge the version pull request of step 7, then run the Release workflow from
`main` with `dry-run` unchecked, and approve the `release` environment. The guard runs again; if it
refuses, the run says why and nothing is published. If the two days pass first, remove each trusted
publisher that has not published and add it again (step 8), then run the workflow.

### 10. Check a provenance attestation and an SBOM

- Provenance is generated only when the repository and the package are public. On the registry's
  page of each package version, the provenance names this repository,
  `release.yml` and the commit. In a project that installs the packages, `npm audit signatures`
  checks the registry signatures and the provenance attestations.
- From the GitHub release (or the run's artifact), `sha256sum -c SHA256SUMS` checks every tarball and
  SBOM. An SBOM's `metadata.component.hashes` is the SHA-512 of its tarball
  (`sha512sum <tarball>`), and its components are the lockfile's packages at the commit the run built.
  A CycloneDX tool can validate the file against the 1.6 schema.
- As a second look after the job's own check, confirm that the `release-<run number>` tag points at
  the commit the run built (step 4).

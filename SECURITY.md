# Security Policy

## Reporting a vulnerability

Please report vulnerabilities privately through
[GitHub security advisories](https://github.com/hynding/identgineer/security/advisories/new).
Do not open a public issue or pull request for a suspected vulnerability.

That form works only once private vulnerability reporting is enabled for the repository; on
2026-12-14 it was not (step 1 below). Until it is, open an issue that says only that you have a
report and asks for a private channel, with no details of the vulnerability.

Include the affected package, the version or commit, steps to reproduce, and the impact you
expect. You can expect an acknowledgement within a few days; fixes are coordinated with you
before any disclosure.

## Supported versions

The project is pre-release. Only the latest commit on `main` is supported.

## Scope

In scope: the code in this repository, including the identity and tracking domains, the brand
editor, the web components, the website and sandbox, the CMS configuration, and the CI, release
and deployment setup.

Out of scope: vulnerabilities in third-party dependencies with no demonstrable impact on this
project (report those upstream), and issues that require an already compromised host or
browser.

## Threat model

[docs/SECURITY-MODEL.md](docs/SECURITY-MODEL.md) lists, for identity, tracking ingestion, the
sandbox, the brand editor, the packages, CI and release, and deployment, the assets, actors, trust
boundaries and data flows, and for each threat the control, the test that holds it and what is
still open.

## Checks in the repository

- Every workflow and local action is parsed as YAML and held to one set of rules (least
  permissions, actions pinned by commit, no stored token, no untrusted expression in a script, no
  secret or run token outside a reviewed job, GitHub-hosted runners, no container image, a timeout
  on every job) by `tests/workflow-rules.test.ts`.
- The install policy (one lockfile, frozen installs, exact versions, no install script but
  reviewed ones, a minimum release age, registry-only resolutions) is held by
  `tests/install-policy.test.ts`.
- The secret scan (`node scripts/secret-scan/run.ts`) checks every tracked file, and in CI every
  line a pull request's commits add. A deliberate look-alike is allowed only by an entry in
  `scripts/secret-scan/allowlist.json` naming the file, the rule, the line's hash and why.
- Dependency review runs on every pull request, OpenSSF Scorecard on `main` and weekly, CodeQL on
  pull requests and `main`, and Dependabot opens a pull request for a vulnerable dependency only: routine version updates are
  made by hand, in one batch, so that each does not run the whole of CI.

After pulling the install policy into an existing checkout, remove `node_modules` (the root's and
each package's) and run `pnpm install --frozen-lockfile` once: a `node_modules` installed before
it records skipped builds in a way the stricter policy refuses.

## Repository settings for a maintainer

The repository's checks cannot change its own settings. These are steps for a maintainer, in the
repository's settings; each states what was observed through GitHub's API on 2026-12-14.

1. **Private vulnerability reporting**: was off, so the reporting form above does not accept reports
   yet.
2. **Secret scanning and push protection**: both were on. Also turn on scanning for non-provider
   patterns and validity checks, which were off.
3. **Rulesets** for `main` and the release tags: there were none, and `main` had no branch
   protection. Add them as step 4 of "Going live" in `docs/PUBLISHING.md` describes: a pull request
   and the CI checks before merging, no force push, no deletion; and for `release-*` tags, no
   update, deletion or force push. In the branch ruleset, also require review from code owners:
   `.github/CODEOWNERS` gives the workflows, the secret scan and its allowlist, the workflow rules
   and the release to the maintainer, and without that requirement a pull request that changes
   them only asks for the review. Requiring pull requests also closes the gap the commit scan
   leaves for pushes made directly to `main`.
4. **Dependency graph, Dependabot alerts and Dependabot security updates**: the dependency graph was
   off. On 2026-12-14 GitHub's API answered 404 for the repository's SBOM and the dependency review
   job failed with 403 (Forbidden) for that reason. Dependency review
   (`.github/workflows/dependency-review.yml`) fails on every pull request until the dependency
   graph is on. Dependabot security updates were off as well; turn on all three.
5. **Scorecard**: its results go to code scanning, as CodeQL's do, through a job with the
   `security-events` permission. It sets `publish_results: false`, so nothing goes to the Scorecard
   API: publishing would need an OIDC token in that workflow, which only the release job has today.

import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const WORKFLOW = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");

function commands(job: string): string[] {
  const body = WORKFLOW.split(new RegExp(`^ {2}${job}:`, "m"))[1]?.split(/^ {2}\S/m)[0] ?? "";
  return [...body.matchAll(/^\s+- run: (.+)$/gm)].map((match) => match[1] ?? "");
}

// Some checks read build output (dist is git-ignored), so in CI they can only see it if the build
// came first; otherwise they skip and the guarantee they give is empty.
describe("the verify job", () => {
  const steps = commands("verify");

  it("builds before it runs the tests", () => {
    expect(steps).toContain("pnpm build");
    expect(steps.indexOf("pnpm build")).toBeLessThan(steps.indexOf("pnpm test"));
  });

  // pnpm test runs the root config's projects on a runner with no Apache: a project that took in
  // the Apache tests would fail there. They run in the site-apache job from their own configs.
  it("runs no Apache test, since it installs no Apache", () => {
    const config = readFileSync(new URL("../vitest.config.ts", import.meta.url), "utf8");
    const includes = [...config.matchAll(/include: \[([^\]]*)\]/g)].map((match) => match[1] ?? "");
    expect(includes.filter((patterns) => patterns.includes("apache.test"))).toEqual([]);
  });
});

// The gate packs what is built, so with no build it would find every dist missing, or, worse, stale.
describe("the tarballs job", () => {
  const steps = commands("tarballs");

  it("builds the packages before it runs the gate", () => {
    expect(steps).toContain('pnpm --filter "./packages/*" build');
    expect(steps).toContain("pnpm tarball-gate");
    expect(steps.indexOf('pnpm --filter "./packages/*" build')).toBeLessThan(
      steps.indexOf("pnpm tarball-gate"),
    );
  });

  it("runs on its own, so the other jobs are not slowed by it and it fails alone", () => {
    expect(WORKFLOW).toMatch(/^ {2}tarballs:\n(?: {4}.*\n| *\n)* {4}runs-on: ubuntu-latest/m);
    expect(commands("verify")).not.toContain("pnpm tarball-gate");
  });
});

function jobBlock(job: string): string {
  return WORKFLOW.split(new RegExp(`^ {2}${job}:`, "m"))[1]?.split(/^ {2}\S/m)[0] ?? "";
}

// The example is what a user would build from the packed tarballs: the packages are built and packed
// first, installed into a copy outside the workspace, and only then built and driven in a browser.
describe.each([
  {
    name: "react",
    label: "React",
    variable: "REACT_MAJOR",
    matrix: "react",
    variants: ["18", "19"],
  },
  {
    name: "vue",
    label: "Vue",
    variable: "VUE_VERSION",
    matrix: "vue",
    variants: ["3.5.42", "3.5.47"],
  },
  {
    name: "angular",
    label: "Angular",
    variable: "ANGULAR_VERSION",
    matrix: "angular",
    variants: ["22.1.1", "22.3.3"],
  },
])("the $name-example job", ({ name, variable, matrix, variants }) => {
  const steps = commands(`${name}-example`);
  const block = jobBlock(`${name}-example`);
  const at = (command: string): number => steps.indexOf(command);
  const EXAMPLE = `node scripts/example/example.ts ${name}`;
  const SMOKE = `pnpm exec playwright test -c scripts/example/playwright.${name}.config.ts`;

  it("exists, and builds the packages before it packs and installs them", () => {
    expect(block).not.toBe("");
    expect(at('pnpm --filter "./packages/*" build')).toBeGreaterThanOrEqual(0);
    expect(at('pnpm --filter "./packages/*" build')).toBeLessThan(at(`${EXAMPLE} install`));
  });

  it("installs, audits, type-checks and builds the example, then runs the smoke test, in that order", () => {
    const order = [
      `${EXAMPLE} install`,
      `${EXAMPLE} audit`,
      `${EXAMPLE} typecheck`,
      `${EXAMPLE} build`,
      SMOKE,
    ].map(at);
    expect(order.every((index) => index >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it("installs the browser it drives, with the system packages it needs", () => {
    const step = "      - uses: ./.github/actions/install-browser\n";
    const install = block.indexOf(step);
    expect(install).toBeGreaterThanOrEqual(0);
    expect(block.slice(install + step.length)).toMatch(/^ {6}- /);
    expect(install).toBeLessThan(block.indexOf(SMOKE));
  });

  it("runs against each version of the framework it claims, each of its own", () => {
    expect(block).toContain(
      `matrix:\n        ${matrix}: ${JSON.stringify(variants).replaceAll(",", ", ")}`,
    );
    expect(block).toContain(`${variable}: \${{ matrix.${matrix} }}`);
  });

  it("is held to what the other jobs are: actions pinned by full commit, no stored credentials, no secrets", () => {
    const uses = [...block.matchAll(/^\s+- uses: (\S+)/gm)].map((match) => match[1] ?? "");
    expect(uses.length).toBeGreaterThan(0);
    // The local action is in this repository, and its own steps are held to the same rule below.
    for (const action of uses.filter((name) => !name.startsWith("./"))) {
      expect(action).toMatch(/@[0-9a-f]{40}$/);
    }
    const checkouts = block.match(
      /uses: actions\/checkout@\S+ # \S+\n\s+with:\n\s+persist-credentials: false/g,
    );
    expect(checkouts).toHaveLength(1);
    expect(block).not.toMatch(/secrets\./);
    expect(block).not.toMatch(/permissions:/);
  });
});

// The built site as shared hosting serves it: a real Apache over the build, with the .htaccess the
// build writes, answering as the local server does, and every page graded A+.
describe("the site-apache job", () => {
  const steps = commands("site-apache");
  const block = jobBlock("site-apache");
  const at = (command: string): number => steps.indexOf(command);
  const BUILD = 'pnpm --filter "@identgineer/site..." build';
  const TEST = "pnpm --filter @identgineer/site test:apache";
  const GRADE = "pnpm --filter @identgineer/site grade:headers";
  const INSTALL = "      - uses: ./.github/actions/install-apache\n";

  it("exists, builds the site, then compares Apache with the local server and grades every page", () => {
    expect(block).not.toBe("");
    expect([at(BUILD), at(TEST), at(GRADE)].every((index) => index >= 0)).toBe(true);
    expect(at(BUILD)).toBeLessThan(at(TEST));
    expect(at(TEST)).toBeLessThan(at(GRADE));
  });

  it("installs Apache through the local action, after the checkout that provides it and before the tests", () => {
    const install = block.indexOf(INSTALL);
    expect(install).toBeGreaterThanOrEqual(0);
    expect(block.indexOf("uses: actions/checkout@")).toBeLessThan(install);
    expect(install).toBeLessThan(block.indexOf(TEST));
  });

  // The CMS's .htaccess files under the same Apache (cms/tests/htaccess.apache.test.ts).
  it("runs the CMS's Apache tests once Apache is installed", () => {
    const cms = "pnpm vitest run --config cms/vitest.apache.config.ts";
    expect(at(cms)).toBeGreaterThanOrEqual(0);
    expect(block.indexOf(INSTALL)).toBeLessThan(block.indexOf(cms));
  });

  it("is held to what the other jobs are: actions pinned by full commit, no stored credentials, no secrets", () => {
    const uses = [...block.matchAll(/^\s+- uses: (\S+)/gm)].map((match) => match[1] ?? "");
    for (const action of uses.filter((name) => !name.startsWith("./"))) {
      expect(action).toMatch(/@[0-9a-f]{40}$/);
    }
    expect(
      block.match(/uses: actions\/checkout@\S+ # \S+\n\s+with:\n\s+persist-credentials: false/g),
    ).toHaveLength(1);
    expect(block).not.toMatch(/secrets\./);
    expect(block).not.toMatch(/permissions:/);
  });
});

// The SDK and the CMS's hardening against a running strapi-php backend (pnpm contract:live): camis,
// public and not on npm, generates the backend onto a Laravel app Composer scaffolds, the app's
// PHPUnit tests run, then the live tests. camis is pinned to a commit, so a change there cannot turn
// this job red by itself. The contract-strapi job does the same for the generated Strapi project
// (pnpm contract:strapi).
describe.each([
  {
    job: "contract-live",
    live: "pnpm contract:live",
    // The runner's PHP is whatever its image has.
    versions: "php --version && composer show --direct --working-dir=cms/generated/live/strapi-php",
  },
  {
    job: "contract-strapi",
    live: "pnpm contract:strapi",
    versions: "npm ls --depth=0 --prefix cms/generated/live-strapi/strapi",
  },
])("the $job job", ({ job, live, versions }) => {
  const steps = commands(job);
  const block = jobBlock(job);
  const at = (command: string): number => steps.indexOf(command);
  const CAMIS_CHECKOUT =
    /uses: actions\/checkout@[0-9a-f]{40} # \S+\n\s+with:\n\s+repository: hynding\/camis\n\s+ref: [0-9a-f]{40}\n\s+path: (\S+)\n\s+persist-credentials: false\n/;

  it("exists, installs this workspace and camis, then runs the live contract with camis there", () => {
    expect(block).not.toBe("");
    const path = CAMIS_CHECKOUT.exec(block)?.[1];
    expect(path).toBeDefined();
    const install = "pnpm install --frozen-lockfile";
    const camis = `pnpm --dir ${String(path)} install --frozen-lockfile`;
    expect([at(install), at(camis), at(live)].every((index) => index >= 0)).toBe(true);
    expect(at(install)).toBeLessThan(at(live));
    expect(at(camis)).toBeLessThan(at(live));
    expect(block).toContain(`CAMIS_DIR: \${{ github.workspace }}/${String(path)}\n`);
  });

  it("has a time limit", () => {
    expect(block).toMatch(/^ {4}timeout-minutes: \d+\n/m);
  });

  // Composer and npm resolve Laravel, Filament and Strapi's own packages as the run installs them,
  // with no lock file kept: the log says what the run tested, pass or fail.
  it("logs the versions it ran, after the live contract and whatever its result", () => {
    expect(at(versions)).toBeGreaterThan(at(live));
    expect(block).toContain(`- run: ${versions}\n        if: always()\n`);
  });

  it("is held to what the other jobs are: actions pinned by full commit, no stored credentials, no secrets", () => {
    const uses = [...block.matchAll(/^\s+- uses: (\S+)/gm)].map((match) => match[1] ?? "");
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
    // This repository's checkout and camis', neither keeping a credential.
    expect(block.match(/uses: actions\/checkout@/g)).toHaveLength(2);
    expect(block.match(/\n\s+persist-credentials: false\n/g)).toHaveLength(2);
    expect(block).not.toMatch(/secrets\./);
    expect(block).not.toMatch(/permissions:/);
  });
});

it("checks both of the back ends one camis commit generates", () => {
  const pinned = ["contract-live", "contract-strapi"].map(
    (job) => /repository: hynding\/camis\n\s+ref: ([0-9a-f]{40})\n/.exec(jobBlock(job))?.[1],
  );
  expect(pinned[0]).toBeDefined();
  expect(pinned[1]).toBe(pinned[0]);
});

describe("the Apache install", () => {
  const read = (name: string): string => {
    const path = new URL(`../.github/actions/${name}/action.yml`, import.meta.url);
    return existsSync(path) ? readFileSync(path, "utf8") : "";
  };
  const APACHE = read("install-apache");
  const BROWSER = read("install-browser");
  const stepsOf = (action: string): string[] => action.split(/^ {4}- /m).slice(1);
  const REMOVE = "name: Remove the Microsoft package source\n";

  it("is a local composite action", () => {
    expect(APACHE).toMatch(/^runs:\n {2}using: composite$/m);
  });

  it("removes the Microsoft package source first, with the very step the browser install runs", () => {
    const [first] = stepsOf(APACHE);
    expect(first?.startsWith(REMOVE)).toBe(true);
    expect(first).toBe(stepsOf(BROWSER).find((step) => step.startsWith(REMOVE)));
  });

  it("installs Ubuntu's Apache alone, strictly: nothing hides a failure", () => {
    const install = stepsOf(APACHE).find((step) => step.includes("apt-get install")) ?? "";
    expect(install).toContain("sudo apt-get update");
    expect(install).toContain("sudo apt-get install --yes --no-install-recommends apache2-bin");
    expect(install).not.toMatch(/\|\| true|continue-on-error|--allow-unauthenticated|--force/);
    expect(APACHE).not.toMatch(/continue-on-error|secrets\./);
    expect(APACHE).not.toMatch(/^\s+(?:- )?uses:/m);
  });
});

describe("the workflow as a whole", () => {
  it("has only read permission for the whole workflow, and publishes nothing anywhere", () => {
    expect(WORKFLOW).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(WORKFLOW).not.toMatch(/\b(npm|pnpm|yarn) publish\b/);
    expect(WORKFLOW).not.toMatch(/contents: write|id-token|packages: write/);
  });
});

// The runner image carries package sources the browser install does not need, and when one of them
// answers 403 the `apt-get update` inside `playwright install --with-deps` fails before any test runs.
// One local action disables them first, so no job can install a browser the other way.
describe("the browser install", () => {
  const ACTION_PATH = new URL("../.github/actions/install-browser/action.yml", import.meta.url);
  const ACTION = existsSync(ACTION_PATH) ? readFileSync(ACTION_PATH, "utf8") : "";
  const USES_ACTION = "uses: ./.github/actions/install-browser";

  function jobNames(): string[] {
    return [...WORKFLOW.matchAll(/^ {2}([a-z][a-z-]*):\s*$/gm)]
      .map((match) => match[1] ?? "")
      .filter((name) => jobBlock(name).includes("runs-on:"));
  }

  function actionSteps(): string[] {
    return ACTION.split(/^ {4}- /m).slice(1);
  }

  it("is a local composite action", () => {
    expect(ACTION).toMatch(/^runs:\n {2}using: composite$/m);
  });

  it("is the only way the workflow installs a browser: no job calls playwright install itself", () => {
    expect(WORKFLOW).not.toMatch(/playwright install(?!-deps)/);
  });

  it("is used by every job that runs a browser, after the checkout that provides the action", () => {
    const browserJobs = jobNames().filter((name) =>
      /^\s+(?:- )?run: .*(?:playwright test|test:browser(?!:parts)|lighthouse)/m.test(
        jobBlock(name),
      ),
    );
    expect(browserJobs).toEqual(
      expect.arrayContaining([
        "react-example",
        "vue-example",
        "angular-example",
        "browser",
        "site-browser",
        "lighthouse",
      ]),
    );
    for (const name of browserJobs) {
      const block = jobBlock(name);
      expect(block, name).toContain(USES_ACTION);
      expect(block.indexOf("uses: actions/checkout@"), name).toBeGreaterThanOrEqual(0);
      expect(block.indexOf("uses: actions/checkout@"), name).toBeLessThan(
        block.indexOf(USES_ACTION),
      );
    }
  });

  it("installs system packages only after the unneeded sources are gone, in every job", () => {
    for (const name of jobNames()) {
      const block = jobBlock(name);
      const fallback = block.indexOf("playwright install-deps");
      if (fallback >= 0) expect(block.indexOf(USES_ACTION), name).toBeLessThan(fallback);
    }
  });

  it("removes the Microsoft package source, whatever its file is called, before it installs", () => {
    const steps = actionSteps();
    const removal = steps.findIndex((step) =>
      step.includes("name: Remove the Microsoft package source"),
    );
    const install = steps.findIndex((step) => step.includes("playwright"));
    expect(removal).toBeGreaterThanOrEqual(0);
    expect(install).toBeGreaterThanOrEqual(0);
    expect(removal).toBeLessThan(install);
    const script = steps[removal] ?? "";
    expect(script).toContain("/etc/apt/sources.list.d");
    expect(script).toMatch(/\*\.list/);
    expect(script).toMatch(/\*\.sources/);
    expect(script).toMatch(/sudo rm -f -- /);
  });

  it("keeps the install itself strict: nothing hides a failure, and the system packages stay on", () => {
    const install = actionSteps().find((step) => step.includes("playwright")) ?? "";
    expect(install).not.toMatch(/\|\| true|continue-on-error|retry|sudo/);
    expect(ACTION).not.toMatch(/continue-on-error/);
    expect(ACTION).toMatch(/with-deps:\n(?:\s+(?:description|required):.*\n)+\s+default: "true"/);
    expect(install).toContain("--with-deps");
  });

  it("uses no third-party action that is not pinned by full commit", () => {
    const uses = [...ACTION.matchAll(/^\s+(?:- )?uses: (\S+)/gm)].map((match) => match[1] ?? "");
    for (const action of uses) expect(action).toMatch(/@[0-9a-f]{40}$/);
    expect(ACTION).not.toMatch(/secrets\./);
  });
});

// What the action does is run, not read: its two scripts are taken out of action.yml and run under the
// shell GitHub gives a step (bash -eo pipefail) with stubs for pnpm and sudo, and with the inputs each
// job gives, read from the workflow.
describe("the browser install action, run", () => {
  const ACTION = readFileSync(
    new URL("../.github/actions/install-browser/action.yml", import.meta.url),
    "utf8",
  );
  const TIMEOUT = 20_000;
  const HOSTILE = "$(touch pwned) \"quoted\" 'single' `touch pwned`";
  const APT_DIRECTORY = "/etc/apt/sources.list.d";
  const HOST_LINE = "deb https://packages.microsoft.com/ubuntu/26.04/prod resolute main\n";
  const scratch: string[] = [];

  function scriptOf(stepName: string): string {
    const step = ACTION.split(/^ {4}- /m).find((part) => part.startsWith(`name: ${stepName}\n`));
    const body = /^ {6}run: \|\n((?: {8}.*\n|\n)+)/m.exec(step ?? "")?.[1];
    if (body === undefined) throw new Error(`no run script in the action step "${stepName}"`);
    return body.replace(/^ {8}/gm, "");
  }

  function temporary(): string {
    const directory = mkdtempSync(join(tmpdir(), "install-browser-"));
    scratch.push(directory);
    return directory;
  }

  afterAll(() => {
    for (const directory of scratch) rmSync(directory, { recursive: true, force: true });
  });

  function inputsOf(job: string): { package: string; withDeps: string } {
    const block = jobBlock(job);
    const at = block.indexOf("      - uses: ./.github/actions/install-browser\n");
    const withBlock = /^ {8}with:\n((?: {10}.*\n)+)/m.exec(block.slice(at + 1))?.[1] ?? "";
    const value = (name: string, fallback: string): string => {
      const found = new RegExp(`^ {10}${name}: "?([^"\\n]*)"?$`, "m").exec(withBlock)?.[1];
      return found ?? fallback;
    };
    const declared = (name: string): string =>
      new RegExp(`^ {2}${name}:\\n(?: {4}.*\\n)*? {4}default: "([^"]*)"`, "m").exec(ACTION)?.[1] ??
      "";
    return {
      package: value("package", declared("package")),
      withDeps: value("with-deps", declared("with-deps")),
    };
  }

  function install(packageName: string, withDeps: string) {
    const directory = temporary();
    const bin = join(directory, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "pnpm"), '#!/bin/bash\nprintf \'%s\\0\' "$@" > "$RECORD"\n', {
      mode: 0o755,
    });
    const run = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", scriptOf("Install Chromium")],
      {
        cwd: directory,
        encoding: "utf8",
        env: {
          PATH: `${bin}:/usr/bin:/bin`,
          RECORD: join(directory, "argv"),
          PACKAGE: packageName,
          WITH_DEPS: withDeps,
        },
      },
    );
    const argv = existsSync(join(directory, "argv"))
      ? readFileSync(join(directory, "argv"), "utf8").split("\0").slice(0, -1)
      : null;
    return { run, argv, directory };
  }

  it("takes its inputs from the environment: no expression is interpolated into a script", () => {
    expect(scriptOf("Install Chromium")).not.toContain("${{");
    expect(scriptOf("Remove the Microsoft package source")).not.toContain("${{");
  });

  it.each([
    ["react-example", ["exec", "playwright", "install", "--with-deps", "chromium"]],
    ["vue-example", ["exec", "playwright", "install", "--with-deps", "chromium"]],
    ["angular-example", ["exec", "playwright", "install", "--with-deps", "chromium"]],
    [
      "browser",
      [
        "--filter",
        "@identgineer/components",
        "exec",
        "playwright",
        "install",
        "--with-deps",
        "chromium",
      ],
    ],
    [
      "site-browser",
      ["--filter", "@identgineer/site", "exec", "playwright", "install", "--with-deps", "chromium"],
    ],
    ["lighthouse", ["--filter", "@identgineer/site", "exec", "playwright", "install", "chromium"]],
  ])(
    "runs, for the %s job's inputs, exactly the install the job ran before",
    (job, expected) => {
      const inputs = inputsOf(job);
      const { run, argv } = install(inputs.package, inputs.withDeps);
      expect(run.status, run.stderr).toBe(0);
      expect(argv).toEqual(expected);
    },
    TIMEOUT,
  );

  it(
    "passes a hostile package value as one literal argument and runs nothing from it",
    () => {
      const { run, argv, directory } = install(HOSTILE, "true");
      expect(run.status, run.stderr).toBe(0);
      expect(argv).toEqual([
        "--filter",
        HOSTILE,
        "exec",
        "playwright",
        "install",
        "--with-deps",
        "chromium",
      ]);
      expect(existsSync(join(directory, "pwned"))).toBe(false);
    },
    TIMEOUT,
  );

  it.each(["", "yes", "True", "true; touch pwned", "$(touch pwned)"])(
    "refuses with-deps %j, with a message, before it runs anything",
    (value) => {
      const { run, argv, directory } = install("@identgineer/site", value);
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain("with-deps must be true or false");
      expect(argv).toBeNull();
      expect(existsSync(join(directory, "pwned"))).toBe(false);
    },
    TIMEOUT,
  );

  function removal(setup: (directory: string) => void, removeFails = false) {
    const directory = temporary();
    const sources = join(directory, "sources.list.d");
    const bin = join(directory, "bin");
    mkdirSync(bin);
    // With removeFails, sudo's rm does nothing and reports success: a source that survives removal.
    const exec = removeFails ? '[ "$1" = rm ] && exit 0\nexec "$@"' : 'exec "$@"';
    writeFileSync(join(bin, "sudo"), `#!/bin/bash\nprintf '%s\\n' "$*" >> "$SUDO_LOG"\n${exec}\n`, {
      mode: 0o755,
    });
    setup(directory);
    const script = scriptOf("Remove the Microsoft package source");
    // The directory is a literal in the script, with no override in production code; the test points
    // it at a temporary one, and checks it found the literal so a change cannot skip the substitution.
    expect(script.split(APT_DIRECTORY)).toHaveLength(2);
    const run = spawnSync(
      "bash",
      ["--noprofile", "--norc", "-eo", "pipefail", "-c", script.replace(APT_DIRECTORY, sources)],
      {
        cwd: directory,
        encoding: "utf8",
        env: {
          PATH: `${bin}:/usr/bin:/bin`,
          SUDO_LOG: join(directory, "sudo.log"),
        },
      },
    );
    const left = existsSync(sources) ? readdirSync(sources).sort() : null;
    const sudoed = existsSync(join(directory, "sudo.log"))
      ? readFileSync(join(directory, "sudo.log"), "utf8").split("\n").filter(Boolean)
      : [];
    return { run, left, sudoed, sources };
  }

  // The tests run the script with its directory replaced by a temporary one, so they would not see
  // an override from the environment put back in: the script reads no variable it does not set.
  it("takes the sources directory from no variable of the environment", () => {
    const script = scriptOf("Remove the Microsoft package source");
    expect(script).toContain(`dir="${APT_DIRECTORY}"\n`);
    const read = new Set(
      [...script.matchAll(/\$\{?([A-Za-z_][A-Za-z0-9_]*)/g)].map((match) => match[1]),
    );
    expect([...read].sort()).toEqual(["dir", "remaining"]);
  });

  it(
    "removes the source whether it is a .list or a deb822 .sources file, and keeps the others",
    () => {
      const { run, left } = removal((directory) => {
        const sources = join(directory, "sources.list.d");
        mkdirSync(sources);
        writeFileSync(join(sources, "microsoft-prod.list"), HOST_LINE);
        writeFileSync(join(sources, "odd-name.list"), HOST_LINE);
        writeFileSync(
          join(sources, "msft.sources"),
          "Types: deb\nURIs: https://packages.microsoft.com/\n",
        );
        writeFileSync(join(sources, "ubuntu.sources"), "URIs: http://archive.ubuntu.com/ubuntu\n");
        writeFileSync(join(sources, "other.list"), "deb http://archive.ubuntu.com/ubuntu x main\n");
      });
      expect(run.status, run.stderr).toBe(0);
      expect(left).toEqual(["other.list", "ubuntu.sources"]);
    },
    TIMEOUT,
  );

  it(
    "removes a symlinked source (the link, not what it points at)",
    () => {
      const { run, left, sources } = removal((directory) => {
        const target = join(directory, "elsewhere.list");
        writeFileSync(target, HOST_LINE);
        mkdirSync(join(directory, "sources.list.d"));
        symlinkSync(target, join(directory, "sources.list.d", "microsoft.list"));
      });
      expect(run.status, run.stderr).toBe(0);
      expect(left).toEqual([]);
      expect(existsSync(join(sources, "..", "elsewhere.list"))).toBe(true);
    },
    TIMEOUT,
  );

  it(
    "does not fail when the directory or the source is absent",
    () => {
      expect(removal(() => undefined).run.status).toBe(0);
      const empty = removal((directory) => {
        mkdirSync(join(directory, "sources.list.d"));
      });
      expect(empty.run.status, empty.run.stderr).toBe(0);
    },
    TIMEOUT,
  );

  it(
    "reads and removes through sudo, so files the job user cannot read are seen",
    () => {
      const { sudoed } = removal((directory) => {
        mkdirSync(join(directory, "sources.list.d"));
        writeFileSync(join(directory, "sources.list.d", "a.list"), HOST_LINE);
      }, true);
      const called = (start: string): boolean => sudoed.some((call) => call.startsWith(start));
      expect(called("grep -qsF packages.microsoft.com ")).toBe(true);
      expect(called("rm -f -- ")).toBe(true);
      // Once to find the file to remove, once more to check that it is gone (here it is not: rm does nothing).
      expect(
        sudoed.filter((call) => call.startsWith("grep -qsF packages.microsoft.com ")),
      ).toHaveLength(2);
    },
    TIMEOUT,
  );

  it(
    "does not fail over files apt does not read: backups, leftovers, and files in subdirectories",
    () => {
      const { run } = removal((directory) => {
        const sources = join(directory, "sources.list.d");
        mkdirSync(join(sources, "nested"), { recursive: true });
        writeFileSync(join(sources, "microsoft-prod.list.save"), HOST_LINE);
        writeFileSync(join(sources, "microsoft-prod.list.dpkg-old"), HOST_LINE);
        writeFileSync(join(sources, "nested", "microsoft.list"), HOST_LINE);
      });
      expect(run.status, run.stderr).toBe(0);
    },
    TIMEOUT,
  );

  it(
    "fails, naming the file, when a source apt reads is still there afterwards",
    () => {
      const { run, left } = removal((directory) => {
        const sources = join(directory, "sources.list.d");
        mkdirSync(sources);
        writeFileSync(join(sources, "keeps-the-host.list"), HOST_LINE);
        writeFileSync(join(sources, "keeps-the-host.sources"), HOST_LINE);
      }, true);
      expect(run.status).not.toBe(0);
      expect(run.stderr).toContain("keeps-the-host.list");
      expect(run.stderr).toContain("keeps-the-host.sources");
      expect(run.stderr).toContain("packages.microsoft.com");
      expect(left).toEqual(["keeps-the-host.list", "keeps-the-host.sources"]);
    },
    TIMEOUT,
  );
});

describe("the workflow as a whole", () => {
  it("lets no step continue past a failure", () => {
    expect(WORKFLOW).not.toContain("continue-on-error");
  });
});

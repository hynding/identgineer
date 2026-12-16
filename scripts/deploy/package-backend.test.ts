import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { localManifest } from "./manifest.ts";
import { packageBackend } from "./package-backend.ts";

const scratch = mkdtempSync(join(tmpdir(), "deploy-package-"));
const composer = join(scratch, "composer");
const composerLog = join(scratch, "composer.log");
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

let app = "";
let out = "";
let runs = 0;

const write = (path: string, content = ""): void => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content);
};

beforeEach(() => {
  const base = join(scratch, String((runs += 1)));
  app = join(base, "app");
  out = join(base, "out");
  for (const path of [
    "artisan",
    "composer.json",
    "composer.lock",
    "app/Providers/AppServiceProvider.php",
    "bootstrap/app.php",
    "bootstrap/cache/.gitignore",
    "bootstrap/cache/packages.php",
    "bootstrap/cache/services.php",
    "config/app.php",
    "public/index.php",
    "public/.htaccess",
    ".htaccess",
    "routes/api.php",
    ".env",
    ".env.example",
    ".phpunit.result.cache",
    "phpunit.xml",
    "tests/Feature/ExampleTest.php",
    "storage/logs/laravel.log",
    "storage/app/public/upload.png",
    "public/uploads/upload.png",
    "database/database.sqlite",
    "database/migrations/0001_create.php",
    "vendor/autoload.php",
    "vendor/phpunit/phpunit/phpunit",
    "node_modules/x/index.js",
    ".github/workflows/x.yml",
  ]) {
    write(join(app, path), path);
  }
  writeFileSync(
    join(app, "composer.lock"),
    JSON.stringify({
      packages: [
        { name: "laravel/framework", version: "v12.40.2" },
        { name: "filament/filament", version: "v4.2.0" },
      ],
      "packages-dev": [{ name: "phpunit/phpunit", version: "11.5.58" }],
    }),
  );
  mkdirSync(join(app, "public"), { recursive: true });
  symlinkSync(join(app, "storage/app/public"), join(app, "public/storage"));
  // Installs the production packages as Composer would: the vendor folder, and the package list.
  writeFileSync(
    composer,
    [
      "#!/bin/sh",
      `printf '%s|%s\\n' "$PWD" "$*" >> '${composerLog}'`,
      'dir=""',
      "for a do case $a in --working-dir=*) dir=${a#--working-dir=} ;; esac; done",
      'mkdir -p "$dir/vendor/laravel" && echo autoload > "$dir/vendor/autoload.php"',
      'echo fresh > "$dir/bootstrap/cache/packages.php"',
      '[ -d "$dir/storage/framework/views" ] || exit 3',
      "",
    ].join("\n"),
  );
  chmodSync(composer, 0o755);
  rmSync(composerLog, { force: true });
});

describe("packageBackend", () => {
  it("copies the app without its settings, storage, uploads, tests, development files or packages, then installs the production packages", () => {
    packageBackend(app, out, () => undefined, composer);
    const files = [...localManifest(out).keys()];
    expect(files).toEqual(
      [
        ".htaccess",
        "app/Providers/AppServiceProvider.php",
        "artisan",
        "bootstrap/app.php",
        "bootstrap/cache/.gitignore",
        "bootstrap/cache/packages.php",
        "composer.json",
        "composer.lock",
        "config/app.php",
        "database/migrations/0001_create.php",
        "public/.htaccess",
        "public/index.php",
        "routes/api.php",
        "vendor/autoload.php",
      ].sort(),
    );
    expect(readFileSync(join(out, "bootstrap/cache/packages.php"), "utf8")).toBe("fresh\n");
    expect(readFileSync(composerLog, "utf8").trim().split("|")[1]).toBe(
      `install --no-dev --no-interaction --no-progress --prefer-dist --classmap-authoritative --working-dir=${out}`,
    );
  });

  it("names each production package and its version, as the lock file resolved them", () => {
    const log: string[] = [];
    packageBackend(app, out, (line) => log.push(line), composer);
    const start = log.indexOf("The release's packages, from composer.lock:");
    expect(log.slice(start + 1, start + 3)).toEqual([
      "  filament/filament v4.2.0",
      "  laravel/framework v12.40.2",
    ]);
    expect(log.join("\n")).not.toContain("phpunit");
  });

  it("refuses a lock file it cannot read", () => {
    writeFileSync(join(app, "composer.lock"), "not json");
    expect(() => {
      packageBackend(app, out, () => undefined, composer);
    }).toThrow(/composer\.lock/);
  });

  it("refuses an output folder that is already there", () => {
    mkdirSync(out);
    expect(() => {
      packageBackend(app, out, () => undefined, composer);
    }).toThrow(/already/);
  });

  it("refuses an app without a lock file, whose packages would not be the ones tested", () => {
    rmSync(join(app, "composer.lock"));
    expect(() => {
      packageBackend(app, out, () => undefined, composer);
    }).toThrow(/composer\.lock/);
  });

  it("fails when Composer fails", () => {
    writeFileSync(composer, "#!/bin/sh\nexit 2\n");
    expect(() => {
      packageBackend(app, out, () => undefined, composer);
    }).toThrow(/Composer/);
  });

  it("leaves out, and names, every link the packages bring, as the upload would not carry it", () => {
    writeFileSync(
      composer,
      [
        "#!/bin/sh",
        "for a do case $a in --working-dir=*) d=${a#--working-dir=} ;; esac; done",
        'mkdir -p "$d/vendor/nette/utils/tests" "$d/vendor/livewire/docs"',
        'ln -s /etc/passwd "$d/vendor/link"',
        'ln -s ../docs "$d/vendor/nette/utils/tests/subdir"',
        'echo rules > "$d/vendor/livewire/docs/Casing rules.md"',
        "",
      ].join("\n"),
    );
    const log: string[] = [];
    packageBackend(app, out, (line) => log.push(line), composer);
    expect(existsSync(join(out, "vendor/link"))).toBe(false);
    expect(() => lstatSync(join(out, "vendor/nette/utils/tests/subdir"))).toThrow();
    expect(readFileSync(join(out, "vendor/livewire/docs/Casing rules.md"), "utf8")).toBe("rules\n");
    expect(log).toContain("Left out the link vendor/link: a release holds only files and folders.");
    expect(log).toContain(
      "Left out the link vendor/nette/utils/tests/subdir: a release holds only files and folders.",
    );
  });
});

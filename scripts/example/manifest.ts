import { checkedVariant, type FrameworkName } from "./frameworks.ts";

export interface ExampleManifest {
  name: string;
  version: string;
  private: boolean;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  [field: string]: unknown;
}

export interface InstallableManifest extends ExampleManifest {
  pnpm: { overrides: Record<string, string> };
}

interface Pins {
  readonly dependencies: Readonly<Record<string, string>>;
  readonly devDependencies: Readonly<Record<string, string>>;
}

// What the example pins for a variant that is not the one its own package.json is written for: the
// renderer must match the framework, and so must the types. The versions of the variant the example
// is written for are the example's own package.json; these are the floor of the range, or the older major.
// Angular's compiler-cli must be the framework's own version; its toolchain (@angular/build and
// @angular/cli) stays at the one release whose dependencies pass the audit, which builds both.
const OLDER_VARIANTS: Readonly<Record<FrameworkName, Readonly<Record<string, Pins>>>> = {
  react: {
    "18": {
      dependencies: { react: "18.3.1", "react-dom": "18.3.1" },
      devDependencies: { "@types/react": "18.3.32", "@types/react-dom": "18.3.7" },
    },
  },
  vue: {
    "3.5.42": { dependencies: { vue: "3.5.42" }, devDependencies: {} },
  },
  angular: {
    "22.1.1": {
      dependencies: {
        "@angular/common": "22.1.1",
        "@angular/compiler": "22.1.1",
        "@angular/core": "22.1.1",
        "@angular/forms": "22.1.1",
        "@angular/platform-browser": "22.1.1",
      },
      devDependencies: { "@angular/compiler-cli": "22.1.1" },
    },
  },
};

/**
 * The example's manifest as it is installed: every `@identgineer/*` package from the tarball packed
 * for it (the packages the example asks for, and those they depend on, which no registry has), and
 * the pinned versions of the variant under test. Nothing else is changed, and no install script
 * is allowed to run.
 */
export function exampleManifest(
  base: ExampleManifest,
  name: FrameworkName,
  variant: string,
  tarballs: Readonly<Record<string, string>>,
): InstallableManifest {
  checkedVariant(name, variant);
  const fromTarball = (dependency: string): string => {
    const path = tarballs[dependency];
    if (path === undefined) {
      throw new Error(`${dependency} is asked for, and there is no tarball for it`);
    }
    return `file:${path}`;
  };
  const pins = OLDER_VARIANTS[name][variant];
  const dependencies = {
    ...Object.fromEntries(
      Object.entries(base.dependencies).map(([dependency, range]) => [
        dependency,
        dependency.startsWith("@identgineer/") ? fromTarball(dependency) : range,
      ]),
    ),
    ...pins?.dependencies,
  };
  const devDependencies = { ...base.devDependencies, ...pins?.devDependencies };
  const overrides = Object.fromEntries(
    Object.keys(tarballs)
      .sort()
      .map((dependency) => [dependency, fromTarball(dependency)]),
  );
  return { ...base, dependencies, devDependencies, pnpm: { overrides } };
}

/**
 * A minute count, three days: the example has no lockfile of its own (the tarballs' hashes change
 * with every build), so what its toolchain resolves to is whatever is newest. A release younger than
 * this is not taken, so a version published to harm is not installed before it is noticed.
 */
export const MINIMUM_RELEASE_AGE_MINUTES = 4320;

/** The arguments of the install: outside the workspace, with no lockfile, and nothing fresh. */
export function installArguments(): string[] {
  return [
    "install",
    "--ignore-workspace",
    "--no-frozen-lockfile",
    `--config.minimum-release-age=${String(MINIMUM_RELEASE_AGE_MINUTES)}`,
  ];
}

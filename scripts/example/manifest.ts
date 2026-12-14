export const REACT_MAJORS = ["18", "19"] as const;
export type ReactMajor = (typeof REACT_MAJORS)[number];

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

// What the example pins for each major of React: the renderer must match it, and so must the types.
// The versions of React 19 are the example's own package.json; those are the last of the 18 line.
const REACT_18 = {
  react: "18.3.1",
  "react-dom": "18.3.1",
  "@types/react": "18.3.32",
  "@types/react-dom": "18.3.7",
} as const;

/**
 * The example's manifest as it is installed: every `@identgineer/*` package from the tarball packed
 * for it (the packages the example asks for, and those they depend on, which no registry has), and
 * the pinned versions of the React major under test. Nothing else is changed, and no install script
 * is allowed to run.
 */
export function exampleManifest(
  base: ExampleManifest,
  major: string,
  tarballs: Readonly<Record<string, string>>,
): InstallableManifest {
  if (!(REACT_MAJORS as readonly string[]).includes(major)) {
    throw new Error(`React ${major} is not tested here: 18 or 19`);
  }
  const fromTarball = (name: string): string => {
    const path = tarballs[name];
    if (path === undefined) throw new Error(`${name} is asked for, and there is no tarball for it`);
    return `file:${path}`;
  };
  const dependencies = Object.fromEntries(
    Object.entries(base.dependencies).map(([name, range]) => [
      name,
      name.startsWith("@identgineer/") ? fromTarball(name) : range,
    ]),
  );
  const devDependencies = { ...base.devDependencies };
  if (major === "18") {
    dependencies.react = REACT_18.react;
    dependencies["react-dom"] = REACT_18["react-dom"];
    devDependencies["@types/react"] = REACT_18["@types/react"];
    devDependencies["@types/react-dom"] = REACT_18["@types/react-dom"];
  }
  const overrides = Object.fromEntries(
    Object.keys(tarballs)
      .sort()
      .map((name) => [name, fromTarball(name)]),
  );
  return { ...base, dependencies, devDependencies, pnpm: { overrides } };
}

/**
 * A minute count, three days: the example has no lockfile of its own (the tarballs' hashes change
 * with every build), so what its toolchain resolves to is whatever is newest. A release younger than
 * this is not taken, so a version published to harm is not installed before it is noticed.
 */
const MINIMUM_RELEASE_AGE_MINUTES = 4320;

/** The arguments of the install: outside the workspace, with no lockfile, and nothing fresh. */
export function installArguments(): string[] {
  return [
    "install",
    "--ignore-workspace",
    "--no-frozen-lockfile",
    `--config.minimum-release-age=${String(MINIMUM_RELEASE_AGE_MINUTES)}`,
  ];
}

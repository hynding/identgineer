export interface Entry {
  /** What a user writes in an import. */
  readonly specifier: string;
  /** The file Node must resolve it to, relative to the package root. */
  readonly file: string;
  /** Whether the entry names a `types` file, so a compiler can be asked to resolve its types. */
  readonly typed: boolean;
}

const RUNTIME_CONDITIONS = ["import", "default"] as const;

function runtimeTarget(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const conditions = value as Record<string, unknown>;
  for (const name of RUNTIME_CONDITIONS) {
    const target = conditions[name];
    if (typeof target === "string") return target;
  }
  return undefined;
}

function hasTypes(value: unknown): boolean {
  return typeof value === "object" && value !== null && "types" in value;
}

function escaped(pattern: string): string {
  return pattern.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
}

/** One entry for each exports key, and for each file a wildcard key matches. */
export function listEntries(
  packageName: string,
  exports: Record<string, unknown>,
  files: readonly string[],
): Entry[] {
  return Object.entries(exports).flatMap(([key, value]) => {
    const target = runtimeTarget(value);
    if (target === undefined) return [];
    const typed = hasTypes(value);
    // Node allows one "*" in a subpath pattern; more would be read differently by each tool.
    if (key.split("*").length > 2) {
      throw new Error(
        `${packageName}: exports[${JSON.stringify(key)}] has more than one "*" in its key`,
      );
    }
    if (target.split("*").length > 2) {
      throw new Error(
        `${packageName}: exports[${JSON.stringify(key)}] has more than one "*" in its target ${target}`,
      );
    }
    const subpath = key === "." ? "" : key.slice(1);
    if (!key.includes("*")) {
      return [{ specifier: `${packageName}${subpath}`, file: target.slice(2), typed }];
    }
    const [targetStart = "", targetEnd = ""] = target.slice(2).split("*");
    const matcher = new RegExp(`^${escaped(targetStart)}(.*)${escaped(targetEnd)}$`);
    return files.flatMap((file) => {
      const stem = matcher.exec(file)?.[1];
      return stem === undefined
        ? []
        : [{ specifier: `${packageName}${subpath.split("*").join(stem)}`, file, typed }];
    });
  });
}

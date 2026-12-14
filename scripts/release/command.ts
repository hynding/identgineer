import { spawnSync } from "node:child_process";

/**
 * Whether the release script reads back what a command prints: npm's answers (its version, its
 * configuration, the registry's) and GitHub's (`gh api`). What npm and gh print while they publish
 * or create a release (the file list of each tarball) goes to the log instead.
 */
export function capturesOutput(name: string, args: readonly string[]): boolean {
  if (name === "npm") return args[0] !== "publish";
  return name === "gh" && args[0] === "api";
}

export function runCommand(
  name: string,
  args: readonly string[],
  options?: { readonly cwd: string; readonly env?: Readonly<Record<string, string>> },
): { status: number | null; stdout: string } {
  const captured = capturesOutput(name, args);
  const result = spawnSync(name, args, {
    cwd: options?.cwd,
    env: options?.env ?? process.env,
    encoding: "utf8",
    stdio: ["ignore", captured ? "pipe" : "inherit", "inherit"],
  });
  return { status: result.status, stdout: captured ? result.stdout : "" };
}

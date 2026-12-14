// Reads the parts of a GitHub Actions workflow the tests hold, from its text: the workflows here are
// written with two-space indentation, jobs at two spaces and their steps at six, as ci.yml is.

/** The lines under a top-level key, such as `on` or `permissions`, or the value on its own line. */
export function topLevel(workflow: string, key: string): string {
  const match = new RegExp(`^${key}:(.*)\\n((?: {2}.*\\n|\\n)*)`, "m").exec(workflow);
  if (match === null) return "";
  return (match[1] ?? "").trim() === "" ? (match[2] ?? "") : (match[1] ?? "").trim();
}

export function jobNames(workflow: string): string[] {
  const jobs = /^jobs:\n((?: {2}.*\n|\n)*)/m.exec(workflow)?.[1] ?? "";
  return [...jobs.matchAll(/^ {2}([A-Za-z][\w-]*):\s*$/gm)].map((match) => match[1] ?? "");
}

export function jobBlock(workflow: string, job: string): string {
  const jobs = /^jobs:\n((?: {2}.*\n|\n)*)/m.exec(workflow)?.[1] ?? "";
  const start = new RegExp(`^ {2}${job}:\\s*\\n`, "m").exec(jobs);
  if (start === null) return "";
  const rest = jobs.slice(start.index + start[0].length);
  const end = /^ {2}\S/m.exec(rest);
  return end === null ? rest : rest.slice(0, end.index);
}

/** A key of a job (four spaces in), with the lines under it or its value. */
export function jobKey(block: string, key: string): string {
  const match = new RegExp(`^ {4}${key}:(.*)\\n((?: {6}.*\\n|\\n)*)`, "m").exec(block);
  if (match === null) return "";
  return (match[1] ?? "").trim() === "" ? (match[2] ?? "") : (match[1] ?? "").trim();
}

/** A job's permissions as name: value pairs, or {} for `permissions: {}`. */
export function jobPermissions(block: string): Record<string, string> | undefined {
  const value = jobKey(block, "permissions");
  if (value === "") return undefined;
  if (value === "{}") return {};
  return Object.fromEntries(
    [...value.matchAll(/^ {6}([\w-]+): (\S+)$/gm)].map((match) => [match[1] ?? "", match[2] ?? ""]),
  );
}

export function steps(block: string): string[] {
  const body = /^ {4}steps:\n((?: {6}.*\n|\n)*)/m.exec(block)?.[1] ?? "";
  // Each step with its keys two spaces in, whether on the dash's line or under it.
  return body
    .split(/^ {6}- /m)
    .slice(1)
    .map((step) => `  ${step.replace(/^ {6}/gm, "")}`);
}

/** A step's `run` script: one line, or the lines of a `|` block. */
export function stepRun(step: string): string | undefined {
  const block = /^ {2}run: \|\n((?: {4}.*\n|\n)+)/m.exec(step)?.[1];
  if (block !== undefined) return block.replace(/^ {4}/gm, "");
  return /^ {2}run: (.+)$/m.exec(step)?.[1];
}

export function stepUses(step: string): string | undefined {
  return /^ {2}uses: (\S+)/m.exec(step)?.[1];
}

/** A step's `with` or `env` entries as name: value. */
export function stepMap(step: string, key: "with" | "env"): Record<string, string> {
  const body = new RegExp(`^ {2}${key}:\\n((?: {4}.*\\n)+)`, "m").exec(step)?.[1] ?? "";
  return Object.fromEntries(
    [...body.matchAll(/^ {4}([\w-]+): (.*)$/gm)].map((match) => [
      match[1] ?? "",
      (match[2] ?? "").replace(/^"(.*)"$/, "$1"),
    ]),
  );
}

export function stepId(step: string): string | undefined {
  return /^ {2}id: (\S+)$/m.exec(step)?.[1];
}

/** Every `uses:` of the workflow, with the comment after it. */
export function allUses(workflow: string): { action: string; comment: string }[] {
  return [...workflow.matchAll(/^\s+(?:- )?uses: (\S+)(?: # (.*))?$/gm)].map((match) => ({
    action: match[1] ?? "",
    comment: match[2] ?? "",
  }));
}

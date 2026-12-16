// Reads the parts of a GitHub Actions workflow the tests hold, from its text: the workflows here are
// written with two-space indentation, jobs at two spaces and their steps at six, as ci.yml is. The
// layout rule of tests/workflow-rules.ts refuses any workflow written otherwise (a quoted or explicit
// key, a key off its column, a block header with an indicator or a comment, a scalar over several
// lines), so what these read is what GitHub reads.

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

type ExpressionValue = string | boolean;

/**
 * Evaluates the part of GitHub's expression language a concurrency group uses: names looked up in
 * `context`, single-quoted strings, `==`, `&&` and `||`, with GitHub's precedence (`==`, then `&&`,
 * then `||`) and its values (`a && b` is `b` when `a` is truthy, else `a`; `a || b` is `a` when it
 * is truthy, else `b`).
 */
export function evaluateExpression(
  expression: string,
  context: Readonly<Record<string, ExpressionValue>>,
): ExpressionValue {
  const tokens = expression.match(/'[^']*'|==|&&|\|\||[\w.-]+/g) ?? [];
  let at = 0;
  const operand = (): ExpressionValue => {
    const token = tokens[at++] ?? "";
    if (token.startsWith("'")) return token.slice(1, -1);
    if (!(token in context)) throw new Error(`no value for ${token}`);
    return context[token] ?? "";
  };
  const equality = (): ExpressionValue => {
    const left = operand();
    if (tokens[at] !== "==") return left;
    at += 1;
    return String(left).toLowerCase() === String(operand()).toLowerCase();
  };
  const conjunction = (): ExpressionValue => {
    let value = equality();
    while (tokens[at] === "&&") {
      at += 1;
      const right = equality();
      value = value === false || value === "" ? value : right;
    }
    return value;
  };
  let value = conjunction();
  while (tokens[at] === "||") {
    at += 1;
    const right = conjunction();
    value = value === false || value === "" ? right : value;
  }
  if (at !== tokens.length) throw new Error(`cannot read ${expression}`);
  return value;
}

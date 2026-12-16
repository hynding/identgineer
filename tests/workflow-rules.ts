// The rules every workflow and local action of the repository is held to, in one place, so that a
// workflow added later cannot escape them (tests/workflow-rules.test.ts lists the folders). Each file
// is parsed as YAML, as GitHub reads it, and the rules apply to what the parser returns: a key quoted,
// spaced or written as an explicit key is the same key, and a script in any scalar style is the same
// script. What a parse would leave open to more than one reading (anchors, aliases, merge keys, tags,
// several documents, duplicate keys, any parse warning) is refused before any rule runs.
//
// The layout rule refuses, besides, whatever tests/workflow-text.ts, the reader the per-workflow
// tests use, would misread: keys that are not written `key:` at the indentation of their level,
// multi-line plain or quoted scalars, block scalar headers other than `|`, `|-`, `>` and `>-`, flow
// mappings, tabs, and lines after the jobs that are not part of them.
import { basename } from "node:path";
import {
  isAlias,
  isMap,
  isScalar,
  isSeq,
  parseAllDocuments,
  Scalar,
  type Node,
  type YAMLMap,
  type YAMLSeq,
} from "yaml";

export interface Violation {
  readonly rule: string;
  readonly message: string;
}

/**
 * Every action the repository may use, by the full commit its version tag names, each checked
 * against the action's repository (`git ls-remote https://github.com/<owner>/<repo> refs/tags/<tag>
 * 'refs/tags/<tag>^{}'`). docs/PUBLISHING.md says how to move one.
 */
export const ACTION_PINS: Readonly<Record<string, { commit: string; tag: string }>> = {
  "actions/checkout": { commit: "3d3c42e5aac5ba805825da76410c181273ba90b1", tag: "v7.0.1" },
  "pnpm/action-setup": { commit: "73e46992e05b19abd31f2f3c20e0e7370d762115", tag: "v6.1.1" },
  "actions/setup-node": { commit: "949feb2413d6458794dcd2491c4babbbce0c15c1", tag: "v7.1.0" },
  "actions/upload-artifact": { commit: "043fb46d1a93c77aae656e7c1c64a875d1fc6a0a", tag: "v7.0.1" },
  "actions/download-artifact": {
    commit: "9000827ccba6bdab643e8b6fd33ac0654aef8333",
    tag: "v8.0.2",
  },
  "github/codeql-action/init": {
    commit: "1bd86f2fdb4b86187fa4059f16f31a3202acc9ea",
    tag: "v4.39.4",
  },
  "github/codeql-action/analyze": {
    commit: "1bd86f2fdb4b86187fa4059f16f31a3202acc9ea",
    tag: "v4.39.4",
  },
  "github/codeql-action/upload-sarif": {
    commit: "1bd86f2fdb4b86187fa4059f16f31a3202acc9ea",
    tag: "v4.39.4",
  },
  "ossf/scorecard-action": { commit: "23f22cd43608bae7a1f1fa2603d7314dee9538a5", tag: "v2.6.0" },
  "actions/dependency-review-action": {
    commit: "bbc44d14a204704ccc493733616cd1e93a0321ec",
    tag: "v5.0.1",
  },
};

/**
 * The only jobs that may write anything, by workflow file and job, with exactly what they may write.
 * Every other job, and every workflow as a whole, reads at most.
 */
export const JOB_WRITE_GRANTS: Readonly<
  Record<string, Readonly<Record<string, Readonly<Record<string, "write">>>>>
> = {
  // npm's trusted publishing exchanges the job's OIDC token; nothing else gets one.
  "release.yml": { publish: { "id-token": "write" }, "github-release": { contents: "write" } },
  // Code scanning takes results only from a job that may write security events.
  "codeql.yml": { analyze: { "security-events": "write" } },
  // Scorecard's results, uploaded by a job that runs none of the analysis' code.
  "scorecard.yml": { upload: { "security-events": "write" } },
};

/**
 * The secrets a workflow may read, by file and job, and only into a step's `env`. Publishing is by
 * OIDC; the one secret is the deploy key, read by the two jobs that connect to the host, which
 * install nothing (docs/DEPLOY.md).
 */
export const SECRETS_ALLOWED: Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
> = {
  "deploy.yml": { deploy: ["deploy_ssh_key"], rollback: ["deploy_ssh_key"] },
};

/**
 * The jobs that may read the run's own token (`github.token`), by workflow file, and only into a
 * step's `env`: the GitHub release is created with it, under the job's reviewed write grant.
 */
export const TOKEN_READS: Readonly<Record<string, readonly string[]>> = {
  "release.yml": ["github-release"],
};

/** GitHub-hosted runners only: a self-hosted runner keeps state from one run to the next. */
export const RUNNERS: ReadonlySet<string> = new Set([
  "ubuntu-latest",
  "ubuntu-24.04",
  "ubuntu-22.04",
]);

/** The longest a job may run, in minutes: GitHub's default is six hours. */
const LONGEST_JOB_MINUTES = 60;

/**
 * What an expression may read where its value is not a script or a condition: an action's input, a
 * job's output, a name or a group. None of it is chosen by whoever opens a pull request.
 */
const TRUSTED_REFERENCES: readonly RegExp[] = [
  /^runner\.[\w-]+$/,
  /^steps\.[\w-]+\.outputs\.[\w-]+$/,
  /^needs\.[\w-]+\.outputs\.[\w-]+$/,
  /^jobs\.[\w-]+\.outputs\.[\w-]+$/,
  /^inputs\.[\w-]+$/,
  /^github\.(?:ref|ref_name|sha|workflow|workspace|event_name|repository|run_id|run_attempt)$/,
  /^github\.event\.repository\.default_branch$/,
];

/**
 * What an `env` entry may read besides those: the pull request's base and head commits, which the
 * secret scan is given. A script can write an env value on to `GITHUB_ENV` or `GITHUB_OUTPUT`, out
 * of reach of these rules, so env takes nothing a pull request's author writes.
 */
const ENV_REFERENCES: readonly RegExp[] = [
  ...TRUSTED_REFERENCES,
  /^github\.event\.pull_request\.(?:base|head)\.sha$/,
  // The deploy's settings: repository and environment variables, which only an admin sets.
  /^vars\.(?:deploy_host|deploy_port|deploy_user|deploy_known_hosts|deploy_backend_url|staging_site_url|production_site_url)$/,
];

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonMap = Record<string, Json>;

const isJsonMap = (value: Json | undefined): value is JsonMap =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// ---------------------------------------------------------------------------------------------
// Expressions

/** The text inside each `${{ }}` of a string, read past `}}` inside a quoted string. */
export function expressionsOf(text: string): string[] {
  const found: string[] = [];
  let at = text.indexOf("${{");
  while (at !== -1) {
    let index = at + 3;
    let end = -1;
    while (index < text.length) {
      if (text[index] === "'") {
        const close = text.indexOf("'", index + 1);
        index = close === -1 ? text.length : close + 1;
        continue;
      }
      if (text.startsWith("}}", index)) {
        end = index;
        break;
      }
      index += 1;
    }
    // An expression left open is read to the end, so nothing after it escapes the rules.
    found.push(text.slice(at + 3, end === -1 ? text.length : end));
    at = end === -1 ? -1 : text.indexOf("${{", end + 2);
  }
  return found;
}

const LITERALS = new Set(["true", "false", "null"]);

/**
 * The context properties an expression reads, lower-cased, with a literal index as a property
 * (`secrets['A']` is `secrets.a`) and any other index as `*`. Function names are not references;
 * their arguments are.
 */
export function referencesOf(expression: string): string[] {
  const references: string[] = [];
  let index = 0;
  const skipSpaces = (): void => {
    while (/\s/.test(expression[index] ?? "")) index += 1;
  };
  while (index < expression.length) {
    const character = expression[index] ?? "";
    if (character === "'") {
      const close = expression.indexOf("'", index + 1);
      index = close === -1 ? expression.length : close + 1;
      continue;
    }
    if (/\d/.test(character)) {
      while (/[\w.]/.test(expression[index] ?? "")) index += 1;
      continue;
    }
    if (!/[A-Za-z_]/.test(character)) {
      index += 1;
      continue;
    }
    const start = index;
    while (/[\w-]/.test(expression[index] ?? "")) index += 1;
    let path = expression.slice(start, index).toLowerCase();
    const name = path;
    for (;;) {
      const before = index;
      skipSpaces();
      if (expression[index] === "." && /[\w*-]/.test(expression[index + 1] ?? "")) {
        index += 1;
        const segment = index;
        while (/[\w*-]/.test(expression[index] ?? "")) index += 1;
        path += `.${expression.slice(segment, index).toLowerCase()}`;
        continue;
      }
      if (expression[index] === "[") {
        let depth = 0;
        let close = index;
        for (; close < expression.length; close += 1) {
          const inside = expression[close];
          if (inside === "'") {
            const quote = expression.indexOf("'", close + 1);
            close = quote === -1 ? expression.length : quote;
          } else if (inside === "[") depth += 1;
          else if (inside === "]") {
            depth -= 1;
            if (depth === 0) break;
          }
        }
        const inner = expression.slice(index + 1, close).trim();
        const literal = /^'((?:[^']|'')*)'$/.exec(inner);
        path +=
          literal === null ? ".*" : `.${(literal[1] ?? "").replace(/''/g, "'").toLowerCase()}`;
        if (literal === null) references.push(...referencesOf(inner));
        index = close + 1;
        continue;
      }
      index = before;
      break;
    }
    skipSpaces();
    const call = expression[index] === "(" && path === name;
    if (!call && !LITERALS.has(path)) references.push(path);
  }
  return references;
}

/** Whether a reference reads a secret or the run's token: `secrets`, `github.token` or any part of it, or all of `github`. */
const readsSecret = (reference: string): boolean =>
  reference === "secrets" ||
  reference.startsWith("secrets.") ||
  reference === "github" ||
  reference === "github.token" ||
  reference.startsWith("github.token.") ||
  reference === "github.*";

// ---------------------------------------------------------------------------------------------
// Parsing

interface ParsedFile {
  readonly value: Json | undefined;
  readonly problems: Violation[];
  readonly layout: Violation[];
  readonly uses: readonly UsesNode[];
}

interface UsesNode {
  readonly value: string;
  readonly comment: string;
  readonly jobLevel: boolean;
  readonly line: number;
}

const lineOf = (text: string, offset: number): number => text.slice(0, offset).split("\n").length;
const columnOf = (text: string, offset: number): number =>
  offset - text.lastIndexOf("\n", offset - 1) - 1;
const restOfLine = (text: string, offset: number): string => {
  const end = text.indexOf("\n", offset);
  return text.slice(offset, end === -1 ? text.length : end);
};

function parseFile(file: string, text: string, workflow: boolean): ParsedFile {
  const problems: Violation[] = [];
  const layout: Violation[] = [];
  const uses: UsesNode[] = [];
  const yamlProblem = (message: string): void => {
    problems.push({ rule: "yaml", message: `${file}: ${message}` });
  };
  const layoutProblem = (offset: number, message: string): void => {
    layout.push({ rule: "layout", message: `${file}:${String(lineOf(text, offset))}: ${message}` });
  };
  const documents = parseAllDocuments(text, {
    uniqueKeys: true,
    merge: false,
    prettyErrors: false,
    strict: true,
  });
  if (!Array.isArray(documents) || documents.length !== 1) {
    yamlProblem("is not exactly one YAML document");
    return { value: undefined, problems, layout, uses };
  }
  const [document] = documents;
  if (document === undefined) return { value: undefined, problems, layout, uses };
  for (const issue of [...document.errors, ...document.warnings]) {
    yamlProblem(`${issue.code}: ${issue.message.split("\n")[0] ?? ""}`);
  }

  const visitNode = (node: unknown, indent: number, path: readonly string[]): void => {
    if (isAlias(node)) {
      yamlProblem(`${path.join(".")}: an alias`);
      return;
    }
    if (!isScalar(node) && !isMap(node) && !isSeq(node)) return;
    const typed = node as Node;
    if (typed.anchor !== undefined) yamlProblem(`${path.join(".")}: an anchor`);
    if (typed.tag !== undefined) yamlProblem(`${path.join(".")}: an explicit tag ${typed.tag}`);
    const start = typed.range?.[0] ?? 0;
    if (isMap(node)) visitMap(node, indent, path, start);
    else if (isSeq(node)) visitSeq(node, indent, path, start);
    else visitScalar(node, path);
  };

  const visitScalar = (node: Scalar, path: readonly string[]): void => {
    const [start, valueEnd] = node.range ?? [0, 0, 0];
    if (node.type === Scalar.BLOCK_LITERAL || node.type === Scalar.BLOCK_FOLDED) {
      const header = restOfLine(text, start).trimEnd();
      if (!["|", "|-", ">", ">-"].includes(header)) {
        layoutProblem(
          start,
          `${path.join(".")}: the block scalar header ${JSON.stringify(header)}`,
        );
      }
    } else if (text.slice(start, valueEnd).includes("\n")) {
      layoutProblem(start, `${path.join(".")}: a plain or quoted scalar over several lines`);
    }
  };

  const visitMap = (
    node: YAMLMap,
    indent: number,
    path: readonly string[],
    start: number,
  ): void => {
    if (node.flow === true) {
      if (node.items.length > 0) layoutProblem(start, `${path.join(".")}: a mapping in flow style`);
    }
    for (const pair of node.items) {
      const key = pair.key;
      if (!isScalar(key) || typeof key.value !== "string") {
        yamlProblem(`${path.join(".")}: a key that is not a string`);
        continue;
      }
      const name = key.value;
      if (name === "<<") yamlProblem(`${path.join(".")}: a merge key`);
      if (key.anchor !== undefined || key.tag !== undefined) {
        yamlProblem(`${path.join(".")}: an anchored or tagged key`);
      }
      const keyStart = key.range?.[0] ?? 0;
      const keyEnd = key.range?.[1] ?? 0;
      const childPath = [...path, name];
      if (node.flow !== true) {
        const written =
          key.type === Scalar.PLAIN && text[keyEnd] === ":" && columnOf(text, keyStart) === indent;
        if (!written) {
          layoutProblem(
            keyStart,
            `${childPath.join(".")}: a key not written as \`${name}:\` at column ${String(indent)}`,
          );
        }
        const value = pair.value;
        if ((isMap(value) || isSeq(value)) && value.flow !== true) {
          if (restOfLine(text, keyEnd + 1).trim() !== "") {
            layoutProblem(
              keyEnd,
              `${childPath.join(".")}: text after a key whose value is on the next lines`,
            );
          }
        }
      }
      if (name === "uses" && isScalar(pair.value) && typeof pair.value.value === "string") {
        const valueEnd = pair.value.range?.[1] ?? 0;
        const comment = /^\s+#\s*(.*?)\s*$/.exec(restOfLine(text, valueEnd))?.[1] ?? "";
        uses.push({
          value: pair.value.value,
          comment,
          jobLevel: workflow && path.length === 2 && path[0] === "jobs",
          line: lineOf(text, keyStart),
        });
      }
      visitNode(pair.value, indent + 2, childPath);
    }
  };

  const visitSeq = (
    node: YAMLSeq,
    indent: number,
    path: readonly string[],
    start: number,
  ): void => {
    node.items.forEach((item, index) => {
      const itemPath = [...path, `[${String(index)}]`];
      if (node.flow !== true && (isMap(item) || isScalar(item))) {
        const itemStart = item.range?.[0] ?? 0;
        if (
          text.slice(itemStart - 2, itemStart) !== "- " ||
          columnOf(text, itemStart) !== indent + 2
        ) {
          layoutProblem(
            itemStart,
            `${itemPath.join(".")}: an item not written as \`- \` at column ${String(indent)}`,
          );
        }
      }
      visitNode(item, indent + 2, itemPath);
    });
    if (node.flow === true && node.items.some((item) => isMap(item) || isSeq(item))) {
      layoutProblem(start, `${path.join(".")}: a collection inside a flow sequence`);
    }
  };

  visitNode(document.contents, 0, []);
  if (text.includes("\t")) layoutProblem(text.indexOf("\t"), "a tab");
  if (workflow) {
    const jobs = /^jobs:\n/m.exec(text);
    const after = jobs === null ? "" : text.slice(jobs.index + jobs[0].length);
    if (/^\S/m.test(after))
      layoutProblem(text.length, "lines after the jobs that are not part of them");
  }
  if (problems.length > 0) return { value: undefined, problems, layout, uses };
  return { value: document.toJS({ maxAliasCount: 0 }) as Json, problems, layout, uses };
}

// ---------------------------------------------------------------------------------------------
// Rules

interface Context {
  readonly file: string;
  readonly workflow: boolean;
  readonly problems: Violation[];
}

const report = (context: Context, rule: string, where: string, message: string): void => {
  context.problems.push({ rule, message: `${context.file}: ${where}: ${message}` });
};

/** The matrix variables of a job whose every value is written out, so a script may read them. */
function literalMatrix(job: JsonMap): Set<string> {
  const trusted = new Set<string>();
  const strategy = job.strategy;
  const matrix = isJsonMap(strategy) ? strategy.matrix : undefined;
  if (!isJsonMap(matrix)) return trusted;
  const literal = (value: Json | undefined): boolean =>
    (typeof value === "string" && !value.includes("${{")) ||
    typeof value === "number" ||
    typeof value === "boolean";
  const untrusted = new Set<string>();
  for (const [name, values] of Object.entries(matrix)) {
    if (name === "include" || name === "exclude") continue;
    if (Array.isArray(values) && values.every(literal)) trusted.add(name.toLowerCase());
    else untrusted.add(name.toLowerCase());
  }
  const include = matrix.include;
  if (include !== undefined) {
    const entries = Array.isArray(include) ? include : [include];
    for (const entry of entries) {
      if (!isJsonMap(entry)) return new Set();
      for (const [name, value] of Object.entries(entry)) {
        if (!literal(value)) untrusted.add(name.toLowerCase());
        else if (!untrusted.has(name.toLowerCase())) trusted.add(name.toLowerCase());
      }
    }
  }
  for (const name of untrusted) trusted.delete(name);
  return trusted;
}

type Position = "script" | "env" | "condition" | "other";

function positionOf(path: readonly string[]): Position {
  const last = path[path.length - 1] ?? "";
  if (last === "run" || last === "shell") return "script";
  if (last === "if") return "condition";
  if (path.includes("env")) return "env";
  return "other";
}

/** Every string of a value with the path of keys to it. */
function* strings(value: Json, path: readonly string[]): Generator<[string, readonly string[]]> {
  if (typeof value === "string") yield [value, path];
  else if (Array.isArray(value)) {
    for (const [index, item] of value.entries())
      yield* strings(item, [...path, `[${String(index)}]`]);
  } else if (isJsonMap(value)) {
    for (const [key, item] of Object.entries(value)) yield* strings(item, [...path, key]);
  }
}

function expressionViolations(context: Context, root: JsonMap): void {
  const jobs = context.workflow && isJsonMap(root.jobs) ? root.jobs : {};
  const matrices = new Map(
    Object.entries(jobs).map(([name, job]) => [
      name,
      isJsonMap(job) ? literalMatrix(job) : new Set<string>(),
    ]),
  );
  const tokenJobs = TOKEN_READS[basename(context.file)] ?? [];
  const allowedSecrets = SECRETS_ALLOWED[basename(context.file)] ?? {};
  for (const [text, path] of strings(root, [])) {
    const position = positionOf(path);
    const expressions = expressionsOf(text);
    if (position === "condition" && expressions.length === 0) expressions.push(text);
    const job = context.workflow && path[0] === "jobs" ? (path[1] ?? "") : "";
    const where = path.join(".");
    for (const expression of expressions) {
      for (const reference of referencesOf(expression)) {
        if (readsSecret(reference)) {
          const token =
            reference === "github.token" && position === "env" && tokenJobs.includes(job);
          const stepEnv = path[2] === "steps" && path[4] === "env";
          const named =
            reference.startsWith("secrets.") &&
            stepEnv &&
            Object.hasOwn(allowedSecrets, job) &&
            (allowedSecrets[job] ?? []).includes(reference.slice(8));
          if (!token && !named) report(context, "secrets", where, `reads ${reference}`);
          continue;
        }
        if (position === "condition") continue;
        const matrixName = /^matrix\.([\w-]+)$/.exec(reference)?.[1];
        const literalMatrixValue =
          matrixName !== undefined && (matrices.get(job)?.has(matrixName) ?? false);
        if (position === "script") {
          if (!literalMatrixValue) {
            report(
              context,
              "run-expression",
              where,
              `a script interpolates ${reference}; pass it through env`,
            );
          }
          continue;
        }
        const reviewed = position === "env" ? ENV_REFERENCES : TRUSTED_REFERENCES;
        if (!literalMatrixValue && !reviewed.some((pattern) => pattern.test(reference))) {
          report(
            context,
            "expression",
            where,
            `reads ${reference}, which is not on the reviewed list for this position`,
          );
        }
      }
    }
  }
}

function pinViolations(context: Context, uses: readonly UsesNode[]): void {
  for (const { value, comment, jobLevel, line } of uses) {
    const where = `line ${String(line)}`;
    if (jobLevel) {
      if (!/^\.\/\.github\/workflows\/[\w-]+\.yml$/.test(value)) {
        report(context, "reusable", where, `calls ${value}, not a workflow of this repository`);
      }
      continue;
    }
    if (value.startsWith("./")) {
      if (!/^\.\/\.github\/actions\/[\w-]+$/.test(value)) {
        report(context, "pinned", where, `${value} is not a local action under ./.github/actions/`);
      }
      continue;
    }
    const at = value.lastIndexOf("@");
    const name = at < 0 ? value : value.slice(0, at);
    const commit = at < 0 ? "" : value.slice(at + 1);
    const pin = Object.hasOwn(ACTION_PINS, name) ? ACTION_PINS[name] : undefined;
    if (pin === undefined) {
      report(context, "pinned", where, `${name} is not one of the reviewed actions`);
    } else if (commit !== pin.commit || comment !== pin.tag) {
      report(
        context,
        "pinned",
        where,
        `${value} # ${comment} is not ${name}@${pin.commit} # ${pin.tag}`,
      );
    }
  }
}

function stepViolations(context: Context, steps: Json | undefined, where: string): void {
  if (steps === undefined) return;
  if (!Array.isArray(steps)) {
    report(context, "layout", where, "steps that are not a list");
    return;
  }
  steps.forEach((step, index) => {
    const at = `${where}[${String(index)}]`;
    if (!isJsonMap(step)) {
      report(context, "layout", at, "a step that is not a mapping");
      return;
    }
    const uses = step.uses;
    if (uses !== undefined && typeof uses !== "string")
      report(context, "pinned", at, "uses that is not a string");
    if (typeof uses === "string" && uses.split("@")[0] === "actions/checkout") {
      const inputs = step.with;
      if (!(isJsonMap(inputs) && inputs["persist-credentials"] === false)) {
        report(context, "checkout", at, "checks out without persist-credentials: false in with");
      }
    }
    if (Object.hasOwn(step, "continue-on-error")) {
      report(context, "continue-on-error", at, "continues past a failure");
    }
  });
}

function permissionsOf(value: Json | undefined): Record<string, string> | undefined {
  if (!isJsonMap(value)) return undefined;
  const entries = Object.entries(value);
  if (
    entries.some(
      ([, level]) => typeof level !== "string" || !["read", "write", "none"].includes(level),
    )
  ) {
    return undefined;
  }
  return Object.fromEntries(entries) as Record<string, string>;
}

function triggersOf(on: Json | undefined): string[] {
  if (typeof on === "string") return [on];
  if (Array.isArray(on))
    return on.map((item) => (typeof item === "string" ? item : JSON.stringify(item)));
  if (isJsonMap(on)) return Object.keys(on);
  return [];
}

function jobViolations(context: Context, root: JsonMap): void {
  const granted = JOB_WRITE_GRANTS[basename(context.file)] ?? {};
  const jobs = root.jobs;
  if (!isJsonMap(jobs) || Object.keys(jobs).length === 0) {
    report(context, "layout", "jobs", "no jobs");
    return;
  }
  for (const [name, job] of Object.entries(jobs)) {
    const where = `job ${name}`;
    if (!isJsonMap(job)) {
      report(context, "layout", where, "a job that is not a mapping");
      continue;
    }
    if (Object.hasOwn(job, "permissions")) {
      const permissions = permissionsOf(job.permissions);
      if (permissions === undefined) {
        report(context, "job-permissions", where, `permissions ${JSON.stringify(job.permissions)}`);
      } else {
        const writes = Object.fromEntries(
          Object.entries(permissions).filter(([, level]) => level === "write"),
        );
        const expected = Object.hasOwn(granted, name) ? (granted[name] ?? {}) : {};
        if (
          JSON.stringify(Object.entries(writes).sort()) !==
          JSON.stringify(Object.entries(expected).sort())
        ) {
          report(
            context,
            "job-permissions",
            where,
            `may write ${JSON.stringify(writes)}, the reviewed grant is ${JSON.stringify(expected)}`,
          );
        }
      }
    }
    if (Object.hasOwn(job, "secrets"))
      report(context, "secrets", where, "passes secrets to a called workflow");
    if (Object.hasOwn(job, "continue-on-error"))
      report(context, "continue-on-error", where, "continues past a failure");
    for (const key of ["container", "services"]) {
      if (Object.hasOwn(job, key))
        report(context, "image", where, `runs a ${key} image; none is reviewed`);
    }
    if (Object.hasOwn(job, "uses")) continue;
    const runner = job["runs-on"];
    if (typeof runner !== "string" || !RUNNERS.has(runner)) {
      report(
        context,
        "runner",
        where,
        `runs-on ${JSON.stringify(runner ?? null)} is not a GitHub-hosted runner`,
      );
    }
    const minutes = job["timeout-minutes"];
    if (!(
      typeof minutes === "number" &&
      Number.isInteger(minutes) &&
      minutes >= 1 &&
      minutes <= LONGEST_JOB_MINUTES
    )) {
      report(
        context,
        "timeout",
        where,
        `timeout-minutes must be a whole number from 1 to ${String(LONGEST_JOB_MINUTES)}, not ${JSON.stringify(minutes ?? null)}`,
      );
    }
    stepViolations(context, job.steps, `${where} steps`);
  }
}

function workflowRules(context: Context, root: JsonMap): void {
  const permissions = root.permissions;
  const allowed =
    (isJsonMap(permissions) && Object.keys(permissions).length === 0) ||
    (isJsonMap(permissions) &&
      Object.keys(permissions).length === 1 &&
      permissions.contents === "read");
  if (!allowed) {
    report(
      context,
      "permissions",
      "permissions",
      `must be {} or contents: read, not ${JSON.stringify(permissions ?? null)}`,
    );
  }
  for (const trigger of triggersOf(root.on)) {
    if (trigger === "pull_request_target" || trigger === "workflow_run") {
      report(
        context,
        "trigger",
        "on",
        `started by ${trigger}, which runs with the base repository's rights on another's code`,
      );
    }
  }
  jobViolations(context, root);
}

function actionRules(context: Context, root: JsonMap): void {
  const runs = root.runs;
  if (!isJsonMap(runs) || runs.using !== "composite") {
    report(
      context,
      "action-runs",
      "runs",
      "a local action must be composite: no image or script of its own",
    );
    return;
  }
  stepViolations(context, runs.steps, "runs.steps");
}

function violations(file: string, text: string, workflow: boolean): Violation[] {
  const parsed = parseFile(file, text, workflow);
  if (parsed.value === undefined) return [...parsed.problems, ...parsed.layout];
  const context: Context = { file, workflow, problems: [...parsed.layout] };
  if (!isJsonMap(parsed.value)) {
    report(context, "layout", "document", "not a mapping");
    return context.problems;
  }
  if (workflow) workflowRules(context, parsed.value);
  else actionRules(context, parsed.value);
  pinViolations(context, parsed.uses);
  expressionViolations(context, parsed.value);
  return context.problems;
}

export function workflowViolations(file: string, text: string): Violation[] {
  return violations(file, text, true);
}

/** A local action takes no expression into a script at all: its inputs are the caller's values. */
export function actionViolations(file: string, text: string): Violation[] {
  return violations(file, text, false);
}

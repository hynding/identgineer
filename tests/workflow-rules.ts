// The rules every workflow and local action of the repository is held to, in one place, so that a
// workflow added later cannot escape them (tests/workflow-rules.test.ts lists the folders). They read
// the workflow's text as tests/workflow-text.ts does, and the layout rule refuses whatever that reader
// would misread, so nothing can hide from the other rules by being written differently.
import { basename } from "node:path";
import { jobBlock, jobKey, jobNames, topLevel } from "./workflow-text.ts";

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

/** The secrets a workflow may read, by file. None: publishing is by OIDC and nothing else needs one. */
export const SECRETS_ALLOWED: Readonly<Record<string, readonly string[]>> = {};

/** The longest a job may run, in minutes: GitHub's default is six hours. */
const LONGEST_JOB_MINUTES = 60;

/** The only expressions a workflow's script may hold: matrix values, which the workflow itself lists. */
const TRUSTED_IN_SCRIPT = /^matrix\.[A-Za-z_][\w-]*$/;

const indentOf = (line: string): number => line.length - line.trimStart().length;

/** The lines of the file that are YAML structure: not the contents of a `|` or `>` block. */
function structuralLines(text: string): { line: string; number: number }[] {
  const result: { line: string; number: number }[] = [];
  let blockIndent: number | undefined;
  text.split("\n").forEach((line, index) => {
    if (blockIndent !== undefined) {
      if (line.trim() === "" || indentOf(line) > blockIndent) return;
      blockIndent = undefined;
    }
    result.push({ line, number: index + 1 });
    if (/:\s*[|>][+-]?\s*$/.test(line)) blockIndent = indentOf(line);
  });
  return result;
}

/** Each `run` script: a one-line value, or the lines of its block. */
function runScripts(text: string): string[] {
  const lines = text.split("\n");
  const scripts: string[] = [];
  lines.forEach((line, index) => {
    const found = /^(\s*)(?:- )?run:\s*(.*)$/.exec(line);
    if (found === null) return;
    const value = found[2] ?? "";
    if (!/^[|>][+-]?\s*$/.test(value)) {
      scripts.push(value);
      return;
    }
    const keyIndent = indentOf(line) + (line.trimStart().startsWith("- ") ? 2 : 0);
    const body: string[] = [];
    for (const next of lines.slice(index + 1)) {
      if (next.trim() !== "" && indentOf(next) <= keyIndent) break;
      body.push(next);
    }
    scripts.push(body.join("\n"));
  });
  return scripts;
}

interface Uses {
  readonly action: string;
  readonly comment: string;
  readonly line: number;
  readonly jobLevel: boolean;
}

function allUses(text: string, workflow: boolean): Uses[] {
  return text.split("\n").flatMap((line, index) => {
    const found = /^(\s*)(- )?uses:\s*(\S+)(?:\s+#\s*(.*?))?\s*$/.exec(line);
    if (found === null) return [];
    return [
      {
        action: found[3] ?? "",
        comment: found[4] ?? "",
        line: index + 1,
        jobLevel: workflow && found[2] === undefined && (found[1] ?? "") === "    ",
      },
    ];
  });
}

/** The lines of the step that holds the given line: from its dash to the next line as far out. */
function stepAround(lines: readonly string[], index: number): string {
  const line = lines[index] ?? "";
  const keyIndent = indentOf(line) + (line.trimStart().startsWith("- ") ? 2 : 0);
  const dash = keyIndent - 2;
  let start = index;
  while (
    start > 0 &&
    !(lines[start]?.slice(dash, dash + 2) === "- " && indentOf(lines[start] ?? "") === dash)
  ) {
    start -= 1;
  }
  let end = index + 1;
  while (
    end < lines.length &&
    ((lines[end] ?? "").trim() === "" || indentOf(lines[end] ?? "") > dash)
  ) {
    end += 1;
  }
  return lines.slice(start, end).join("\n");
}

function pinViolations(file: string, text: string, workflow: boolean): Violation[] {
  return allUses(text, workflow).flatMap(({ action, comment, line, jobLevel }): Violation[] => {
    if (jobLevel || action.startsWith("./")) return [];
    const where = `${file}:${String(line)}`;
    const at = action.lastIndexOf("@");
    const name = at < 0 ? action : action.slice(0, at);
    const commit = at < 0 ? "" : action.slice(at + 1);
    const pin = ACTION_PINS[name];
    if (pin === undefined) {
      return [{ rule: "pinned", message: `${where}: ${name} is not one of the reviewed actions` }];
    }
    if (commit !== pin.commit || comment !== pin.tag) {
      return [
        {
          rule: "pinned",
          message: `${where}: ${action} # ${comment} is not ${name}@${pin.commit} # ${pin.tag}`,
        },
      ];
    }
    return [];
  });
}

function checkoutViolations(file: string, text: string): Violation[] {
  const lines = text.split("\n");
  return lines.flatMap((line, index): Violation[] => {
    if (!/^\s*(?:- )?uses:\s*actions\/checkout@/.test(line)) return [];
    if (/^\s+persist-credentials: false\s*$/m.test(stepAround(lines, index))) return [];
    return [
      {
        rule: "checkout",
        message: `${file}:${String(index + 1)}: checks out without persist-credentials: false`,
      },
    ];
  });
}

function scriptViolations(file: string, text: string, trusted: RegExp | undefined): Violation[] {
  return runScripts(text).flatMap((script) =>
    [...script.matchAll(/\$\{\{(.*?)\}\}/gs)].flatMap((found): Violation[] => {
      const expression = (found[1] ?? "").trim();
      if (trusted?.test(expression) === true) return [];
      return [
        {
          rule: "run-expression",
          message: `${file}: a script interpolates \${{ ${expression} }}; pass it through env`,
        },
      ];
    }),
  );
}

function secretViolations(file: string, text: string): Violation[] {
  const allowed = SECRETS_ALLOWED[basename(file)] ?? [];
  return [
    ...text.matchAll(/\bsecrets\s*(?:\.\s*([\w-]+)|\[\s*['"]?([^'"\]]*)['"]?\s*\])/g),
  ].flatMap((found): Violation[] => {
    const name = found[1] ?? found[2] ?? "";
    if (name !== "" && allowed.includes(name)) return [];
    return [{ rule: "secrets", message: `${file}: reads secrets${name === "" ? "" : `.${name}`}` }];
  });
}

function continueViolations(file: string, text: string): Violation[] {
  return /^\s*(?:- )?continue-on-error:/m.test(text)
    ? [{ rule: "continue-on-error", message: `${file}: a step or job continues past a failure` }]
    : [];
}

function layoutViolations(file: string, text: string): Violation[] {
  const problems: string[] = [];
  for (const { line, number } of structuralLines(text)) {
    const where = `${file}:${String(number)}`;
    if (line.includes("\t")) problems.push(`${where}: a tab`);
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (indentOf(line) % 2 !== 0) problems.push(`${where}: an odd indentation`);
    if (/^\s*(?:- )?run:/.test(line)) continue;
    const bare = line
      .replace(/\$\{\{.*?\}\}/g, "")
      .replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, "")
      .replace(/\s#.*$/, "");
    if (bare.replace(/\{\}/g, "").includes("{")) problems.push(`${where}: a mapping in flow style`);
    if (/(?:^|:\s|-\s)[&*][A-Za-z]|<<:/.test(bare.trim())) {
      problems.push(`${where}: a YAML anchor or alias`);
    }
  }
  return problems.map((message) => ({ rule: "layout", message }));
}

/** The jobs as the reader sees them: every line two spaces in names a job, or comments on the next. */
function jobLayoutViolations(file: string, text: string): Violation[] {
  const found = /^jobs:\n((?: {2}.*\n|\n)*)/m.exec(text);
  if (found === null) return [{ rule: "layout", message: `${file}: no jobs the rules can read` }];
  const problems: string[] = [];
  const rest = text.slice(found.index + found[0].length);
  if (rest.trim() !== "") problems.push(`${file}: lines after the jobs that are not part of them`);
  const lines = (found[1] ?? "").split("\n");
  lines.forEach((line, index) => {
    if (!/^ {2}\S/.test(line)) return;
    if (/^ {2}[A-Za-z][\w-]*:$/.test(line)) return;
    if (line.startsWith("  #")) {
      const next = lines
        .slice(index + 1)
        .find((after) => after.trim() !== "" && !after.startsWith("  #"));
      if (next !== undefined && /^ {2}[A-Za-z][\w-]*:$/.test(next)) return;
    }
    problems.push(`${file}: "${line.trim()}" is not a job the rules can read`);
  });
  if (jobNames(text).length === 0) problems.push(`${file}: no jobs the rules can read`);
  return problems.map((message) => ({ rule: "layout", message }));
}

function permissionViolations(file: string, text: string): Violation[] {
  const value = topLevel(text, "permissions").trim();
  if (value === "{}" || value === "contents: read") return [];
  return [
    {
      rule: "permissions",
      message: `${file}: the workflow's permissions must be {} or contents: read, not ${JSON.stringify(value)}`,
    },
  ];
}

function jobViolations(file: string, text: string): Violation[] {
  const granted = JOB_WRITE_GRANTS[basename(file)] ?? {};
  return jobNames(text).flatMap((job): Violation[] => {
    const block = jobBlock(text, job);
    const where = `${file}: job ${job}`;
    const problems: Violation[] = [];
    const raw = jobKey(block, "permissions");
    if (raw !== "") {
      const entries =
        raw === "{}"
          ? []
          : [...raw.matchAll(/^ {6}([\w-]+): (\S+)$/gm)].map((m): [string, string] => [
              m[1] ?? "",
              m[2] ?? "",
            ]);
      const listed = raw === "{}" ? 0 : raw.split("\n").filter((line) => line.trim() !== "").length;
      if (
        entries.length !== listed ||
        entries.some(([, level]) => !["read", "write", "none"].includes(level))
      ) {
        problems.push({
          rule: "job-permissions",
          message: `${where}: permissions ${JSON.stringify(raw)}`,
        });
      } else {
        const writes: Record<string, string> = Object.fromEntries(
          entries.filter(([, level]) => level === "write"),
        );
        const expected = granted[job] ?? {};
        if (JSON.stringify(writes) !== JSON.stringify(expected)) {
          problems.push({
            rule: "job-permissions",
            message: `${where}: may write ${JSON.stringify(writes)}, the reviewed grant is ${JSON.stringify(expected)}`,
          });
        }
      }
    }
    const called = jobKey(block, "uses");
    if (called !== "") {
      if (!/^\.\/\.github\/workflows\/[\w-]+\.yml$/.test(called)) {
        problems.push({
          rule: "reusable",
          message: `${where}: calls ${called}, not a workflow of this repository`,
        });
      }
    } else if (jobKey(block, "runs-on") !== "") {
      const minutes = jobKey(block, "timeout-minutes");
      const value = /^\d+$/.test(minutes) ? Number(minutes) : NaN;
      if (!(value >= 1 && value <= LONGEST_JOB_MINUTES)) {
        problems.push({
          rule: "timeout",
          message: `${where}: timeout-minutes must be a number from 1 to ${String(LONGEST_JOB_MINUTES)}, not ${JSON.stringify(minutes)}`,
        });
      }
    } else {
      problems.push({ rule: "timeout", message: `${where}: neither runs-on nor uses` });
    }
    return problems;
  });
}

function triggerViolations(file: string, text: string): Violation[] {
  const on = topLevel(text, "on");
  return [...on.matchAll(/\b(pull_request_target|workflow_run)\b/g)].map((found) => ({
    rule: "trigger",
    message: `${file}: started by ${found[1] ?? ""}, which runs with the base repository's rights on another's code`,
  }));
}

export function workflowViolations(file: string, text: string): Violation[] {
  return [
    ...layoutViolations(file, text),
    ...jobLayoutViolations(file, text),
    ...permissionViolations(file, text),
    ...jobViolations(file, text),
    ...triggerViolations(file, text),
    ...pinViolations(file, text, true),
    ...checkoutViolations(file, text),
    ...scriptViolations(file, text, TRUSTED_IN_SCRIPT),
    ...secretViolations(file, text),
    ...continueViolations(file, text),
  ];
}

/** A local action takes no expression into a script at all: its inputs are the caller's values. */
export function actionViolations(file: string, text: string): Violation[] {
  return [
    ...layoutViolations(file, text),
    ...pinViolations(file, text, false),
    ...checkoutViolations(file, text),
    ...scriptViolations(file, text, undefined),
    ...secretViolations(file, text),
    ...continueViolations(file, text),
  ];
}

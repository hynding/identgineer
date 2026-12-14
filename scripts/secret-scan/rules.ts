// What a credential looks like, for the repository's secret scan (scripts/secret-scan/run.ts) and the
// tarball gate (scripts/tarball-gate/text-scan.ts). Every expression is linear in the line's length:
// no quantifier inside a repeated group, and every repetition that can meet the next part of the
// expression bounded, so a long minified line cannot stall a scan.

export interface SecretRule {
  readonly id: string;
  /** What was found, for a person: "a GitHub token". */
  readonly kind: string;
  readonly patterns: readonly RegExp[];
  /** For a rule that finds candidates: whether this one is a credential. */
  readonly accept?: (groups: Readonly<Record<string, string | undefined>>) => boolean;
}

export interface SecretFinding {
  readonly rule: string;
  readonly kind: string;
  /** Where the match starts, counted from 1. The secret itself is never part of a finding. */
  readonly column: number;
}

/** Name parts that say the value is a credential: `DB_PASSWORD`, `clientSecret`, `api-token`. */
const CREDENTIAL_WORDS = new Set([
  "password",
  "passwords",
  "passwd",
  "passphrase",
  "secret",
  "secrets",
  "token",
  "tokens",
  "apikey",
  "accesskey",
  "privatekey",
  "secretkey",
  "credential",
  "credentials",
  "authtoken",
  "accesstoken",
  "refreshtoken",
  "clientsecret",
]);
const PAIRS = new Set(["api key", "access key", "private key", "secret key", "auth key"]);

/** The words of a name, lower-cased: `clientSecret` and `CLIENT_SECRET` are both client, secret. */
function nameParts(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function namesCredential(name: string): boolean {
  const parts = nameParts(name);
  return parts.some(
    (part, index) => CREDENTIAL_WORDS.has(part) || PAIRS.has(`${part} ${parts[index + 1] ?? ""}`),
  );
}

/** Shannon entropy in bits per character. */
export function entropy(value: string): number {
  const counts = new Map<string, number>();
  for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const share = count / value.length;
    bits -= share * Math.log2(share);
  }
  return bits;
}

/** Random enough to be a generated credential, rather than a word, a placeholder or a pattern. */
const MINIMUM_ENTROPY = 3.5;

function looksGenerated(value: string): boolean {
  // A reference to a variable or a template is not a value.
  if (value.startsWith("$") || value.includes("${")) return false;
  return entropy(value) >= MINIMUM_ENTROPY;
}

export const SECRET_RULES: readonly SecretRule[] = [
  {
    id: "private-key",
    kind: "a private key",
    patterns: [/-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----/],
  },
  {
    id: "github-token",
    kind: "a GitHub token",
    patterns: [
      /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b/,
      /\bgithub_pat_[A-Za-z0-9_]{22,255}/,
    ],
  },
  { id: "npm-token", kind: "an npm token", patterns: [/\bnpm_[A-Za-z0-9]{36}\b/] },
  {
    id: "aws-access-key-id",
    kind: "an AWS access key id",
    patterns: [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  },
  { id: "slack-token", kind: "a Slack token", patterns: [/\bxox[abprs]-[A-Za-z0-9-]{10,255}/] },
  {
    id: "sk-key",
    kind: "an API key that starts with sk-",
    patterns: [/\bsk-[A-Za-z0-9_-]{32,255}/],
  },
  {
    id: "generic-assignment",
    kind: "a random-looking value given to a name that says it is a credential",
    patterns: [
      // name = "value", name: 'value', "name": "value", name := `value`; the value of the characters
      // credentials are made of, so that a URL or a list (`radius.sm|md|lg`) is not one
      /(?<![\w-])(?<name>[A-Za-z_][\w.-]{0,63})["']?[ \t]{0,4}(?::=|=>|[:=])[ \t]{0,4}(?<quote>["'`])(?<value>[\w+/=.~!@#%^&*,;?-]{20,4096})\k<quote>/,
      // NAME=value and name: value on a line of their own, as in .env, shell and YAML files; a value
      // of the characters credentials are made of, so that code (`password: check(input)`) is not one
      /^[ \t]{0,64}(?:export[ \t]{1,4})?(?<name>[A-Za-z_][\w.-]{0,63})[ \t]{0,4}[:=][ \t]{0,4}(?<value>[\w+/=.~-]{20,4096})[ \t]{0,64}(?:#.{0,4096})?$/,
    ],
    accept: ({ name, value }) =>
      name !== undefined && value !== undefined && namesCredential(name) && looksGenerated(value),
  },
];

/** Every credential on one line, by rule, with the column where it starts. */
export function findSecrets(line: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const rule of SECRET_RULES) {
    for (const pattern of rule.patterns) {
      const global = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`);
      for (const match of line.matchAll(global)) {
        if (rule.accept !== undefined && !rule.accept(match.groups ?? {})) continue;
        findings.push({ rule: rule.id, kind: rule.kind, column: match.index + 1 });
        break;
      }
    }
  }
  return findings;
}

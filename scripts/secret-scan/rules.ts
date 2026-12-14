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

/**
 * Words that make a name a credential's wherever they stand in one of its parts: `mysecret`,
 * `adminpassword`, `DB_PASSWORD2`, `stripeSecretKey`.
 */
const CREDENTIAL_WORDS = [
  "password",
  "passwd",
  "passphrase",
  "secret",
  "credential",
  "apikey",
  "accesskey",
  "privatekey",
  "authtoken",
  "accesstoken",
  "refreshtoken",
];
/** Words that do only as a whole part, since they are inside ordinary words (`tokenizer`). */
const CREDENTIAL_PARTS = new Set(["token", "tokens"]);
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
    (part, index) =>
      CREDENTIAL_WORDS.some((word) => part.includes(word)) ||
      CREDENTIAL_PARTS.has(part) ||
      PAIRS.has(`${part} ${parts[index + 1] ?? ""}`),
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

/** A value a person typed as a stand-in: few characters, or one unit repeated (`changemechangeme`). */
function isPlaceholder(value: string): boolean {
  if (new Set(value).size < 6) return true;
  for (let unit = 1; unit <= value.length / 2; unit += 1) {
    if (value.length % unit === 0 && value.slice(0, unit).repeat(value.length / unit) === value) {
      return true;
    }
  }
  return false;
}

const WORDS = /^(?:[a-z]{2,64}|\d{1,3})(?:[-_.](?:[a-z]{2,64}|\d{1,3})){1,64}$/;

/**
 * Whether a value given to a credential's name is one. As long as the tarball gate asked (32
 * characters), any value but a placeholder is; a shorter one must hold a digit, or mix cases with the
 * spread of a generated value. No floor on entropy alone: random hex often falls under one.
 */
function looksGenerated(value: string): boolean {
  if (isPlaceholder(value)) return false;
  // Lower-case words and small numbers joined by dashes, underscores or dots, as a test's mock
  // values are (`session-1.refresh-secret-1`). The gate never took a value with a dot, so only a
  // shorter one, or one with a dot, is read so.
  if ((value.length < 32 || value.includes(".")) && WORDS.test(value)) return false;
  if (value.length >= 32) return true;
  if (/\d/.test(value)) return true;
  return /[a-z]/.test(value) && /[A-Z]/.test(value) && entropy(value) >= 3.5;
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
      /(?<![A-Za-z0-9])(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b/,
      /(?<![A-Za-z0-9])github_pat_[A-Za-z0-9_]{22,255}/,
    ],
  },
  { id: "npm-token", kind: "an npm token", patterns: [/(?<![A-Za-z0-9])npm_[A-Za-z0-9]{36}\b/] },
  {
    id: "aws-access-key-id",
    kind: "an AWS access key id",
    patterns: [/(?<![A-Za-z0-9])(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  },
  {
    id: "slack-token",
    kind: "a Slack token",
    patterns: [/(?<![A-Za-z0-9])xox[abprs]-[A-Za-z0-9-]{10,255}/],
  },
  {
    id: "sk-key",
    kind: "an API key that starts with sk-",
    patterns: [/(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{32,255}/],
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
export function findSecrets(text: string): SecretFinding[] {
  // A file with Windows line ends leaves a carriage return on each line it is split into.
  const line = text.endsWith("\r") ? text.slice(0, -1) : text;
  const findings: SecretFinding[] = [];
  for (const rule of SECRET_RULES) {
    for (const pattern of rule.patterns) {
      const global = new RegExp(pattern.source, `${pattern.flags.replace("g", "")}g`);
      for (const match of line.matchAll(global)) {
        if (rule.accept !== undefined && !rule.accept(match.groups ?? {})) continue;
        findings.push({ rule: rule.id, kind: rule.kind, column: match.index + 1 });
      }
    }
  }
  return findings;
}

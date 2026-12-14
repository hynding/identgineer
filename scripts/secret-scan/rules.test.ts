import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { findSecrets, SECRET_RULES } from "./rules.ts";

// Every credential below is put together when the test runs, from pieces that are not one on their
// own, so this file never holds a string a secret scanner (this one, or GitHub's push protection)
// would take for a real credential.
const join = (...parts: string[]): string => parts.join("");
const repeatTo = (alphabet: string, length: number): string =>
  Array.from({ length }, (_, index) => alphabet[(index * 7) % alphabet.length] ?? "").join("");
const RANDOM62 = "Zq3vK8pT1mX6rB0nW4yH9cL2dF7gJ5sA";

const fake = {
  "private-key RSA": join("-----BEGIN ", "RSA PRIVATE KEY-----"),
  "private-key PKCS#8": join("-----BEGIN ", "PRIVATE KEY-----"),
  "private-key OpenSSH": join("-----BEGIN ", "OPENSSH PRIVATE KEY-----"),
  "private-key PGP": join("-----BEGIN ", "PGP PRIVATE KEY BLOCK-----"),
  "github-token classic": join("gh", "p_", repeatTo(RANDOM62, 36)),
  "github-token app": join("gh", "s_", repeatTo(RANDOM62, 36)),
  "github-token fine-grained": join(
    "github",
    "_pat_",
    repeatTo(RANDOM62, 22),
    "_",
    repeatTo(RANDOM62, 59),
  ),
  "npm-token": join("np", "m_", repeatTo(RANDOM62, 36)),
  "aws-access-key-id": join("AK", "IA", repeatTo("ABCDEFGHJKLMNPQRSTUVWXYZ234567", 16)),
  "slack-token": join("xo", "xb-", "1234567890-", repeatTo(RANDOM62, 24)),
  "sk-key": join("s", "k-", repeatTo(RANDOM62, 40)),
  "generic-assignment quoted": `const ${join("pass", "word")} = "${repeatTo(RANDOM62, 24)}";`,
  "generic-assignment JSON": `  "${join("client", "Secret")}": "${repeatTo(RANDOM62, 32)}",`,
  "generic-assignment camelCase": `const ${join("deploy", "Token")} = '${repeatTo(RANDOM62, 30)}';`,
  "generic-assignment pair": `${join("SIGNING_PRIVATE", "_KEY")}=${repeatTo(RANDOM62, 32)}`,
  "generic-assignment YAML": `${join("api", "_token")}: ${repeatTo(RANDOM62, 28)}`,
  "generic-assignment env": `${join("AWS_SECRET", "_ACCESS_KEY")}=${repeatTo(`${RANDOM62}/+`, 40)}`,
  "generic-assignment export": `export ${join("DB_PASS", "WORD")}='${repeatTo(RANDOM62, 20)}'`,
};

const expectedRule = (name: string): string => name.split(" ")[0] ?? "";

describe("findSecrets", () => {
  it.each(Object.entries(fake))("finds a planted %s", (name, line) => {
    const found = findSecrets(`  ${line}  `);
    expect(found.map((finding) => finding.rule)).toContain(expectedRule(name));
  });

  it("says where on the line it found the secret, and never quotes it", () => {
    const line = `x = 1; ${fake["npm-token"]}`;
    const [finding] = findSecrets(line);
    expect(finding?.column).toBe(line.indexOf(fake["npm-token"]) + 1);
    expect(JSON.stringify(finding)).not.toContain(fake["npm-token"]);
  });

  it.each([
    ["the word token", 'const token = "abc";'],
    ["a constant naming a storage key", "export const REFRESH_TOKEN_KEY = 'identgineer.refresh';"],
    ["prose", "// the access token is kept in memory only"],
    ["an empty password", 'const password = "";'],
    ["a short password", 'const password = "hunter2";'],
    ["a value taken from the environment", "const secret = process.env.IDG_SECRET;"],
    ["an interpolated value", "const token = `${prefix}${suffix}-and-more-text-here`;"],
    ["a variable reference in an env file", "API_TOKEN=${API_TOKEN_FROM_THE_VAULT_PLEASE}"],
    ["a low-entropy placeholder", 'password: "xxxxxxxxxxxxxxxxxxxxxxxxxxxx"'],
    ["a repeated word", 'secret = "changemechangemechangeme"'],
    ["a name that only contains the letters", 'const tokenizer = "abcdefghij0123456789klm";'],
    [
      "a subresource integrity hash",
      'integrity="sha384-oqVuAfXRKap7fdgcCY5uykM6+R9GqQ8K/uxy9rx7HNQlGYl1kPzQho1wx4JwY8wC"',
    ],
    [
      "a lockfile integrity",
      "    resolution: {integrity: sha512-1T1f+z+4tl9XD+m+0HBgWoL/nm0bOIffyWaUuUSBlFg/86IWvfx+wjNaO/ybU0AJzG9/Mi5hBUgGV6zCmWEN7Q==}",
    ],
    [
      "a commit pin",
      "      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1",
    ],
    ["code that passes a password on", "        password: isPassword(input.password),"],
    ["code that reads a token", "        result.accessToken = tokenText(fields.jwt);"],
    [
      "a list of names in Markdown",
      "Design tokens: `shape.radius.sm|md|lg|pill`; `border.width|style|color` and",
    ],
    [
      "a URL given to a token's name",
      'const tokenEndpoint = "https://auth.example.com/oauth2/v1/token";',
    ],
    ["a public key", join("-----BEGIN ", "PUBLIC KEY-----")],
    ["a prefix inside a longer word", join("my", "ghp_", repeatTo(RANDOM62, 36))],
  ])("does not report %s", (_name, line) => {
    expect(findSecrets(line)).toEqual([]);
  });

  it("names every rule it reports with a kind people can read", () => {
    const ids = SECRET_RULES.map((rule) => rule.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const rule of SECRET_RULES) expect(rule.kind).toMatch(/^an? /);
    for (const name of Object.keys(fake)) expect(ids).toContain(expectedRule(name));
  });
});

// A line built to make a backtracking regular expression take time: each rule must still answer in
// time linear in the line's length, so a minified file cannot stall the scan (or be used to).
describe("findSecrets on hostile lines", () => {
  const LENGTH = 200_000;
  const hostile = {
    letters: "a".repeat(LENGTH),
    "name characters": "password_".repeat(LENGTH / 9),
    "assignments without a value": "token=".repeat(LENGTH / 6),
    "open quotes": `secret = "${"a".repeat(LENGTH)}`,
    "key headers": "-----BEGIN ".repeat(LENGTH / 11),
    "token prefixes": "ghp_".repeat(LENGTH / 4),
    "spaces and colons": ": ".repeat(LENGTH / 2),
    "long values": `apiKey: ${"Zq3vK8".repeat(LENGTH / 6)}`,
  };

  // In a process of its own, stopped after ten seconds: a backtracking expression fails the test
  // instead of hanging the run.
  const MEASURE = `
    import { readFileSync } from "node:fs";
    import { findSecrets } from ${JSON.stringify(new URL("./rules.ts", import.meta.url).href)};
    const line = readFileSync(0, "utf8");
    const started = performance.now();
    findSecrets(line);
    process.stdout.write(String(performance.now() - started));
  `;

  it.each(Object.entries(hostile))(
    "answers for %s in under a second",
    (_name, line) => {
      const child = spawnSync(process.execPath, ["--input-type=module", "-e", MEASURE], {
        input: line,
        encoding: "utf8",
        timeout: 10_000,
      });
      expect(child.signal, "still running after ten seconds").toBeNull();
      expect(child.status, child.stderr).toBe(0);
      expect(Number(child.stdout)).toBeLessThan(1000);
    },
    15_000,
  );

  it("uses no regular expression with a quantifier inside a repeated group", () => {
    for (const rule of SECRET_RULES) {
      for (const pattern of rule.patterns) {
        expect(pattern.source, rule.id).not.toMatch(/\([^()]*[*+}][^()]*\)[*+{]/);
      }
    }
  });
});

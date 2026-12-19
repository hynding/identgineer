import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import requireVisiblePropertyName, {
  INVISIBLE_NAME,
  isVisiblePropertyName,
  type NameContext,
} from "../protected/src/middlewares/require-visible-property-name.ts";

// RequireVisiblePropertyName around Property's create and update routes, on Strapi, and its check
// held to strapi-php's (protected/app/Accounts/PropertyNames.php) and to the shared vectors the
// site's form and the property manager are held to. The answer names what is wrong in words, where
// the model's pattern would echo its regular expression.

const file = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const VECTORS = file("../../packages/tracking/src/testing/property-name-vectors.json");
const vectors = JSON.parse(readFileSync(VECTORS, "utf8")) as {
  names: { name: string; visible: boolean }[];
};

const contextOf = (body: unknown): NameContext & { status?: number; body: unknown } => ({
  request: { body },
  body: undefined,
});

const run = async (body: unknown) => {
  const context = contextOf(body);
  let passed = false;
  await requireVisiblePropertyName({}, { strapi: {} })(context, () => {
    passed = true;
    return Promise.resolve();
  });
  return { passed, status: context.status, body: context.body };
};

/** Names built from a seeded generator over visible, blank and invisible characters. */
const corpus = (): string[] => {
  const pieces = [
    "a",
    "é",
    "店",
    "😀",
    " ",
    "\t",
    "\u00a0",
    "\u3000",
    "\u200b",
    "\u200d",
    "\u2060",
    "\u00ad",
    "\u034f",
    "\u061c",
    "\u115f",
    "\u3164",
    "\ufe0f",
    "\ufeff",
    "\u2800",
    "\u202e",
    "\u0301",
    "\u0085",
    "\u0000",
    "\u{e0020}",
    "\u{e0100}",
    "\u{1d41a}",
  ];
  let state = 0x5eed;
  const random = () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0;
    return state / 4_294_967_296;
  };
  return Array.from({ length: 2000 }, () =>
    Array.from(
      { length: 1 + Math.floor(random() * 4) },
      () => pieces[Math.floor(random() * pieces.length)] ?? "",
    ).join(""),
  );
};

const php = spawnSync("php", ["-r", "echo PHP_VERSION;"], { encoding: "utf8" });
const hasPhp = php.status === 0;
const required = process.env.CI !== undefined && process.env.CI !== "";

describe("a property's name on its create and update routes, on Strapi", () => {
  it("holds a visible character as the shared vectors say", () => {
    for (const { name, visible } of vectors.names) {
      expect(isVisiblePropertyName(name), JSON.stringify(name)).toBe(visible);
    }
  });

  it("refuses a name with none, in words, before the controller", async () => {
    for (const { name, visible } of vectors.names) {
      const answer = await run({ data: { name, domain: "shop.example.com" } });
      if (visible) {
        expect(answer.passed, JSON.stringify(name)).toBe(true);
        continue;
      }
      expect([answer.passed, answer.status], JSON.stringify(name)).toEqual([false, 400]);
      expect(answer.body).toEqual({
        data: null,
        error: {
          status: 400,
          name: "ValidationError",
          message: INVISIBLE_NAME,
          details: {
            errors: [{ path: ["name"], message: INVISIBLE_NAME, name: "ValidationError" }],
          },
        },
      });
    }
    expect(INVISIBLE_NAME).toBe("name must hold a visible character");
  });

  it("leaves a body without a name, or a name that is not text, to the route's own checks", async () => {
    for (const body of [
      undefined,
      {},
      { data: {} },
      { data: { domain: "x.example.com" } },
      { data: { name: 42 } },
    ]) {
      expect((await run(body)).passed, JSON.stringify(body)).toBe(true);
    }
  });

  it.runIf(required)("has PHP on CI", () => {
    expect(hasPhp).toBe(true);
  });

  it.skipIf(!hasPhp)(
    "checks names as strapi-php does, over the vectors and a generated corpus",
    () => {
      const names = [...vectors.names.map((vector) => vector.name), ...corpus()];
      const directory = mkdtempSync(join(tmpdir(), "property-names-"));
      try {
        const input = join(directory, "names.json");
        writeFileSync(input, JSON.stringify(names));
        const result = spawnSync("php", [file("./property-name-php.php"), input], {
          encoding: "utf8",
          maxBuffer: 16 * 1024 * 1024,
        });
        if (result.status !== 0) throw new Error(`php failed: ${result.stderr}${result.stdout}`);
        const answers = JSON.parse(result.stdout) as { visible: boolean[]; message: string };
        expect(answers.message).toBe(INVISIBLE_NAME);
        const differences = names.flatMap((name, index) =>
          isVisiblePropertyName(name) === answers.visible[index] ? [] : [name],
        );
        expect(differences).toEqual([]);
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );
});

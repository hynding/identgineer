import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import emailExtension from "../protected/src/extensions/email/strapi-server.ts";
import requireVisiblePropertyName, {
  INVISIBLE_NAME,
  isVisiblePropertyName,
  refuseInvisiblePropertyNames,
  type NameContext,
  type NameSubscriber,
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
  await requireVisiblePropertyName()(context, () => {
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

const PROPERTY = "api::property.property";

/** Strapi enough for the extension's bootstrap, keeping every lifecycle subscriber. */
const fakeStrapi = () => {
  const subscribers: NameSubscriber[] = [];
  const strapi = {
    config: { get: (_key: string, fallback: string) => fallback },
    log: { error: () => undefined },
    db: {
      lifecycles: { subscribe: (subscriber: NameSubscriber) => subscribers.push(subscriber) },
      query: () => ({ findOne: () => Promise.resolve(null) }),
      queryBuilder: () => {
        throw new Error("no account is locked here");
      },
      transaction: <T>(work: () => Promise<T>) => work(),
    },
    store: () => ({
      get: () => Promise.resolve(null),
      set: () => Promise.resolve(null),
      delete: () => Promise.resolve(null),
    }),
    get: () => ({ extend: () => undefined }),
  };
  return { strapi, subscribers };
};

const writeOf = (data: Record<string, unknown>) => ({ params: { data }, state: {} });

describe("a property's name in any other write, on Strapi (its Content Manager)", () => {
  const subscriber = (): NameSubscriber => {
    const fake = fakeStrapi();
    refuseInvisiblePropertyNames(fake.strapi);
    const [only] = fake.subscribers;
    if (only === undefined) throw new Error("nothing subscribed");
    expect(only.models).toEqual([PROPERTY]);
    return only;
  };

  it("refuses a create or an update to a name with no visible character, in the route's words", async () => {
    const lifecycle = subscriber();
    for (const { name, visible } of vectors.names) {
      for (const write of [lifecycle.beforeCreate, lifecycle.beforeUpdate]) {
        const result = write(writeOf({ name, domain: "shop.example.com" }));
        if (visible) {
          await expect(result, JSON.stringify(name)).resolves.toBeUndefined();
          continue;
        }
        await expect(result, JSON.stringify(name)).rejects.toMatchObject({
          message: INVISIBLE_NAME,
          name: "ValidationError",
          status: 400,
          details: {
            errors: [{ path: ["name"], message: INVISIBLE_NAME, name: "ValidationError" }],
          },
        });
      }
    }
  });

  it("refuses a name with no visible character in a write of many properties", async () => {
    const lifecycle = subscriber();
    const rows = (name: string) => ({
      params: {
        data: [
          { name: "Shop", domain: "a.example.com" },
          { name, domain: "b.example.com" },
        ],
      },
      state: {},
    });
    await expect(lifecycle.beforeCreateMany(rows("\u200b"))).rejects.toMatchObject({
      message: INVISIBLE_NAME,
      status: 400,
    });
    await expect(lifecycle.beforeCreateMany(rows("Store"))).resolves.toBeUndefined();
    await expect(lifecycle.beforeUpdateMany(writeOf({ name: "\u3164" }))).rejects.toMatchObject({
      message: INVISIBLE_NAME,
      status: 400,
    });
    await expect(lifecycle.beforeUpdateMany(writeOf({ active: false }))).resolves.toBeUndefined();
  });

  it("leaves a write that names none, or not as text, to the model's own checks", async () => {
    const lifecycle = subscriber();
    for (const data of [{}, { domain: "x.example.com" }, { name: 42 }, { name: null }]) {
      await expect(lifecycle.beforeUpdate(writeOf(data))).resolves.toBeUndefined();
    }
  });

  it("is set up by the email plugin's extension at bootstrap", async () => {
    const fake = fakeStrapi();
    await emailExtension({}).bootstrap?.({ strapi: fake.strapi });
    expect(fake.subscribers.map((subscriber) => subscriber.models)).toContainEqual([PROPERTY]);
  });
});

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

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IdentityError } from "./identity-error.ts";
import { lazyModule } from "./lazy-module.ts";

// The modules a page fetches only when it changes the account's address or deletes the account.
const ON_DEMAND = [
  "lazy-operations.ts",
  "email-change-operations.ts",
  "account-deletion-operations.ts",
];

/** The modules `file` imports for their values; `import type` and `export type` bring none. */
const valueImports = (file: string): string[] => {
  const source = readFileSync(new URL(`./${file}`, import.meta.url), "utf8");
  const statements = source.matchAll(
    /^(?:import|export)\s+(?!type\b)[^;]*?from\s+"\.\/([\w-]+\.ts)"/gms,
  );
  return [...statements].map((match) => match[1] ?? "");
};

const reachedFrom = (entry: string): Set<string> => {
  const reached = new Set<string>();
  const visit = (file: string): void => {
    if (reached.has(file)) return;
    reached.add(file);
    for (const imported of valueImports(file)) visit(imported);
  };
  visit(entry);
  return reached;
};

describe("the operations loaded on demand", () => {
  it("are out of the client's static imports, which every page with the client fetches", () => {
    const reached = reachedFrom("index.ts");
    expect(reached.size).toBeGreaterThan(10);
    expect(ON_DEMAND.filter((file) => reached.has(file))).toEqual([]);
  });

  it("are imported by the client with import(), from one module", () => {
    const source = readFileSync(new URL("./identity-client.ts", import.meta.url), "utf8");
    expect(
      [...source.matchAll(/\bimport\("\.\/([\w-]+\.ts)"\)/g)].map((match) => match[1]),
    ).toEqual(["lazy-operations.ts"]);
  });
});

describe("lazyModule", () => {
  it("loads once, on first use, and shares the load between calls", async () => {
    const module = { value: 1 };
    const load = vi.fn(() => Promise.resolve(module));
    const loaded = lazyModule(load);
    expect(load).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([loaded(), loaded()]);
    expect(first).toBe(module);
    expect(second).toBe(module);
    await loaded();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("rejects a failed load with a network IdentityError, and tries again on the next use", async () => {
    const module = { value: 1 };
    const load = vi
      .fn<() => Promise<typeof module>>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"))
      .mockResolvedValueOnce(module);
    const loaded = lazyModule(load);
    const failure: unknown = await loaded().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(IdentityError);
    expect(failure).toMatchObject({ code: "network" });
    await expect(loaded()).resolves.toBe(module);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe("a client whose operations cannot be fetched", () => {
  afterEach(() => {
    vi.doUnmock("./lazy-operations.ts");
    vi.resetModules();
  });

  it("rejects each of them with a network IdentityError, and keeps the methods", async () => {
    vi.resetModules();
    vi.doMock("./lazy-operations.ts", () => {
      throw new TypeError("Failed to fetch dynamically imported module");
    });
    const { setup, PASSWORD } = await import("./test-harness.ts");
    const { client, signIn } = setup();
    await signIn();
    const calls = [
      () => client.deleteAccount({ password: PASSWORD }),
      () => client.requestEmailChange({ email: "new@example.com", password: PASSWORD }),
      () => client.pendingEmailChange(),
      () => client.resendEmailChange(),
      () => client.cancelEmailChange(),
      () => client.confirmEmailChange({ code: "code" }),
    ];
    for (const call of calls) {
      const failure: unknown = await call().catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(failure).toMatchObject({ name: "IdentityError", code: "network" });
    }
    expect(client.getState().status).toBe("signed-in");
  });
});

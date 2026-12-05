import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { createConsentController } from "./consent-controller.ts";
import { consentAskingStatement } from "./consent-bootstrap.ts";
import { STORAGE_KEYS } from "./storage-keys.ts";

const ATTRIBUTE = "data-asking";
const VERSION = 1;

interface Page {
  /** What is stored under the consent key, or `"throws"` for a storage the page may not read. */
  readonly stored?: string;
  readonly gpc?: unknown;
  readonly dnt?: unknown;
  /** Do Not Track on the window, or `"throws"` for a window whose property throws when read. */
  readonly windowDnt?: unknown;
  readonly msDnt?: unknown;
}

/** Runs the statement in a page of its own, as a head script, and says whether it marked the root. */
function marked(page: Page): boolean {
  const attributes = new Map<string, string>();
  const navigator = {
    globalPrivacyControl: page.gpc,
    doNotTrack: page.dnt,
    msDoNotTrack: page.msDnt,
  };
  const localStorage = {
    getItem: (key: string) => {
      if (page.stored === "throws") throw new Error("SecurityError");
      return key === STORAGE_KEYS.consent ? (page.stored ?? null) : null;
    },
  };
  const context: Record<string, unknown> = {
    navigator,
    localStorage,
    document: {
      documentElement: {
        setAttribute: (name: string, value: string) => attributes.set(name, value),
      },
    },
  };
  // The window, as the statement reads it; a contextified object would not run a getter.
  context.window = {
    get doNotTrack(): unknown {
      if (page.windowDnt === "throws") throw new Error("SecurityError");
      return page.windowDnt;
    },
  };
  runInNewContext(consentAskingStatement({ version: VERSION, attribute: ATTRIBUTE }), context);
  return attributes.get(ATTRIBUTE) === "";
}

/** Whether the tracker asks the same visitor: its state is unknown and no signal is set. */
function asks(page: Page): boolean {
  const controller = createConsentController({
    storage:
      page.stored === "throws"
        ? {
            getItem: () => {
              throw new Error("SecurityError");
            },
            setItem: () => undefined,
            removeItem: () => undefined,
          }
        : {
            getItem: (key) => (key === STORAGE_KEYS.consent ? (page.stored ?? null) : null),
            setItem: () => undefined,
            removeItem: () => undefined,
          },
    version: VERSION,
    now: () => 0,
    signals: () => {
      // The browser page reads the window's value apart, and takes one that throws as none.
      const windowDnt = page.windowDnt === "throws" ? undefined : page.windowDnt;
      const dnt = [page.dnt, windowDnt, page.msDnt].includes("1") ? "1" : page.dnt;
      return { globalPrivacyControl: page.gpc, doNotTrack: dnt };
    },
  });
  const { status } = controller.read();
  return status.state === "unknown" && status.reason === undefined;
}

const record = (fields: Readonly<Record<string, unknown>>) => JSON.stringify(fields);
const valid = { state: "denied", version: 1, decidedAt: 5 };

const PAGES: readonly (readonly [string, Page])[] = [
  ["nothing stored", {}],
  ["a refusal stored", { stored: record(valid) }],
  ["an agreement stored", { stored: record({ ...valid, state: "granted" }) }],
  ["a choice of another version", { stored: record({ ...valid, version: 2 }) }],
  ["a version as text", { stored: record({ ...valid, version: "1" }) }],
  ["an unknown state", { stored: record({ ...valid, state: "maybe" }) }],
  ["a state in capitals", { stored: record({ ...valid, state: "DENIED" }) }],
  ["an extra key", { stored: record({ ...valid, extra: 1 }) }],
  ["a missing key", { stored: record({ state: "denied", version: 1 }) }],
  ["a fractional time", { stored: record({ ...valid, decidedAt: 1.5 }) }],
  ["a negative time", { stored: record({ ...valid, decidedAt: -1 }) }],
  ["a time past the last date", { stored: record({ ...valid, decidedAt: 8_640_000_000_000_001 }) }],
  ["the last date", { stored: record({ ...valid, decidedAt: 8_640_000_000_000_000 }) }],
  ["a time as text", { stored: record({ ...valid, decidedAt: "5" }) }],
  ["an array", { stored: "[1,2,3]" }],
  ["null", { stored: "null" }],
  ["not JSON", { stored: "{state" }],
  ["a record too long", { stored: `${record(valid)}${" ".repeat(200)}` }],
  [
    "a record padded to the limit",
    { stored: `${record(valid)}${" ".repeat(200 - record(valid).length)}` },
  ],
  ["a prototype key", { stored: '{"__proto__":{"state":"denied"},"version":1,"decidedAt":5}' }],
  ["a storage that may not be read", { stored: "throws" }],
  ["Global Privacy Control", { gpc: true }],
  ["Global Privacy Control as text", { gpc: "true" }],
  ["Do Not Track", { dnt: "1" }],
  ["Do Not Track off", { dnt: "0" }],
  ["Do Not Track on the window", { windowDnt: "1" }],
  ["Do Not Track in the old name", { msDnt: "1" }],
  ["Do Not Track, with a window whose own value throws", { dnt: "1", windowDnt: "throws" }],
  ["a window whose Do Not Track throws, and nothing else", { windowDnt: "throws" }],
  ["Do Not Track as a number", { dnt: 1 }],
  ["a signal and a stored choice", { gpc: true, stored: record(valid) }],
];

describe("the consent statement of a head script", () => {
  it.each(PAGES)("agrees with the tracker on whether to ask, for %s", (_, page) => {
    expect(marked(page)).toBe(asks(page));
  });

  it("marks the root of a visitor with nothing stored and no signal, and of no other", () => {
    expect(marked({})).toBe(true);
    expect(marked({ stored: record(valid) })).toBe(false);
    expect(marked({ dnt: "1" })).toBe(false);
    expect(marked({ stored: "throws" })).toBe(true);
  });

  it("never throws, whatever the page lacks", () => {
    const statement = consentAskingStatement({ version: VERSION, attribute: ATTRIBUTE });
    expect(() => {
      runInNewContext(statement, {});
    }).not.toThrow();
  });

  it("names its storage key, version and attribute as given, as plain ES5", () => {
    const statement = consentAskingStatement({ version: 3, attribute: "data-x" });
    expect(statement).toContain(JSON.stringify(STORAGE_KEYS.consent));
    expect(statement).toContain("===3");
    expect(statement).toContain('"data-x"');
    expect(statement).not.toMatch(/=>|\blet\b|\bconst\b|`/);
  });

  it("refuses an attribute that is not a plain data attribute, or a version that is not a whole number", () => {
    expect(() => consentAskingStatement({ version: 1, attribute: 'x"y' })).toThrow(
      'The attribute "x\\"y" is not a data attribute of lower-case letters and hyphens',
    );
    expect(() => consentAskingStatement({ version: 1.5, attribute: "data-x" })).toThrow(
      "The consent version 1.5 is not a whole number",
    );
  });
});

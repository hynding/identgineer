import { describe, expect, it } from "vitest";
import { writeHostAttributes } from "./host-attributes";

/** An element's attributes, and every write made to them. */
function fakeHost(initial: Record<string, string>) {
  const attributes = new Map(Object.entries(initial));
  const writes: string[] = [];
  const host = {
    hasAttribute: (name: string) => attributes.has(name),
    getAttribute: (name: string) => attributes.get(name) ?? null,
    setAttribute: (name: string, value: string) => {
      writes.push(`set ${name}`);
      attributes.set(name, value);
    },
    removeAttribute: (name: string) => {
      writes.push(`remove ${name}`);
      attributes.delete(name);
    },
  };
  return { host: host as unknown as Element, attributes, writes };
}

describe("writeHostAttributes", () => {
  it("sets the attributes given a value and removes those given none", () => {
    const { host, attributes } = fakeHost({ "aria-selected": "true", "aria-disabled": "true" });
    writeHostAttributes(host, {
      "aria-selected": "false",
      "aria-disabled": undefined,
      tabindex: "-1",
    });
    expect(Object.fromEntries(attributes)).toEqual({ "aria-selected": "false", tabindex: "-1" });
  });

  it("leaves an attribute that already says the same untouched", () => {
    const { host, writes } = fakeHost({ tabindex: "0" });
    writeHostAttributes(host, { tabindex: "0", "aria-disabled": undefined });
    expect(writes).toEqual([]);
  });
});

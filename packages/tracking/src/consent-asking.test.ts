import { describe, expect, it } from "vitest";
import { followConsentAsking } from "./consent-asking.ts";
import type { ConsentApi, ConsentStatus } from "./tracker-types.ts";

const UNKNOWN: ConsentStatus = { state: "unknown", decidedAt: null };
const GRANTED: ConsentStatus = { state: "granted", decidedAt: 5 };
const DENIED: ConsentStatus = { state: "denied", decidedAt: 5 };
const SIGNAL: ConsentStatus = { state: "denied", reason: "gpc", decidedAt: null };

/** A consent whose status the test sets, and whose listeners it can count. */
function fakeConsent(initial: ConsentStatus) {
  let status = initial;
  const listeners = new Set<(status: ConsentStatus) => void>();
  const consent: ConsentApi = {
    get: () => status,
    grant: () => true,
    deny: () => true,
    reset: () => true,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return {
    consent,
    listeners,
    change(next: ConsentStatus) {
      status = next;
      for (const listener of listeners) listener(next);
    },
  };
}

/** An element that records its attributes. */
function fakeRoot() {
  const attributes = new Map<string, string>();
  return {
    attributes,
    setAttribute: (name: string, value: string) => attributes.set(name, value),
    removeAttribute: (name: string) => attributes.delete(name),
  };
}

describe("following whether the tracker asks for consent", () => {
  it("marks the root at once exactly when the tracker asks: nothing chosen and no signal", () => {
    for (const [status, asks] of [
      [UNKNOWN, true],
      [GRANTED, false],
      [DENIED, false],
      [SIGNAL, false],
    ] as const) {
      const root = fakeRoot();
      followConsentAsking(fakeConsent(status).consent, { attribute: "data-asking", root });
      expect(root.attributes.has("data-asking"), status.state).toBe(asks);
      if (asks) expect(root.attributes.get("data-asking")).toBe("");
    }
  });

  it("sets the mark when the choice is taken back or cleared elsewhere, and removes it when one is made", () => {
    const fake = fakeConsent(GRANTED);
    const root = fakeRoot();
    followConsentAsking(fake.consent, { attribute: "data-asking", root });
    expect(root.attributes.has("data-asking")).toBe(false);
    fake.change(UNKNOWN);
    expect(root.attributes.get("data-asking")).toBe("");
    fake.change(DENIED);
    expect(root.attributes.has("data-asking")).toBe(false);
    fake.change(UNKNOWN);
    fake.change(SIGNAL);
    expect(root.attributes.has("data-asking")).toBe(false);
  });

  it("stops following when told, and leaves the mark as it was", () => {
    const fake = fakeConsent(UNKNOWN);
    const root = fakeRoot();
    const stop = followConsentAsking(fake.consent, { attribute: "data-asking", root });
    expect(fake.listeners.size).toBe(1);
    stop();
    expect(fake.listeners.size).toBe(0);
    fake.change(GRANTED);
    expect(root.attributes.get("data-asking")).toBe("");
  });

  it("refuses an attribute that is not a plain data attribute", () => {
    expect(() =>
      followConsentAsking(fakeConsent(UNKNOWN).consent, { attribute: "onclick", root: fakeRoot() }),
    ).toThrow('The attribute "onclick" is not a data attribute of lower-case letters and hyphens');
  });
});

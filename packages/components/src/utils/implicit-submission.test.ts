import { describe, expect, it } from "vitest";
import {
  asksForImplicitSubmission,
  submitImplicitly,
  type ImplicitSubmissionKey,
} from "./implicit-submission";

const ENTER: ImplicitSubmissionKey = {
  key: "Enter",
  isTrusted: true,
  isComposing: false,
  defaultPrevented: false,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
};

describe("asksForImplicitSubmission", () => {
  it("is Enter the user pressed, with or without Shift", () => {
    expect(asksForImplicitSubmission(ENTER)).toBe(true);
  });

  it("is not a key a script dispatched, as a native input ignores it", () => {
    expect(asksForImplicitSubmission({ ...ENTER, isTrusted: false })).toBe(false);
  });

  it("is not another key, nor Enter while composing or once cancelled", () => {
    expect(asksForImplicitSubmission({ ...ENTER, key: "a" })).toBe(false);
    expect(asksForImplicitSubmission({ ...ENTER, isComposing: true })).toBe(false);
    expect(asksForImplicitSubmission({ ...ENTER, defaultPrevented: true })).toBe(false);
  });

  it("is not Enter with Control, Alt or Meta held, as in Chromium", () => {
    expect(asksForImplicitSubmission({ ...ENTER, ctrlKey: true })).toBe(false);
    expect(asksForImplicitSubmission({ ...ENTER, altKey: true })).toBe(false);
    expect(asksForImplicitSubmission({ ...ENTER, metaKey: true })).toBe(false);
  });
});

describe("submitImplicitly", () => {
  /** An idg-button as the form lists it, with the inner control an activation clicks. */
  const idgButton = (state: { disabled?: boolean; loading?: boolean; unavailable?: boolean }) => {
    const clicks: string[] = [];
    const button = {
      localName: "idg-button",
      type: "submit",
      href: undefined,
      loading: state.loading ?? false,
      unavailable: state.unavailable ?? false,
      hasAttribute: () => false,
      matches: (selector: string) => selector === ":disabled" && state.disabled === true,
      shadowRoot: {
        querySelector: () => ({ click: () => clicks.push("control") }),
      },
    };
    return { button, clicks };
  };

  const formOf = (...elements: unknown[]) => {
    const submitted: string[] = [];
    const form = {
      elements,
      requestSubmit: () => submitted.push("form"),
    } as unknown as HTMLFormElement;
    return { form, submitted };
  };

  it("clicks an idg-button that is the default button", () => {
    const { button, clicks } = idgButton({});
    const { form, submitted } = formOf(button);
    submitImplicitly(form);
    expect(clicks).toEqual(["control"]);
    expect(submitted).toEqual([]);
  });

  it.each([{ disabled: true }, { loading: true }, { unavailable: true }])(
    "stops at a default button that cannot act (%j), and submits nothing",
    (state) => {
      const { button, clicks } = idgButton(state);
      const { form, submitted } = formOf(button);
      submitImplicitly(form);
      expect(clicks).toEqual([]);
      expect(submitted).toEqual([]);
    },
  );
});

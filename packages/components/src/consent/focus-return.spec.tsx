import { afterEach, describe, expect, it, vi } from "vitest";
import { returnFocus } from "./focus-return";

function page(markup: { main?: boolean } = {}) {
  const target = document.createElement("button");
  const main = document.createElement("main");
  document.body.append(target);
  if (markup.main === true) document.body.append(main);
  return { target, main };
}

afterEach(() => {
  for (const child of Array.from(document.body.childNodes)) child.remove();
});

describe("returnFocus", () => {
  it("focuses the element that had focus before, when it is still on the page", () => {
    const { target } = page({ main: true });
    const focus = vi.spyOn(target, "focus");
    expect(returnFocus(target, document)).toBe("previous");
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("goes to the main landmark when that element is gone, and leaves no tabindex behind", () => {
    const { target, main } = page({ main: true });
    target.remove();
    const focus = vi.spyOn(main, "focus").mockImplementation(() => {
      expect(main.getAttribute("tabindex")).toBe("-1");
    });
    expect(returnFocus(target, document)).toBe("main");
    expect(focus).toHaveBeenCalledTimes(1);
    main.dispatchEvent(new Event("blur"));
    expect(main.hasAttribute("tabindex")).toBe(false);
  });

  it("keeps a tabindex the landmark already had", () => {
    const { main } = page({ main: true });
    main.setAttribute("tabindex", "0");
    vi.spyOn(main, "focus").mockImplementation(() => undefined);
    returnFocus(undefined, document);
    main.dispatchEvent(new Event("blur"));
    expect(main.getAttribute("tabindex")).toBe("0");
  });

  it("finds a landmark marked with role=main", () => {
    const target = document.createElement("div");
    target.setAttribute("role", "main");
    document.body.append(target);
    const focus = vi.spyOn(target, "focus").mockImplementation(() => undefined);
    expect(returnFocus(undefined, document)).toBe("main");
    expect(focus).toHaveBeenCalled();
  });

  // A page shell (idg-layout) draws the landmark in its own shadow tree, where a query of the
  // document does not reach.
  it("finds a landmark inside a shadow tree, however deep", () => {
    const shell = document.createElement("div");
    const inner = document.createElement("div");
    document.body.append(shell);
    shell.attachShadow({ mode: "open" }).append(inner);
    const main = document.createElement("main");
    inner.attachShadow({ mode: "open" }).append(main);
    const focus = vi.spyOn(main, "focus").mockImplementation(() => undefined);
    expect(returnFocus(undefined, document)).toBe("main");
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("takes the page's own landmark before one in a shadow tree", () => {
    const shell = document.createElement("div");
    document.body.append(shell);
    const inner = document.createElement("main");
    shell.attachShadow({ mode: "open" }).append(inner);
    const { main } = page({ main: true });
    const focuses = [vi.spyOn(main, "focus"), vi.spyOn(inner, "focus")];
    for (const spy of focuses) spy.mockImplementation(() => undefined);
    returnFocus(undefined, document);
    expect(focuses.map((spy) => spy.mock.calls.length)).toEqual([1, 0]);
  });

  it("leaves focus on the body when there is neither", () => {
    page();
    expect(returnFocus(undefined, document)).toBe("body");
  });

  it("never throws, whatever it was given", () => {
    expect(() => returnFocus({}, document)).not.toThrow();
  });
});

import { describe, expect, it } from "vitest";
import { fitsControl, holdsControl } from "./catalogue.ts";
import { readPageMessage, sandboxMessage } from "./protocol.ts";
import { checkSlots } from "./slot-content.ts";
import { checkState, decodeState, tryEdit, type SandboxState } from "./state.ts";
import { BUTTON, CATALOGUE, ICON } from "./test-catalogue.ts";

// A control character cannot be kept: a parser of markup drops a NUL and turns a carriage return
// into a line feed, and a compiler of templates that makes a long static tree a string does the
// same, so what a snippet says would not be what the frame draws. The sandbox refuses every C0
// control but the tab and the line feed, and the delete character, wherever it refuses half a
// character: in the state, in an edit, and on both sides of the frame's protocol.

const REFUSED = [
  "\u0000",
  "\u0001",
  "\u0008",
  "\u000B",
  "\u000C",
  "\r",
  "\u001B",
  "\u001F",
  "\u007F",
];
const KEPT = ["\t", "\n", " ", "\u0085", " ", "é", "\u{1F600}"];

const open = { tag: "idg-button", props: {}, slots: {} } as unknown as SandboxState;
const edit = (kind: string, rest: object) =>
  ({ tag: "idg-button", drawnIn: 0, kind, ...rest }) as never;

describe("a control character in the sandbox's texts", () => {
  it("is told from the tab and the line feed, and from the characters near them", () => {
    for (const text of REFUSED) expect(holdsControl(`a${text}b`)).toBe(true);
    for (const text of KEPT) expect(holdsControl(`a${text}b`)).toBe(false);
  });

  it("is not a value of a text control", () => {
    const label = BUTTON.props.find((prop) => prop.control.kind === "text");
    expect(label).toBeDefined();
    for (const text of REFUSED)
      expect(fitsControl(label?.control as never, `a${text}`)).toBe(false);
    for (const text of KEPT) expect(fitsControl(label?.control as never, `a${text}`)).toBe(true);
  });

  it("is not in a state's text, a block's text or a block's property, and an address holding one is dropped", () => {
    for (const text of REFUSED) {
      expect(checkState({ ...open, slots: { "": [`a${text}`] } }, CATALOGUE)).toBeUndefined();
      const card = CATALOGUE.components.find((entry) => entry.tag === "idg-card") ?? ICON;
      expect(checkSlots({ "": [`a${text}`] }, card, CATALOGUE)).toBeUndefined();
      expect(
        checkSlots({ "": [{ tag: "strong", props: {}, children: [`a${text}`] }] }, card, CATALOGUE),
      ).toBeUndefined();
      const fragment = `component=idg-button&slot=${encodeURIComponent(`a${text}`)}`;
      const decoded = decodeState(fragment, CATALOGUE, ICON);
      expect(JSON.stringify(decoded.state.slots)).not.toContain(`a${text}`);
      expect(decoded.dropped).toBeGreaterThan(0);
    }
    for (const text of KEPT) {
      expect(checkState({ ...open, slots: { "": [`a${text}`] } }, CATALOGUE)).toBeDefined();
    }
  });

  it("is refused whole by an edit of a text or of a property, with a reason of its own", () => {
    for (const text of REFUSED) {
      expect(
        tryEdit(
          open,
          edit("content", { slot: "", edit: { op: "add", node: `a${text}` } }),
          CATALOGUE,
          0,
        ),
      ).toEqual({ refused: "control" });
      expect(
        tryEdit(open, edit("prop", { name: "label", value: `a${text}` }), CATALOGUE, 0),
      ).toEqual({ refused: "control" });
    }
  });

  it("is refused by the frame, which draws nothing for a state that holds one", () => {
    const message = (state: unknown) =>
      sandboxMessage({ type: "render", variation: {}, preview: state, draw: 1, fresh: true });
    const clean = readPageMessage(
      message({ tag: "idg-button", props: { label: "a" }, slots: {} }),
      CATALOGUE,
    );
    expect(clean?.type).toBe("render");
    for (const text of REFUSED) {
      const read = readPageMessage(
        message({ tag: "idg-button", props: { label: `a${text}` }, slots: {} }),
        CATALOGUE,
      );
      expect(read === undefined || read.type === "refused").toBe(true);
    }
  });
});

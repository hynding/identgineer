import { describe, expect, it } from "vitest";
import type { CatalogueEntry } from "./catalogue.ts";
import { SANDBOX_PROTOCOL, SANDBOX_PROTOCOL_VERSION } from "./protocol.ts";
import { renderMessage } from "./render-message.ts";
import { startState } from "./state.ts";

const BUTTON: CatalogueEntry = {
  tag: "idg-button",
  summary: "A button.",
  group: "Controls",
  props: [],
  uncontrolled: [],
  events: [],
  defaultSlot: true,
  slots: [{ name: "", description: "", content: "label" }],
  start: { props: {}, slots: {} },
};

describe("the page's render message, with a preview seen differently from the page", () => {
  const PAGE = {
    theme: "aurora",
    design: "flat",
    layout: "top-bar",
    ux: "comfortable",
    scheme: "light",
  } as const;
  const OPEN = startState(BUTTON);
  const seen = (look: object) => ({ ...OPEN, ...look });

  it("keeps version 2 of the protocol: no message changes its shape", () => {
    expect(SANDBOX_PROTOCOL_VERSION).toBe(2);
    expect(renderMessage(PAGE, OPEN, 4, true)).toEqual({
      protocol: SANDBOX_PROTOCOL,
      version: 2,
      type: "render",
      variation: PAGE,
      preview: { tag: "idg-button", props: {}, slots: {} },
      draw: 4,
      fresh: true,
    });
  });

  it("carries the page's variation where the preview sets nothing, and the preview's where it does", () => {
    expect(renderMessage(PAGE, OPEN, 1, false).variation).toEqual(PAGE);
    expect(
      renderMessage(PAGE, seen({ variation: { design: "glass", scheme: "dark" } }), 1, false)
        .variation,
    ).toEqual({ ...PAGE, design: "glass", scheme: "dark" });
    expect(
      renderMessage(PAGE, seen({ variation: { scheme: "system" } }), 1, false).variation.scheme,
    ).toBe("system");
  });

  it("sends the frame no width and no variation inside the preview: it draws the component alone", () => {
    const message = renderMessage(
      PAGE,
      seen({ variation: { theme: "ember" }, width: 320 }),
      1,
      false,
    );
    expect(Object.keys(message.preview).sort()).toEqual(["props", "slots", "tag"]);
    expect(JSON.stringify(message)).not.toContain("320");
  });
});

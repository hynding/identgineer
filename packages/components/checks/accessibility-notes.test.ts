import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ACCESSIBILITY_TAGS,
  accessibilityNotesOf,
  missingAccessibilityNotes,
} from "./accessibility-notes";

const COMPLETE = `
/**
 * A thing.
 *
 * @slot - The label.
 * @a11yRole A native button.
 * @a11yKeyboard Tab focuses it, and Enter or Space
 *   activates it.
 * @a11yName Its text.
 * @a11yAuthor Give it text.
 */
@Component({
  tag: "idg-thing",
})
export class IdgThing {}
`;

describe("the accessibility notes a component's doc comment carries", () => {
  it("reads each tag's text, a wrapped one on one line", () => {
    expect(accessibilityNotesOf(COMPLETE)).toEqual({
      a11yRole: "A native button.",
      a11yKeyboard: "Tab focuses it, and Enter or Space activates it.",
      a11yName: "Its text.",
      a11yAuthor: "Give it text.",
    });
  });

  it("names each tag a component lacks", () => {
    const source = COMPLETE.replace(" * @a11yName Its text.\n", "").replace(
      "@a11yAuthor Give it text.",
      "@a11yAuthor",
    );
    expect(missingAccessibilityNotes(source)).toEqual(["a11yName", "a11yAuthor"]);
  });

  it("finds none missing in a complete comment and every tag in one with none", () => {
    expect(missingAccessibilityNotes(COMPLETE)).toEqual([]);
    expect(missingAccessibilityNotes("/** A thing. */\n@Component({ tag: 'idg-x' })")).toEqual([
      ...ACCESSIBILITY_TAGS,
    ]);
  });

  it("reads only the comment of the component, not a note elsewhere in the file", () => {
    const source = `${COMPLETE.replace(/ \* @a11y.*\n( \* {3}.*\n)?/g, "")}\n// @a11yRole elsewhere\n`;
    expect(missingAccessibilityNotes(source)).toEqual([...ACCESSIBILITY_TAGS]);
  });
});

const COMPONENTS = fileURLToPath(new URL("../src/components", import.meta.url));
const components = readdirSync(COMPONENTS, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => ({
    name: entry.name,
    source: readFileSync(join(COMPONENTS, entry.name, `${entry.name}.tsx`), "utf8"),
  }));

describe("every component's source", () => {
  it("finds the components, so the check cannot pass on nothing", () => {
    expect(components.length).toBeGreaterThanOrEqual(60);
  });

  it.each(components.map(({ name, source }) => [name, source] as const))(
    "%s documents its accessibility: role, keyboard, name and what the author supplies",
    (_name, source) => {
      expect(missingAccessibilityNotes(source)).toEqual([]);
    },
  );
});

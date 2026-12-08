/**
 * The accessibility notes of a component: four custom tags in the doc comment of its class, which
 * Stencil carries into `docs.json` as they are, so the reference pages and the sandbox show the
 * text that sits beside the code it describes.
 *
 * - `@a11yRole`: the role and semantics the element exposes.
 * - `@a11yKeyboard`: what the keyboard does.
 * - `@a11yName`: how the element is named, and what it announces.
 * - `@a11yAuthor`: what the author using it must supply.
 */
export const ACCESSIBILITY_TAGS = ["a11yRole", "a11yKeyboard", "a11yName", "a11yAuthor"] as const;

export type AccessibilityTag = (typeof ACCESSIBILITY_TAGS)[number];

/** The doc comment directly above the `@Component` decorator, without its asterisks. */
function componentComment(source: string): string {
  const match = /\/\*\*((?:(?!\*\/)[\s\S])*)\*\/\s*@Component\(/.exec(source);
  return (match?.[1] ?? "").replace(/^\s*\* ?/gm, "");
}

/** The text of each note the comment has, a wrapped tag joined to one line. */
export function accessibilityNotesOf(source: string): Partial<Record<AccessibilityTag, string>> {
  const comment = componentComment(source);
  const notes: Partial<Record<AccessibilityTag, string>> = {};
  for (const tag of ACCESSIBILITY_TAGS) {
    const match = new RegExp(`^@${tag}\\b([\\s\\S]*?)(?=^@\\w|$(?![\\s\\S]))`, "m").exec(comment);
    const text = (match?.[1] ?? "").replace(/\s+/g, " ").trim();
    if (text !== "") notes[tag] = text;
  }
  return notes;
}

/** The notes a component's source lacks, in the order of the tags. */
export function missingAccessibilityNotes(source: string): AccessibilityTag[] {
  const notes = accessibilityNotesOf(source);
  return ACCESSIBILITY_TAGS.filter((tag) => notes[tag] === undefined);
}

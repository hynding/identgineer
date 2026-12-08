import { h, type FunctionalComponent } from "@stencil/core";
import type { CatalogueEntry } from "../../sandbox/catalogue";

/** Text with each pair of backticks read as code, as the reference pages read a doc comment. */
function withCode(text: string) {
  return text
    .split(/`([^`]+)`/)
    .map((part, index) => (index % 2 === 1 ? <code>{part}</code> : part));
}

interface AccessibilityNotesProps {
  readonly entry: CatalogueEntry;
}

/**
 * What the component's source says of its accessibility, the text its reference page shows: its
 * role, its keyboard, how it is named and what its author supplies. Nothing is drawn for an entry
 * without notes.
 */
export const AccessibilityNotes: FunctionalComponent<AccessibilityNotesProps> = ({ entry }) => {
  const notes = entry.accessibility;
  if (notes === undefined) return null;
  return (
    <section class="sandbox-panel sandbox-accessibility" aria-labelledby="sandbox-accessibility">
      <h3 id="sandbox-accessibility">Accessibility</h3>
      <dl>
        <dt>Role and semantics</dt>
        <dd>{withCode(notes.role)}</dd>
        <dt>Keyboard</dt>
        <dd>{withCode(notes.keyboard)}</dd>
        <dt>Name</dt>
        <dd>{withCode(notes.name)}</dd>
        <dt>What you supply</dt>
        <dd>{withCode(notes.author)}</dd>
      </dl>
    </section>
  );
};

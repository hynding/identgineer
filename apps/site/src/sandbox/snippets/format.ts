/** The width a snippet's element is kept within where it can be: longer lines scroll in the panel. */
const WIDTH = 80;
const STEP = "  ";

export interface ElementParts {
  readonly tag: string;
  /** Each attribute or binding as written, one string each. */
  readonly attributes: readonly string[];
  /** The children as written, inline, or a block of elements alone that begins with a line break. */
  readonly children: string;
  /** Written `<tag />` when it has no children. */
  readonly selfClosing: boolean;
}

/** Each line of a block indented by that many levels. */
export function indented(code: string, levels: number): string {
  const prefix = STEP.repeat(levels);
  return code
    .split("\n")
    .map((line) => (line === "" ? line : prefix + line))
    .join("\n");
}

/**
 * An element on one line where it fits, otherwise with an attribute to a line. Its children stay
 * on the line of the tag that closes the opening, never on a line of their own, because a line of
 * their own would add whitespace to text a template reads as it is written. Children that begin
 * with a line break are a block of elements alone, which every template but HTML's reads without
 * the whitespace between them: they stand one to a line, indented.
 */
export function formatElement(parts: ElementParts, levels = 0): string {
  const { tag, attributes, children, selfClosing } = parts;
  const empty = children === "";
  const opening = [`<${tag}`, ...attributes].join(" ");
  const closing = empty && selfClosing ? " />" : `>${children}</${tag}>`;
  const oneLine = opening + closing;
  const firstLine = children.startsWith("\n") ? `${opening}>` : oneLine;
  const lines =
    attributes.length === 0 || firstLine.length + levels * STEP.length <= WIDTH
      ? oneLine
      : [`<${tag}`, ...attributes.map((attribute) => STEP + attribute), closing.trimStart()].join(
          "\n",
        );
  return indented(lines, levels);
}

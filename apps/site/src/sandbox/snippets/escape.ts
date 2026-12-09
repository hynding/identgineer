/**
 * Every value of a snippet is written for the syntax it lands in, by one of these functions. A
 * value a syntax can take as it is, is written as it is; any other is written in a form that
 * syntax reads back as the same characters (an entity, a character reference or an escape in a
 * string of a script), never one that it would read as markup or as an expression.
 */

/** Controls a parser would drop or change (a carriage return becomes a line feed), but not tab and line feed. */
// eslint-disable-next-line no-control-regex -- the characters a parser changes
const HTML_CONTROLS = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

function characterReference(control: string): string {
  return `&#${String(control.charCodeAt(0))};`;
}

/**
 * A value inside a double-quoted attribute of HTML, and of the templates of Vue and Angular, which
 * read the same entities there. The ampersand goes first so no entity written here is escaped twice.
 */
export function htmlAttributeValue(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replace(HTML_CONTROLS, characterReference);
}

/** Text between the tags of HTML, and of the templates of Vue and Angular. */
export function htmlText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(HTML_CONTROLS, characterReference);
}

export function codeUnit(character: string): string {
  return `\\u${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
}

const NAMED_ESCAPES: Readonly<Record<string, string>> = {
  "\\": "\\\\",
  "\n": "\\n",
  "\r": "\\r",
  "\t": "\\t",
};

/**
 * A string literal of a script, in the quote given: the quote, the backslash and every control are
 * escaped, the line and paragraph separators and a lone surrogate by their code units, and every
 * character of `alsoEscape` as one too, for a literal that sits where a template would read its
 * characters first (`{{ }}` in text, an attribute's quote). Code units are the one escape that
 * script, JSX and the expressions of Vue and Angular all read.
 */
export function jsStringLiteral(value: string, quote: '"' | "'", alsoEscape = ""): string {
  let literal = quote;
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    const named = NAMED_ESCAPES[character];
    if (named !== undefined) literal += named;
    else if (character === quote) literal += `\\${quote}`;
    else if (alsoEscape.includes(character)) literal += codeUnit(character);
    else if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) literal += codeUnit(character);
    else if (code === 0x2028 || code === 0x2029) literal += codeUnit(character);
    else if (code >= 0xd800 && code <= 0xdfff) literal += codeUnit(character);
    else literal += character;
  }
  return literal + quote;
}

/** A JSX string attribute reads entities and has no escape, so it takes none of these. */
const PLAIN_JSX_STRING = /^[^"&\\\p{Cc}\p{Cs}\u2028\u2029]*$/u;
/** JSX text is not read as text where it holds a brace, an angle bracket or an entity's start. */
const PLAIN_JSX_TEXT = /^[^{}<>&\p{Cc}\p{Cs}\u2028\u2029]*$/u;
/** A static attribute of an Angular template is read for interpolation (`{{`) and entities. */
const PLAIN_ANGULAR_ATTRIBUTE = /^[^{}&"'`\\<>\p{Cc}\p{Cs}\u2028\u2029]*$/u;
/** Angular's text is read for interpolation, control flow (`@`, braces), entities and tags. */
const PLAIN_ANGULAR_TEXT = /^[^{}&<>@\p{Cc}\p{Cs}\u2028\u2029]*$/u;

export function isPlainJsxString(value: string): boolean {
  return PLAIN_JSX_STRING.test(value);
}

export function isPlainJsxText(value: string): boolean {
  return PLAIN_JSX_TEXT.test(value);
}

export function isPlainAngularAttribute(value: string): boolean {
  return PLAIN_ANGULAR_ATTRIBUTE.test(value);
}

export function isPlainAngularText(value: string): boolean {
  return PLAIN_ANGULAR_TEXT.test(value);
}

// The Mongolian vowel separator is whitespace to that compiler and not to `\s`.
const SPACE = "[\\s\\u180e]";
const EDGE_OR_REPEATED_SPACE = new RegExp(`^${SPACE}|${SPACE}$|${SPACE}${SPACE}`);

/** Whitespace a template's compiler trims or condenses, which would change the text it draws. */
export function hasEdgeOrRepeatedSpace(value: string): boolean {
  return EDGE_OR_REPEATED_SPACE.test(value);
}

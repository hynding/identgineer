// The check of a property's name, in a module that imports nothing: a page that only checks a
// name (the site's property form) loads this alone, not the property manager and the dashboard's
// records it is built on.

/** Property.name's maxLength in cms/camis.json, counted in UTF-16 units as Strapi counts. */
export const MAX_PROPERTY_NAME_LENGTH = 80;

// What reads as nothing in a name: controls and white space up to U+00A0, then the
// default-ignorable characters (zero-width spaces, direction marks, a soft hyphen, fillers,
// variation selectors, tags, shorthand format controls), the other white space, the blank braille
// pattern and the object replacement character, and below, marks and format characters. The CMS
// refuses a name of these alone (RequireVisiblePropertyName, testing/property-name-vectors.json).
const INVISIBLE: readonly (readonly [number, number])[] = [
  [0x0000, 0x0020],
  [0x007f, 0x00a0],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x1680, 0x1680],
  [0x17b4, 0x17b5],
  [0x180b, 0x180f],
  [0x2000, 0x200f],
  [0x2028, 0x202f],
  [0x205f, 0x206f],
  [0x2800, 0x2800],
  [0x3000, 0x3000],
  [0x3164, 0x3164],
  [0xfe00, 0xfe0f],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff0, 0xfffc],
  [0x1bca0, 0x1bca3],
  [0xe0000, 0xe0fff],
];

// A mark has no base character to sit on alone, and a format character shows nothing itself.
const MARK_OR_FORMAT = /^[\p{M}\p{Cf}]$/u;

const isInvisible = (character: string): boolean => {
  const point = character.codePointAt(0) ?? 0;
  return (
    INVISIBLE.some(([first, last]) => point >= first && point <= last) ||
    MARK_OR_FORMAT.test(character)
  );
};

/** Whether a property's name holds a character a reader sees, as the CMS requires. */
export function isVisiblePropertyName(name: string): boolean {
  // Code point by code point: a character beyond U+FFFF is one range lookup, not two halves.
  for (const character of name) if (!isInvisible(character)) return true;
  return false;
}

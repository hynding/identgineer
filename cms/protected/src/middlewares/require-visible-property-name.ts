// Ring 2 middleware — hand-written. Strapi runs it around Property's create and update routes
// (global::require-visible-property-name), before the controller. A name must hold a character a
// reader sees: one of white space, controls and default-ignorable characters alone (zero-width
// spaces, direction marks, a soft hyphen, fillers, variation selectors, tags) reads as no name. The
// model's pattern refuses most such names too, but answers with its regular expression, and cannot
// name a character outside the basic plane, as Strapi tests it without the u flag; this answers in
// words first. strapi-php's half is app/Hooks/RequireVisiblePropertyName.php, held to the same
// vectors (packages/tracking/src/testing/property-name-vectors.json).

/** The refusal of a name with no visible character. */
export const INVISIBLE_NAME = "name must hold a visible character";

// What reads as nothing: controls and white space up to U+00A0, then the default-ignorable
// characters, the other white space and the blank braille pattern, as code point ranges.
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
  [0xfff0, 0xfffb],
  [0xe0000, 0xe0fff],
];

const isInvisible = (character: string): boolean => {
  const point = character.codePointAt(0) ?? 0;
  return INVISIBLE.some(([first, last]) => point >= first && point <= last);
};

/** Whether a name holds a character a reader sees. */
export function isVisiblePropertyName(name: string): boolean {
  // Code point by code point: a character beyond U+FFFF is one range lookup, not two halves.
  for (const character of name) if (!isInvisible(character)) return true;
  return false;
}

/** The part of Koa's context the middleware reads and writes. */
export interface NameContext {
  readonly request: { readonly body?: unknown };
  status?: number;
  body: unknown;
}

const nameOf = (body: unknown): unknown =>
  (body as { data?: { name?: unknown } | null } | null | undefined)?.data?.name;

export default () =>
  async (context: NameContext, next: () => Promise<unknown>): Promise<void> => {
    const name = nameOf(context.request.body);
    // No name, or one that is not text, is the route's own validation's to answer.
    if (typeof name !== "string" || isVisiblePropertyName(name)) {
      await next();
      return;
    }
    context.status = 400;
    context.body = {
      data: null,
      error: {
        status: 400,
        name: "ValidationError",
        message: INVISIBLE_NAME,
        details: { errors: [{ path: ["name"], message: INVISIBLE_NAME, name: "ValidationError" }] },
      },
    };
  };

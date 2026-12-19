// Ring 2 middleware — hand-written. Strapi runs it around Property's create and update routes
// (global::require-visible-property-name), before the controller. A name must hold a character a
// reader sees: one of white space, controls, default-ignorable characters (zero-width spaces,
// direction marks, a soft hyphen, fillers, variation selectors, tags), marks, format characters and
// the object replacement character alone reads as no name. The model declares no pattern for it,
// which strapi-php's admin form would test byte by byte; this answers in words, and
// refuseInvisiblePropertyNames below refuses every other write. strapi-php's half is
// app/Hooks/RequireVisiblePropertyName.php with app/Accounts/PropertyNames.php, held to the same
// vectors (packages/tracking/src/testing/property-name-vectors.json).

/** The refusal of a name with no visible character. */
export const INVISIBLE_NAME = "name must hold a visible character";

// What reads as nothing: controls and white space up to U+00A0, then the default-ignorable
// characters, the other white space, the blank braille pattern and the object replacement
// character, as code point ranges.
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

/** Whether a name holds a character a reader sees. */
export function isVisiblePropertyName(name: string): boolean {
  // Code point by code point: a character beyond U+FFFF is one range lookup, not two halves.
  for (const character of name) if (!isInvisible(character)) return true;
  return false;
}

const PROPERTY = "api::property.property";

/**
 * A database lifecycle event of a create or an update, as Strapi's query engine passes it: one
 * row's data, or, for createMany, each row's.
 */
export interface NameEvent {
  readonly params: { readonly data?: Record<string, unknown> | readonly Record<string, unknown>[] };
}

export interface NameSubscriber {
  readonly models: readonly string[];
  readonly beforeCreate: (event: NameEvent) => Promise<void>;
  readonly beforeUpdate: (event: NameEvent) => Promise<void>;
  readonly beforeCreateMany: (event: NameEvent) => Promise<void>;
  readonly beforeUpdateMany: (event: NameEvent) => Promise<void>;
}

/** The part of Strapi 5 the lifecycle needs. Restated, as Strapi is not installed here. */
export interface NameStrapiLike {
  readonly db: { readonly lifecycles: { subscribe(subscriber: NameSubscriber): unknown } };
}

/**
 * The refusal as Strapi's error middleware answers it: an error with a 4xx status is answered with
 * its status, name, message and details, as the middleware's own answer below.
 */
const refusal = (): Error =>
  Object.assign(new Error(INVISIBLE_NAME), {
    name: "ValidationError",
    status: 400,
    statusCode: 400,
    expose: true,
    details: { errors: [{ path: ["name"], message: INVISIBLE_NAME, name: "ValidationError" }] },
  });

const refuseInvisible = (event: NameEvent): Promise<void> => {
  const data = event.params.data;
  const rows = Array.isArray(data) ? data : [data];
  const invisible = rows.some((row: Record<string, unknown> | undefined) => {
    const name = row?.name;
    return typeof name === "string" && !isVisiblePropertyName(name);
  });
  return invisible ? Promise.reject(refusal()) : Promise.resolve();
};

/**
 * Refuses such a name in every other write of a property, the Content Manager's included: the
 * middleware answers the content API's routes before the write, and Strapi's admin writes through
 * the document service, which this lifecycle sees. Set up from the email plugin's extension.
 */
export const refuseInvisiblePropertyNames = (strapi: NameStrapiLike): void => {
  strapi.db.lifecycles.subscribe({
    models: [PROPERTY],
    beforeCreate: refuseInvisible,
    beforeUpdate: refuseInvisible,
    beforeCreateMany: refuseInvisible,
    beforeUpdateMany: refuseInvisible,
  });
};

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

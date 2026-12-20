// Ring 2 middleware — hand-written. Strapi runs it around Property's create and update routes
// (global::require-visible-property-name), before the controller. A name must hold a character a
// reader sees: one of white space, controls, default-ignorable characters (zero-width spaces,
// direction marks, a soft hyphen, fillers, variation selectors, tags), marks, format characters and
// the object replacement character alone reads as no name. The model declares no pattern for it,
// which strapi-php's admin form would test byte by byte; this answers in words, and
// refuseInvisiblePropertyNames below refuses every other write. strapi-php's half is
// app/Hooks/RequireVisiblePropertyName.php with app/Accounts/PropertyNames.php, held to the same
// vectors (packages/tracking/src/testing/property-name-vectors.json).

import { INVISIBLE_NAME_RANGES } from "./invisible-name-table";

/** The refusal of a name with no visible character. */
export const INVISIBLE_NAME = "name must hold a visible character";

/**
 * Whether a code point is in the table both back ends share, generated from one pinned Unicode
 * version (cms/scripts/invisible-name-table.ts): a binary search over its ordered ranges.
 */
const isInvisible = (point: number): boolean => {
  let low = 0;
  let high = INVISIBLE_NAME_RANGES.length - 1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const [first, last] = INVISIBLE_NAME_RANGES[middle] ?? [0, -1];
    if (point < first) high = middle - 1;
    else if (point > last) low = middle + 1;
    else return true;
  }
  return false;
};

/** Whether a name holds a character a reader sees. */
export function isVisiblePropertyName(name: string): boolean {
  // Code point by code point: a character beyond U+FFFF is one range lookup, not two halves.
  for (const character of name) if (!isInvisible(character.codePointAt(0) ?? 0)) return true;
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

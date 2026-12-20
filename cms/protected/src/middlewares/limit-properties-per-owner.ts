// Ring 2 middleware — hand-written, from the seed camis wrote. Strapi runs it around Property's
// create route (global::limit-properties-per-owner), after the route's policies and before the
// controller. An account holds at most MAX_PROPERTIES_PER_OWNER properties: each holds a key that
// takes events, so the limit bounds what one account can make the CMS store and check, and keeps
// every property on one page of the content API (CAMIS_REST_MAX_LIMIT).

/** At most this many properties an account owns: the CMS's page size, so one page lists them. */
export const MAX_PROPERTIES_PER_OWNER = 25;

const PROPERTY = "api::property.property";

/** The parts of Strapi 5 the middleware uses. Restated, as Strapi is not installed here. */
export interface LimitStrapiLike {
  documents(uid: string): { count(params: Record<string, unknown>): Promise<number> };
  readonly log: { error(message: string): void };
}

/** The part of Koa's context the middleware reads and writes. */
export interface LimitContext {
  readonly state: { readonly user?: { readonly id?: unknown } | null };
  status: number;
  body: unknown;
  set(field: string, value: string): void;
}

const refuse = (context: LimitContext, status: 409 | 503, name: string, message: string): void => {
  context.status = status;
  context.body = { data: null, error: { status, name, message, details: {} } };
};

const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : typeof error;

export default (_config: unknown, { strapi }: { strapi: LimitStrapiLike }) => {
  // One owner's creates run one after another in this process, so two sent at once cannot both
  // pass the count. Another process is not held (see cms/README.md, Capability gaps).
  const queues = new Map<number, Promise<void>>();

  const limited = async (
    context: LimitContext,
    owner: number,
    next: () => Promise<unknown>,
  ): Promise<void> => {
    let held: number;
    try {
      held = await strapi.documents(PROPERTY).count({ filters: { owner: { id: { $eq: owner } } } });
    } catch (error) {
      strapi.log.error(
        `LimitPropertiesPerOwner: the database failed (${errorName(error)}); answered 503`,
      );
      refuse(context, 503, "ServiceUnavailableError", "Service Unavailable");
      return;
    }
    if (held >= MAX_PROPERTIES_PER_OWNER) {
      refuse(
        context,
        409,
        "ConflictError",
        `An account holds at most ${String(MAX_PROPERTIES_PER_OWNER)} properties`,
      );
      return;
    }
    await next();
  };

  return async (context: LimitContext, next: () => Promise<unknown>): Promise<void> => {
    const owner = context.state.user?.id;
    // A caller without a user (a full-access API token) is left to the route's own checks.
    if (typeof owner !== "number" || !Number.isSafeInteger(owner)) {
      await next();
      return;
    }
    const before = queues.get(owner) ?? Promise.resolve();
    const turn = before.then(() => limited(context, owner, next));
    const settled = turn.then(
      () => undefined,
      () => undefined,
    );
    queues.set(owner, settled);
    try {
      await turn;
    } finally {
      if (queues.get(owner) === settled) queues.delete(owner);
    }
  };
};

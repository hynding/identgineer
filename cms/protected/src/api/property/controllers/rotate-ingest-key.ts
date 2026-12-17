import { newIngestKey } from "../../../hooks/issue-ingest-key";

// Ring 2 endpoint — hand-written, from the seed camis wrote. Strapi answers
// POST /api/properties/:id/ingest-key with it (api::property.rotate-ingest-key.handle). Not public:
// Strapi authenticates the caller and asks its role before this runs (roles.json lists the endpoint
// for `authenticated` only), and camis' generated middleware applies the declared throttle first.
// The handler is the ownership check (cms/protected/README.md). The body is never read, so a client
// cannot choose the key.

/** The parts of Strapi 5 the rotation uses: the document service. Restated, as Strapi is not installed here. */
export interface RotationStrapiLike {
  documents(uid: string): {
    findFirst(params: Record<string, unknown>): Promise<Record<string, unknown> | null>;
    update(params: {
      documentId: string;
      data: Record<string, unknown>;
    }): Promise<Record<string, unknown> | null>;
  };
  readonly log: { error(message: string): void };
}

export interface RotationContext {
  readonly params: Readonly<Record<string, unknown>>;
  readonly state: { readonly user?: { readonly id?: unknown } | null };
  readonly request: { readonly body?: unknown };
  status: number;
  body: unknown;
  set(field: string, value: string): void;
}

const PROPERTY = "api::property.property";
// What a document id is made of on both targets; anything else names no property.
const DOCUMENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

const ERRORS = {
  403: ["ForbiddenError", "Forbidden"],
  404: ["NotFoundError", "Not Found"],
  503: ["ServiceUnavailableError", "Service Unavailable"],
} as const;

const refuse = (context: RotationContext, status: keyof typeof ERRORS): void => {
  const [name, message] = ERRORS[status];
  context.status = status;
  context.body = { data: null, error: { status, name, message, details: {} } };
};

const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : typeof error;

export default ({ strapi }: { strapi: RotationStrapiLike }) => ({
  async handle(context: RotationContext): Promise<void> {
    // Every answer, refusals too: a key is not for a cache.
    context.set("Cache-Control", "no-store");
    const userId = context.state.user?.id;
    if (typeof userId !== "number" || !Number.isSafeInteger(userId)) {
      refuse(context, 403);
      return;
    }
    const documentId = context.params.id;
    if (typeof documentId !== "string" || !DOCUMENT_ID.test(documentId)) {
      refuse(context, 404);
      return;
    }
    const ingestKey = newIngestKey();
    try {
      // One lookup asks for the id and the owner, so another's property costs what a missing one does.
      const owned = await strapi.documents(PROPERTY).findFirst({
        filters: { documentId: { $eq: documentId }, owner: { id: { $eq: userId } } },
        fields: ["documentId"],
      });
      if (owned === null) {
        refuse(context, 404);
        return;
      }
      // A property deleted since the lookup is updated by nothing, and Strapi gives back null: the
      // key was never stored, so it is not given out.
      const updated = await strapi.documents(PROPERTY).update({ documentId, data: { ingestKey } });
      if (updated === null) {
        refuse(context, 404);
        return;
      }
    } catch (error) {
      // The error's class only: its message holds the query and its bindings, the new key among them.
      strapi.log.error(`RotateIngestKey: the database failed (${errorName(error)}); answered 503`);
      refuse(context, 503);
      return;
    }
    context.status = 200;
    context.body = { data: { propertyId: documentId, ingestKey } };
  },
});

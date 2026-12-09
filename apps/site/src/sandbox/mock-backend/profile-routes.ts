import type { ProfileRecord, ProfileValues } from "./store.ts";
import type { Route, RouteContext } from "./route.ts";
import {
  notFound,
  ok,
  strapiError,
  validationError,
  type Answer,
  type FieldError,
} from "./strapi-answer.ts";
import { characters } from "./validate.ts";

type Check = (value: unknown) => string | undefined;

const string =
  (maxLength: number, pattern?: RegExp): Check =>
  (value) => {
    if (value === null) return undefined;
    if (typeof value !== "string") return "must be a string";
    // Laravel's `max` counts characters, not UTF-16 code units.
    if (characters(value) > maxLength) return `must be at most ${String(maxLength)} characters`;
    if (pattern !== undefined && !pattern.test(value)) return "must match the pattern";
    return undefined;
  };

/** The Profile fields of cms/camis.json, in the order of the content type. */
const FIELDS: ReadonlyMap<string, Check> = new Map<string, Check>([
  [
    "displayName",
    (value) =>
      value === null || value === "" ? "displayName is a required field" : string(80)(value),
  ],
  ["bio", string(500)],
  ["language", string(35, /^[a-z]{2,3}(-[A-Z][a-z]{3})?(-([A-Z]{2}|[0-9]{3}))?$/)],
  ["timezone", string(64, /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/)],
  ["marketingOptIn", (value) => (typeof value === "boolean" ? undefined : "must be a boolean")],
]);

const DEFAULTS = { bio: null, language: "en", timezone: "UTC", marketingOptIn: false };

type Checked =
  | { readonly values: Readonly<Record<string, unknown>>; readonly failure?: undefined }
  | { readonly values?: undefined; readonly failure: Answer };

/** Checks the `data` of a write: its keys are the content type's own, and each value passes its rule. */
const checkData = (context: RouteContext, creating: boolean): Checked => {
  const data: unknown = Object.hasOwn(context.request.body, "data")
    ? context.request.body.data
    : undefined;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return {
      failure: strapiError(400, "ValidationError", 'Missing "data" payload in the request body'),
    };
  }
  const values = data as Readonly<Record<string, unknown>>;
  const unknownKey = Object.keys(values).find((key) => !FIELDS.has(key));
  if (unknownKey !== undefined) {
    return { failure: strapiError(400, "ValidationError", `Invalid key ${unknownKey}`) };
  }
  const errors: FieldError[] = [...FIELDS].flatMap(([name, check]) => {
    if (!Object.hasOwn(values, name)) {
      return creating && name === "displayName"
        ? [{ field: name, message: "displayName is a required field" }]
        : [];
    }
    const message = check(values[name]);
    return message === undefined ? [] : [{ field: name, message }];
  });
  return errors.length === 0 ? { values } : { failure: validationError(errors) };
};

const wire = (profile: ProfileRecord) => ({
  id: profile.id,
  documentId: profile.documentId,
  ...profile.values,
  createdAt: new Date(profile.createdAt).toISOString(),
  updatedAt: new Date(profile.updatedAt).toISOString(),
  // Strapi 5 dates every entry's publication, draft and publish or not.
  publishedAt: new Date(profile.createdAt).toISOString(),
});

const list: Route = {
  method: "GET",
  pattern: /^\/api\/profiles$/,
  template: "/api/profiles",
  authenticated: true,
  handle: (context) => {
    const own = context.world.store.profilesOf(context.user().id);
    return ok({
      data: own.map(wire),
      meta: { pagination: { page: 1, pageSize: 25, pageCount: 1, total: own.length } },
    });
  },
};

const create: Route = {
  method: "POST",
  pattern: /^\/api\/profiles$/,
  template: "/api/profiles",
  authenticated: true,
  handle: (context) => {
    const { failure, values } = checkData(context, true);
    if (values === undefined) return failure;
    const { store } = context.world;
    const ownerId = context.user().id;
    if (store.profilesOf(ownerId).length > 0) {
      return validationError([{ field: "owner", message: "This attribute must be unique" }]);
    }
    const profile = store.addProfile(
      ownerId,
      { ...DEFAULTS, ...values } as ProfileValues,
      context.clock.now(),
    );
    return { status: 201, body: { data: wire(profile), meta: {} } };
  },
};

const update: Route = {
  method: "PUT",
  pattern: /^\/api\/profiles\/([^/]+)$/,
  template: "/api/profiles/{documentId}",
  authenticated: true,
  handle: (context) => {
    const documentId = context.params[0];
    const profile = context.world.store
      .profilesOf(context.user().id)
      .find((candidate) => candidate.documentId === documentId);
    if (profile === undefined) return notFound();
    const { failure, values } = checkData(context, false);
    if (values === undefined) return failure;
    profile.values = { ...profile.values, ...values };
    profile.updatedAt = context.clock.now();
    return ok({ data: wire(profile), meta: {} });
  },
};

export const PROFILE_ROUTES: readonly Route[] = [list, create, update];

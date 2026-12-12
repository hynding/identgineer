import { MAX_BODY_CHARACTERS } from "./limits.ts";
import { strapiError, type Answer } from "./strapi-answer.ts";
import type { Body } from "./validate.ts";

export interface MockRequest {
  /** Upper case, whatever the caller wrote. */
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Headers;
  readonly credentials: RequestCredentials;
  /** The JSON object sent, or an empty one when there was no body or it was not an object. */
  readonly body: Body;
}

/** A request read, with the answer that refuses its body when it has none a route may see. */
export interface ReadRequest {
  readonly request: MockRequest;
  readonly refusal?: Answer;
}

const JSON_TYPE = /^application\/([\w.+-]+\+)?json$/i;

const isJsonType = (headers: Headers): boolean =>
  JSON_TYPE.test((headers.get("Content-Type") ?? "").split(";")[0]?.trim() ?? "");

/** The writes camis' StrapiJsonBody guards: a body on them must be sent as JSON, and no other route minds the type. */
const JSON_ONLY = new Set([
  "/api/auth/local",
  "/api/auth/local/register",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/auth/send-email-confirmation",
  "/api/auth/refresh",
  "/api/auth/change-password",
  "/api/auth/logout",
]);

const asObject = (value: unknown): Body =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Body) : {};

/** The text of a body: the init's string, or a Request's own. */
const bodyText = async (
  input: RequestInfo | URL,
  init: RequestInit,
): Promise<string | undefined> => {
  if (typeof init.body === "string") return init.body;
  return input instanceof Request && init.body === undefined
    ? await input.clone().text()
    : undefined;
};

const notJson = (): Answer =>
  strapiError(
    415,
    "UnsupportedMediaTypeError",
    "The request body must be JSON (Content-Type: application/json)",
  );

const addressOf = (input: RequestInfo | URL): string =>
  input instanceof Request ? input.url : String(input);

/**
 * Reads a `fetch` call as the mock's untrusted peer: the address must be on the mock's origin (else
 * a network failure, as a refused connection), the body at most `MAX_BODY_CHARACTERS` long, and
 * parsed as data. A body too long, or not sent as JSON to one of the writes that insist on it, comes
 * back with the refusal Strapi's stack gives, which no route sees; a body that does not parse is an
 * empty one.
 */
export const readRequest = async (
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  origin: string,
): Promise<ReadRequest> => {
  const options = init ?? {};
  const url = new URL(addressOf(input));
  if (url.origin !== origin) throw new TypeError("Failed to fetch");
  const headers = new Headers(
    options.headers ?? (input instanceof Request ? input.headers : undefined),
  );
  const method = (
    options.method ?? (input instanceof Request ? input.method : "GET")
  ).toUpperCase();
  const credentials =
    options.credentials ?? (input instanceof Request ? input.credentials : "same-origin");
  const base = { method, path: url.pathname, query: url.searchParams, headers, credentials };
  const mustBeJson = method === "POST" && JSON_ONLY.has(url.pathname) && !isJsonType(headers);
  // Only text is read: a stream, a form or a blob is not JSON by any type.
  if (options.body !== undefined && options.body !== null && typeof options.body !== "string") {
    return mustBeJson
      ? { request: { ...base, body: {} }, refusal: notJson() }
      : { request: { ...base, body: {} } };
  }
  const text = await bodyText(input, options);
  if (text === undefined || text === "") return { request: { ...base, body: {} } };
  if (text.length > MAX_BODY_CHARACTERS) {
    return {
      request: { ...base, body: {} },
      refusal: strapiError(413, "PayloadTooLargeError", "The request body is too large"),
    };
  }
  if (mustBeJson) return { request: { ...base, body: {} }, refusal: notJson() };
  // As the fake does, and as camis' stack passes it on: a body that does not parse is an empty one,
  // so the route answers for the fields it lacks.
  try {
    return { request: { ...base, body: asObject(JSON.parse(text)) } };
  } catch {
    return { request: { ...base, body: {} } };
  }
};

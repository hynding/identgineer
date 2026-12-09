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
 * a network failure, as a refused connection), the body at most `MAX_BODY_CHARACTERS` long, JSON by
 * its type, and parsed as data. A body that is none of these comes back with the refusal Strapi's
 * stack gives, which no route sees.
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
  // Only text is read: a stream, a form or a blob is not JSON by any type.
  if (options.body !== undefined && options.body !== null && typeof options.body !== "string") {
    return { request: { ...base, body: {} }, refusal: notJson() };
  }
  const text = await bodyText(input, options);
  if (text === undefined || text === "") return { request: { ...base, body: {} } };
  if (text.length > MAX_BODY_CHARACTERS) {
    return {
      request: { ...base, body: {} },
      refusal: strapiError(413, "PayloadTooLargeError", "The request body is too large"),
    };
  }
  if (!isJsonType(headers)) return { request: { ...base, body: {} }, refusal: notJson() };
  try {
    return { request: { ...base, body: asObject(JSON.parse(text)) } };
  } catch {
    return {
      request: { ...base, body: {} },
      refusal: strapiError(400, "BadRequestError", "Invalid JSON body"),
    };
  }
};

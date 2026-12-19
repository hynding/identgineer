import type { CmsDashboardErrorCode } from "./cms-dashboard-error.ts";
import { hasOnlyKeys, isPlainObject, own } from "./cms-dashboard-records.ts";

// What the CMS clients of this package share: the base URL's rules, and reading an answer whole,
// bounded and checked, or refusing it.

const DEVELOPMENT_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Thrown inside a call; the method wraps it into a `CmsDashboardError` that names the call. */
export class Refusal extends Error {
  readonly code: CmsDashboardErrorCode;

  constructor(code: CmsDashboardErrorCode) {
    super(code);
    this.code = code;
  }
}

export const invalidResponse = (): Refusal => new Refusal("invalid-response");

// The same rules as the identity SDK's base URL, restated because this package may not depend on
// that one.
export function parseBaseUrl(value: unknown): URL {
  if (typeof value !== "string") throw new TypeError("baseUrl must be an absolute URL");
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError("baseUrl must be an absolute URL");
  }
  const local = url.protocol === "http:" && DEVELOPMENT_HOSTS.has(url.hostname);
  if (url.protocol !== "https:" && !local) {
    throw new TypeError("baseUrl must use https: (http: is allowed for localhost only)");
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new TypeError("baseUrl must not carry credentials, a query or a fragment");
  }
  return url;
}

export function codeOf(error: unknown): unknown {
  try {
    return typeof error === "object" && error !== null
      ? (error as { code?: unknown }).code
      : undefined;
  } catch {
    return undefined;
  }
}

/** Whether a fetch answered something with a numeric status and headers to read. */
export function isResponseLike(value: unknown): value is Response {
  try {
    if (typeof value !== "object" || value === null) return false;
    const { status, headers } = value as { status?: unknown; headers?: unknown };
    return (
      Number.isInteger(status) &&
      typeof headers === "object" &&
      headers !== null &&
      typeof (headers as { get?: unknown }).get === "function"
    );
  } catch {
    return false;
  }
}

/** Drops a body that is not read; whatever cancelling throws or rejects with is dropped too. */
export function discard(response: Response): void {
  try {
    Promise.resolve(response.body?.cancel()).catch(() => undefined);
  } catch {
    // The body is being let go of either way.
  }
}

/**
 * At most `maxBytes` of the body, cancelled as soon as it is longer; refused unless it is declared
 * as JSON, is UTF-8 and parses. `JSON.parse` makes a `__proto__` key an own property like any
 * other, so parsing pollutes nothing.
 */
export const readJson = async (response: Response, maxBytes: number): Promise<unknown> => {
  const type = response.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  const declared = Number(response.headers.get("Content-Length") ?? "0");
  if (type !== "application/json" || declared > maxBytes) {
    discard(response);
    throw invalidResponse();
  }
  const body = response.body;
  if (body === null) throw invalidResponse();
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (!(chunk.value instanceof Uint8Array)) throw invalidResponse();
      total += chunk.value.byteLength;
      if (total > maxBytes) throw invalidResponse();
      chunks.push(chunk.value);
    }
  } catch (error) {
    Promise.resolve(reader.cancel()).catch(() => undefined);
    throw error instanceof Refusal ? error : new Refusal("unavailable");
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw invalidResponse();
  }
};

/** The envelope `{ data, meta? }` of every CMS answer, with nothing else beside it. */
export function envelope(body: unknown): { data: unknown; meta: unknown } {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ["data", "meta"])) throw invalidResponse();
  return { data: own(body, "data"), meta: own(body, "meta") };
}

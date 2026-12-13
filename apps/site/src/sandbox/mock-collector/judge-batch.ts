import {
  MAX_TRACKING_BATCH_BYTES,
  parseTrackingBatchText,
  type TrackingEvent,
} from "@identgineer/tracking";

/** What the validator reads of a request: never the address, a cookie or anything the page cannot send. */
export interface BatchRequest {
  readonly via: "fetch" | "beacon";
  /** The `Content-Type` header; a beacon of a string has none to set and is text. */
  readonly contentType: string | undefined;
  /** The `X-Idg-Write-Key` header, which a beacon cannot set. */
  readonly writeKeyHeader: string | undefined;
  readonly body: string;
}

export interface Accepted {
  readonly status: 202;
  /** When the sender's clock said it sent the batch, which the events' times are corrected by. */
  readonly sentAt: number;
  readonly events: readonly TrackingEvent[];
}

/** An answer that refuses the batch, with the reason the page shows. The real endpoint sends no body. */
export interface Refused {
  readonly status: 400 | 404 | 413 | 415;
  readonly reason: string;
}

export type Verdict = Accepted | Refused;

const ACCEPTED_TYPES = ["application/json", "text/plain"];

const mediaTypeOf = (header: string | undefined): string =>
  (header ?? "").split(";")[0]?.trim().toLowerCase() ?? "";

/**
 * Over the cap in UTF-8 bytes. A string is never shorter in bytes than in UTF-16 units, so one
 * longer than the cap is refused without being encoded; a shorter one is encoded, which is at most
 * the cap's three times.
 */
const overTheCap = (body: string): boolean =>
  body.length > MAX_TRACKING_BATCH_BYTES ||
  new TextEncoder().encode(body).byteLength > MAX_TRACKING_BATCH_BYTES;

/**
 * Judges a request as camis' ingest does, in its order, so each refusal names the first thing wrong:
 * the media type (415), the size (413), the batch itself (400), then the key (404, alike for a key
 * that is unknown and one that is missing or cannot be one). The batch is read with the package's own
 * parser, which is held to the vectors every validator of the wire format shares, and never with
 * anything of the page: the mock reads a request as an untrusted peer would, and never throws.
 * `knownKey` says whether the collector knows the key.
 */
export const judgeBatch = (request: BatchRequest, knownKey: (key: string) => boolean): Verdict => {
  const type = request.via === "beacon" ? "text/plain" : mediaTypeOf(request.contentType);
  if (!ACCEPTED_TYPES.includes(type)) {
    return { status: 415, reason: "content type: must be application/json or text/plain" };
  }
  if (overTheCap(request.body)) {
    return {
      status: 413,
      reason: `body: over the cap of ${String(MAX_TRACKING_BATCH_BYTES)} bytes`,
    };
  }
  const parsed = parseTrackingBatchText(request.body);
  if (!parsed.ok) return { status: 400, reason: parsed.error };
  const { transport, writeKey, sentAt, events } = parsed.value;
  const key = transport === "beacon" ? writeKey : request.writeKeyHeader;
  if (key === undefined || !knownKey(key)) return { status: 404, reason: "write key: unknown" };
  return { status: 202, sentAt, events };
};

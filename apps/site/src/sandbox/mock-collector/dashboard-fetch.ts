import { MAX_DASHBOARD_PAGE_SIZE } from "@identgineer/tracking/dashboard";
import { eventsPage, summaryOf, type EventsQuery, type SortField } from "./dashboard-answers.ts";
import type { HeldEvent } from "./held-events.ts";
import { DASHBOARD_BASE_URL, DEMO_PROPERTY } from "./limits.ts";
import { isSummaryRange } from "./summary-window.ts";

export interface DashboardFetchOptions {
  /** What the collector holds, read afresh at every request. */
  readonly events: () => readonly HeldEvent[];
  readonly now: () => number;
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const failure = (status: number, name: string, message: string): Response =>
  json(status, { data: null, error: { status, name, message } });

const invalidQuery = (): Response => failure(400, "ValidationError", "Invalid query");
const notFound = (): Response => failure(404, "NotFoundError", "Not Found");

const WHOLE_NUMBER = /^[1-9][0-9]{0,8}$/;
const SORT_FIELDS: readonly string[] = ["occurredAt", "name", "id"];

/** The one value of a query parameter, or nothing when it is missing or given twice. */
const only = (query: URLSearchParams, name: string): string | undefined => {
  const values = query.getAll(name);
  return values.length === 1 ? values[0] : undefined;
};

const wholeNumber = (text: string | undefined): number | undefined =>
  text !== undefined && WHOLE_NUMBER.test(text) ? Number(text) : undefined;

const sortOf = (query: URLSearchParams): EventsQuery["sort"] | undefined => {
  const sort: { field: SortField; descending: boolean }[] = [];
  for (let index = 0; query.has(`sort[${String(index)}]`); index += 1) {
    const [field, direction, extra] = (only(query, `sort[${String(index)}]`) ?? "").split(":");
    if (
      field === undefined ||
      !SORT_FIELDS.includes(field) ||
      (direction !== "asc" && direction !== "desc") ||
      extra !== undefined
    ) {
      return undefined;
    }
    sort.push({ field: field as SortField, descending: direction === "desc" });
  }
  return sort;
};

const eventsQueryOf = (query: URLSearchParams): EventsQuery | undefined => {
  const page = wholeNumber(only(query, "pagination[page]"));
  const pageSize = wholeNumber(only(query, "pagination[pageSize]"));
  const sort = sortOf(query);
  if (page === undefined || pageSize === undefined || pageSize > MAX_DASHBOARD_PAGE_SIZE) {
    return undefined;
  }
  return sort === undefined ? undefined : { page, pageSize, sort };
};

/**
 * A `fetch` that answers the three reads the dashboard source makes of the CMS (the properties,
 * the events of one and its summary), from the events the collector holds, in the shapes the real
 * source reads. It reads each request as an untrusted peer would: a query it does not understand
 * is a 400 with fixed words, a route or a method it does not have is a 404, and an address on
 * another origin is a refused connection. It never throws for anything else.
 */
export const createDashboardFetch =
  (options: DashboardFetchOptions) =>
  (input: string, init?: RequestInit): Promise<Response> => {
    // An address that is not one is refused as a connection to another host is: a failed fetch.
    if (!URL.canParse(input)) return Promise.reject(new TypeError("Failed to fetch"));
    const url = new URL(input);
    if (url.origin !== new URL(DASHBOARD_BASE_URL).origin) {
      return Promise.reject(new TypeError("Failed to fetch"));
    }
    return Promise.resolve(answer((init?.method ?? "GET").toUpperCase(), url, options));
  };

const PROPERTY_ROUTE = /^\/api\/properties\/([^/]+)(\/summary)?$/;

const answer = (method: string, url: URL, options: DashboardFetchOptions): Response => {
  if (method !== "GET") return notFound();
  const { pathname, searchParams: query } = url;
  if (pathname === "/api/properties") {
    return json(200, {
      data: [
        {
          documentId: DEMO_PROPERTY.documentId,
          name: DEMO_PROPERTY.name,
          domain: DEMO_PROPERTY.domain,
        },
      ],
      meta: { pagination: { page: 1, pageSize: MAX_DASHBOARD_PAGE_SIZE, pageCount: 1, total: 1 } },
    });
  }
  if (pathname === "/api/events") {
    const asked = only(query, "filters[property][documentId][$eq]");
    const events = eventsQueryOf(query);
    if (asked === undefined || events === undefined) return invalidQuery();
    // Another property's events are no events of this one: the list is empty, as the content API's is.
    const rows = asked === DEMO_PROPERTY.documentId ? options.events() : [];
    return json(200, eventsPage(rows, events));
  }
  const property = PROPERTY_ROUTE.exec(pathname);
  if (property?.[1] !== DEMO_PROPERTY.documentId) return notFound();
  if (property[2] === undefined) {
    return json(200, { data: { documentId: DEMO_PROPERTY.documentId, name: DEMO_PROPERTY.name } });
  }
  const range = only(query, "range");
  if (!isSummaryRange(range)) return invalidQuery();
  return json(200, { data: summaryOf(options.events(), range, options.now()) });
};

import { LOG_LIMIT } from "./limits.ts";

/** What the page may show of a request the mock answered. Nothing a visitor typed is in it. */
export interface LoggedRequest {
  readonly id: number;
  readonly method: string;
  /** The route as the contract names it, a variable segment written `{name}`; never the address sent. */
  readonly route: string;
  readonly status: number;
}

const METHODS = new Set(["GET", "POST", "PUT", "DELETE", "PATCH", "HEAD", "OPTIONS"]);

/** A method that is not one of the usual is logged as "OTHER": it is text a caller chose. */
const loggedMethod = (method: string): string => (METHODS.has(method) ? method : "OTHER");

export const NO_ROUTE = "(no such route)";

/** The latest `LOG_LIMIT` requests, numbered from 1 in the order they were answered. */
export const createRequestLog = () => {
  let entries: readonly LoggedRequest[] = [];
  let serial = 0;
  return {
    add: (method: string, route: string | undefined, status: number): void => {
      serial += 1;
      const entry: LoggedRequest = Object.freeze({
        id: serial,
        method: loggedMethod(method),
        route: route ?? NO_ROUTE,
        status,
      });
      entries = Object.freeze([...entries, entry].slice(-LOG_LIMIT));
    },
    entries: (): readonly LoggedRequest[] => entries,
    clear: (): void => {
      entries = [];
      serial = 0;
    },
  };
};

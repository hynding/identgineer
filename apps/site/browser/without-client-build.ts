import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Page, Request, Route } from "@playwright/test";

const ENTRY = "**/build/site.esm.js";

function integrityOf(bytes: string | Buffer): string {
  return `sha384-${createHash("sha384").update(bytes).digest("base64")}`;
}

/** The integrity every page gives the client build's entry: both builds the suite serves share it. */
const ENTRY_INTEGRITY = integrityOf(
  readFileSync(new URL("../www/build/site.esm.js", import.meta.url)),
);
const EMPTY = "";
const EMPTY_INTEGRITY = integrityOf(EMPTY);

interface Routes {
  readonly entry: (route: Route) => Promise<void>;
  readonly page: (route: Route, request: Request) => Promise<void>;
}

const installed = new WeakMap<Page, Routes>();

/**
 * Serves the page as prerendered, with scripts allowed but the client build's entry replaced by an
 * empty module: what a visitor sees before hydration. A page checks its entry by its integrity, and
 * would refuse any other bytes, so each page is served with the empty module's integrity in place
 * of the entry's, the one change to it; the page's policy, which names no attribute, is the same.
 */
export async function withoutClientBuild(page: Page): Promise<void> {
  const routes: Routes = {
    entry: (route) => route.fulfill({ contentType: "text/javascript", body: EMPTY }),
    page: async (route, request) => {
      if (request.resourceType() !== "document") {
        await route.fallback();
        return;
      }
      const response = await route.fetch();
      const parts = (await response.text()).split(`integrity="${ENTRY_INTEGRITY}"`);
      if (parts.length !== 2) {
        throw new Error(
          `${request.url()} does not give the client build's entry its integrity once`,
        );
      }
      await route.fulfill({ response, body: parts.join(`integrity="${EMPTY_INTEGRITY}"`) });
    },
  };
  installed.set(page, routes);
  await page.route(ENTRY, routes.entry);
  await page.route("**/*", routes.page);
}

/** Serves the client build again, as `withoutClientBuild` found it. */
export async function withClientBuild(page: Page): Promise<void> {
  const routes = installed.get(page);
  if (routes === undefined) throw new Error("The client build was not taken away");
  installed.delete(page);
  await page.unroute(ENTRY, routes.entry);
  await page.unroute("**/*", routes.page);
}

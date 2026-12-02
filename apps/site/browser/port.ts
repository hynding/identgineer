// Not the components suite's port, so both suites can run at once on one machine.
export const SITE_PORT = Number(process.env.IDG_SITE_BROWSER_PORT ?? 4175);

/**
 * The port of the build with a backend: the same client build, prerendered with `IDG_CMS_URL` and
 * `IDG_TRACKING_KEY`, which the account's pages and the site's own tracker need.
 */
export const BACKEND_SITE_PORT = SITE_PORT + 2;

/**
 * The backend that build is given. Nothing listens there: each test answers its requests in the
 * browser, from fakes (see `backend.ts`), so a request no test answers fails as the CMS out of reach.
 */
export const BACKEND_ORIGIN = `http://127.0.0.1:${String(SITE_PORT + 1)}`;

/** The ingest key of the property the build with a backend tracks itself under. */
export const TRACKING_KEY = "pk_site_browser_suite_0123456789";

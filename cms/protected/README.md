# protected/

Hand-written code that camis must never overwrite. `camis build` mirrors this directory into
**every** target's output after generating it (`cms/generated/strapi` and
`cms/generated/strapi-php`), so a file here wins over the generated or seeded file at the same path.
`cms/generated/` itself is git-ignored and disposable; anything that must survive a rebuild lives
here. This README is copied into both outputs too.

camis has one protected directory for all targets, so a PHP file placed here is also copied into
the Strapi project and a TypeScript file into the Laravel app. Both are inert in the other target.
Keep each language under the path its own target expects:

| What                                      | strapi-php (Laravel) path                                                     | Strapi path                                                               |
| ----------------------------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `IngestEvent` endpoint                    | `app/Hooks/IngestEvent.php`                                                   | `src/api/event/controllers/ingest-event.ts`                               |
| Its parts (validation, rows)              | `app/Ingest/*.php`                                                            | `src/ingest/*.ts`                                                         |
| Its limits                                | `config/ingest.php`                                                           | `src/ingest/settings.ts`                                                  |
| `PropertySummary` endpoint                | `app/Hooks/PropertySummary.php`                                               | `src/api/property/controllers/property-summary.ts`                        |
| Its parts (range, SQL, figures)           | `app/Summary/*.php`                                                           | `src/summary/*.ts`                                                        |
| `IssueIngestKey` hook (Property)          | `app/Hooks/IssueIngestKey.php`                                                | `src/hooks/issue-ingest-key.ts`                                           |
| `RotateIngestKey` endpoint                | `app/Hooks/RotateIngestKey.php`                                               | `src/api/property/controllers/rotate-ingest-key.ts`                       |
| `LimitPropertiesPerOwner` (create)        | `app/Hooks/LimitPropertiesPerOwner.php`                                       | `src/middlewares/limit-properties-per-owner.ts`                           |
| `RequireVisiblePropertyName`              | `app/Hooks/RequireVisiblePropertyName.php`, `app/Accounts/PropertyNames.php`  | `src/middlewares/require-visible-property-name.ts`                        |
| The key kept on a model save              | `app/Ingest/ServerOwnedIngestKey.php`                                         | — (camis' own guard in the API and the Content Manager)                   |
| `PurgeExpiredEvents` schedule             | `app/Hooks/PurgeExpiredEvents.php`                                            | `src/cron/purge-expired-events.ts`                                        |
| Accounts from before camis' own stamps    | — (nothing to take over)                                                      | `src/upgrades/account-stamps.ts`, run from `src/extensions/email/`        |
| Changes of address from before camis' own | `database/migrations/2026_12_26_000000_delete_earlier_changes_of_address.php` | `src/upgrades/email-change-rights.ts` (Strapi alters the table itself)    |
| Handler tests (PHPUnit)                   | `tests/Feature/{Ingest,Summary,Accounts}/*.php`                               | — (Vitest, `cms/tests/ingest-*.test.ts`, `cms/tests/summary-*.test.ts`)   |
| Extra API routes (strapi-php only)        | `routes/api-custom.php`                                                       | —                                                                         |
| Response headers, production check        | `app/Security/*.php`, `config/security-txt.php`                               | — (Strapi's own `strapi::security`; `cms/README.md`, "Backend hardening") |
| Deploy commands and release header        | `app/Deploy/*.php`, tests in `tests/Feature/Deploy/*.php`                     | — (`docs/DEPLOY.md`)                                                      |
| Apache rules (strapi-php only)            | `.htaccess`, `public/.htaccess`                                               | — (inert)                                                                 |
| Web routes (strapi-php only)              | `routes/web.php`: none, so the root answers 404                               | —                                                                         |
| Front controller (strapi-php only)        | `public/index.php`: the headers before anything can fail                      | —                                                                         |
| App settings (strapi-php only)            | `config/app.php`: debug only in a development environment                     | — (inert)                                                                 |
| Live contract aid (strapi-php)            | `app/Testing/ProviderThatFailsToRegister.php`                                 | —                                                                         |

Each hook, endpoint and route path above is seeded by camis as a stub the first time it builds,
implementing a generated contract (`app/Hooks/Contracts/*.php`, `src/hooks/contracts/*.ts`). Copy a
stub here before filling it in; editing it under `cms/generated/` would be lost on the next clean
build. The Strapi files restate the contract's interface rather than import it, so they compile
here too.

## The ingestion endpoint

`IngestEvent` (`POST /api/ingest/events`) is public (`"public": true` in `camis.json`), which is
Strapi's `auth: false`. On strapi-php the request runs with **every grant answered yes** and every
ownership scope lifted (`StrapiPublicRoute`). The handler is therefore the only authorization on
that path. camis' endpoint guard runs first on both targets: CORS for the two request headers, the
throttle per client address (`CAMIS_ENDPOINT_INGEST_EVENT_THROTTLE_PER_MINUTE`), the media type and
the 65,536-byte body cap. Then the handler, in this order, each refusal in Strapi's error body:

1. **415** unless the body is `application/json` (fetch) or `text/plain` (beacon), and for any
   `Content-Encoding` but `identity`. Strapi's body parser inflates gzip, deflate and br before the
   handler runs, so a compressed body would otherwise pass the cap on its compressed size; both
   targets refuse an encoded body alike.
2. **413** for a body over `INGEST_MAX_BODY_BYTES` (at most 65,536): its declared length, then the
   body itself (text by its bytes; on Strapi a body the JSON parser already decoded by the bytes of
   its JSON, which can only exceed what was sent for numbers in exponent form, which the SDK never
   sends). On strapi-php the body is read raw, at most one byte past the cap.
3. **400** for an invalid batch, the whole batch: the same rules as the SDK's `parseTrackingBatch`,
   held to the shared vectors in `packages/tracking/src/testing/batch-vectors.json` on both targets.
4. **404** when the key (the `X-Idg-Write-Key` header of a fetch, the body's `writeKey` of a beacon,
   never the URL) is unknown or its property is inactive. One query asks for both, and the answers
   are identical. No property id, owner id or other relation is ever taken from the body.
5. **403** when `Origin` is absent or not one of the property's `allowedOrigins` (compared exactly;
   the model refuses an origin a browser never sends, such as one with `:443`).

6. **429** with `Retry-After` past `INGEST_KEY_RATE_PER_MINUTE` for the key, counted under the
   property's id (in the cache on strapi-php, in bounded per-process memory on Strapi).
7. **202** with no body. Each accepted event becomes one Event row with `property` and `owner` from
   the key's property; an event skipped (below) changes nothing in the answer.

A header sent twice (`Origin` or `X-Idg-Write-Key`) depends on what the server hands the handler.
Node (Strapi) joins the values with `, `, and so do Apache and nginx in front of PHP; the joined
value matches no origin or key, so the request is refused (403 or 404). PHP's built-in server, the
one `pnpm contract:live` uses, keeps only the first value, so there the second is ignored.

**Database failures answer 503**, which the SDK retries with backoff (it retries any `5xx` and
`429`, and drops a batch on any other `4xx`); events stored before the failure are skipped as
repeats when the batch comes again. On both targets that holds for every database failure on this
route:

- in the handler: the key lookup, the per-key count (in strapi-php's cache, which `.env.example`
  puts in the database) and each event's store, logged as `IngestEvent: the database failed at the
<stage> (<error class>)`;
- on strapi-php, before the handler: camis' endpoint guard counts the per-address throttle in the
  same cache, and camis' error envelope (`StrapiErrors`) answers any `QueryException` 400
  "Validation failed". `app/Ingest/IngestDatabaseFailures.php`, registered from the protected
  `app/Providers/AppServiceProvider.php` (Laravel's own provider, which camis does not write), adds
  an exception renderer at boot, ahead of the one `StrapiErrors` adds during the request, that
  answers a `QueryException` or `PDOException` on `POST /api/ingest/events` 503, and stops Laravel
  from reporting it with its query. It knows the route by the endpoint camis' routes serve on it
  (`IngestEvent`), not by its path, so another API prefix keeps it, and with an exception handler
  that is not Laravel's an app serving requests fails to boot rather than answer 400; it logs `IngestEvent: the database failed before the handler
(<error class>)`. A broken or missing cache table, or an unreadable database file, is such a
  failure. On Strapi the throttle counts in memory, so nothing before the handler reads the
  database.

None of these logs the error's message, which holds the query and its bindings (the key, the
body's values), nor the body or headers. A deadlock between two batches on MySQL or PostgreSQL is
such a failure. Every other database failure on the API keeps camis' answer (400). Any other
unexpected error on the ingestion route answers 500, which the SDK also retries.

**Every other failed query is logged without its values**, on both targets, by camis: the error
itself is changed before anything reads it (`app/Support/CamisFailedQueries.php`,
`src/database/failed-queries.ts` of the generated projects), so the log, an error tracker and an
answer that repeats its message get the statement with its placeholders and the driver's code
alone. Not covered: a failed queued job's exception is kept whole in `failed_jobs`.
`tests/Feature/Security/FailedQueryValuesTest.php` holds this app to it, and `IngestDatabaseFailures`
keeps its own line on the ingestion route.

What is stored (`app/Ingest/IngestedEvent.php`, `src/ingest/normalise.ts`, held to the same
`cms/tests/fixtures/ingest-normalise-vectors.json`):

- `dedupeKey`: the SHA-256 of `<property id>:<event id>`, unique. A repeat is skipped. strapi-php
  relies on the unique index, each event in its own savepoint; Strapi has no unique index (camis
  does not generate one), so it serialises writes per `dedupeKey` within the process and reads
  before it creates, and when a create fails but the row is there afterwards (another process
  stored it, which Strapi's unique check refuses), it counts as a repeat, not a failure.
- `occurredAt = at + (now - sentAt)`. An event more than 25 hours back or 5 minutes ahead after
  that correction is skipped.
- `path` with only the query parameters named in the property's `allowedQueryParams`, in their
  order, and never a fragment; `referrerHost`: the referrer's host in lower case, or nothing for an
  IP address, a bare name such as `localhost`, or a port alone.
- `page_view` is always accepted and never keeps properties. Any other event is skipped unless the
  property's `allowedEvents` lists it, and only the property keys listed for it are kept.
- `sessionId` as sent, or nothing.

Never read, stored or logged: the caller's IP address, its User-Agent, cookies, the wire `user` id,
the write key (compared, never stored). The address exists only in camis' short-lived throttle
counter, keyed by a hash.

## The summary endpoint

`PropertySummary` (`GET /api/properties/:id/summary?range=24h|7d|30d`) is not public: camis lets
through only a role that lists it in `roles.json` (`authenticated`), and answers 403 without a
session and 401 for a bad token before the handler runs. On strapi-php it is
`App\Hooks\PropertySummary`; on Strapi the `property-summary` controller. Both, in this order,
every answer with `Cache-Control: no-store` (on strapi-php camis' refusals before the handler get it
too, as every answer does, from `app/Security/SecurityHeaders.php`, which
`app/Providers/AppServiceProvider.php` runs on every answer; Strapi's refusals before the controller have none):

1. **400** unless the query string holds `range` exactly once, as `24h`, `7d` or `30d` (strapi-php
   reads the raw query string, so `range[]=7d` and a repeated `range` are refused as on Strapi).
2. **403** when the request has no user (a token that is not a user's).
3. **404** for an id that is not a document id, or that is not a property **owned by the caller**:
   one query asks for both (`document_id` and `owner`), so a missing property and someone else's
   answer identically.
4. **200** with the figures, from two grouped queries over the property's events
   (`app/Summary/SummaryQueries.php`, `src/summary/summary-sql.ts`): the bucket of each event by a
   `CASE` over bound edge times, then the distinct sessions of the range and of the one before (on MySQL and MariaDB by
   their bytes, as the default collations fold case). The
   clock is the server's, in UTC (`SummaryWindow.php`, `summary-window.ts`).
5. **503** when the database fails, logged as `PropertySummary: the database failed at the <stage>
(<error class>)`, never with the error's message, the id or an event's text.

Strapi's queries take the table and column names from Strapi's own metadata for Event, checked
against `[a-z_][a-z0-9_]{0,62}`; strapi-php's use the Event model's table with its prefix. Both are
held to `cms/tests/fixtures/property-summary-vectors.json`.

## The hook and the schedule

- `IssueIngestKey` (Property `beforeCreate`) returns `pk_` followed by 40 characters from a
  cryptographically secure generator (`Str::random()` in PHP, `crypto.randomInt` in Node), ignoring
  its input. The field is not required, so a create sends no key.
- `RotateIngestKey` (`POST /api/properties/:id/ingest-key`, not public: camis lets through only
  a role that lists it, `authenticated`, and throttles it to 10 a minute per address) gives the
  property a new key from the same generator and answers it, with `Cache-Control: no-store` on
  every answer. It never reads the body. A caller without a user is 403; one query asks for the
  document id and the caller as owner (an update on strapi-php, a lookup before the update on
  Strapi), so another user's property and a missing one are both 404 and neither changes. A
  database failure is 503, logged as `RotateIngestKey: the database failed (<error class>)`.
- `ingestKey` is `writable: false` in `camis.json`: camis' content API refuses a body naming it
  (400 `Invalid key ingestKey`) on both targets, strapi-php's admin panel shows it disabled and
  Strapi's Content Manager refuses a value for it, so a key is never set, changed, cleared or probed
  through any of them (what is left on Strapi: camis' `serverOwnedField` gap, `cms/README.md`).
  On strapi-php, `ServerOwnedIngestKey` (registered by `AppServiceProvider`) also keeps the stored
  key on every other model save (the MCP tools, code added later); the rotation writes with the
  query builder, which no model event sees.
- `LimitPropertiesPerOwner` runs around Property's create route on both targets: an account that
  owns 25 properties (`MAX`, the content API's page size, so one page lists them all) is answered
  409 `ConflictError` "An account holds at most 25 properties" and nothing is created. One owner's
  creates are counted one at a time: under a cache lock on strapi-php (shared by every PHP process
  on a shared cache store), in the process's memory on Strapi (two Strapi processes could each let
  one more through). A caller without a user is left to the route; a failed count is 503, logged as
  `LimitPropertiesPerOwner: the database failed (<error class>)`.
- `RequireVisiblePropertyName` runs before them, around Property's create and update routes on both
  targets: a name that holds no visible character (blanks, zero-width spaces and joiners, Hangul
  fillers, variation selectors, tag characters, combining and other marks with no base character,
  format characters, the object replacement character U+FFFC) is answered 400 `ValidationError` "name must hold a
  visible character" on the `name` path, and nothing is kept. The writes past the routes are refused
  the same way: on strapi-php by the model (`PropertyNames::register`, from `AppServiceProvider`),
  which the admin panel's form, the MCP tools and code added later save through, its error shown
  under the form's `data.name`; on Strapi by a lifecycle on Property (`refuseInvisiblePropertyNames`,
  set up from the email plugin's extension) on a create, an update, `createMany` and `updateMany`,
  which the Content Manager writes through (Strapi logs each refusal there as an error, as it logs
  any error that is not its own class). Not refused: on strapi-php, a write with the query builder
  or SQL and `php artisan strapi:import`, which inserts with the query builder and fires no model
  event; on Strapi, a write past its query engine (knex or SQL). The admin forms
  take any other name of 1 to 80 characters, in any script: the model declares no pattern on the
  name, as strapi-php's Filament form tests a pattern without the `u` flag, byte by byte.
  Both back ends check one table of code points (`src/middlewares/invisible-name-table.ts` and
  `app/Accounts/InvisibleNameTable.php`), written by `cms/scripts/invisible-name-table.ts` from
  Unicode 17.0.0 (the pinned `@unicode/unicode-17.0.0` devDependency) and the hand-listed ranges,
  not from each runtime's `\p{M}` and `\p{Cf}`, whose Unicode versions differ (PHP's PCRE 10.42 has
  Unicode 15, Node 22 Unicode 17: 142 code points apart); `cms/tests/invisible-name-table.test.ts`
  fails while the checked-in tables differ from the script's output, and runs both checks over
  every scalar code point. The client's check (`@identgineer/tracking`'s `isVisiblePropertyName`)
  uses the browser's own `\p{M}` and `\p{Cf}` and is advisory: a browser of another Unicode version
  may send a name the server answers 400, or hold back one it would take.
  `cms/tests/property-name-strapi.test.ts` runs both checks over `@identgineer/tracking`'s
  `property-name-vectors.json`; `PropertyAdminNameTest` saves names through the Filament form.
- A change of address (`EmailChange`) is camis' own (`accounts.emailChange` in `camis.json`): its
  routes, its type and table, its rules, and the grants of each role on it are generated, and
  nothing here adds to them. [`cms/README.md`](../README.md#a-change-of-address) says what this
  project relies on and which tests hold it. What is left here is the production check, which refuses to serve while
  `CAMIS_EMAIL_CHANGE_URL` is set to a page camis would not link to
  (`app/Security/DeploymentCheck.php`), and what takes over a database from before
  ([Upgrading](#upgrading)). camis deletes the changes past their 30 minutes itself, each day at 03:41 on
  both targets.
- No session outlives a change of its account's password or address, whoever makes it, and no
  sign-in, refresh, edit or second change beside one does either. camis generates this on both
  targets (`src/accounts/sessions.ts`, `app/Support/StrapiAccountCredentials.php`; camis'
  `docs/PLAN.md`, Phase 117, has the orders of the steps), its change of address included; nothing
  here adds to it. This project's tests hold the generated apps to it, another request answered in
  full at every point where one asks for the database:
  `tests/Feature/Accounts/CredentialChangeTest.php` and `EmailChangeTest.php` (strapi-php,
  run by `pnpm contract:live`) and `cms/tests/strapi` (Strapi, run by `pnpm contract:strapi`, once
  for each way it issues tokens). What is left: a password or an address written past the `User` model or Strapi's
  query engine (SQL, a data transfer import) ends nothing.

- `PurgeExpiredEvents` (daily, 03:17) deletes, for each property, the events older than its
  `retentionDays`. It deletes in bulk, so no per-entry webhook or lifecycle runs. A property whose
  `retentionDays` is below 1 or not a whole number (only a row written past the model's 1 to 400)
  keeps every event, on both targets.

## Upgrading

Nothing is deployed yet; these are for a database or an environment made with an earlier version of
this repository. Deploys of strapi-php migrate by themselves (`docs/DEPLOY.md`).

### A Strapi project from 5.48 to 5.67

What camis generates is a Strapi 5.67 project now. strapi-php is not concerned.

- **How.** Back up the database; run `pnpm cms:generate`; then, in the project and on Node.js 22 or
  later, `npm install` and `npm run build`. Strapi alters its database at the first start.
- **Nobody is signed out**, whichever way tokens are issued: access and refresh tokens from before
  hold, and one a password change had ended stays refused. A change of address that waits can still
  be confirmed with the link mailed before.
- **An administrator turns on the list of sessions**, in refresh mode: in Users & Permissions, for
  the Authenticated role, `getSessions` and `revokeSession`. Strapi gives them itself in a new
  database only; until then `identity.listSessions()` and `revokeSession()` are refused with 403.
- **A logout ends one sign-in**, where it ended every one of the account's: the one whose token it
  carries, and with it the one the refresh cookie names. The identity client
  documents exactly that, and asks for every one with `signOut({ everywhere: true })`; code that
  calls `POST /api/auth/logout` itself sends `{"scope": "all"}` for the same.
- **A refresh token is good once.** Used again it is 401, where 5.48 gave the same new one again.
- **A sign-in provider's callback** works only in the browser that began it, and leaves no token in
  the address of the site's page. The identity client needs no change.
- **A webhook hears of accounts** (registrations, resets, edits of `/api/users`) only if it names the
  type in `contentTypeEvents` (the generated `DEPLOY.md`, "Accounts and webhooks"). This project sets
  up none.
- **Back to 5.48.** It starts on the database 5.67 altered: accounts, tokens and content are as they
  were, and a change asked for under 5.67 can be confirmed.

Driven by hand, both ways of issuing tokens and there and back, on databases made by the 5.48
project on sqlite, PostgreSQL 16 and MariaDB 10.11, with the same answers on each.

### From this project's own change of address to camis'

- **Environment, both targets.** `IDG_EMAIL_CHANGE_URL` is `CAMIS_EMAIL_CHANGE_URL` now, with the
  same value. With the old name alone strapi-php's production check refuses to serve, and a deploy
  stops before it switches (`identgineer:deployment-check`). With neither, and on Strapi with the old
  one, every request for a change of address is 503, logged as `camis: a change of address was
answered 503: CAMIS_EMAIL_CHANGE_URL is not an https address …`. `CAMIS_EMAIL_CHANGE_PER_HOUR` (5
  unless set) and, on Strapi too, `CAMIS_ACCOUNT_MAIL_PER_HOUR` bound it.
- **Applications.** One built with the client packages from before needs no change and no new
  release: the routes, the requests, the answers and their words are the same. Code that calls the
  routes itself meets two differences: a fourth mail to one address within the hour is not sent,
  though it is answered as sent (the link mailed last stays good), and an administrator's write of
  an `EmailChange` is 403 on Strapi, where it was 400 (it still is where the write gives a field
  only the server writes, such as `newEmail`).
- **strapi-php's database.** The table keeps its name, and camis' migration that makes it has the
  name the earlier one had, so Laravel does not run it again; the earlier table has a
  `password_stamp` no write gives now, and every request for a change would be 503. The migration
  `9999_12_31_000002_replace_earlier_email_changes_table`, also camis', makes the table anew, once. It
  refuses a table of another shape that has rows, which could be anyone's, and a deploy would stop
  there: so this project's migration above runs first, and deletes the changes that wait in
  the earlier table, known by its `password_stamp`. A deploy after that one keeps the changes that wait.
- **Strapi's database.** Strapi alters the table as it starts: `password_stamp` goes, and
  `account_stamp` comes, empty.
- **Strapi's Editor and Author** had their usual rights on the earlier version's changes of address:
  they listed everyone's new addresses, with the hashes, and could delete one. A new database gives
  them none, so the first start takes these rights back
  (`src/upgrades/email-change-rights.ts`), once: one an owner gives them later stays, and so does
  any another role has, which is the owner's to review (Settings, Roles).
- **A change of address that waits** (30 minutes at most) is refused on both targets and has to be
  asked for again. On strapi-php it is deleted: a new password there voided a change by its stamp
  alone, so its link would work again without the stamp. On Strapi it is listed until it expires
  or its account asks again, and its link is refused.
- **Back to the version before.** strapi-php: a new change of address is 503 until the next deploy
  forward, and all else works. Strapi: it alters the table back, and all works. Changes that wait
  are refused again, both ways.
- **An app or project built before, and built again in place.** `camis build` takes out of it the
  files this directory no longer has.

Held by `tests/Feature/Accounts/EmailChangeUpgradeTest.php` and `cms/tests/strapi/upgrade.strapi.test.ts`.

### From this project's own protection of credentials to camis'

- strapi-php: nobody is signed out. Its tokens and sessions are rows, as before.
- Strapi, `legacy-support`: an account whose password or address changed under the old version is
  signed out once, everyone else stays signed in. The old version kept a generation of each such
  account in the core store (`plugin_credential-changes_<id>`), which camis does not read, and
  camis takes a token without a stamp while the account has none; so at boot, before a request is
  served, each of those accounts gets a camis stamp and the old rows are deleted
  (`src/upgrades/account-stamps.ts`; it does nothing at later boots, and of several processes that boot
  at once one does it). Without it a token from
  before that change would be taken again. Going back to the old version afterwards, it finds no
  generation: a token from before such a change would be taken there until it expires.
- Strapi, refresh mode: nobody is signed out. A session is a row, and an old change deleted its.

## Tests and type checking

- After camis builds the live app, `scripts/live-backend.js` stops if camis' manifest
  (`.camis/manifest.json`) lists a file of this directory as one it writes on every build: the copy
  here would replace camis' own unnoticed. `app/Providers/AppServiceProvider.php` is Laravel's own
  today; the stubs camis seeds once (`app/Hooks/*.php`) are meant to be replaced.
- PHPUnit (`tests/Feature/Ingest`, `tests/Feature/Summary`, `tests/Feature/Security`,
  `tests/Feature/Accounts`) runs in the live app on every
  `pnpm contract:live` (`scripts/live-backend.js`), with the three shared vector files passed by
  `TRACKING_BATCH_VECTORS`, `INGEST_NORMALISE_VECTORS` and `PROPERTY_SUMMARY_VECTORS`.
- Vitest (`cms/tests/ingest-*.test.ts`) tests the Strapi side against a fake document service, and
  `cms/tests/ingest-php-vectors.test.ts` runs `app/Ingest`'s validator and normaliser on the shared
  vectors with plain PHP (no Laravel app), so `pnpm test` and CI hold both targets to them.
  `cms/tests/summary-php-vectors.test.ts` does the same for `app/Summary` with PDO sqlite (through
  `SummaryCounts`, the hook's counting, on a stand-in connection that also shows a `mariadb` driver
  gets the byte-wise SQL), and
  `cms/tests/summary-*.test.ts` run the Strapi handler and its SQL over `node:sqlite`.
- `cms/tsconfig.strapi.json` type-checks `src/` and `config/` as the generated Strapi project
  compiles them (CommonJS, the ES2020 library, `strict` off), as part of `pnpm typecheck`.

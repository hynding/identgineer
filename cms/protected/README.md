# protected/

Hand-written code that camis must never overwrite. `camis build` mirrors this directory into
**every** target's output after generating it (`cms/generated/strapi` and
`cms/generated/strapi-php`), so a file here wins over the generated or seeded file at the same path.
`cms/generated/` itself is git-ignored and disposable; anything that must survive a rebuild lives
here. This README is copied into both outputs too.

camis has one protected directory for all targets, so a PHP file placed here is also copied into
the Strapi project and a TypeScript file into the Laravel app. Both are inert in the other target.
Keep each language under the path its own target expects:

| What                                   | strapi-php (Laravel) path                                                    | Strapi path                                                               |
| -------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `IngestEvent` endpoint                 | `app/Hooks/IngestEvent.php`                                                  | `src/api/event/controllers/ingest-event.ts`                               |
| Its parts (validation, rows)           | `app/Ingest/*.php`                                                           | `src/ingest/*.ts`                                                         |
| Its limits                             | `config/ingest.php`                                                          | `src/ingest/settings.ts`                                                  |
| `PropertySummary` endpoint             | `app/Hooks/PropertySummary.php`                                              | `src/api/property/controllers/property-summary.ts`                        |
| Its parts (range, SQL, figures)        | `app/Summary/*.php`                                                          | `src/summary/*.ts`                                                        |
| `IssueIngestKey` hook (Property)       | `app/Hooks/IssueIngestKey.php`                                               | `src/hooks/issue-ingest-key.ts`                                           |
| `RotateIngestKey` endpoint             | `app/Hooks/RotateIngestKey.php`                                              | `src/api/property/controllers/rotate-ingest-key.ts`                       |
| `LimitPropertiesPerOwner` (create)     | `app/Hooks/LimitPropertiesPerOwner.php`                                      | `src/middlewares/limit-properties-per-owner.ts`                           |
| `RequireVisiblePropertyName`           | `app/Hooks/RequireVisiblePropertyName.php`, `app/Accounts/PropertyNames.php` | `src/middlewares/require-visible-property-name.ts`                        |
| The key kept on a model save           | `app/Ingest/ServerOwnedIngestKey.php`                                        | — (camis' own guard in the API and the Content Manager)                   |
| `PurgeExpiredEvents` schedule          | `app/Hooks/PurgeExpiredEvents.php`                                           | `src/cron/purge-expired-events.ts`                                        |
| `RequestEmailChange` endpoint          | `app/Hooks/RequestEmailChange.php`                                           | `src/api/email-change/controllers/request-email-change.ts`                |
| `ResendEmailChange` endpoint           | `app/Hooks/ResendEmailChange.php`                                            | `src/api/email-change/controllers/resend-email-change.ts`                 |
| `ConfirmEmailChange` endpoint          | `app/Hooks/ConfirmEmailChange.php`                                           | `src/api/email-change/controllers/confirm-email-change.ts`                |
| Their rules and mails                  | `app/Accounts/EmailChange{s,Mail}.php`, `config/account.php`                 | `src/email-change/{email-changes,mail}.ts`                                |
| Accounts from before camis' own stamps | — (nothing to take over)                                                     | `src/upgrades/account-stamps.ts`, run from `src/extensions/email/`        |
| Handler tests (PHPUnit)                | `tests/Feature/{Ingest,Summary,Accounts}/*.php`                              | — (Vitest, `cms/tests/ingest-*.test.ts`, `cms/tests/summary-*.test.ts`)   |
| Extra API routes (strapi-php only)     | `routes/api-custom.php`                                                      | —                                                                         |
| Response headers, production check     | `app/Security/*.php`, `config/security-txt.php`                              | — (Strapi's own `strapi::security`; `cms/README.md`, "Backend hardening") |
| Deploy commands and release header     | `app/Deploy/*.php`, tests in `tests/Feature/Deploy/*.php`                    | — (`docs/DEPLOY.md`)                                                      |
| Apache rules (strapi-php only)         | `.htaccess`, `public/.htaccess`                                              | — (inert)                                                                 |
| Web routes (strapi-php only)           | `routes/web.php`: none, so the root answers 404                              | —                                                                         |
| Front controller (strapi-php only)     | `public/index.php`: the headers before anything can fail                     | —                                                                         |
| App settings (strapi-php only)         | `config/app.php`: debug only in a development environment                    | — (inert)                                                                 |
| Live contract aid (strapi-php)         | `app/Testing/ProviderThatFailsToRegister.php`                                | —                                                                         |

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
- A change of address (`EmailChange`, owned by its account) is asked for with the new address and
  the current password (`RequestEmailChange`), and made only when the link mailed to the new
  address is opened (`ConfirmEmailChange`, public: the link's code is the credential). Both targets
  answer alike, held to each other by `cms/tests/email-change-strapi.test.ts` (the Strapi handler,
  and `app/Accounts`' mails through plain PHP), `tests/Feature/Accounts/EmailChangeTest.php` and
  `cms/tests/strapi` (the generated Strapi project itself):
  - the new address is taken in ASCII alone, by the rule camis holds registration, the admin panel
    and the API to on both targets, and stored in lower case (strapi-php asks camis' own check;
    Strapi has a copy, as nothing here may import a generated file, held to camis' two by
    `cms/tests/live/email-address-parity.live.test.ts` and `cms/tests/strapi` over
    `cms/tests/fixtures/email-address-vectors.json` and a generated corpus): an international domain is entered in its `xn--` form, and a local part outside
    ASCII is refused. A mailer folds look-alikes (fullwidth or mathematical letters, a Kelvin sign)
    to plain letters under UTS-46, so accepting them would let a taken address through under
    another spelling and mail its owner a link; in ASCII the address compared with every account's
    address and username is exactly the one mailed. Anything else is refused by field, "email must
    be a valid email in ASCII, an international domain in its xn-- form", before anything is
    stored or counted;
  - the code is 32 random bytes in base64url; only its SHA-256 is stored, looked up by it and
    compared again with `hash_equals` / `timingSafeEqual`; it works once, for 30 minutes, and only
    the latest one: a new request or a resend replaces the change, any other change of the password
    or the address voids it, whoever makes it, and the account's deletion deletes it (an owned
    row). The change keeps a stamp of the account and its credentials from when it was asked for
    (`passwordStamp`): on Strapi the SHA-256 of the account's id and the random stamp camis gives an
    account with every such change (`camis_account_stamps`; nothing for an account that has none),
    read before the account; on strapi-php the SHA-256 of the account's id, the password's hash and
    the address. With the id in it, a change moved to another account is refused;
  - only the server writes a change. On Strapi a role may hold rights on changes and none on
    accounts (Strapi's own Editor does), and could otherwise give the change of an account of its
    own to someone else's; so the document service, by which the Content Manager and Strapi's MCP
    tools write, refuses to create, update or clone one with a 400 (`guardEmailChanges`). On
    strapi-php the admin panel is for super administrators, and the id in the stamp refuses a moved
    change;
  - asking and confirming lock the account's row before they touch the change, the order in which an
    account is deleted, so the two never deadlock: a request beside its account's deletion is 403
    and a link is refused. Both read what is committed whatever PostgreSQL's default isolation is,
    so neither is refused for having waited. No change is left without an account: strapi-php
    deletes an account's with it, and on Strapi each deletion of an account deletes the changes it
    leaves ownerless;
  - an address held by another account is answered as any other, and the change is stored, but
    that address is sent a notice and no code, and the confirmation refuses it. An address that is
    only another account's username counts as held. The accounts that hold it are counted, not
    looked up: a look-up would stop at the first match and answer sooner for a taken address;
  - the current address is told when a change is asked for and when it is made; a confirmed change
    sets the address (and the username, where it was the old address) and marks it confirmed. It is
    written holding the account's row, through what camis guards on each target (Strapi's user
    service, `StrapiAccountCredentials` on strapi-php), so it ends every session and token of the
    account and takes back a password reset code mailed to the old address (below);
  - two confirmations of one address make it one account's: on strapi-php the users table's unique
    address refuses the second write, answered as a link to a taken address; Strapi keeps no unique
    index on users' addresses, so its confirmations of one address run one at a time, in each
    process (several Strapi processes could each write it once);
  - each account asks or resends at most 5 times an hour (a cache count on strapi-php, the process's
    memory on Strapi), on top of camis' per-address throttle of each endpoint;
  - `IDG_EMAIL_CHANGE_URL` (`config/account.php`) is the site's `/account/email/`, the link the code
    is added to; without a valid `https://` one with no query (`http://` only to `localhost`,
    `127.0.0.1` or `[::1]`, for local development; strapi-php's production check refuses any other
    on both counts), a request is 503 and
    logged as `EmailChanges: <reason>`, never with an address or a code.
- No session outlives a change of its account's password or address, whoever makes it, and no
  sign-in, refresh, edit or second change beside one does either. camis generates this on both
  targets (`src/accounts/sessions.ts`, `app/Support/StrapiAccountCredentials.php`; camis'
  `docs/PLAN.md`, Phase 117, has the orders of the steps); nothing here adds to it but the change of
  address above, which goes through it. This project's tests hold the generated apps to it with that
  change on top, another request answered in full at every point where one asks for the database:
  `tests/Feature/Accounts/CredentialChangeTest.php` and `EmailChangeTest.php` (strapi-php,
  run by `pnpm contract:live`) and `cms/tests/strapi` (Strapi, run by `pnpm contract:strapi`, once
  for each way it issues tokens). What is left: a password or an address written past the `User` model or Strapi's
  query engine (SQL, a data transfer import) ends nothing.

  **At the first deploy of this version**, from one where this directory kept that protection
  itself:
  - strapi-php: nobody is signed out. Its tokens and sessions are rows, as before.
  - Strapi, `legacy-support`: an account whose password or address changed under the old version is
    signed out once, everyone else stays signed in. The old version kept a generation of each such
    account in the core store (`plugin_credential-changes_<id>`), which camis does not read, and
    camis takes a token without a stamp while the account has none; so at boot, before a request is
    served, each of those accounts gets a camis stamp and the old rows are deleted
    (`src/upgrades/account-stamps.ts`; it does nothing at later boots, and of several processes that
    boot at once one does it). Without it a token from
    before that change would be taken again. Going back to the old version afterwards, it finds no
    generation: a token from before such a change would be taken there until it expires.
  - Strapi, refresh mode: nobody is signed out. A session is a row, and an old change deleted its.
  - A change of address waiting for its link (30 minutes at most) is refused and has to be asked for
    again, on both targets: its stamp is not made as before.

- `PurgeExpiredEvents` (daily) deletes the changes of address past their 30 minutes, whose new
  address would otherwise stay in clear until the account asks again or goes: it stays until the first
  run after that time, a day at most where the schedule runs every day. It then deletes, for each property, the events older than its
  `retentionDays`. It deletes in bulk, so no per-entry webhook or lifecycle runs. A property whose
  `retentionDays` is below 1 or not a whole number (only a row written past the model's 1 to 400)
  keeps every event, on both targets.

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

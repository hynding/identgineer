# protected/

Hand-written code that camis must never overwrite. `camis build` mirrors this directory into
**every** target's output after generating it (`cms/generated/strapi` and
`cms/generated/strapi-php`), so a file here wins over the generated or seeded file at the same path.
`cms/generated/` itself is git-ignored and disposable; anything that must survive a rebuild lives
here. This README is copied into both outputs too.

camis has one protected directory for all targets, so a PHP file placed here is also copied into
the Strapi project and a TypeScript file into the Laravel app. Both are inert in the other target.
Keep each language under the path its own target expects:

| What                                       | strapi-php (Laravel) path                                                    | Strapi path                                                               |
| ------------------------------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `IngestEvent` endpoint                     | `app/Hooks/IngestEvent.php`                                                  | `src/api/event/controllers/ingest-event.ts`                               |
| Its parts (validation, rows)               | `app/Ingest/*.php`                                                           | `src/ingest/*.ts`                                                         |
| Its limits                                 | `config/ingest.php`                                                          | `src/ingest/settings.ts`                                                  |
| `PropertySummary` endpoint                 | `app/Hooks/PropertySummary.php`                                              | `src/api/property/controllers/property-summary.ts`                        |
| Its parts (range, SQL, figures)            | `app/Summary/*.php`                                                          | `src/summary/*.ts`                                                        |
| `IssueIngestKey` hook (Property)           | `app/Hooks/IssueIngestKey.php`                                               | `src/hooks/issue-ingest-key.ts`                                           |
| `RotateIngestKey` endpoint                 | `app/Hooks/RotateIngestKey.php`                                              | `src/api/property/controllers/rotate-ingest-key.ts`                       |
| `LimitPropertiesPerOwner` (create)         | `app/Hooks/LimitPropertiesPerOwner.php`                                      | `src/middlewares/limit-properties-per-owner.ts`                           |
| `RequireVisiblePropertyName`               | `app/Hooks/RequireVisiblePropertyName.php`, `app/Accounts/PropertyNames.php` | `src/middlewares/require-visible-property-name.ts`                        |
| The key kept on a model save               | `app/Ingest/ServerOwnedIngestKey.php`                                        | — (Strapi's Content Manager can still change it: `serverOwnedField`)      |
| `PurgeExpiredEvents` schedule              | `app/Hooks/PurgeExpiredEvents.php`                                           | `src/cron/purge-expired-events.ts`                                        |
| `RequestEmailChange` endpoint              | `app/Hooks/RequestEmailChange.php`                                           | `src/api/email-change/controllers/request-email-change.ts`                |
| `ResendEmailChange` endpoint               | `app/Hooks/ResendEmailChange.php`                                            | `src/api/email-change/controllers/resend-email-change.ts`                 |
| `ConfirmEmailChange` endpoint              | `app/Hooks/ConfirmEmailChange.php`                                           | `src/api/email-change/controllers/confirm-email-change.ts`                |
| Their rules and mails                      | `app/Accounts/EmailChange{s,Mail}.php`, `config/account.php`                 | `src/email-change/{email-changes,mail}.ts`                                |
| No token outliving a change of credentials | `app/Accounts/{CredentialChanges,AccountToken}.php`                          | `src/credential-change/*.ts`                                              |
| Handler tests (PHPUnit)                    | `tests/Feature/{Ingest,Summary,Accounts}/*.php`                              | — (Vitest, `cms/tests/ingest-*.test.ts`, `cms/tests/summary-*.test.ts`)   |
| Extra API routes (strapi-php only)         | `routes/api-custom.php`                                                      | —                                                                         |
| Response headers, production check         | `app/Security/*.php`, `config/security-txt.php`                              | — (Strapi's own `strapi::security`; `cms/README.md`, "Backend hardening") |
| Deploy commands and release header         | `app/Deploy/*.php`, tests in `tests/Feature/Deploy/*.php`                    | — (`docs/DEPLOY.md`)                                                      |
| Apache rules (strapi-php only)             | `.htaccess`, `public/.htaccess`                                              | — (inert)                                                                 |
| Web routes (strapi-php only)               | `routes/web.php`: none, so the root answers 404                              | —                                                                         |
| Front controller (strapi-php only)         | `public/index.php`: the headers before anything can fail                     | —                                                                         |
| App settings (strapi-php only)             | `config/app.php`: debug only in a development environment                    | — (inert)                                                                 |
| Live contract aid (strapi-php)             | `app/Testing/ProviderThatFailsToRegister.php`                                | —                                                                         |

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

**Every other failed query is logged without its values.** Laravel's default report logs an
exception's message and those it wraps: a failed query's holds its SQL with the bindings written in,
and the driver's own message, which quotes the refused value of a unique violation on MariaDB and
PostgreSQL (SQLite names the column only). During an outage that would put addresses and password
hashes from an insert into `laravel.log`. `app/Security/DatabaseFailureReports.php`, registered
from `AppServiceProvider` after `IngestDatabaseFailures` (whose line stays the one on the ingestion
route), logs any failure with a `QueryException` or a `PDOException` anywhere in its chain as
`DatabaseFailureReports: <class>[ in <wrapping class>] on connection "<name>", SQLSTATE <state>
(driver code <code>): <SQL with its placeholders>`, and skips the default report; the answer is
camis' as before. A statement is logged in full only as the query builder writes it: with no
apostrophe, dollar sign (PostgreSQL's dollar quoting), comment marker (`--`, `/*`, `#`), double
quote on MySQL and MariaDB (a string there) or, on SQLite and PostgreSQL, double-quoted token not
shaped as a name (SQLite takes one it finds no column for as a string), and at most 4000
characters. Any other is logged as `[statement withheld: <reason>] <first keyword>, <length>
characters`, as no masking of literals reads every dialect reliably. A query the builder writes
with a JSON path (`where('data->key', …)`), whose path every dialect's grammar writes in
apostrophes, is therefore always withheld, its keyword and length logged alone. On SQLite a
double-quoted token shaped as a name is logged as written even where SQLite reads it as a string,
as it cannot be told from a name without the schema. The stack trace and the driver's message are
dropped from the log too: an operator finds the call site from the SQL, the
SQLSTATE and the driver code. Requests, queued jobs and artisan commands report through the same
handler; with an exception handler that is not Laravel's an app serving requests fails to boot.
Not covered: artisan prints an uncaught exception's message on the terminal it runs in, a failed
queued job's full exception text is kept in `failed_jobs`, and a number written into hand-written
SQL is logged as written. An error tracker wired into `bootstrap/app.php` registers its report callback before this one
and receives the whole exception, message and bindings included: one added later must be
configured to scrub them before it sends anything. On Strapi a failed
query's error, whose message knex writes with the SQL's values in, is logged as Strapi logs it; not
changed here. camis could log this way itself (noted for camis).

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
  (400 `Invalid key ingestKey`) on both targets and strapi-php's admin panel shows it disabled, so a
  key is never set, changed, cleared or probed through either content API (Strapi's Content
  Manager still lets an editor change it, camis' `serverOwnedField` gap).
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
  and `app/Accounts`' address checks and mails through plain PHP on
  `cms/tests/fixtures/email-address-vectors.json`, and a generated corpus in
  `cms/tests/email-address-parity.test.ts`) and `tests/Feature/Accounts/EmailChangeTest.php`:
  - the new address is taken in ASCII alone, as registration on strapi-php takes one, and stored in
    lower case: an international domain is entered in its `xn--` form, and a local part outside
    ASCII is refused. A mailer folds look-alikes (fullwidth or mathematical letters, a Kelvin sign)
    to plain letters under UTS-46, so accepting them would let a taken address through under
    another spelling and mail its owner a link; in ASCII the address compared with every account's
    address and username is exactly the one mailed. Anything else is refused by field, "email must
    be a valid email in ASCII, an international domain in its xn-- form", before anything is
    stored or counted;
  - the code is 32 random bytes in base64url; only its SHA-256 is stored, looked up by it and
    compared again with `hash_equals` / `timingSafeEqual`; it works once, for 30 minutes, and only
    the latest one: a new request or a resend replaces the change, a password change voids it (the
    change keeps the account's password stamp from when it was asked, read before the account: on
    Strapi a random value in the core store, which the users' lifecycle renews around every
    password write through the query engine (a change, a reset or an admin edit), unsettled before
    the write, so no change is confirmed during it, and settled after it, so none asked for during
    it stays valid; on strapi-php the SHA-256 of the password hash), and the account's deletion
    deletes it (an owned row). On Strapi a password write that fails after its stamp is
    unsettled, or a settled stamp that cannot be written after it, leaves the stamp unsettled:
    every change of address of that account is refused at its link and resend (a request still
    answers 200 and mails a link) until the account's password is written again, by a change or
    a reset; each request, resend or link that meets it logs a warning naming the account's id
    alone, and the stamp that could not be written an error;
  - an address held by another account is answered as any other, and the change is stored, but
    that address is sent a notice and no code, and the confirmation refuses it;
  - the current address is told when a change is asked for and when it is made; a confirmed change
    sets the address (and the username, where it was the old address) and marks it confirmed, and
    ends every session and token of the account at once, on both targets (below);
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
- No token outlives a change of its account's credentials (a password change, a reset, a confirmed
  change of address, or either edited by an administrator), on either target: not one issued
  before it, nor one issued after it to a sign-in that had checked the old password just before.
  Clocks play no part. A sign-in or a refresh that meets a change is refused as a wrong password or
  an invalid token is, or is answered with a token that no longer works, and its holder signs in
  again; the token the change itself answers with works at once, and so does a sign-in with the new
  password after it. Of two password changes made at once with the same old password, one is made
  and the other is refused (400, "The account's password or address has just been changed").
  - strapi-php (`app/Accounts/CredentialChanges.php`, `AccountToken.php`) keeps every token on the
    server. A change saved through the `User` model ends all of the account's sessions and tokens
    once it is written, a password in the same transaction. A new token is stored in a transaction
    that holds the account's row, and only while the row's password and address are those the
    request first read, and while its session is still there. A password is written only over the
    one it was read with, so a hash brought to the configured cost does not undo a change either;
    that write changes no password and ends no session.
  - Strapi (`src/credential-change/credential-change.ts`, set up at boot from
    `src/extensions/email/strapi-server.ts`, as camis writes `src/index.ts` and users-permissions'
    extension, and nothing for the email plugin) keeps a random generation of each account's
    credentials in the core store (`plugin_credential-changes_<id>`, which no API reads or writes).
    A database lifecycle of the user renews it before a password or another address is written, and
    again after, so an edit in the admin panel counts too. A sign-in, by password or by provider,
    reads the generation once its password is checked, then reads the account again, and is
    refused if the credentials are not those it checked.
    - `legacy-support`: the token carries that generation and is taken only while it is the
      account's.
    - refresh mode: a token is taken only while its session is open, so a sign-out ends the access
      token at once as well. A session is opened, rotated and ended holding the account's row, is
      opened only while the sign-in's generation is the account's, and every session of the account
      is ended once the change is written.

    An authenticated request costs one query more, for the generation or for the session; a request
    without a token, or with one users-permissions refuses, reads nothing. Admin and API tokens are
    not touched.

  What is left: a password or an address written past the `User` model or Strapi's query engine
  (SQL, a bulk update, a data transfer import) ends nothing. If Strapi's database fails between the
  write and the renewal after it, a sign-in checked during the write may keep its `legacy-support`
  token: the update fails, and an error in the log names the account's id and says to write the
  password again. Every order of the steps is run in
  `cms/tests/credential-change-interleavings.test.ts` (Strapi, on an in-memory database with
  transactions and row locks) and `tests/Feature/Accounts/CredentialChangeTest.php` (a change at
  every point between two queries); the rules are in `cms/tests/credential-change-strapi.test.ts`
  and, against strapi-php over HTTP, `packages/identity/src/live-contract/credential-change.live.test.ts`.

- `PurgeExpiredEvents` (daily) deletes, for each property, the events older than its
  `retentionDays`. It deletes in bulk, so no per-entry webhook or lifecycle runs. A property whose
  `retentionDays` is below 1 or not a whole number (only a row written past the model's 1 to 400)
  keeps every event, on both targets.

## Tests and type checking

- After camis builds the live app, `scripts/live-backend.js` stops if camis' manifest
  (`.camis/manifest.json`) lists a file of this directory as one it writes on every build: the copy
  here would replace camis' own unnoticed. `app/Providers/AppServiceProvider.php` is Laravel's own
  today; the stubs camis seeds once (`app/Hooks/*.php`) are meant to be replaced.
- PHPUnit (`tests/Feature/Ingest`, `tests/Feature/Summary`, `tests/Feature/Security`) runs in the live app on every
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

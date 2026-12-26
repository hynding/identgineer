# Going live

The site is built and tested against placeholders: a reserved domain, a contact that reaches no one,
and host decisions left open. This page lists every one of them, and what to do with each before the
site is served at its real address. The [deployment guide](./DEPLOY.md) links here. A test
(`tests/going-live-docs.test.ts`) holds that each placeholder it lists is named below with its value
and where it is set; a new placeholder must be added to that list by hand, since nothing marks one in
the code.

## The placeholders

| Placeholder               | Value now                             | Where it is set                                                       | Before going live                                                                                                                                                                                                                     |
| ------------------------- | ------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The site's address        | `https://identgineer.example/`        | `IDG_SITE_URL` at build time (`apps/site/scripts/site-url.ts`)        | Build with `IDG_SITE_URL` set to the real origin. Canonical links, Open Graph addresses, the sitemap, `robots.txt`, `security.txt`'s `Canonical` and the `.htaccess` redirect to HTTPS all follow it.                                 |
| The security contact      | `mailto:security@identgineer.example` | `PLACEHOLDER_SECURITY_CONTACT` (`apps/site/scripts/security-txt.ts`)  | Replace it with an address someone reads (RFC 9116 `Contact`), and drop the placeholder comment from the file. `apps/site/scripts/security-txt.test.ts` holds the contact to a reserved domain, so change that test with it.          |
| `security.txt`'s expiry   | `2027-06-30T00:00:00.000Z`            | `SECURITY_TXT_EXPIRES` (`apps/site/scripts/security-txt.ts`)          | Keep it under a year ahead (RFC 9116). `apps/site/scripts/security-txt.test.ts` fails from a month before it lapses: confirm the contact, then move the date on.                                                                      |
| Strict Transport Security | `max-age=63072000`                    | `STRICT_TRANSPORT_SECURITY` (`apps/site/scripts/security-headers.ts`) | Decide `includeSubDomains` (it binds every subdomain of the real domain to HTTPS) and `preload` (it adds the domain to browsers' built-in list, which takes months to undo). Neither is sent now; both need every subdomain on HTTPS. |

## The host

The built site carries a generated `.htaccess` (`apps/site/scripts/htaccess.ts`) for Apache on shared
hosting. CI runs it in Ubuntu's Apache and holds every answer to the local server's
(`apps/site/README.md`, "Shared hosting"). On the real host, check:

- **`.htaccess` is read.** The host must allow overrides for the site's folder: `FileInfo` (headers,
  types, rewrites, the 404 page), `AuthConfig` (the refusal below) and `Indexes` (folder indexes, the host's expiry).
  An override the host refuses makes Apache answer 500 to every request; a host that ignores
  `.htaccess` altogether (`AllowOverride None`) serves the site without its headers, so ask the host
  before relying on one.
- **The modules are there:** `mod_headers`, `mod_rewrite`, `mod_mime` and `mod_dir`. Without one, the
  file refuses every request (403) rather than serve the site without its policy.
- **`mod_rewrite` may run:** it needs `FollowSymLinks` (or `SymLinksIfOwnerMatch`) in the `Options` of the
  folder, or every request is refused.
- **HTTPS is Apache's own.** The file redirects plain HTTP for the site's host to HTTPS when Apache
  says the request was not over TLS (`%{HTTPS}`). Behind a proxy that ends TLS and asks Apache over
  plain HTTP, that rule would redirect forever: such a host forces HTTPS itself, and the rule must
  then be dropped from `htaccess.ts`.
- **`TraceEnable Off`.** Apache answers a few requests itself before it reads `.htaccess`, with
  none of the site's headers (`ANSWERED_BEFORE_HTACCESS` in `apps/site/apache/compare.ts`). One is
  `TRACE`, which it echoes back; only the host's own settings can turn that off.
- **Compression.** The byte budgets assume the host compresses text (`apps/site/README.md`,
  "Served as deployed"); the file does not configure it.
- **No header of the host's own is doubled.** The file turns off a host's expiry for every file
  (`ExpiresActive Off`, which needs the `Indexes` override; CI holds it with `mod_expires` on), but a
  host that adds another header the site sends (an `X-Frame-Options` of its own) sends it twice. Ask the
  pages with `curl -sI https://<the real host>/` and compare with `_headers.json`.

- **The folder redirect names the host asked for.** A folder asked for without its slash is
  redirected to it by an address Apache writes from the request's `Host` header when the host's
  setting is `UseCanonicalName Off` (Apache's default); the page is the
  same on any name the host answers to, and the HTTPS redirect always names the site's own host.
- **The site is served from the root of its host.** It cannot be served from a subfolder or a
  `~user` folder: its pages, scripts and styles are linked from the root (`/build/…`), and the
  `.htaccess` names the 404 page, the folder redirect and every file with its own headers by
  their address from the root.
- **A chunk's name is a digest of its bytes.** Each chunk of the client build is kept for a year,
  so the build names it by the bytes it is served with (`apps/site/scripts/content-names.ts`), and
  a built site's check names them again and finds every name unchanged. A host must serve the
  chunks byte for byte as built: one that rewrites or minifies scripts on the way out would serve
  other bytes under the name, which browsers then refuse, since every page gives the integrity of
  each file it loads (`apps/site/scripts/subresource-integrity.ts`).
- **A host that drops the site's headers still serves each page's policy.** Every page states the
  policy it is served with in a `<meta http-equiv="Content-Security-Policy">` before anything it
  loads, all of it but `frame-ancestors`, which a meta element may not carry. On such a host a page
  still refuses an injected script, a script or a frame of another origin and any inline script or
  style it does not name by hash, and still checks each file by its integrity. It loses everything
  else the headers give: any site may frame it (`frame-ancestors`, `X-Frame-Options`); browsers are
  not held to HTTPS, may guess types, and send referrers and open windows as they like; a script
  without an integrity is no longer refused (`Integrity-Policy`); chunks are not kept; and the
  sandbox's previews are not drawn, since its frame runs in an opaque origin and may only load the
  client build with `Access-Control-Allow-Origin`. The grade below fails on such a host: it is a
  last line, not a way to go live.

Then check the address from outside: every page should be A+ on the
[HTTP Observatory](https://developer.mozilla.org/en-US/observatory), as the build's own grade
(`pnpm --filter @identgineer/site grade:headers`) finds it.

## The backend (strapi-php)

The CMS ([`cms/README.md`](../cms/README.md)) is deployed as strapi-php: a Laravel app camis
generates, uploaded to shared hosting. Its settings come from the environment only, as
[`cms/.env.example`](../cms/.env.example) lists them; no generated or committed file holds a secret.
Every placeholder there must be replaced in the host's `.env`, and production refuses to serve
until it is (below).

### Its placeholders

| Setting                                                                                       | Value now                                        | Before going live                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_KEY`                                                                                     | empty                                            | `php artisan key:generate` once, then keep it: a new key signs the admin out and, while the salts below are unset, stops every API token verifying.                                                                                                                                                                                                                                                         |
| `APP_URL`                                                                                     | `https://cms.example.com`                        | The API's own `https://` origin. The refresh cookie is taken from it, the admin's redirects and `security.txt`'s `Canonical` name it.                                                                                                                                                                                                                                                                       |
| `DB_PASSWORD`                                                                                 | `replace-me`                                     | The host's database account (`DB_HOST`, `DB_DATABASE`, `DB_USERNAME` with it); left empty only for sqlite or a socket.                                                                                                                                                                                                                                                                                      |
| `API_TOKEN_SALT`, `TRANSFER_TOKEN_SALT`                                                       | `replace-with-random-salt`                       | At least 16 random characters each, set once and kept: a new salt stops every API or transfer token verifying.                                                                                                                                                                                                                                                                                              |
| `ADMIN_JWT_SECRET`                                                                            | `replace-with-at-least-32-random-bytes`          | At least 32 random characters; it signs the admin API's access tokens.                                                                                                                                                                                                                                                                                                                                      |
| `MAIL_HOST`, `MAIL_USERNAME`, `MAIL_PASSWORD`                                                 | `replace-with-the-smtp-…`                        | The host's SMTP server and account (`MAIL_PORT` 587 unless the host says otherwise). Account mail (confirmation, recovery) leaves through it.                                                                                                                                                                                                                                                               |
| `MAIL_FROM_ADDRESS`                                                                           | `identity@example.com`                           | An address on the real domain that the SMTP account may send as.                                                                                                                                                                                                                                                                                                                                            |
| `CAMIS_CORS_ORIGIN`, `CAMIS_EMAIL_RESET_PASSWORD_URL`, `CAMIS_EMAIL_CONFIRMATION_REDIRECTION` | `https://identgineer.example.com…`               | The site's real origin, and its reset and signed-in pages. The example names `identgineer.example.com`, a placeholder like the site's own `identgineer.example`; both become the real address.                                                                                                                                                                                                              |
| `CAMIS_EMAIL_CHANGE_URL`                                                                      | `https://identgineer.example.com/account/email/` | The site's real `/account/email/` page: a change of address mails the new address this with `?code=`. Unset, or not an `https://` address without a query or fragment (plain `http://` only to `localhost`, `127.0.0.1` or `[::1]`), every change is refused (503, logged); strapi-php's production check refuses a set one that is not, and one set under its earlier name alone (`IDG_EMAIL_CHANGE_URL`). |
| The API host's `security.txt`                                                                 | the site's contact and expiry                    | `protected/config/security-txt.php` holds the site's `PLACEHOLDER_SECURITY_CONTACT` and `SECURITY_TXT_EXPIRES`; `cms/tests/security-txt.test.ts` fails until it says what the site's says, so replace and renew both together.                                                                                                                                                                              |

### What production refuses to serve with

Every environment but `local`, `development` and `testing` (named exactly) is checked as production,
so a misspelt or missing `APP_ENV` fails closed (`cms/protected/app/Security/DeploymentCheck.php`).
There, debug is off from the moment the configuration is read, before any provider registers
(`cms/protected/config/app.php`), whatever `APP_DEBUG` says, so no error, a package's provider failing
included, can show a stack trace, a query or a setting. While any of these stands every request is
answered `503 Service Unavailable` in plain text, and the log names each setting to fix, never its
value (`Refusing every request until the production settings are fixed: …`), once an hour while the
problems stay the same (a marker file in `storage/framework`: one dated in the future counts as
stale, and a link there is replaced, never written through). Where `storage/framework` cannot be
written the line is logged once per PHP process instead: once per worker under PHP-FPM or mod_php,
but on every request where PHP runs as CGI, a process each. The refusals:

- `APP_DEBUG` is true;
- `APP_KEY` is missing, a placeholder or not a key for the cipher;
- a salt or secret above is missing, a placeholder or too short;
- mail would reach no one: `MAIL_MAILER` is `log` or `array`, or a `failover` or `roundrobin` with
  such a mailer among its own;
- the mailer's credentials are missing or placeholders (`MAIL_HOST`, `MAIL_USERNAME` and
  `MAIL_PASSWORD` for SMTP, or `MAIL_URL`; the API key of Postmark, Resend or SES). SMTP without
  credentials is accepted only to a relay on the same machine (`127.0.0.1`, `localhost`, `::1`), as
  `sendmail` is: a remote relay that takes unauthenticated mail is refused;
- `DB_PASSWORD` is a placeholder, or `REDIS_PASSWORD` or `MEMCACHED_PASSWORD` is while the cache,
  the sessions or the queue use them (none at all is accepted, for a server on the same machine);
- the disk files are stored on (`FILESYSTEM_DISK`, `CAMIS_UPLOAD_DISK`) is S3 with only one of
  `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`, or either a placeholder, or Cloudinary without
  `CLOUDINARY_KEY` and `CLOUDINARY_SECRET` (or a `CLOUDINARY_URL` holding them). S3 (and SES) with
  neither AWS key is accepted: the AWS SDK then takes the host's own credentials (an IAM role), which
  the check cannot see;
- `CAMIS_UPLOAD_ALLOWED_TYPES` is unset (every type may be uploaded), or lets through a type a
  browser runs script in (`text/html`, `application/xhtml+xml`, `image/svg+xml`, XML, JavaScript;
  `image/*` and `*/*` included): uploads are served from the CMS's origin. `.env.example` allows
  PNG, JPEG and WebP;
- the admin's session cookie is not `Secure` (`SESSION_SECURE_COOKIE`), `HttpOnly`
  (`SESSION_HTTP_ONLY`) and `SameSite` strict or lax, in any case (`SESSION_SAME_SITE`).

A placeholder is a value that is empty, begins with `replace-`, or is `secret`, `password`,
`changeme`, `null` or `example`. Artisan still runs, so the settings can be fixed and checked with
`php artisan config:show`. After changing `.env`, run `php artisan config:cache` again.

### The account's mail

Every account mail leaves through the mailer above (`MAIL_*`), and production refuses every
request while it reaches no one ([below](#what-production-refuses-to-serve-with)). Users-permissions'
own mails (confirmation, password reset) use Strapi's templates; a change of address sends three of
its own, in plain text from
`MAIL_FROM_ADDRESS`: the link to the new address (or, where another account holds it, a notice
with no link), a notice to the current address when the change is asked for, and one when it is
made. Before going live:

1. Set `MAIL_MAILER`, the `MAIL_*` credentials and `MAIL_FROM_ADDRESS` (the table above).
2. Set `CAMIS_EMAIL_CHANGE_URL` to the site's real `/account/email/` page.
3. Reword the mails for the service, if their words are not the service's own: they are in
   `cms/camis.json` (`accounts.emailChange.mails`), for both back ends. `cms/tests/content-model.test.ts`
   checks what a reader needs of them (the minutes a link lasts, the new address in the notices to the
   current one, how to undo it).
4. Send a change of address to a mailbox you read and open the link, as the last step of the
   checks in [the host](#the-host): the confirmation signs every session out.

### What goes with a property or an account

Removing a property deletes its events and consent records with it, and deleting an account
deletes its properties, so theirs too (`onDelete: cascade` on `Event.property` and
`ConsentRecord.property`, `cms/README.md`). The foreign keys of a new database state the cascade.
A database migrated before it keeps the `restrict` keys it was made with, which refuse both: had
one been deployed, it would need the migration `camis build` prints for each relation, under
`cms/protected/database/migrations`, dropping `events.property_id`'s and
`consent_records.property_id`'s foreign keys and adding them again with `cascadeOnDelete()`. None
is deployed yet, so none is added. A row deleted with SQL or past the app (a script, a database
console) takes them through the foreign keys alone, which is the same here.

### What the host must provide

- **PHP 8.3 or newer**, with the extensions Laravel and Filament need. Set `expose_php` to `Off` in
  `php.ini` too: the front controller (`cms/protected/public/index.php`) removes `X-Powered-By` before
  anything else runs and `public/.htaccess` drops it, but a PHP file the host runs some other way
  would still send it. PHP must be attached with `AddHandler` or `SetHandler` (as cPanel and most
  shared hosts do), so a request reaches `public/.htaccess` before PHP: where PHP-FPM is wired in
  the server configuration with `ProxyPassMatch` (`^/(.*\.php)$`), every request ending in `.php`
  is proxied before any `.htaccess` is read and none of its rules apply to it. There, what keeps a
  script out of `public/` is only the app's own guard on what it stores (below), not Apache.
- **The document root at `public/`.** Where the host cannot, the app directory's `.htaccess`
  (`cms/protected/.htaccess`) sends every request into `public/`, so `.env`, `storage/` and `vendor/`
  are never served, and refuses everything without `mod_rewrite`. Apache reads either file only where
  `AllowOverride` lets it: `FileInfo` (rewrites, headers), `AuthConfig` (the refusals), `Indexes`
  (the folder index) and `Options=Indexes,MultiViews`; under `AllowOverride None` the app directory
  is served as it is, `.env` included. After uploading, check that `/.env` answers 404 and that
  `/storage/logs/laravel.log` and `/composer.json` are not served.
- **`mod_rewrite` and `mod_headers`.** Without either, `cms/protected/public/.htaccess` refuses every
  request (403) rather than serve dotfiles or answers without their headers. It serves from `public/`
  only the kinds of file the app ships (styles, scripts, source maps, fonts, images, `favicon.ico`,
  `robots.txt`), what the host puts in `.well-known/`, and from `uploads/` and `storage/` only the
  images uploads may be (`.png`, `.jpg`, `.jpeg`, `.webp`, from `CAMIS_UPLOAD_ALLOWED_TYPES`), each
  with its own `Content-Type` whatever the host would guess and `nosniff`. An uploaded page, SVG,
  include, file without an extension or anything else there answers 404; SVG is refused rather than
  sandboxed, as nothing needs it. Allowing more upload types means widening that list too. Any other
  file (a backup, an archive, a dump, an editor's copy, `web.config`, a name beginning with a dot)
  answers 404. It runs no script but `index.php`, even one uploaded, with another extension after
  its own (`shell.php.jpg`), or with a path after its name (`/uploads/shell.php/x.png`, which a
  handler runs as the script with that path as its path info): the rule reads the file Apache finds,
  not only the path asked for, and so refuses `/index.php/…` too (Laravel needs no path info). The
  extensions it treats as scripts are PHP's (`.php`, `.php5`, `.phtml`, `.phar`, …), `.inc`, `.cgi`,
  `.pl`, `.py`, `.sh` and pages (`.html`, `.htm`, `.shtml`, `.xhtml`), which some hosts hand to PHP
  or to server-side includes. It lists no folder, redirects nothing (a folder named without its
  slash and a path with a trailing slash go to Laravel, so no `Location` ever names `public/`; with
  the document root at the app directory, `/public` itself answers 403), and turns `ServerSignature`
  off. `ServerTokens` (`Prod`) and `TraceEnable Off` are the host's own settings, which no `.htaccess`
  can make. CI runs both files in Ubuntu's Apache, with `index.php` and planted scripts run as CGI
  and inside Apache (as mod_php runs them), in both document-root layouts
  (`cms/tests/htaccess.apache.test.ts`).
- **Uploads named as what they are.** camis stores a file under its name's extension, which decides
  how any server sends it, Apache or not. One rule (`cms/protected/app/Security/UploadNames.php`)
  says what may not be stored where the web server serves: a name beginning with a dot (`.htaccess`,
  `.user.ini`) or `web.config`, a name ending in a dot or a space (which a Windows host drops, so
  `x.php ` is a script there), an extension anywhere in a name or folder name that a host runs or a
  browser runs script in (the scripts and pages above, Apache's type maps and as-is files,
  ColdFusion, SVG, XML, JavaScript, Flash), an image under
  a name that is not its type's (PNG bytes named `s.jpg` or `s`), or a file named as an
  image that is not that image. Anything else, such as the admin's encrypted export
  (`.tar.gz.enc`), an archive or a CSV, goes to the app's own type rules
  (`CAMIS_UPLOAD_ALLOWED_TYPES` for the API's uploads) untouched. It is held twice: an upload
  request carrying such a file is refused with a 400 (`RefuseMisnamedUploads.php`, the content API
  and the admin's uploads), and every write to a local disk under `public/` or `storage/app/public`
  skips such a file and logs a warning (`GuardedPublicDisk.php`). The second covers what comes with
  no upload request: a data import (`php artisan strapi:import`, the admin's Data Transfer, a push
  transfer), whose skipped files are named only in the log: the import's summary still counts
  them among the files imported until camis reports them, and their rows point at nothing. It does
  not cover a disk that is not local (S3, Cloudinary), whose files another host serves, nor files
  copied into `public/` outside the app (FTP, a deploy). It guards a local disk by its root, so
  configure no disk rooted above a served folder (`base_path()`, `storage_path('app')`), whose
  writes into `public/` or `storage/app/public` are not checked, nor a `scoped` disk over `public`,
  whose prefix the guarded disk does not keep.
- **No `.htaccess` below `public/` but the app's.** Apache reads a `.htaccess` in every folder it
  serves, and one in `uploads/` replaces the rewrite rules of `public/.htaccess` for that folder and
  may hand any extension to a script handler: nothing the parent file says can stop it. The app
  never stores one (above), but where the host allows server or virtual-host configuration, turn
  them off for the upload folders, so a file put there any other way changes nothing
  (`docs/apache/upload-folders.conf`, which `cms/tests/htaccess.apache.test.ts` runs against a
  `.htaccess` planted in each):

  ```apache
  <Directory "/path/to/app/public/uploads">
      AllowOverride None
  </Directory>
  <Directory "/path/to/app/public/storage">
      AllowOverride None
  </Directory>
  ```

  The second must name the link `php artisan storage:link` makes, `public/storage`, not its target
  `storage/app/public`: Apache matches `<Directory>` against the path it walks to serve
  `/storage/…`, which goes through the link, and reads each `.htaccess` along that path.

- **HTTPS, and the proxy in front of the app trusted.** Behind a proxy or load balancer that ends TLS,
  Laravel sees the proxy's address and plain `http` until the proxy is trusted (`trustProxies`): add
  `$middleware->trustProxies(at: [...])` (the proxy's addresses) inside `->withMiddleware(...)` in
  `bootstrap/app.php`, as camis' generated `DEPLOY.md` says ("Sign-in sessions"). Until then every
  client shares one throttle bucket and the refresh cookie's origin check reads `http`.
- **A database, a cache that counts atomically and cron.** `CACHE_STORE=database` (the throttles and
  the mail bound count there), and `php artisan schedule:run` every minute, the one cron line, for
  the retention purge and the daily deletion of expired changes of address ([Deploy, step 6](./DEPLOY.md#6-point-the-web-server-at-the-releases)).
  `storage/` and `bootstrap/cache` writable by the web server, nothing else.

### Where its headers come from

Every answer Laravel sends gets its headers from `App\Security\SecurityHeaders`
(`cms/protected/app/Security/`), set as Laravel announces the answer, so a refusal, a 404, a 405, a
throttled sign-in and an app whose providers failed while booting get them too. Before Laravel
exists, the front controller (`cms/protected/public/index.php`) has already sent them, with the JSON
policy and without `X-Powered-By`, and turned PHP's own error display off: an answer PHP sends before
the protected provider registers (a package's provider that fails, a missing `vendor/`, the
prerendered maintenance page of `php artisan down --render`) goes with them, though with Laravel's
own `Cache-Control` or none. What Apache answers itself (a file of `public/`, a refusal) gets the same
ones from `cms/protected/public/.htaccess`, which sets each only where the answer lacks it, so PHP's
are kept and none is sent twice.

| Header                         | Value                                                                                               |
| ------------------------------ | --------------------------------------------------------------------------------------------------- |
| `Strict-Transport-Security`    | `max-age=63072000`, as the site's, without `includeSubDomains` or `preload` (see above)             |
| `X-Content-Type-Options`       | `nosniff`                                                                                           |
| `Referrer-Policy`              | `no-referrer`                                                                                       |
| `X-Frame-Options`              | `DENY`                                                                                              |
| `Cross-Origin-Resource-Policy` | `same-origin`                                                                                       |
| `Permissions-Policy`           | no sensor, camera, microphone, geolocation, payment or USB (camis' default)                         |
| `Content-Security-Policy`      | JSON and every other answer: `default-src 'none'; frame-ancestors 'none'`                           |
|                                | the admin's pages: `base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'` |
| `Cache-Control`                | `no-store` on every answer but one the app marks `public` (a versioned asset)                       |

- `Cross-Origin-Resource-Policy: same-origin` binds what another origin's page loads without CORS:
  an image, a script, a frame, and a beacon (`navigator.sendBeacon` is a no-cors request, which CORS
  does not govern). An answer for every origin (`Access-Control-Allow-Origin: *`: the ingestion
  endpoint's, its refusals and throttling included) is `cross-origin` instead, so a tracked site's
  console reports no blocked beacon. The site calls the API with `fetch`, which CORS governs.
- An upload under `/uploads` or `/storage` is served by Apache with `same-origin` too: another
  origin's page cannot show it as an `<img>`. A deployment that serves uploads to other sites must
  change that header for those folders (or serve them from another host).
- The admin's policy refuses framing, forms to other origins, plugins and a changed base, but not
  scripts or styles: Filament and Livewire write inline scripts and Alpine evaluates expressions, so a
  `script-src` without `'unsafe-inline'` and `'unsafe-eval'` would break the panel. That gap stays
  until the panel runs with nonces.
- CORS answers only the origins `CAMIS_CORS_ORIGIN` lists: an answer to any other origin, a preflight
  included, carries no `Access-Control-*` header, and every such answer says `Vary: Origin`, so no
  cache hands one origin's answer to another.
- Apache refuses a few requests before it reads any `.htaccess` (an escaped slash, `%2f`, or an
  escaped NUL): those 404s carry none of the headers, and serve nothing.
- HSTS is sent on plain `http` too, where browsers ignore it; it binds the host only once it has been
  reached over HTTPS.
- A header the host's own Apache settings add (in the server configuration, not `.htaccess`) is sent
  besides the app's, possibly twice. Ask with `curl -sI https://<the API host>/api/pages` and
  `curl -sI https://<the API host>/admin/login` and compare with the table.
- `/.well-known/security.txt` is answered by the app, with the site's contact and expiry and the API
  host's own `Canonical`.

### Cookies

The admin's session cookie is `Secure`, `HttpOnly` and `SameSite=Strict` (`SESSION_SECURE_COOKIE`,
`SESSION_HTTP_ONLY`, `SESSION_SAME_SITE`), host-only (no `SESSION_DOMAIN`). The panel signs in and
works on its own origin, so a strict cookie only costs a sign-in page when a link on another site opens
the panel. Laravel's `XSRF-TOKEN` cookie is `Secure` and strict too, but not `HttpOnly`: it is the
token scripts send back, not a credential. The SDK's refresh cookie is set by the `CAMIS_SESSIONS_*`
settings (`cms/README.md`, "Deployment settings for sign-in").

### Local Strapi

Local Strapi (`cms/generated/strapi`) is for development and is not deployed. It answers with
Strapi's `strapi::security` defaults, which camis generates in `config/middlewares.ts`: the
headers above, the admin's policy, `Cache-Control: no-store` and the CORS refusal are not held there
(`cms/README.md`, "Backend hardening").

It applies a property's cascade to every delete through Strapi's document service (camis'
generated `DEPLOY.md`, "A relation's onDelete"). A delete past it, a query engine call, a data
transfer import (`strapi import`, `strapi transfer`) or SQL, only unlinks the property's events and
consent records: delete them first. The project enables transfer tokens (`TRANSFER_TOKEN_SALT`),
and while a remote transfer runs the check on a locale's delete is off for the whole process, so
issue no transfer token on local Strapi unless a transfer needs one, revoke it after, and delete no
locale while a transfer runs.

Its `ENCRYPTION_KEY` ([`cms/.env.example`](../cms/.env.example)) lets its admin panel show an API
token again; an `.env` made before that line needs it added by hand, or Strapi warns and shows a
token only when it is made. The deployed CMS has no such setting: it encrypts with `APP_KEY`.

### API tokens

Give no API token (Settings › API Tokens) to a browser, an app or anyone who may not read every
account's rows. A token is no account, so no grant's condition holds it: on strapi-php a custom one
reads and writes every row its scopes reach, a read-only one reads them all and a full-access one
writes them. Nothing Identgineer ships uses one; the site signs in as an account.

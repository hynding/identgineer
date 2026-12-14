# Going live

The site is built and tested against placeholders: a reserved domain, a contact that reaches no one,
and host decisions left open. This page lists every one of them, and what to do with each before the
site is served at its real address. The deployment guide links here. A test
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

| Setting                                                                                       | Value now                               | Before going live                                                                                                                                                                                                              |
| --------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `APP_KEY`                                                                                     | empty                                   | `php artisan key:generate` once, then keep it: a new key signs the admin out and, while the salts below are unset, stops every API token verifying.                                                                            |
| `APP_URL`                                                                                     | `https://cms.example.com`               | The API's own `https://` origin. The refresh cookie is taken from it, the admin's redirects and `security.txt`'s `Canonical` name it.                                                                                          |
| `DB_PASSWORD`                                                                                 | `replace-me`                            | The host's database account (`DB_HOST`, `DB_DATABASE`, `DB_USERNAME` with it); left empty only for sqlite or a socket.                                                                                                         |
| `API_TOKEN_SALT`, `TRANSFER_TOKEN_SALT`                                                       | `replace-with-random-salt`              | At least 16 random characters each, set once and kept: a new salt stops every API or transfer token verifying.                                                                                                                 |
| `ADMIN_JWT_SECRET`                                                                            | `replace-with-at-least-32-random-bytes` | At least 32 random characters; it signs the admin API's access tokens.                                                                                                                                                         |
| `MAIL_HOST`, `MAIL_USERNAME`, `MAIL_PASSWORD`                                                 | `replace-with-the-smtp-…`               | The host's SMTP server and account (`MAIL_PORT` 587 unless the host says otherwise). Account mail (confirmation, recovery) leaves through it.                                                                                  |
| `MAIL_FROM_ADDRESS`                                                                           | `identity@example.com`                  | An address on the real domain that the SMTP account may send as.                                                                                                                                                               |
| `CAMIS_CORS_ORIGIN`, `CAMIS_EMAIL_RESET_PASSWORD_URL`, `CAMIS_EMAIL_CONFIRMATION_REDIRECTION` | `https://identgineer.example.com…`      | The site's real origin, and its reset and signed-in pages. The example names `identgineer.example.com`, a placeholder like the site's own `identgineer.example`; both become the real address.                                 |
| The API host's `security.txt`                                                                 | the site's contact and expiry           | `protected/config/security-txt.php` holds the site's `PLACEHOLDER_SECURITY_CONTACT` and `SECURITY_TXT_EXPIRES`; `cms/tests/security-txt.test.ts` fails until it says what the site's says, so replace and renew both together. |

### What production refuses to serve with

With `APP_ENV=production` the app checks its settings as it boots
(`cms/protected/app/Security/DeploymentCheck.php`). `APP_DEBUG` is turned off whatever it says, so no
error can show a stack trace, a query or a setting, and while any of these stands every request is
answered `503 Service Unavailable` in plain text, and the log names each setting to fix, never its
value (`Refusing every request until the production settings are fixed: …`):

- `APP_DEBUG` is true;
- `APP_KEY` is missing, a placeholder or not a key for the cipher;
- a salt or secret above is missing, a placeholder or too short;
- the mailer's credentials are missing or placeholders (`MAIL_HOST`, `MAIL_USERNAME` and
  `MAIL_PASSWORD` for SMTP, or `MAIL_URL`; the API key of Postmark, Resend or SES);
- `DB_PASSWORD` is a placeholder;
- the admin's session cookie is not `Secure` (`SESSION_SECURE_COOKIE`), `HttpOnly`
  (`SESSION_HTTP_ONLY`) and `SameSite` strict or lax (`SESSION_SAME_SITE`).

A placeholder is a value that is empty, begins with `replace-`, or is `secret`, `password`,
`changeme`, `null` or `example`. Artisan still runs, so the settings can be fixed and checked with
`php artisan config:show`. After changing `.env`, run `php artisan config:cache` again.

### What the host must provide

- **PHP 8.3 or newer**, with the extensions Laravel and Filament need. Set `expose_php` to `Off` in `php.ini`: the app
  removes `X-Powered-By` from its own answers, but PHP adds it to anything it answers before the app
  runs.
- **The document root at `public/`.** Where the host cannot, the app directory's `.htaccess`
  (`cms/protected/.htaccess`) sends every request into `public/`, so `.env`, `storage/` and `vendor/`
  are never served, and refuses everything without `mod_rewrite`. Apache reads either file only where
  `AllowOverride` lets it: `FileInfo` (rewrites, headers), `AuthConfig` (the refusals), `Indexes`
  (the folder index) and `Options=Indexes,MultiViews`; under `AllowOverride None` the app directory
  is served as it is, `.env` included. After uploading, check that `/.env` answers 404 and that
  `/storage/logs/laravel.log` and `/composer.json` are not served.
- **`mod_rewrite` and `mod_headers`.** Without either, `cms/protected/public/.htaccess` refuses every
  request (403) rather than serve dotfiles or answers without their headers. It also refuses any name
  beginning with a dot but `.well-known`, an editor's or a deployment's leftover copy (`.bak`, `.old`,
  `.orig`, `.swp`, `~`) and folder listings, and turns `ServerSignature` off; `ServerTokens` (`Prod`) and
  `TraceEnable Off` are the host's own settings, which no `.htaccess` can make. CI runs both files in
  Ubuntu's Apache (`cms/tests/htaccess.apache.test.ts`).
- **HTTPS, and the proxy in front of the app trusted.** Behind a proxy or load balancer that ends TLS,
  Laravel sees the proxy's address and plain `http` until the proxy is trusted (`trustProxies`): add
  `$middleware->trustProxies(at: [...])` (the proxy's addresses) inside `->withMiddleware(...)` in
  `bootstrap/app.php`, as camis' generated `DEPLOY.md` says ("Sign-in sessions"). Until then every
  client shares one throttle bucket and the refresh cookie's origin check reads `http`.
- **A database, a cache that counts atomically and cron.** `CACHE_STORE=database` (the throttles and
  the mail bound count there), and `php artisan schedule:run` every minute for the retention purge.
  `storage/` and `bootstrap/cache` writable by the web server, nothing else.

### Where its headers come from

Every answer PHP sends gets its headers from `App\Security\SecurityHeaders`
(`cms/protected/app/Security/`), set as Laravel announces the answer, so a refusal, a 404, a 405, a
throttled sign-in and an app that failed to boot get them too. What Apache answers itself (a file of
`public/`, a refusal) gets the same ones from `cms/protected/public/.htaccess`, which leaves PHP's
answers alone.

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

- `Cross-Origin-Resource-Policy: same-origin` binds only what a page loads without CORS (an image, a
  script, a frame). The site and the tracked sites call the API with `fetch` and beacons, which CORS
  governs instead, and nothing embeds the API's answers, so nothing it serves needs to be loaded
  that way.
- The admin's policy refuses framing, forms to other origins, plugins and a changed base, but not
  scripts or styles: Filament and Livewire write inline scripts and Alpine evaluates expressions, so a
  `script-src` without `'unsafe-inline'` and `'unsafe-eval'` would break the panel. That gap stays
  until the panel runs with nonces.
- CORS answers only the origins `CAMIS_CORS_ORIGIN` lists: an answer to any other origin, a preflight
  included, carries no `Access-Control-*` header.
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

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

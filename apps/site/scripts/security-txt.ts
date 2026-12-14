/** Where RFC 9116 puts the file (RFC 8615's well-known folder), in `www`. */
export const SECURITY_TXT_FILE = ".well-known/security.txt";

/** On a reserved domain, so the placeholder reaches no one (docs/GOING-LIVE.md). */
export const PLACEHOLDER_SECURITY_CONTACT = "mailto:security@identgineer.example";

/**
 * When the file stops being valid. RFC 9116 asks for less than a year ahead; a test fails a month
 * before it lapses, so it is renewed with the contact checked (docs/GOING-LIVE.md).
 */
export const SECURITY_TXT_EXPIRES = "2027-06-30T00:00:00.000Z";

/** The site's `security.txt`: whom to tell of a vulnerability, until when, in what language. */
export function securityTxt(siteUrl: URL): string {
  return [
    "# The contact is a placeholder until the site goes live: docs/GOING-LIVE.md.",
    `Contact: ${PLACEHOLDER_SECURITY_CONTACT}`,
    `Expires: ${SECURITY_TXT_EXPIRES}`,
    "Preferred-Languages: en",
    `Canonical: ${new URL(SECURITY_TXT_FILE, siteUrl).href}`,
    "",
  ].join("\n");
}

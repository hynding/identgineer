// The sendmail of the live servers (cms/scripts/live-backend.js): they run in production, which
// refuses a mailer that keeps mail in the app (log, array), so they send with Laravel's sendmail
// mailer through this script, which writes each mail to Laravel's log as its log mailer would
// (Illuminate\Mail\Transport\LogTransport: a DEBUG line, quoted-printable parts decoded, their headers
// kept), where the live tests read it (packages/identity/src/live-contract/mail-log.ts).
//
//   node cms/scripts/live-sendmail.js <log file> [sendmail's own arguments…]   the mail on stdin
import { appendFileSync, readFileSync } from "node:fs";

const [log] = process.argv.slice(2);
if (log === undefined || log.startsWith("-")) {
  process.stderr.write("usage: live-sendmail.js <log file> [sendmail arguments…] < mail\n");
  process.exit(64);
}

const QUOTED_PRINTABLE = "Content-Transfer-Encoding: quoted-printable";

/** Quoted-printable text as UTF-8: soft line breaks joined, each =XX its byte. */
const decodeQuotedPrintable = (text) => {
  const bytes = [];
  const joined = text.replace(/=\r?\n/g, "");
  for (let at = 0; at < joined.length; at += 1) {
    const hex = joined.slice(at + 1, at + 3);
    if (joined[at] === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) {
      bytes.push(Number.parseInt(hex, 16));
      at += 2;
    } else {
      bytes.push(...Buffer.from(joined[at] ?? "", "utf8"));
    }
  }
  return Buffer.from(bytes).toString("utf8");
};

/** A part with its headers as they are and its body decoded, when the headers say quoted-printable. */
const decodePart = (part) => {
  if (!part.includes(QUOTED_PRINTABLE)) return part;
  const end = part.indexOf("\n\n");
  if (end === -1) return part;
  return `${part.slice(0, end)}\n\n${decodeQuotedPrintable(part.slice(end + 2))}`;
};

const decode = (mail) => {
  const boundary = /Content-Type: multipart\/[^\n]*boundary="?([^"\n;]+)"?/.exec(mail)?.[1];
  if (boundary === undefined) return decodePart(mail);
  return mail.split(`--${boundary}\n`).map(decodePart).join(`--${boundary}\n`);
};

const pad = (value) => String(value).padStart(2, "0");
const now = new Date();
// In UTC, as the app's log is (config/app.php's timezone).
const stamp = `${String(now.getUTCFullYear())}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())} ${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}:${pad(now.getUTCSeconds())}`;

// One write, so two servers' mails never interleave.
appendFileSync(log, `[${stamp}] production.DEBUG: ${decode(readFileSync(0, "utf8"))}\n`);

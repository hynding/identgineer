import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { linkParameterIn, mailsIn } from "../../packages/identity/src/live-contract/mail-log.ts";
import { NODE } from "./fake-php";

// The live servers run in production, which refuses a mailer that keeps mail in the app (log,
// array), so they send with sendmail, through cms/scripts/live-sendmail.js: it writes each mail to
// Laravel's log as the log mailer would, where the live tests read it (mail-log.ts).

const SENDMAIL = new URL("../scripts/live-sendmail.js", import.meta.url).pathname;
const directory = mkdtempSync(join(tmpdir(), "live-sendmail-"));
afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
});

/** A two-part mail as Symfony's sendmail transport writes it: LF line ends, quoted-printable. */
const MAIL = [
  "From: cms@example.test",
  "To: reader@example.test",
  "Subject: Confirm",
  "MIME-Version: 1.0",
  "Content-Type: multipart/alternative; boundary=edge",
  "",
  "--edge",
  "Content-Type: text/plain; charset=utf-8",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "Open https://site.example.test/confirm?confirmation=3D3d0a1b2c and the =",
  "rest =C3=A9",
  "--edge",
  "Content-Type: text/html; charset=utf-8",
  "Content-Transfer-Encoding: quoted-printable",
  "",
  '<a href=3D"https://site.example.test/confirm?confirmation=3D3d0a1b2c">open</a>',
  "--edge--",
  "",
].join("\n");

const send = (log: string, input: string) =>
  spawnSync(NODE, [SENDMAIL, log, "-i", "-f'cms@example.test'", "--", "reader@example.test"], {
    input,
    encoding: "utf8",
  });

describe("cms/scripts/live-sendmail.js", () => {
  it("logs each mail as Laravel's log mailer does, its quoted-printable parts decoded", () => {
    const log = join(directory, "laravel.log");
    writeFileSync(log, "[2026-01-01 00:00:00] production.INFO: before\n");
    expect(send(log, MAIL).status).toBe(0);
    expect(send(log, MAIL.replace("reader@", "other@")).status).toBe(0);

    const text = readFileSync(log, "utf8");
    expect(text).toMatch(
      /^\[2026-01-01 00:00:00\] production\.INFO: before\n\[\d{4}-\d\d-\d\d [\d:]{8}\] production\.DEBUG: From: /,
    );
    const [mail, ...more] = mailsIn(text, "reader@example.test");
    expect(more).toEqual([]);
    expect(mail).toContain(
      "Open https://site.example.test/confirm?confirmation=3d0a1b2c and the rest é",
    );
    expect(mail).toContain(
      '<a href="https://site.example.test/confirm?confirmation=3d0a1b2c">open</a>',
    );
    expect(mail).toContain("Content-Transfer-Encoding: quoted-printable");
    expect(linkParameterIn(mail ?? "", "confirmation")).toBe("3d0a1b2c");
    expect(mailsIn(text, "other@example.test")).toHaveLength(1);
  });

  it("fails without a log to write to", () => {
    const result = spawnSync(NODE, [SENDMAIL], { input: MAIL, encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("usage");
  });
});

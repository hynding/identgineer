import { describe, expect, it } from "vitest";
import {
  PLACEHOLDER_SECURITY_CONTACT,
  SECURITY_TXT_EXPIRES,
  SECURITY_TXT_FILE,
  securityTxt,
} from "./security-txt";

const DAY = 24 * 60 * 60 * 1000;

describe("the site's security.txt", () => {
  it("is RFC 9116's file at its well-known address, with its contact, expiry, language and canonical address", () => {
    expect(SECURITY_TXT_FILE).toBe(".well-known/security.txt");
    expect(securityTxt(new URL("https://identgineer.example/"))).toBe(
      [
        "# The contact is a placeholder until the site goes live: docs/GOING-LIVE.md.",
        "Contact: mailto:security@identgineer.example",
        "Expires: 2027-06-30T00:00:00.000Z",
        "Preferred-Languages: en",
        "Canonical: https://identgineer.example/.well-known/security.txt",
        "",
      ].join("\n"),
    );
  });

  it("names its own address on the site's host", () => {
    expect(securityTxt(new URL("https://identgineer.dev/"))).toContain(
      "Canonical: https://identgineer.dev/.well-known/security.txt\n",
    );
  });

  it("holds a contact on a reserved domain, so a placeholder can reach no one", () => {
    expect(PLACEHOLDER_SECURITY_CONTACT).toMatch(/^mailto:[a-z]+@[a-z.]+\.example$/);
  });

  // RFC 9116 asks for an expiry less than a year ahead. This fails a month before it lapses, so the
  // contact is confirmed and the date moved on (docs/GOING-LIVE.md) before the file is out of date.
  it("expires more than a month from now and less than a year", () => {
    const left = Date.parse(SECURITY_TXT_EXPIRES) - Date.now();
    expect(left, "renew the security.txt expiry: docs/GOING-LIVE.md").toBeGreaterThan(30 * DAY);
    expect(left).toBeLessThan(365 * DAY);
  });
});

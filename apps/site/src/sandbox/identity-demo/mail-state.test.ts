import { describe, expect, it } from "vitest";
import type { MockMail } from "../mock-backend/index.ts";
import { mailStates, nextChange } from "./mail-state.ts";

const mail = (id: number, to: string, sentAt: number, expiresAt: number): MockMail => ({
  id,
  to,
  kind: "password-reset",
  code: `CODE${String(id)}`,
  sentAt,
  expiresAt,
  used: false,
});

describe("the state of each mailed code", () => {
  it("is usable until its time is up and expired from that moment", () => {
    const mails = [mail(1, "a@b.test", 0, 1_000)];
    expect(mailStates(mails, 999)).toEqual([{ mail: mails[0], state: "usable" }]);
    expect(mailStates(mails, 1_000)).toEqual([{ mail: mails[0], state: "expired" }]);
  });

  it("is replaced once a newer code went to the same address, whatever its own time says", () => {
    const mails = [
      mail(1, "a@b.test", 0, 1_000),
      mail(2, "a@b.test", 10, 1_010),
      mail(3, "c@d.test", 20, 1_020),
    ];
    expect(mailStates(mails, 50).map((entry) => entry.state)).toEqual([
      "usable",
      "usable",
      "replaced",
    ]);
  });

  it("is used once the password was set with it, whatever its time or a newer code says", () => {
    const mails = [
      { ...mail(1, "a@b.test", 0, 1_000), used: true },
      mail(2, "a@b.test", 10, 1_010),
    ];
    expect(mailStates(mails, 2_000).map((entry) => entry.state)).toEqual(["expired", "used"]);
    expect(mailStates(mails, 50).map((entry) => entry.state)).toEqual(["usable", "used"]);
  });

  it("does not name a used code as the next to expire", () => {
    const mails = [{ ...mail(1, "a@b.test", 0, 1_000), used: true }];
    expect(nextChange(mails, 0)).toBeUndefined();
  });

  it("lists the newest first, as the page shows them", () => {
    const mails = [mail(1, "a@b.test", 0, 1_000), mail(2, "c@d.test", 10, 1_010)];
    expect(mailStates(mails, 0).map((entry) => entry.mail.id)).toEqual([2, 1]);
  });

  it("takes an address in any case as the same address", () => {
    const mails = [mail(1, "A@B.test", 0, 1_000), mail(2, "a@b.test", 10, 1_010)];
    expect(mailStates(mails, 0).map((entry) => entry.state)).toEqual(["usable", "replaced"]);
  });

  it("names the next moment a state changes, for the page to draw again", () => {
    const mails = [mail(1, "a@b.test", 0, 1_000), mail(2, "c@d.test", 10, 500)];
    expect(nextChange(mails, 0)).toBe(500);
    expect(nextChange(mails, 500)).toBe(1_000);
    expect(nextChange(mails, 1_000)).toBeUndefined();
  });
});

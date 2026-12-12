import type { MockMail } from "../mock-backend/index.ts";

export type MailState = "usable" | "expired" | "replaced" | "used";

export interface MailEntry {
  readonly mail: MockMail;
  readonly state: MailState;
}

/**
 * Each mail with what its code can still do at `now`, the newest first: a code is used once a
 * password was set with it, replaced once a later one went to the same address (the backend keeps
 * only the last), and otherwise expires at its own time.
 */
export const mailStates = (mails: readonly MockMail[], now: number): readonly MailEntry[] => {
  const newest = new Map<string, number>();
  for (const mail of mails) newest.set(mail.to.toLowerCase(), mail.id);
  return mails
    .map((mail): MailEntry => {
      if (mail.used) return { mail, state: "used" };
      if (newest.get(mail.to.toLowerCase()) !== mail.id) return { mail, state: "replaced" };
      return { mail, state: mail.expiresAt > now ? "usable" : "expired" };
    })
    .reverse();
};

/** The next moment a usable code expires after `now`, when the page must draw its mails again. */
export const nextChange = (mails: readonly MockMail[], now: number): number | undefined => {
  const due = mailStates(mails, now)
    .filter((entry) => entry.state === "usable")
    .map((entry) => entry.mail.expiresAt);
  return due.length === 0 ? undefined : Math.min(...due);
};

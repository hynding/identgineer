import { afterAll, describe, expect, it } from "vitest";
import {
  createBrowser,
  disposeTabs,
  freshAccount,
  liveBackend,
  openTab,
  post,
  settledMailsTo,
  SKIP_NOTE,
  waitForMails,
  type LiveBackend,
  type LiveServer,
} from "./live-backend.ts";

// An address change against strapi-php (cms/protected's RequestEmailChange, ResendEmailChange and
// ConfirmEmailChange): the link goes to the new address, the old one is told, every session ends
// with the change, and no one else reads, resends or cancels it.

const backend = liveBackend ?? ({} as LiveBackend);
const main = (): LiveServer => backend.servers.main;

afterAll(disposeTabs);

/** The codes of the links mailed to `to`, oldest first, once `count` have come. */
const codesMailedTo = async (to: string, count = 1): Promise<string[]> => {
  const mails = await waitForMails(backend, to, count, (mail) => mail.includes("?code="));
  return mails.map((mail) => {
    const code = /\/account\/email\/\?code=([A-Za-z0-9_-]{43})/.exec(mail)?.[1];
    if (code === undefined) throw new Error(`no code in a mail to ${to}`);
    return code;
  });
};

const codeMailedTo = async (to: string): Promise<string> => (await codesMailedTo(to)).at(-1) ?? "";

const registered = async (label: string) => {
  const account = freshAccount(label);
  expect((await post(main(), "/api/auth/local/register", account)).status).toBe(200);
  return account;
};

describe.skipIf(liveBackend === undefined)(
  `changing an account's address against strapi-php ${liveBackend === undefined ? SKIP_NOTE : ""}`,
  () => {
    it("changes the address once the link mailed to it is followed, telling the old one and ending every session", async () => {
      const account = await registered("mover");
      const moved = freshAccount("moved").email;
      const tab = openTab(main(), createBrowser(backend));
      const other = openTab(main(), createBrowser(backend));
      await tab.signIn({ identifier: account.email, password: account.password });
      await other.signIn({ identifier: account.email, password: account.password });

      const pending = await tab.requestEmailChange({ email: moved, password: account.password });
      expect(pending.email).toBe(moved);
      expect(Date.parse(pending.expiresAt) - Date.now()).toBeGreaterThan(29 * 60_000);
      expect(await tab.pendingEmailChange()).toEqual(pending);
      const code = await codeMailedTo(moved);
      const told = await waitForMails(backend, account.email, 1, (mail) => mail.includes(moved));
      expect(told.at(-1)).not.toContain(code);

      const elsewhere = openTab(main(), createBrowser(backend));
      expect(await elsewhere.confirmEmailChange({ code })).toEqual({ email: moved });

      await expect(other.currentUser()).rejects.toMatchObject({ code: "unauthorized" });
      await expect(
        openTab(main(), createBrowser(backend)).signIn({
          identifier: account.email,
          password: account.password,
        }),
      ).rejects.toMatchObject({ code: "invalid-credentials" });
      const again = openTab(main(), createBrowser(backend));
      expect(await again.signIn({ identifier: moved, password: account.password })).toMatchObject({
        email: moved,
      });
      await waitForMails(backend, account.email, 2);
      await expect(elsewhere.confirmEmailChange({ code })).rejects.toMatchObject({
        code: "invalid-credentials",
      });
    });

    it("refuses a wrong password, the current address, and a guessed, replaced or cancelled code", async () => {
      const account = await registered("careful");
      const tab = openTab(main(), createBrowser(backend));
      await tab.signIn({ identifier: account.email, password: account.password });
      const first = freshAccount("first").email;
      const second = freshAccount("second").email;

      await expect(
        tab.requestEmailChange({ email: first, password: "not the password" }),
      ).rejects.toMatchObject({ code: "invalid-credentials" });
      expect(await settledMailsTo(backend, first)).toEqual([]);

      await tab.requestEmailChange({ email: first, password: account.password });
      const replaced = await codeMailedTo(first);
      await tab.requestEmailChange({ email: second, password: account.password });
      const resent = await tab.resendEmailChange();
      expect(resent?.email).toBe(second);
      const [resentOver = "", current = ""] = await codesMailedTo(second, 2);
      const guest = openTab(main(), createBrowser(backend));
      for (const code of [replaced, resentOver, "A".repeat(43)]) {
        await expect(guest.confirmEmailChange({ code })).rejects.toMatchObject({
          code: "invalid-credentials",
        });
      }

      await tab.cancelEmailChange();
      expect(await tab.pendingEmailChange()).toBeNull();
      expect(await tab.resendEmailChange()).toBeNull();
      await expect(guest.confirmEmailChange({ code: current })).rejects.toMatchObject({
        code: "invalid-credentials",
      });
      expect((await tab.currentUser()).email).toBe(account.email);
    });

    it("answers an address another account holds as any other, mailing that address no link", async () => {
      const account = await registered("asker");
      const holder = await registered("holder");
      const tab = openTab(main(), createBrowser(backend));
      await tab.signIn({ identifier: account.email, password: account.password });

      const pending = await tab.requestEmailChange({
        email: holder.email.toUpperCase(),
        password: account.password,
      });

      expect(Object.keys(pending)).toEqual(["email", "expiresAt"]);
      expect(pending.email).toBe(holder.email);
      const notices = await waitForMails(backend, holder.email, 1, (mail) =>
        mail.includes("already uses this address"),
      );
      expect(notices.join("\n")).not.toContain("?code=");
    });

    it("lets no other account or guest read, resend or cancel a change", async () => {
      const account = await registered("owner");
      const mallory = await registered("mallory");
      const moved = freshAccount("owned").email;
      const tab = openTab(main(), createBrowser(backend));
      await tab.signIn({ identifier: account.email, password: account.password });
      await tab.requestEmailChange({ email: moved, password: account.password });
      const code = await codeMailedTo(moved);
      const listed = await tab.authorizedFetch(`${main().url}/api/email-changes`);
      const [{ documentId }] = ((await listed.json()) as { data: { documentId: string }[] })
        .data as [{ documentId: string }];

      const intruder = openTab(main(), createBrowser(backend));
      await intruder.signIn({ identifier: mallory.email, password: mallory.password });
      expect(await intruder.pendingEmailChange()).toBeNull();
      expect(await intruder.resendEmailChange()).toBeNull();
      await intruder.cancelEmailChange();
      const theirs = await intruder.authorizedFetch(
        `${main().url}/api/email-changes/${documentId}`,
      );
      expect(theirs.status).toBe(404);
      const removed = await intruder.authorizedFetch(
        `${main().url}/api/email-changes/${documentId}`,
        { method: "DELETE" },
      );
      expect([200, 204, 404]).toContain(removed.status);
      const guest = await fetch(`${main().url}/api/email-changes`);
      expect(guest.status).toBe(403);
      const guestAsk = await post(main(), "/api/account/email-change", {
        email: "guest@example.test",
        password: "x",
      });
      expect(guestAsk.status).toBe(403);

      expect(await tab.pendingEmailChange()).toMatchObject({ email: moved });
      const confirmed = openTab(main(), createBrowser(backend));
      expect(await confirmed.confirmEmailChange({ code })).toEqual({ email: moved });
    });
  },
);

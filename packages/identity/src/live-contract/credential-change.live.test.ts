import { describe, expect, it } from "vitest";
import {
  freshAccount,
  linkParameter,
  liveBackend,
  post,
  SKIP_NOTE,
  waitForMails,
  type LiveBackend,
  type LiveServer,
} from "./live-backend.ts";

// The tokens an account's change of credentials leaves working, against strapi-php, by bearer
// token alone: none issued before a password change, a reset or a change of address, and the one
// a password change or a reset answers with. Strapi's protected check answers alike
// (cms/tests/credential-change-strapi.test.ts).

const backend = liveBackend ?? ({} as LiveBackend);
const main = (): LiveServer => backend.servers.main;
const NEW_PASSWORD = "a new and longer passphrase";
const NEWER_PASSWORD = "yet another long passphrase";

const tokenOf = (answer: { status: number; body: unknown }): string => {
  expect(answer.status).toBe(200);
  const token = (answer.body as { jwt?: unknown }).jwt;
  if (typeof token !== "string") throw new Error("no jwt in the answer");
  return token;
};

/** Sends JSON with a bearer token, as a client of the content API does. */
const send = async (method: string, path: string, token: string, body?: unknown) => {
  const response = await fetch(`${main().url}${path}`, {
    method,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as unknown };
};

const me = async (token: string): Promise<number> =>
  (await send("GET", "/api/users/me", token)).status;

describe.skipIf(liveBackend === undefined)(
  `the tokens a change of credentials leaves working, on strapi-php ${liveBackend === undefined ? SKIP_NOTE : ""}`,
  () => {
    it("refuses every token from before a password change, a reset or a change of address, and takes the one each answers with", async () => {
      const account = freshAccount("credentials");
      const registered = tokenOf(await post(main(), "/api/auth/local/register", account));
      const signedIn = tokenOf(
        await post(main(), "/api/auth/local", {
          identifier: account.email,
          password: account.password,
        }),
      );
      expect([await me(registered), await me(signedIn)]).toEqual([200, 200]);

      const changed = tokenOf(
        await send("POST", "/api/auth/change-password", signedIn, {
          currentPassword: account.password,
          password: NEW_PASSWORD,
          passwordConfirmation: NEW_PASSWORD,
        }),
      );
      expect([await me(registered), await me(signedIn), await me(changed)]).toEqual([
        401, 401, 200,
      ]);

      expect(
        (await post(main(), "/api/auth/forgot-password", { email: account.email })).status,
      ).toBe(200);
      const code = await linkParameter(backend, account.email, "code");
      const reset = tokenOf(
        await post(main(), "/api/auth/reset-password", {
          code,
          password: NEWER_PASSWORD,
          passwordConfirmation: NEWER_PASSWORD,
        }),
      );
      expect([await me(changed), await me(reset)]).toEqual([401, 200]);

      const moved = freshAccount("credentials-moved").email;
      expect(
        (
          await send("POST", "/api/account/email-change", reset, {
            email: moved,
            password: NEWER_PASSWORD,
          })
        ).status,
      ).toBe(200);
      const [link] = await waitForMails(backend, moved, 1, (mail) => mail.includes("?code="));
      const confirmation = /\?code=([A-Za-z0-9_-]{43})/.exec(link ?? "")?.[1] ?? "";
      expect(
        (await post(main(), "/api/account/email-change/confirm", { token: confirmation })).status,
      ).toBe(200);
      expect(await me(reset)).toBe(401);
      const after = tokenOf(
        await post(main(), "/api/auth/local", { identifier: moved, password: NEWER_PASSWORD }),
      );
      expect(await me(after)).toBe(200);
    });
  },
);

import { describe, expect, it } from "vitest";
import { PASSWORD, rejection, setup } from "./test-harness.ts";

describe("deleteAccount", () => {
  it("deletes the account with its password, ends every session and signs this tab out", async () => {
    const { api, client, signIn } = setup();
    await signIn();
    await client.deleteAccount({ password: PASSWORD });
    const request = api.requests.find((sent) => sent.method === "DELETE");
    expect(request?.path).toBe("/api/users/me");
    expect(request?.body).toEqual({ password: PASSWORD });
    expect(request?.credentials).toBe("omit");
    expect(client.getState()).toEqual({ status: "signed-out", reason: "user" });
    // The account is gone: its password signs nothing in, and its sessions refresh nothing.
    expect(await rejection(signIn())).toMatchObject({ code: "invalid-credentials" });
    await expect(client.currentUser()).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("keeps the account and the session for a wrong password", async () => {
    const { client, signIn } = setup();
    await signIn();
    expect(await rejection(client.deleteAccount({ password: "not the password" }))).toMatchObject({
      code: "invalid-credentials",
    });
    expect(client.getState().status).toBe("signed-in");
    await expect(client.currentUser()).resolves.toMatchObject({ username: "ada" });
  });

  it("refuses a missing or overlong password locally, sending nothing", async () => {
    const { api, client, signIn } = setup();
    await signIn();
    const sent = api.requests.length;
    for (const password of ["", "é".repeat(2049), 7 as unknown as string]) {
      expect(await rejection(client.deleteAccount({ password }))).toMatchObject({
        code: "validation",
        fields: ["password"],
      });
    }
    expect(await rejection(client.deleteAccount(null as never))).toMatchObject({
      code: "validation",
    });
    expect(api.requests).toHaveLength(sent);
  });

  it("needs a session", async () => {
    const { client } = setup();
    expect(await rejection(client.deleteAccount({ password: PASSWORD }))).toMatchObject({
      code: "unauthorized",
    });
  });

  it("counts a wrong password against the sign-in throttle", async () => {
    const { client, signIn } = setup({ throttlePerMinute: 1 });
    await signIn();
    await rejection(client.deleteAccount({ password: "wrong" }));
    expect(await rejection(client.deleteAccount({ password: "wrong again" }))).toMatchObject({
      code: "throttled",
    });
  });
});

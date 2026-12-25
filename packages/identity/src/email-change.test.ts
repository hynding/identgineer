import { describe, expect, it, onTestFinished, vi } from "vitest";
import { PASSWORD, rejection, settle, setup } from "./test-harness.ts";

const NEW = "ada.new@example.com";
const MINUTE = 60_000;

/** Lets `ms` pass in steps, so the session refreshes on its schedule as it would. */
const pass = async (clock: { advance: (ms: number) => void }, ms: number) => {
  for (let left = ms; left > 0; left -= 5 * MINUTE) {
    clock.advance(Math.min(left, 5 * MINUTE));
    await settle();
  }
};

/** Ada signed in with a change to NEW asked for, and the code the fake mailed for it. */
const asked = async (options: Parameters<typeof setup>[0] = {}) => {
  const context = setup(options);
  await context.signIn();
  const pending = await context.client.requestEmailChange({ email: NEW, password: PASSWORD });
  return { ...context, pending, code: () => context.api.emailChangeCode(NEW) };
};

describe("requestEmailChange", () => {
  it("asks with the password and the new address, and answers the change waiting for its link", async () => {
    const { api, clock, pending } = await asked();
    const request = api.requests.find((sent) => sent.path === "/api/account/email-change");
    expect(request?.method).toBe("POST");
    expect(request?.body).toEqual({ email: NEW, password: PASSWORD });
    expect(request?.credentials).toBe("omit");
    expect(pending).toEqual({
      email: NEW,
      expiresAt: new Date(clock.now() + 30 * MINUTE).toISOString(),
    });
    expect(Object.isFrozen(pending)).toBe(true);
    // Nothing changes until the link is followed.
    expect(api.findUser("ada@example.com")?.email).toBe("ada@example.com");
  });

  it("answers an address another account holds as any other", async () => {
    const { api, client, signIn } = setup();
    api.addUser({ username: "bea", email: "bea@example.com", password: PASSWORD });
    await signIn();
    expect(
      await client.requestEmailChange({ email: "Bea@example.com", password: PASSWORD }),
    ).toEqual({ email: "bea@example.com", expiresAt: expect.any(String) as string });
    expect(api.emailChangeCode("bea@example.com")).toBeUndefined();
  });

  // The CMS counts a wrong password among the account's five requests an hour (below).
  it("refuses a wrong password", async () => {
    const { api, client, signIn } = setup();
    await signIn();
    expect(
      await rejection(client.requestEmailChange({ email: NEW, password: "not the password" })),
    ).toMatchObject({ code: "invalid-credentials" });
    expect(api.emailChangeCode(NEW)).toBeUndefined();
  });

  it("refuses the current address, a malformed one and a missing password locally, sending nothing", async () => {
    const { api, client, signIn } = setup();
    await signIn();
    const sent = api.requests.length;
    for (const email of [
      "ADA@example.com",
      "not-an-address",
      "a b@example.com",
      "",
      7,
      `${"x".repeat(243)}@example.com`,
    ]) {
      expect(
        await rejection(client.requestEmailChange({ email: email as string, password: PASSWORD })),
      ).toMatchObject({ code: "validation", fields: ["email"] });
    }
    for (const password of ["", "é".repeat(2049)]) {
      expect(await rejection(client.requestEmailChange({ email: NEW, password }))).toMatchObject({
        code: "validation",
        fields: ["password"],
      });
    }
    expect(await rejection(client.requestEmailChange(null as never))).toMatchObject({
      code: "validation",
    });
    expect(api.requests).toHaveLength(sent);
  });

  it("takes the server's refusal of the address as the address's", async () => {
    const { api, client, signIn } = setup();
    await signIn();
    api.respondNext("POST", "/api/account/email-change", {
      status: 400,
      body: {
        data: null,
        error: {
          status: 400,
          name: "ValidationError",
          message: "email must be a valid email",
          details: { errors: [{ path: ["email"], message: "email must be a valid email" }] },
        },
      },
    });
    expect(
      await rejection(client.requestEmailChange({ email: NEW, password: PASSWORD })),
    ).toMatchObject({
      code: "validation",
      fields: ["email"],
    });
  });

  it("answers the account's hourly limit as throttled, with its wait", async () => {
    const { client, signIn } = setup();
    await signIn();
    for (let i = 0; i < 5; i++) {
      await client.requestEmailChange({ email: `n${String(i)}@example.com`, password: PASSWORD });
    }
    expect(
      await rejection(client.requestEmailChange({ email: NEW, password: PASSWORD })),
    ).toMatchObject({ code: "throttled", retryAfterSeconds: expect.any(Number) as number });
  });

  it("needs a session", async () => {
    const { client } = setup();
    expect(
      await rejection(client.requestEmailChange({ email: NEW, password: PASSWORD })),
    ).toMatchObject({
      code: "unauthorized",
    });
  });
});

describe("pendingEmailChange", () => {
  it("reads the change waiting for its link, and none once it has expired", async () => {
    const { client, clock, pending } = await asked();
    expect(await client.pendingEmailChange()).toEqual(pending);
    await pass(clock, 31 * MINUTE);
    expect(await client.pendingEmailChange()).toBeNull();
  });

  it("reads none before any is asked for", async () => {
    const { client, signIn } = setup();
    await signIn();
    expect(await client.pendingEmailChange()).toBeNull();
  });
});

describe("resendEmailChange", () => {
  it("sends a new link, with a new lifetime, and the old link stops working", async () => {
    const { client, clock, code } = await asked();
    const first = code();
    await pass(clock, 10 * MINUTE);
    expect(await client.resendEmailChange()).toEqual({
      email: NEW,
      expiresAt: new Date(clock.now() + 30 * MINUTE).toISOString(),
    });
    expect(code()).not.toBe(first);
    expect(await rejection(client.confirmEmailChange({ code: first ?? "" }))).toMatchObject({
      code: "invalid-credentials",
    });
  });

  it("answers null when no change is waiting", async () => {
    const { client, signIn } = setup();
    await signIn();
    expect(await client.resendEmailChange()).toBeNull();
  });
});

describe("cancelEmailChange", () => {
  it("cancels the change, after which its link does nothing", async () => {
    const { client, code } = await asked();
    const sent = code() ?? "";
    await client.cancelEmailChange();
    expect(await client.pendingEmailChange()).toBeNull();
    expect(await rejection(client.confirmEmailChange({ code: sent }))).toMatchObject({
      code: "invalid-credentials",
    });
  });

  it("does nothing when no change is waiting", async () => {
    const { client, signIn } = setup();
    await signIn();
    await expect(client.cancelEmailChange()).resolves.toBeUndefined();
  });
});

describe("confirmEmailChange", () => {
  it("changes the address without a session, with the code alone, sending no credential", async () => {
    const { api, code, makeClient } = await asked();
    const elsewhere = makeClient();
    const mailed = code() ?? "";
    expect(await elsewhere.confirmEmailChange({ code: mailed })).toEqual({ email: NEW });
    const request = api.requests.find((sent) => sent.path === "/api/account/email-change/confirm");
    expect(request?.body).toEqual({ token: mailed });
    expect(request?.headers.get("Authorization")).toBeNull();
    expect(request?.credentials).toBe("omit");
    expect(api.findUser(NEW)?.username).toBe("ada");
    expect(api.findUser("ada@example.com")).toBeUndefined();
  });

  it("ends every session, so a tab signed in as the account is signed out", async () => {
    const { api, client, code } = await asked();
    await client.confirmEmailChange({ code: code() ?? "" });
    await settle();
    expect(client.getState().status).toBe("signed-out");
    expect(api.activeSessionCount(NEW)).toBe(0);
  });

  it("refuses a used, guessed or malformed code alike", async () => {
    const { client, code } = await asked();
    const sent = code() ?? "";
    await client.confirmEmailChange({ code: sent });
    for (const wrong of [sent, "A".repeat(43)]) {
      expect(await rejection(client.confirmEmailChange({ code: wrong }))).toMatchObject({
        code: "invalid-credentials",
      });
    }
  });

  it("refuses a code that cannot be one locally, sending nothing", async () => {
    const { api, client } = setup();
    for (const code of ["", "x".repeat(513), 7 as unknown as string]) {
      expect(await rejection(client.confirmEmailChange({ code }))).toMatchObject({
        code: "validation",
      });
    }
    expect(api.requests).toHaveLength(0);
  });

  it("refuses an expired code, and one asked for before the password changed", async () => {
    const first = await asked();
    await pass(first.clock, 31 * MINUTE);
    expect(
      await rejection(first.client.confirmEmailChange({ code: first.code() ?? "" })),
    ).toMatchObject({
      code: "invalid-credentials",
    });

    const second = await asked();
    await second.client.changePassword({
      currentPassword: PASSWORD,
      password: "a brand new passphrase",
      passwordConfirmation: "a brand new passphrase",
    });
    expect(
      await rejection(second.client.confirmEmailChange({ code: second.code() ?? "" })),
    ).toMatchObject({ code: "invalid-credentials" });
  });
});

describe("pendingEmailChange, told of another tab's change", () => {
  /** Ada in two tabs, each asked to say when the other changes it, and all that was posted. */
  const twoTabs = async () => {
    const context = setup();
    await context.signIn();
    const other = context.makeClient({ sharedChannel: true });
    await other.restore();
    const told = vi.fn();
    const own = vi.fn();
    const stop = new AbortController();
    onTestFinished(() => {
      stop.abort();
    });
    expect(await other.pendingEmailChange({ onChange: told, signal: stop.signal })).toBeNull();
    await context.client.pendingEmailChange({ onChange: own, signal: stop.signal });
    return { ...context, other, told, own, stop };
  };

  it("is told of a change asked for, sent again, cancelled and confirmed, and not of its own", async () => {
    const { api, client, told, own } = await twoTabs();
    await client.requestEmailChange({ email: NEW, password: PASSWORD });
    await settle();
    expect(told).toHaveBeenCalledTimes(1);
    await client.resendEmailChange();
    await settle();
    expect(told).toHaveBeenCalledTimes(2);
    await client.cancelEmailChange();
    await settle();
    expect(told).toHaveBeenCalledTimes(3);
    await client.requestEmailChange({ email: NEW, password: PASSWORD });
    await client.confirmEmailChange({ code: api.emailChangeCode(NEW) ?? "" });
    await settle();
    expect(told).toHaveBeenCalledTimes(5);
    expect(told.mock.calls.every((call) => call.length === 0)).toBe(true);
    expect(own).not.toHaveBeenCalled();
  });

  it("is told by a tab that asked to be told of nothing, signed out, as the page of the link is", async () => {
    const { api, client, makeClient, told } = await twoTabs();
    await client.requestEmailChange({ email: NEW, password: PASSWORD });
    await settle();
    await makeClient().confirmEmailChange({ code: api.emailChangeCode(NEW) ?? "" });
    await settle();
    expect(told).toHaveBeenCalledTimes(2);
  });

  it("hears nothing of the change in the notice, which goes only to pages of the same CMS", async () => {
    const { api, client } = await twoTabs();
    const posted: unknown[] = [];
    const spies = [api.baseUrl, "https://cms.elsewhere.example"].map((base) => {
      const spy = new BroadcastChannel(`identgineer-email-change ${new URL(base).href}`);
      spy.onmessage = (event: MessageEvent) => posted.push([base, event.data]);
      return spy;
    });
    await client.requestEmailChange({ email: NEW, password: PASSWORD });
    await settle();
    for (const spy of spies) spy.close();
    expect(posted).toEqual([[api.baseUrl, null]]);
  });

  it("is told nothing when nothing changed: a look, a refusal, and a resend or a cancel with none waiting", async () => {
    const { client, told } = await twoTabs();
    await client.pendingEmailChange();
    await rejection(client.requestEmailChange({ email: NEW, password: "not the password" }));
    await client.resendEmailChange();
    await client.cancelEmailChange();
    await rejection(client.confirmEmailChange({ code: "A".repeat(43) }));
    await settle();
    expect(told).not.toHaveBeenCalled();
  });

  it("asks the server nothing by itself, and is told no more once stopped or disposed", async () => {
    const { api, client, other, told, stop } = await twoTabs();
    const second = new AbortController();
    const late = vi.fn();
    await other.pendingEmailChange({ onChange: late, signal: second.signal });
    stop.abort();
    await client.requestEmailChange({ email: NEW, password: PASSWORD });
    const sent = api.requests.length;
    await settle();
    expect(told).not.toHaveBeenCalled();
    expect(late).toHaveBeenCalledTimes(1);
    expect(api.requests).toHaveLength(sent);
    other.dispose();
    await client.cancelEmailChange();
    await settle();
    expect(late).toHaveBeenCalledTimes(1);
    second.abort();
  });

  it("is told even when its own look failed, and never with a signal aborted before", async () => {
    const { api, client, other } = await twoTabs();
    const stop = new AbortController();
    const told = vi.fn();
    const never = vi.fn();
    api.respondNext("GET", "/api/email-changes", "network-error");
    await rejection(other.pendingEmailChange({ onChange: told, signal: stop.signal }));
    await other.pendingEmailChange({ onChange: never, signal: AbortSignal.abort() });
    await client.requestEmailChange({ email: NEW, password: PASSWORD });
    await settle();
    expect(told).toHaveBeenCalledTimes(1);
    expect(never).not.toHaveBeenCalled();
    stop.abort();
  });

  it("looks as ever where BroadcastChannel is missing", async () => {
    vi.stubGlobal("BroadcastChannel", undefined);
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const { client, signIn } = setup();
    await signIn();
    const pending = await client.requestEmailChange({ email: NEW, password: PASSWORD });
    const look = { onChange: vi.fn(), signal: new AbortController().signal };
    expect(await client.pendingEmailChange(look)).toEqual(pending);
  });
});

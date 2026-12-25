import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h } from "@stencil/vitest";
import { renderControl as render } from "../../testing/form-internals";
import {
  button,
  control,
  fieldOf,
  fill,
  nativeInput,
  recordEvents,
  shadowOf,
  submit,
  textOf,
} from "../../testing/identity-form";
import { identitySetup, PASSWORD, settle } from "../../testing/identity-harness";
import { removeHost } from "../../testing/remove-host";
import "../alert/alert";
import "../avatar/avatar";
import "../badge/badge";
import "../button/button";
import "../field/field";
import "../input/input";
import "../select/select";
import "../switch/switch";
import "../textarea/textarea";
import "./profile";

interface ProfileElement extends HTMLElement {
  client?: unknown;
  clock?: unknown;
  labels?: Record<string, string>;
  avatarSrc?: string;
}

interface SwitchElement extends HTMLElement {
  checked: boolean;
}

const EVENTS = [
  "idgProfileSaved",
  "idgPasswordChanged",
  "idgSessionRevoked",
  "idgSignedOut",
  "idgAccountDeleted",
  "idgInput",
  "idgChange",
];
const NEW_PASSWORD = "a new and long password";
const DETAILS = 'form[part="details"]';
const PASSWORD_FORM = 'form[part="password"]';
const DELETE_FORM = 'form[part="delete"]';
const EMAIL_FORM = 'form[part="email"]';
const NEW_EMAIL = "ada.new@example.com";

async function mount(client?: unknown) {
  const rendered = await render(<idg-profile />);
  const root = rendered.root as ProfileElement;
  if (client) root.client = client;
  await settle(rendered.waitForChanges);
  return { ...rendered, root };
}

async function signedIn() {
  const setup = identitySetup();
  await setup.signIn();
  return setup;
}

let events: ReturnType<typeof recordEvents>;

beforeEach(() => {
  events = recordEvents(EVENTS);
});

afterEach(() => {
  events.stop();
});

describe("idg-profile details", () => {
  it("shows the saved profile in its fields, with the avatar the page gives", async () => {
    const { client } = await signedIn();
    await client.saveProfile({
      displayName: "Ada Lovelace",
      bio: "Analyst",
      locale: "en-GB",
      timezone: "Europe/London",
      marketingOptIn: true,
    });
    const { root, waitForChanges } = await mount(client);
    root.avatarSrc = "/avatars/ada.png";
    await waitForChanges();
    expect(control(root, "displayName").value).toBe("Ada Lovelace");
    expect(control(root, "bio").value).toBe("Analyst");
    expect(control(root, "locale").value).toBe("en-GB");
    expect(control(root, "timezone").value).toBe("Europe/London");
    expect((control(root, "marketingOptIn") as unknown as SwitchElement).checked).toBe(true);
    const avatar = shadowOf(root).querySelector("idg-avatar") as {
      name?: string;
      src?: string;
    } | null;
    expect(avatar?.name).toBe("Ada Lovelace");
    expect(avatar?.src).toBe("/avatars/ada.png");
  });

  it("starts from the username when there is no profile yet, and creates one on save with the CMS's defaults for what is left empty", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    expect(control(root, "displayName").value).toBe("ada");
    fill(root, { bio: "Analyst" });
    submit(root, DETAILS);
    await settle(waitForChanges);
    const saved = await client.getProfile();
    expect(saved).toMatchObject({ displayName: "ada", bio: "Analyst", marketingOptIn: false });
    expect(textOf(root, '[part="details-saved"]')).toBe("Profile saved.");
    expect(events.seen).toEqual([
      {
        type: "idgProfileSaved",
        detail: {
          profile: {
            displayName: "ada",
            bio: "Analyst",
            locale: "en",
            timezone: "UTC",
            marketingOptIn: false,
          },
        },
      },
    ]);
  });

  it("marks an empty display name itself and sends nothing", async () => {
    const { client, api } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    const before = api.requests.length;
    fill(root, { displayName: "  " });
    submit(root, DETAILS);
    await waitForChanges();
    expect(fieldOf(root, "displayName").error).toBe("Enter a display name.");
    expect(api.requests).toHaveLength(before);
  });

  it("marks the fields the client refuses, with fixed words", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    fill(root, { displayName: "x".repeat(81), locale: "not a locale!" });
    submit(root, DETAILS);
    await settle(waitForChanges);
    expect(fieldOf(root, "displayName").error).toBe("Use at most 80 characters.");
    expect(fieldOf(root, "locale").error).toBe("Use a language tag such as en-GB.");
    expect(textOf(root, `${DETAILS} [part="error"]`)).toBe(
      "Some details are missing or not valid. Check the marked fields.",
    );
  });

  it("offers the browser's time zones, and keeps a saved one it does not list", async () => {
    const { client } = await signedIn();
    await client.saveProfile({ displayName: "Ada", timezone: "Etc/GMT-14" });
    const { root } = await mount(client);
    const values = Array.from(
      shadowOf(root).querySelectorAll('[name="timezone"] option'),
      (option) => option.getAttribute("value"),
    );
    expect(values[0]).toBe("");
    expect(values).toContain("Europe/London");
    expect(values).toContain("Etc/GMT-14");
  });

  it("asks the field for a language with the autofill token for it", async () => {
    const { client } = await signedIn();
    const { root } = await mount(client);
    expect(nativeInput(root, "locale").getAttribute("autocomplete")).toBe("language");
    expect(nativeInput(root, "displayName").getAttribute("autocomplete")).toBe("nickname");
  });
});

describe("idg-profile password", () => {
  it("changes the password, says so, and empties the three fields", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    fill(root, {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });
    submit(root, PASSWORD_FORM);
    await settle(waitForChanges);
    expect(textOf(root, '[part="password-saved"]')).toBe(
      "Password changed. Your other sessions were signed out.",
    );
    expect(
      ["currentPassword", "newPassword", "passwordConfirmation"].map(
        (name) => control(root, name).value,
      ),
    ).toEqual(["", "", ""]);
    expect(events.seen.map((event) => event.type)).toEqual(["idgPasswordChanged"]);
    expect(JSON.stringify(events.seen)).not.toContain(NEW_PASSWORD);
    expect(
      await client
        .signOut()
        .then(() => client.signIn({ identifier: "ada", password: NEW_PASSWORD })),
    ).toMatchObject({ username: "ada" });
  });

  it("says whose password the change is for, in text everyone sees", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    const note = () => shadowOf(root).querySelector(`${PASSWORD_FORM} [part="password-account"]`);
    expect(note()?.textContent).toBe("Changing the password for ada");
    expect(note()?.querySelector("bdi")?.textContent).toBe("ada");
    (root as HTMLElement & { labels?: object }).labels = {
      passwordAccount: "Passwort für {name} ändern",
    };
    await waitForChanges();
    expect(note()?.textContent).toBe("Passwort für ada ändern");
  });

  it("has the fields a password manager pairs with the account", async () => {
    const { client } = await signedIn();
    const { root } = await mount(client);
    // An idg-input like the password fields, out of sight but laid out: managers skip a field
    // that is display: none, and the companion must be built as the fields it pairs with are.
    const username = shadowOf(root).querySelector<
      HTMLElement & { value?: string; readonly?: boolean; autocomplete?: string }
    >(`${PASSWORD_FORM} .username-companion idg-input[name="username"]`);
    expect(username?.value).toBe("ada");
    expect(username?.readonly).toBe(true);
    expect(username?.autocomplete).toBe("username");
    expect(username?.getAttribute("tabindex")).toBe("-1");
    expect(shadowOf(root).querySelector(`${PASSWORD_FORM} input[hidden]`)).toBeNull();
    expect(nativeInput(root, "currentPassword").getAttribute("autocomplete")).toBe(
      "current-password",
    );
    expect(nativeInput(root, "newPassword").getAttribute("autocomplete")).toBe("new-password");
    expect(nativeInput(root, "passwordConfirmation").getAttribute("autocomplete")).toBe(
      "new-password",
    );
    expect(textOf(root, '[part="byte-count"]')).toBe("0 of 72 bytes used");
  });

  it("says a wrong current password is wrong", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    fill(root, {
      currentPassword: "not the password",
      newPassword: NEW_PASSWORD,
      passwordConfirmation: NEW_PASSWORD,
    });
    submit(root, PASSWORD_FORM);
    await settle(waitForChanges);
    expect(textOf(root, `${PASSWORD_FORM} [part="error"]`)).toBe(
      "The current password is not correct.",
    );
    expect(control(root, "currentPassword").value).toBe("");
    expect(button(root, `${PASSWORD_FORM} idg-button.submit`).loading).toBe(false);
  });

  it("checks the new password before sending: not the current one, within 72 bytes, the same twice", async () => {
    const { client, api } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    const before = api.requests.length;
    fill(root, {
      currentPassword: PASSWORD,
      newPassword: PASSWORD,
      passwordConfirmation: PASSWORD,
    });
    submit(root, PASSWORD_FORM);
    await waitForChanges();
    expect(fieldOf(root, "newPassword").error).toBe(
      "Choose a password different from the current one.",
    );
    fill(root, { newPassword: "é".repeat(37), passwordConfirmation: "other" });
    submit(root, PASSWORD_FORM);
    await waitForChanges();
    expect(fieldOf(root, "newPassword").error).toContain("too long");
    expect(fieldOf(root, "passwordConfirmation").error).toBe("The passwords do not match.");
    expect(api.requests).toHaveLength(before);
  });
});

describe("idg-profile account deletion", () => {
  it("says what deleting the account removes, before anything is asked", async () => {
    const { client } = await signedIn();
    const { root } = await mount(client);
    expect(textOf(root, '[part="delete-statement"]')).toBe(
      "Deleting the account removes, at once and for good: your profile, your brand kits, your properties with their settings, ingest keys, events and the consent their visitors gave, a change of address still waiting, and every session and sign-in token. An avatar image you uploaded stays in the media library until an administrator removes it.",
    );
    expect(nativeInput(root, "accountPassword").getAttribute("autocomplete")).toBe(
      "current-password",
    );
  });

  it("deletes the account with its password, signs out and tells the page", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    fill(root, { accountPassword: PASSWORD });
    submit(root, DELETE_FORM);
    await settle(waitForChanges);
    expect(client.getState()).toEqual({ status: "signed-out", reason: "user" });
    expect(events.seen.map((event) => event.type)).toEqual(["idgAccountDeleted"]);
    expect(JSON.stringify(events.seen)).not.toContain(PASSWORD);
    expect(textOf(root, '[part="signed-out"]')).toBeTruthy();
    await expect(client.signIn({ identifier: "ada", password: PASSWORD })).rejects.toMatchObject({
      code: "invalid-credentials",
    });
  });

  it("keeps the account for a wrong password, says so at the field and empties it", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    fill(root, { accountPassword: "not the password" });
    submit(root, DELETE_FORM);
    await settle(waitForChanges);
    expect(textOf(root, `${DELETE_FORM} [part="error"]`)).toBe(
      "The current password is not correct.",
    );
    expect(control(root, "accountPassword").value).toBe("");
    expect(client.getState().status).toBe("signed-in");
    expect(events.seen).toEqual([]);
  });

  it("asks for the password itself and sends nothing without it", async () => {
    const { api, client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    submit(root, DELETE_FORM);
    await settle(waitForChanges);
    expect(fieldOf(root, "accountPassword").error).toBe("Enter your current password.");
    expect(api.requests.filter((request) => request.method === "DELETE")).toEqual([]);
  });
});

describe("idg-profile address change", () => {
  // The test document keeps no focus of its own, so where focus went is what was last focused: a
  // plain element through `focus()`, a control through its `setFocus()` method.
  const focusOf = (root: HTMLElement) => {
    const focused: Element[] = [];
    const owner = (element: Element | null | undefined, name: string): object => {
      let prototype: object | null = element ? Object.getPrototypeOf(element) : null;
      while (prototype !== null && !Object.hasOwn(prototype, name)) {
        prototype = Object.getPrototypeOf(prototype) as object | null;
      }
      if (prototype === null) throw new Error(`nothing here has ${name}`);
      return prototype;
    };
    const record = function (this: Element) {
      focused.push(this);
    };
    vi.spyOn(
      owner(shadowOf(root).querySelector("p"), "focus") as HTMLElement,
      "focus",
    ).mockImplementation(record);
    const input = owner(shadowOf(root).querySelector("idg-input"), "setFocus") as {
      setFocus: () => Promise<void>;
    };
    vi.spyOn(input, "setFocus").mockImplementation(function (this: Element) {
      record.call(this);
      return Promise.resolve();
    });
    return () => focused.at(-1);
  };

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows the account's address and asks for a new one with the current password", async () => {
    const { client } = await signedIn();
    const { root } = await mount(client);
    expect(textOf(root, '[part="email-current"]')).toBe(
      "Your account's address is ada@example.com.",
    );
    expect(nativeInput(root, "newEmail").getAttribute("type")).toBe("email");
    expect(nativeInput(root, "newEmail").getAttribute("autocomplete")).toBe("email");
    expect(nativeInput(root, "emailPassword").getAttribute("autocomplete")).toBe(
      "current-password",
    );
    expect(textOf(root, `${EMAIL_FORM} [part="email-note"]`)).toContain("signs out");
  });

  it("asks for the change, then says where the link went and until when, with focus there", async () => {
    const { api, client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    const focused = focusOf(root);
    fill(root, { newEmail: NEW_EMAIL, emailPassword: PASSWORD });
    submit(root, EMAIL_FORM);
    await settle(waitForChanges);
    const pending = shadowOf(root).querySelector('[part="email-pending"]');
    expect(pending?.textContent).toContain(NEW_EMAIL);
    expect(pending?.textContent).toContain("ada@example.com");
    expect(focused()).toBe(pending);
    expect(shadowOf(root).querySelector(EMAIL_FORM)).toBeNull();
    expect(api.emailChangeCode(NEW_EMAIL)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await client.currentUser()).email).toBe("ada@example.com");
    expect(JSON.stringify(events.seen)).not.toContain(PASSWORD);
  });

  it("shows a change already waiting when it opens", async () => {
    const { client } = await signedIn();
    await client.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    const { root } = await mount(client);
    expect(textOf(root, '[part="email-pending"]')).toContain(NEW_EMAIL);
  });

  it("sends the link again, saying the earlier one no longer works", async () => {
    const { api, client } = await signedIn();
    await client.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    const first = api.emailChangeCode(NEW_EMAIL);
    const { root, waitForChanges } = await mount(client);
    button(root, '[part="email-resend"]').click();
    await settle(waitForChanges);
    expect(api.emailChangeCode(NEW_EMAIL)).not.toBe(first);
    expect(textOf(root, '[part="email-sent"]')).toBe(
      "A new link was sent. The earlier one no longer works.",
    );
  });

  it("says the change had ended when sending again finds none, with focus on the new address", async () => {
    const { client } = await signedIn();
    await client.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    const { root, waitForChanges } = await mount(client);
    const focused = focusOf(root);
    // Cancelled from another tab (or expired) while this one still shows it waiting.
    await client.cancelEmailChange();
    button(root, '[part="email-resend"]').click();
    await settle(waitForChanges);
    expect(textOf(root, '[part="email-expired"]')).toBe(
      "That change had expired or was cancelled, so no link was sent. Ask for a new one below.",
    );
    expect(shadowOf(root).querySelector('[part="email-sent"]')).toBeNull();
    expect(shadowOf(root).querySelector(EMAIL_FORM)).not.toBeNull();
    expect(focused()).toBe(control(root, "newEmail"));
  });

  it("keeps a resend that ends after the account changed from showing its change", async () => {
    const { client } = await signedIn();
    await client.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    let answer: (view: { email: string; expiresAt: string }) => void = () => undefined;
    const late = new Promise<{ email: string; expiresAt: string }>((resolve) => {
      answer = resolve;
    });
    const { root, waitForChanges } = await mount({
      ...client,
      resendEmailChange: () => late,
    });
    button(root, '[part="email-resend"]').click();
    await waitForChanges();
    await client.cancelEmailChange();
    await client.signOut();
    await client.signIn({ identifier: "ada", password: PASSWORD });
    await settle(waitForChanges);
    expect(shadowOf(root).querySelector(EMAIL_FORM)).not.toBeNull();

    answer({ email: "stale@example.com", expiresAt: new Date(Date.now() + 60_000).toISOString() });
    await settle(waitForChanges);
    expect(shadowOf(root).querySelector(EMAIL_FORM)).not.toBeNull();
    expect(shadowOf(root).textContent).not.toContain("stale@example.com");
    expect(shadowOf(root).querySelector('[part="email-sent"]')).toBeNull();
  });

  it("cancels the change, then asks again with focus on the new address", async () => {
    const { client } = await signedIn();
    await client.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    const { root, waitForChanges } = await mount(client);
    const focused = focusOf(root);
    button(root, '[part="email-cancel"]').click();
    await settle(waitForChanges);
    expect(await client.pendingEmailChange()).toBeNull();
    expect(textOf(root, '[part="email-sent"]')).toBe("The change was cancelled.");
    expect(shadowOf(root).querySelector(EMAIL_FORM)).not.toBeNull();
    expect(focused()).toBe(control(root, "newEmail"));
  });

  it("refuses a wrong password at the summary and empties it", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    fill(root, { newEmail: NEW_EMAIL, emailPassword: "not the password" });
    submit(root, EMAIL_FORM);
    await settle(waitForChanges);
    expect(textOf(root, `${EMAIL_FORM} [part="error"]`)).toBe(
      "The current password is not correct.",
    );
    expect(control(root, "emailPassword").value).toBe("");
    expect(control(root, "newEmail").value).toBe(NEW_EMAIL);
  });

  it("checks the address and the password itself, sending nothing", async () => {
    const { api, client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    const focused = focusOf(root);
    const before = api.requests.length;
    const cases: [string, string][] = [
      ["", "Enter the new email address."],
      [
        "not-an-address",
        "Enter an email address in ASCII, such as name@example.com, with an international domain in its xn-- form.",
      ],
      ["ADA@example.com", "This is already your address."],
    ];
    for (const [address, message] of cases) {
      fill(root, { newEmail: address, emailPassword: PASSWORD });
      submit(root, EMAIL_FORM);
      await waitForChanges();
      expect(fieldOf(root, "newEmail").error).toBe(message);
    }
    fill(root, { newEmail: NEW_EMAIL, emailPassword: "" });
    submit(root, EMAIL_FORM);
    await waitForChanges();
    expect(fieldOf(root, "emailPassword").error).toBe("Enter your current password.");
    expect(focused()).toBe(control(root, "emailPassword"));
    expect(api.requests).toHaveLength(before);
  });

  it("offers no address change to a client without one", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount({ ...client, requestEmailChange: undefined });
    await settle(waitForChanges);
    expect(shadowOf(root).querySelector('[part="email-current"]')).toBeNull();
    expect(shadowOf(root).querySelectorAll("h2.heading")).toHaveLength(4);
  });
});

describe("idg-profile looks up the waiting change of address again", () => {
  const LATER = 5_000;
  let hidden = false;

  beforeEach(() => {
    hidden = false;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  });

  afterEach(() => {
    Reflect.deleteProperty(document, "hidden");
  });

  const show = (visible: boolean) => {
    hidden = !visible;
    document.dispatchEvent(new Event("visibilitychange"));
  };

  /** Signed in with the profile drawn, `told` standing for another tab's notice. */
  async function opened(over: Record<string, unknown> = {}) {
    const setup = await signedIn();
    const other = setup.makeClient();
    await other.signIn({ identifier: "ada", password: PASSWORD });
    const listeners = new Set<() => void>();
    const client = {
      ...setup.client,
      pendingEmailChange: (watch?: { onChange: () => void; signal: AbortSignal }) => {
        if (watch !== undefined) {
          listeners.add(watch.onChange);
          watch.signal.addEventListener("abort", () => listeners.delete(watch.onChange));
        }
        return setup.client.pendingEmailChange();
      },
      ...over,
    };
    const rendered = await render(<idg-profile />);
    const root = rendered.root as ProfileElement;
    root.clock = setup.clock;
    root.client = client;
    const done = () => settle(rendered.waitForChanges);
    await done();
    const looks = () =>
      setup.api.requests.filter(
        (request) => request.method === "GET" && request.path.startsWith("/api/email-changes"),
      ).length;
    const told = () => {
      for (const listener of listeners) listener();
    };
    return { ...setup, other, client, root, done, looks, told, listeners };
  }

  it("when the tab becomes visible, and not when it is hidden", async () => {
    const { other, root, done, looks, clock } = await opened();
    expect(looks()).toBe(1);
    clock.advance(LATER);
    await other.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    show(false);
    await done();
    expect(looks()).toBe(1);
    show(true);
    await done();
    expect(looks()).toBe(2);
    expect(textOf(root, '[part="email-pending"]')).toContain(NEW_EMAIL);
  });

  it("when another tab says it changed: a change asked for, then one cancelled", async () => {
    const { other, root, done, told } = await opened();
    await other.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    told();
    await done();
    expect(textOf(root, '[part="email-pending"]')).toContain(NEW_EMAIL);
    await other.cancelEmailChange();
    told();
    await done();
    expect(shadowOf(root).querySelector('[part="email-pending"]')).toBeNull();
    expect(shadowOf(root).querySelector(EMAIL_FORM)).not.toBeNull();
  });

  it("at most once in five seconds however often the tab is shown, the last time included", async () => {
    const { done, looks, clock } = await opened();
    for (let turn = 0; turn < 20; turn += 1) {
      show(false);
      show(true);
    }
    await done();
    expect(looks()).toBe(1);
    clock.advance(LATER);
    await done();
    expect(looks()).toBe(2);
    clock.advance(10 * LATER);
    await done();
    expect(looks()).toBe(2);
    show(false);
    show(true);
    show(false);
    show(true);
    await done();
    expect(looks()).toBe(3);
    // The look owed for the second showing waits for the tab to be seen again.
    show(false);
    clock.advance(LATER);
    await done();
    expect(looks()).toBe(3);
  });

  it("once a hidden tab told of a change is seen, at once, for however many notices", async () => {
    const { done, looks, told } = await opened();
    show(false);
    told();
    told();
    told();
    await done();
    expect(looks()).toBe(1);
    show(true);
    await done();
    expect(looks()).toBe(2);
  });

  it("one look at a time: notices during a look ask for one more", async () => {
    const { api, done, looks, told } = await opened();
    const release = api.holdNext("GET", "/api/email-changes");
    told();
    await done();
    told();
    told();
    await done();
    expect(looks()).toBe(2);
    release();
    await done();
    expect(looks()).toBe(3);
  });

  it("without drawing anything while it looks, nor when the answer is the same", async () => {
    const { api, client, root, done, told, looks } = await opened();
    await client.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    told();
    await done();
    const before = shadowOf(root).querySelector('[part="email-waiting"]');
    expect(before).not.toBeNull();
    const markup = shadowOf(root).innerHTML;
    const release = api.holdNext("GET", "/api/email-changes");
    told();
    await done();
    expect(shadowOf(root).innerHTML).toBe(markup);
    release();
    await done();
    expect(looks()).toBe(3);
    expect(shadowOf(root).innerHTML).toBe(markup);
    expect(shadowOf(root).querySelector('[part="email-waiting"]')).toBe(before);
  });

  it("and keeps what is shown when the look fails", async () => {
    const { api, client, root, done, told } = await opened();
    await client.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    told();
    await done();
    api.respondNext("GET", "/api/email-changes", "network-error");
    told();
    await done();
    expect(textOf(root, '[part="email-pending"]')).toContain(NEW_EMAIL);
    expect(shadowOf(root).querySelector("idg-alert")).toBeNull();
  });

  it("and shows a look that succeeds after the first one failed", async () => {
    const failing = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(null);
    const { root, done } = await opened({ pendingEmailChange: failing });
    const watch = failing.mock.calls[0]?.[0] as { onChange: () => void };
    expect(shadowOf(root).querySelector(`${EMAIL_FORM} idg-alert`)).not.toBeNull();
    watch.onChange();
    await done();
    expect(failing).toHaveBeenCalledTimes(2);
    expect(shadowOf(root).querySelector(`${EMAIL_FORM} idg-alert`)).toBeNull();
  });

  it("and leaves the form with an address or a password typed in it as it is", async () => {
    const { other, root, done, told } = await opened();
    fill(root, { newEmail: "another@example.com" });
    await other.requestEmailChange({ email: NEW_EMAIL, password: PASSWORD });
    told();
    await done();
    expect(control(root, "newEmail").value).toBe("another@example.com");
    expect(shadowOf(root).querySelector('[part="email-pending"]')).toBeNull();
    fill(root, { newEmail: "" });
    told();
    await done();
    expect(textOf(root, '[part="email-pending"]')).toContain(NEW_EMAIL);
  });

  it("after a request of its own under way, whose answer is the one that counts", async () => {
    const { api, root, done, told, looks } = await opened();
    const release = api.holdNext("POST", "/api/account/email-change");
    fill(root, { newEmail: NEW_EMAIL, emailPassword: PASSWORD });
    submit(root, EMAIL_FORM);
    await done();
    told();
    await done();
    expect(looks()).toBe(1);
    release();
    await done();
    expect(looks()).toBe(2);
    expect(textOf(root, '[part="email-pending"]')).toContain(NEW_EMAIL);
  });

  it("never once signed out, taken out of the page, or left without its client", async () => {
    for (const end of ["sign-out", "removed", "no client"] as const) {
      const { client, root, done, looks, told, listeners, clock } = await opened();
      show(true);
      if (end === "sign-out") await client.signOut();
      else if (end === "removed") removeHost(root);
      else root.client = undefined;
      await done();
      const before = looks();
      expect(listeners.size, end).toBe(0);
      clock.advance(LATER);
      show(false);
      show(true);
      told();
      clock.advance(LATER);
      await done();
      expect(looks(), end).toBe(before);
    }
  });

  it("never for a client that offers no change of address", async () => {
    const { done, looks, listeners, clock } = await opened({ requestEmailChange: undefined });
    const before = looks();
    expect(listeners.size).toBe(0);
    clock.advance(LATER);
    show(true);
    await done();
    expect(looks()).toBe(before);
  });
});

describe("idg-profile sessions", () => {
  it("lists the sessions, this one marked, and signs another out", async () => {
    const { client, makeClient } = await signedIn();
    const laptop = makeClient();
    await laptop.signIn({ identifier: "ada", password: PASSWORD });
    const { root, waitForChanges } = await mount(client);
    const rows = () => Array.from(shadowOf(root).querySelectorAll('[part="session"]'));
    expect(rows()).toHaveLength(2);
    expect(rows()[0]?.textContent).toContain("This device");
    expect(rows()[0]?.querySelector("idg-button")).toBeNull();
    const revoke = rows()[1]?.querySelector("idg-button");
    expect(revoke?.textContent).toContain("Sign out");
    revoke?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await settle(waitForChanges);
    expect(rows()).toHaveLength(1);
    expect(textOf(root, '[part="sessions"] [role="status"]')).toBe("The session is signed out.");
    expect(events.seen.map((event) => event.type)).toEqual(["idgSessionRevoked"]);
  });

  it("signs out everywhere and tells the page how it went", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    button(root, "idg-button.sign-out-everywhere").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    await settle(waitForChanges);
    expect(client.getState().status).toBe("signed-out");
    expect(events.seen).toEqual([
      { type: "idgSignedOut", detail: { outcome: "signed-out", everywhere: true } },
    ]);
    expect(textOf(root, '[part="signed-out"]')).toBe("Sign in to see your profile.");
  });

  it("ignores a sign-out everywhere that ends after the client was swapped", async () => {
    const { client, makeClient } = await signedIn();
    let finish = (): void => undefined;
    const slow = {
      ...client,
      signOut: () =>
        new Promise<{ outcome: "server-unreachable" }>((resolve) => {
          finish = () => {
            resolve({ outcome: "server-unreachable" });
          };
        }),
    };
    const { root, waitForChanges } = await mount(slow);
    await settle(waitForChanges);
    button(root, "idg-button.sign-out-everywhere").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    root.client = makeClient();
    await waitForChanges();
    finish();
    await settle(waitForChanges);
    expect(events.seen.filter((event) => event.type === "idgSignedOut")).toEqual([]);
    expect(shadowOf(root).querySelector('[part="outcome"]')).toBeNull();
  });

  it("draws its section headings at the level it is given, 2 by default", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    await settle(waitForChanges);
    expect(shadowOf(root).querySelectorAll("h2.heading")).toHaveLength(5);
    (root as HTMLElement & { headingLevel?: number }).headingLevel = 4;
    await waitForChanges();
    expect(shadowOf(root).querySelectorAll("h4.heading")).toHaveLength(5);
    (root as HTMLElement & { headingLevel?: number }).headingLevel = 1;
    await waitForChanges();
    expect(shadowOf(root).querySelectorAll("h2.heading")).toHaveLength(5);
  });

  it("says plainly when signing out everywhere could not reach the server", async () => {
    const { client, api } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    api.respondNext("POST", "/api/auth/logout", "network-error");
    button(root, "idg-button.sign-out-everywhere").dispatchEvent(
      new MouseEvent("click", { bubbles: true }),
    );
    await settle(waitForChanges);
    expect(textOf(root, '[part="outcome"]')).toBe(
      "You are signed out on this device, but the server could not be reached. Your sessions may stay active there until they expire.",
    );
  });

  it("says sessions are not available on a backend without them", async () => {
    const { client, signIn } = identitySetup({ sessions: "legacy" });
    await signIn();
    const { root } = await mount(client);
    expect(textOf(root, '[part="sessions"]')).toContain("The list of sessions is not available.");
    expect(shadowOf(root).querySelector('[part="session"]')).toBeNull();
  });
});

describe("idg-profile state", () => {
  it("shows placeholders while the client does not know yet, and a note once signed out", async () => {
    const { client, api } = identitySetup();
    const release = api.holdNext("POST", "/api/auth/refresh");
    const { root, waitForChanges } = await mount(client);
    expect(shadowOf(root).querySelector("idg-skeleton")).not.toBeNull();
    expect(shadowOf(root).querySelector("form")).toBeNull();
    release();
    await settle(waitForChanges);
    expect(textOf(root, '[part="signed-out"]')).toBe("Sign in to see your profile.");
  });

  it("keeps the inner controls' events inside, and clears the passwords when disconnected", async () => {
    const { client } = await signedIn();
    const { root } = await mount(client);
    const input = nativeInput(root, "newPassword");
    input.value = NEW_PASSWORD;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    expect(events.seen).toEqual([]);
    const current = control(root, "currentPassword");
    current.value = PASSWORD;
    removeHost(root);
    expect(current.value).toBe("");
  });

  it("uses the labels it is given", async () => {
    const { client } = await signedIn();
    const { root, waitForChanges } = await mount(client);
    root.labels = { saveProfile: "Speichern" };
    await waitForChanges();
    expect(button(root, `${DETAILS} idg-button.submit`).textContent).toContain("Speichern");
  });
});

import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { h } from "@stencil/vitest";
import { renderControl as render } from "../../testing/form-internals";
import { shadowOf, textOf } from "../../testing/identity-form";
import { identitySetup, settle } from "../../testing/identity-harness";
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

// The address change and the deletion are fetched once someone is signed in; here that fetch waits,
// then fails, as it does when the network drops or the site was deployed again since the page loaded.
const load = vi.hoisted(() => ({
  next: (): Promise<never> => new Promise<never>(() => undefined),
}));
vi.mock("./profile-changes-loader", () => ({ loadProfileChanges: () => load.next() }));

interface ProfileElement extends HTMLElement {
  client?: unknown;
}

const RELOAD = "This part could not be loaded. Reload the page to try again.";

async function mount(client: unknown) {
  const rendered = await render(<idg-profile />);
  const root = rendered.root as ProfileElement;
  root.client = client;
  await settle(rendered.waitForChanges);
  return { ...rendered, root };
}

async function signedIn() {
  const setup = identitySetup();
  await setup.signIn();
  return setup;
}

const sectionOf = (root: HTMLElement, heading: string): Element | null =>
  shadowOf(root).querySelector(`section[aria-labelledby="${heading}"]`);

describe("idg-profile's address change and deletion, loaded on demand", () => {
  afterEach(() => {
    load.next = () => new Promise<never>(() => undefined);
  });

  it("are out of the element's own static imports", () => {
    const source = readFileSync(new URL("./profile.tsx", import.meta.url), "utf8");
    expect(source).not.toMatch(/from "\.\/profile-(email|delete)"/);
    const loader = readFileSync(new URL("./profile-changes-loader.ts", import.meta.url), "utf8");
    expect(loader).toMatch(/import\("\.\/profile-changes"\)/);
  });

  it("keep their sections and headings in place with a placeholder while they load", async () => {
    const { client } = await signedIn();
    const { root } = await mount(client);
    for (const heading of ["email-heading", "delete-heading"]) {
      const section = sectionOf(root, heading);
      expect(section?.querySelector(`#${heading}`)).not.toBeNull();
      expect(section?.querySelector("idg-skeleton")).not.toBeNull();
      expect(section?.querySelector("form")).toBeNull();
    }
    expect(shadowOf(root).querySelectorAll("h2.heading")).toHaveLength(5);
    expect(shadowOf(root).querySelector('form[part="details"]')).not.toBeNull();
  });

  it("say to reload the page in both sections when they cannot be loaded, and leave the rest working", async () => {
    load.next = () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"));
    const { client } = await signedIn();
    const { root } = await mount(client);
    for (const heading of ["email-heading", "delete-heading"]) {
      const section = sectionOf(root, heading);
      expect(section?.querySelector("idg-skeleton")).toBeNull();
      expect(section?.querySelector("form")).toBeNull();
      expect(section?.querySelector("idg-alert")?.textContent.trim()).toBe(RELOAD);
    }
    expect(shadowOf(root).querySelector('form[part="password"]')).not.toBeNull();
    expect(textOf(root, '[part="password-account"]')).toBeTruthy();
  });

  it("are not fetched while nobody is signed in", async () => {
    const next = vi.fn(() => new Promise<never>(() => undefined));
    load.next = next;
    const { client } = identitySetup();
    const { root } = await mount(client);
    expect(textOf(root, '[part="signed-out"]')).toBeTruthy();
    expect(next).not.toHaveBeenCalled();
  });
});

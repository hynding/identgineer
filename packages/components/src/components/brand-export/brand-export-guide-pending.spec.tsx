import { readFileSync } from "node:fs";
import { generateBrandTheme, parseBrandKit, type BrandTheme } from "@identgineer/brand";
import { emitBrandGuide } from "@identgineer/brand/guide";
import { h, render } from "@stencil/vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../button/button";
import "./brand-export";

// The writer of the guide arrives when the test says so, as it does over a slow network: each call
// to the loader waits until the test hands it a writer.
const writers = vi.hoisted(() => ({ waiting: [] as ((writer: unknown) => void)[] }));
vi.mock("./brand-export-guide", () => ({
  loadGuideWriter: () =>
    new Promise((resolve) => {
      writers.waiting.push(resolve);
    }),
}));

const FIXTURES = new URL("../../../../brand/src/__fixtures__/", import.meta.url);

function themeOf(name: string): BrandTheme {
  const result = parseBrandKit(
    JSON.parse(readFileSync(new URL(`${name}.kit.json`, FIXTURES), "utf8")),
  );
  if (!result.ok) throw new Error(`the fixture kit ${name} is not a kit`);
  return generateBrandTheme(result.kit);
}

const HARBOUR = themeOf("harbour-lights");
const ACME = themeOf("acme");

const shadow = (root: HTMLElement): ShadowRoot => {
  if (!root.shadowRoot) throw new Error("idg-brand-export has no shadow root");
  return root.shadowRoot;
};
const status = (root: HTMLElement) =>
  (shadow(root).querySelector('[role="status"]')?.textContent ?? "").replaceAll(/\s+/g, " ").trim();
const guideButton = (root: HTMLElement) =>
  shadow(root).querySelector<HTMLElement & { loading?: boolean }>('[data-action="download-guide"]');

describe("idg-brand-export while the guide's writer is on the way", () => {
  let blobs: Blob[];
  let names: string[];

  beforeEach(() => {
    writers.waiting.length = 0;
    blobs = [];
    names = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return `blob:test/${String(blobs.length)}`;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function mount(props: Record<string, unknown> = {}) {
    const rendered = await render(<idg-brand-export theme={HARBOUR} {...props} />);
    shadow(rendered.root).addEventListener("click", (event) => {
      const target = event.target as HTMLAnchorElement | null;
      if (target?.localName === "a") names.push(target.download);
    });
    const events: unknown[] = [];
    rendered.root.addEventListener("idgDownload", (event) => {
      events.push((event as CustomEvent).detail);
    });
    return { ...rendered, events };
  }

  /** Hands the waiting loader a writer, and waits until the element has said something. */
  async function arrive(root: HTMLElement, waitForChanges: () => Promise<void>, writer: unknown) {
    for (const resolve of writers.waiting.splice(0)) resolve(writer);
    for (let tries = 0; tries < 100 && status(root) === ""; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await waitForChanges();
    }
  }

  it("writes one guide for any number of presses, with the button busy but still a button meanwhile", async () => {
    const { root, waitForChanges, events } = await mount();
    for (let press = 0; press < 3; press += 1) {
      guideButton(root)?.click();
      await waitForChanges();
    }
    expect(writers.waiting).toHaveLength(1);
    expect(guideButton(root)?.loading).toBe(true);
    const inner = guideButton(root)?.shadowRoot?.querySelector("button");
    expect(inner?.hasAttribute("disabled")).toBe(false);
    expect(inner?.getAttribute("aria-busy")).toBe("true");
    await arrive(root, waitForChanges, { emitBrandGuide });
    expect(blobs).toHaveLength(1);
    expect(events).toEqual([{ artefact: "guide" }]);
    expect(guideButton(root)?.loading).toBe(false);
  });

  it("says the guide could not be downloaded, and downloads nothing, when the writer throws", async () => {
    const { root, waitForChanges, events } = await mount();
    guideButton(root)?.click();
    await waitForChanges();
    await arrive(root, waitForChanges, {
      emitBrandGuide: () => {
        throw new Error("the writer failed");
      },
    });
    expect(status(root)).toBe("The brand guide could not be downloaded.");
    expect(blobs).toHaveLength(0);
    expect(events).toEqual([]);
    expect(guideButton(root)?.loading).toBe(false);
  });

  it("writes the guide of the theme it holds when the writer arrives, under that theme's name", async () => {
    const { root, waitForChanges } = await mount();
    guideButton(root)?.click();
    await waitForChanges();
    (root as HTMLIdgBrandExportElement).theme = ACME;
    await waitForChanges();
    await arrive(root, waitForChanges, { emitBrandGuide });
    expect(blobs).toHaveLength(1);
    expect(await blobs[0]?.text()).toBe(emitBrandGuide(ACME));
    expect(names).toEqual(["acme-rockets.html"]);
    expect(status(root)).toBe("The brand guide was downloaded as acme-rockets.html.");
  });

  it("downloads nothing when the theme is gone by the time the writer arrives", async () => {
    const { root, waitForChanges, events } = await mount();
    guideButton(root)?.click();
    await waitForChanges();
    (root as HTMLIdgBrandExportElement).theme = undefined;
    await waitForChanges();
    for (const resolve of writers.waiting.splice(0)) resolve({ emitBrandGuide });
    for (let tick = 0; tick < 5; tick += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await waitForChanges();
    }
    expect(blobs).toHaveLength(0);
    expect(events).toEqual([]);
  });

  it("writes the guide in the default language when the language given is not a language tag", async () => {
    const guideOptions = { lang: "not a tag!", fileLabels: { about: "Our guide." } };
    const { root, waitForChanges, events } = await mount({ guideOptions });
    guideButton(root)?.click();
    await waitForChanges();
    await arrive(root, waitForChanges, { emitBrandGuide });
    expect(await blobs[0]?.text()).toBe(
      emitBrandGuide(HARBOUR, { fileLabels: { about: "Our guide." } }),
    );
    expect(events).toEqual([{ artefact: "guide" }]);
  });
});

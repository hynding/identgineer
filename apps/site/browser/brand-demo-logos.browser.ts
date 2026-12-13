import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test as base, type Page } from "@playwright/test";
import { SVG_LOGO_LIMITS } from "@identgineer/brand/edit";
import { editor, logoGroup, openDemo, startNewKit } from "./brand-demo-page";
import { BRAND_DEMO_TAG } from "./parts";

const TAG = { tag: BRAND_DEMO_TAG };
const CORPUS = fileURLToPath(
  new URL("../../../packages/brand/src/__fixtures__/hostile-svg/", import.meta.url),
);
const CLEAN = fileURLToPath(
  new URL("../../../packages/brand/src/__fixtures__/clean-svg/", import.meta.url),
);

interface Expectation {
  readonly outcome: string;
  readonly removed?: readonly unknown[];
}
const EXPECTATIONS = JSON.parse(readFileSync(`${CORPUS}expectations.json`, "utf8")) as Record<
  string,
  Expectation
>;
const FILES = readdirSync(CORPUS)
  .filter((name) => name.endsWith(".svg"))
  .sort();
const SHARDS = 4;

/** What the editor should say of a file, from what the package's own corpus says the sanitiser does with it. */
function expected(file: string): string {
  const entry = EXPECTATIONS[file];
  if (entry === undefined) throw new Error(`${file} has no expectation`);
  return entry.outcome === "accept"
    ? `accepted, ${String(entry.removed?.length ?? 0)} removed`
    : "refused";
}

/**
 * These tests are the ones that draw a logo, and the site's policy lets an image come from the
 * site's own files only: the browser refuses each logo's `data:` address and says so, once for each
 * picture. That refusal is the expected console error, and anything else the console says, any other
 * request, any dialog and any script of the logo that ran is a failure, which the fixture of the
 * other tests would hide behind its own rule for errors.
 */
const test = base.extend<{ problems: string[] }>({
  problems: async ({ page, baseURL }, use) => {
    const origin = new URL(baseURL ?? "http://invalid").origin;
    const problems: string[] = [];
    page.on("console", (message) => {
      if (message.type() !== "error" && message.type() !== "warning") return;
      const refusal =
        /^(Loading the image 'data:image\/svg\+xml[^']*' violates|Refused to load the image 'data:image\/svg\+xml)/.test(
          message.text(),
        ) && message.text().includes("img-src");
      if (!refusal) problems.push(`console ${message.type()}: ${message.text().slice(0, 200)}`);
    });
    page.on("pageerror", (error) => problems.push(`page error: ${error.message}`));
    page.on("dialog", (dialog) => {
      problems.push(`dialog: ${dialog.message()}`);
      void dialog.dismiss();
    });
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.protocol !== "data:" && url.origin !== origin) {
        problems.push(`request to another origin: ${request.url()}`);
      }
    });
    await use(problems);
  },
});

async function uploadLogo(page: Page, path: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await editor(page).getByRole("button", { name: "Logo optional" }).click();
  await (await chooser).setFiles(path);
}

/** What the editor says of the upload that was just made: accepted with a count of removals, or refused. */
async function outcomeOf(page: Page): Promise<string> {
  const group = logoGroup(page, "Logo");
  const settled = async (): Promise<string> => {
    if (await group.getByRole("button", { name: "Remove the logo" }).count()) {
      const text = await group.innerText();
      const counted = /cleaned: (\d+) parts? w?e?r?e? ?removed/.exec(text);
      return `accepted, ${counted?.[1] ?? "0"} removed`;
    }
    return (await group.getByRole("alert").filter({ hasText: /\S/ }).count()) > 0
      ? "refused"
      : "pending";
  };
  await expect.poll(settled, { timeout: 15_000 }).not.toBe("pending");
  return settled();
}

/**
 * Lists, from before any script of the page runs, every address given to an image of the page, in
 * any shadow tree: the component drops a picture the browser refuses, so the page's markup is not
 * where to look for what it was given. Read with `givenToImages`.
 */
async function watchImages(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const given: string[] = [];
    Object.assign(window, { given });
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src");
    const setter =
      descriptor &&
      (Reflect.get(descriptor, "set") as
        ((this: HTMLImageElement, value: string) => void) | undefined);
    if (descriptor === undefined || setter === undefined) throw new Error("no src to watch");
    Object.defineProperty(HTMLImageElement.prototype, "src", {
      ...descriptor,
      set(value: unknown) {
        given.push(String(value));
        setter.call(this as HTMLImageElement, String(value));
      },
    });
    const original = Reflect.get<Element, "setAttribute">(Element.prototype, "setAttribute");
    Element.prototype.setAttribute = function (name: string, value: string) {
      if (this instanceof HTMLImageElement && name.toLowerCase() === "src") given.push(value);
      original.call(this, name, value);
    };
  });
}

/** What `watchImages` listed, decoded, and forgotten by the next call. */
function givenToImages(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const given = (window as unknown as { given: string[] }).given;
    return given.splice(0).map((source) => decodeURIComponent(source));
  });
}

/**
 * What in an image's drawing could run, load or reach beyond it, read as the browser reads it: an
 * element that can run or load, an attribute that is a handler, a style or an address that is not a
 * reference inside the file. Text that only looks like markup, held in a `title`, is not any of
 * these. An empty list is what an inert drawing gives. The page of the demo does not let a script
 * parse markup (its Trusted Types policy), so a page of the test's own, with no address, reads it.
 */
function inertnessOf(reader: Page, source: string): Promise<string[]> {
  return reader.evaluate((text) => {
    const body = text.slice(text.indexOf(",") + 1);
    const parsed = new DOMParser().parseFromString(body, "image/svg+xml");
    const found: string[] = [];
    if (parsed.querySelector("parsererror") !== null) found.push("not well-formed");
    const DANGEROUS =
      /^(script|foreignobject|iframe|image|style|a|animate|set|animatetransform|animatemotion|handler|listener|object|embed|link|meta|video|audio|canvas|feimage)$/;
    for (const element of parsed.querySelectorAll("*")) {
      if (DANGEROUS.test(element.localName.toLowerCase()))
        found.push(`element ${element.localName}`);
      for (const attribute of element.attributes) {
        const name = attribute.name.toLowerCase();
        if (name.startsWith("on")) found.push(`handler ${attribute.name}`);
        if (name === "style") found.push("style attribute");
        if (name.endsWith("href") && !attribute.value.startsWith("#"))
          found.push(`address ${attribute.value}`);
        if (/javascript:|data:|url\(\s*["']?(?!#)/i.test(attribute.value))
          found.push(`value ${attribute.value}`);
      }
    }
    return found;
  }, source);
}

// The package's own hostile corpus, each file uploaded to the editor of the page: the sanitiser the
// page uses is the package's, and what it says of each file is what the corpus says it must. Nothing
// a file holds runs, loads or is shown as markup.
for (let shard = 0; shard < SHARDS; shard += 1) {
  const files = FILES.filter((_, index) => index % SHARDS === shard);
  test(
    `cleans or refuses the files of the hostile corpus, part ${String(shard + 1)} of ${String(SHARDS)}, as the package says and with nothing of them run, loaded or drawn as markup`,
    TAG,
    async ({ page, browser, problems }) => {
      test.setTimeout(240_000);
      // A context of its own: a second page of the demo's would put the demo's page in the background, where it draws no frames.
      const readerContext = await browser.newContext();
      const reader = await readerContext.newPage();
      await watchImages(page);
      await openDemo(page);
      await page.evaluate(() => {
        Object.assign(window, { pwned: 0 });
      });
      const seen: Record<string, string> = {};
      for (const file of files) {
        await startNewKit(page);
        await uploadLogo(page, `${CORPUS}${file}`);
        const outcome = await outcomeOf(page);
        seen[file] = outcome;
        const given = await givenToImages(page);
        // A file that was cleaned is drawn, so there is something here to look at.
        if (outcome.startsWith("accepted")) expect(given.length, file).toBeGreaterThan(0);
        for (const source of given) {
          expect(source, file).toMatch(/^data:image\/svg\+xml/);
          expect(await inertnessOf(reader, source), file).toEqual([]);
        }
      }
      expect(seen).toEqual(Object.fromEntries(files.map((file) => [file, expected(file)])));
      expect(await page.evaluate(() => (window as unknown as { pwned: number }).pwned)).toBe(0);
      await readerContext.close();
      expect(problems).toEqual([]);
    },
  );
}

test(
  "refuses a file over the byte limit of the sanitiser, and says so, with nothing drawn",
  TAG,
  async ({ page, problems }) => {
    await watchImages(page);
    await openDemo(page);
    const big = Buffer.alloc(SVG_LOGO_LIMITS.inputBytes + 1, 32);
    big.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>', 0);
    const chooser = page.waitForEvent("filechooser");
    await editor(page).getByRole("button", { name: "Logo optional" }).click();
    await (await chooser).setFiles({ name: "big.svg", mimeType: "image/svg+xml", buffer: big });
    expect(await outcomeOf(page)).toBe("refused");
    expect(await givenToImages(page)).toEqual([]);
    expect(problems).toEqual([]);
  },
);

test(
  "keeps a clean logo as it is, says nothing was removed, and draws it through an image alone; the policy refuses the picture, and the kit's name stands in",
  TAG,
  async ({ page, problems }) => {
    await watchImages(page);
    await openDemo(page);
    const files = readdirSync(CLEAN)
      .filter((name) => name.endsWith(".svg"))
      .sort();
    const first = files[0];
    if (first === undefined) throw new Error("no clean logos");
    await uploadLogo(page, `${CLEAN}${first}`);
    expect(await outcomeOf(page)).toBe("accepted, 0 removed");
    const images = await givenToImages(page);
    expect(images.length).toBeGreaterThan(0);
    for (const source of images) expect(source).toMatch(/^data:image\/svg\+xml/);
    expect(problems).toEqual([]);
  },
);

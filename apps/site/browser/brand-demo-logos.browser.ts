import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { SVG_LOGO_LIMITS } from "@identgineer/brand/edit";
import { drawsVisitorsLogo } from "../scripts/security-headers.ts";
import {
  DEMO_PATH,
  drawnLogos,
  editor,
  logoGroup,
  openDemo,
  saveKit,
  startNewKit,
  uploadLogo,
} from "./brand-demo-page";
import { expect, test } from "./fixtures";
import { BRAND_DEMO_TAG } from "./parts";
import { watchPage } from "./watch-page";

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

/**
 * Watches the page for anything a hostile drawing could do, from before any script of the page runs:
 * a script that runs (a dialog, or a call to one of the window's functions a script would reach
 * for, each replaced by a tripwire), a policy violation the document reports, a request to anything
 * but the site's own files (every request is routed, and one elsewhere is refused and listed), a
 * navigation away from `path`, a new window, and any console message at all; the site's fixture
 * adds a page error. Returns the list, which the test reads at the end; `tripped` reads the page's
 * own.
 */
async function guard(
  page: Page,
  baseURL: string | undefined,
  path: string = DEMO_PATH,
): Promise<string[]> {
  const origin = new URL(baseURL ?? "http://invalid").origin;
  const problems: string[] = [];
  await page.addInitScript(() => {
    const tripped: string[] = [];
    Object.assign(window, { tripped });
    for (const name of ["alert", "confirm", "prompt", "print", "open", "fetch"] as const) {
      Object.defineProperty(window, name, {
        value: () => {
          tripped.push(name);
          return null;
        },
      });
    }
    document.addEventListener(
      "securitypolicyviolation",
      (event) => {
        tripped.push(`policy: ${event.effectiveDirective} ${event.blockedURI}`);
      },
      true,
    );
  });
  await page.context().route("**/*", (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    problems.push(`request: ${route.request().url().slice(0, 200)}`);
    return route.abort();
  });
  page.on("console", (message) => {
    problems.push(`console ${message.type()}: ${message.text().slice(0, 200)}`);
  });
  page.on("dialog", (dialog) => {
    problems.push(`dialog: ${dialog.message()}`);
    void dialog.dismiss();
  });
  page.on("popup", (popup) => problems.push(`popup: ${popup.url()}`));
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame() && new URL(frame.url()).pathname !== path) {
      problems.push(`navigation: ${frame.url()}`);
    }
  });
  return problems;
}

/** What the tripwires `guard` set in the page have caught. */
function tripped(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { tripped: string[] }).tripped);
}

// The package's own hostile corpus, each file uploaded to the editor of the page: the sanitiser the
// page uses is the package's, and what it says of each file is what the corpus says it must. A file
// it cleans is drawn, under the page's policy, and nothing a file holds runs, loads or is shown as
// markup.
for (let shard = 0; shard < SHARDS; shard += 1) {
  const files = FILES.filter((_, index) => index % SHARDS === shard);
  test(
    `cleans or refuses the files of the hostile corpus, part ${String(shard + 1)} of ${String(SHARDS)}, as the package says, and draws each it cleans with nothing of it run, loaded or drawn as markup`,
    TAG,
    async ({ page, browser, baseURL }) => {
      test.setTimeout(240_000);
      // A context of its own: a second page of the demo's would put the demo's page in the background, where it draws no frames.
      const readerContext = await browser.newContext();
      const reader = await readerContext.newPage();
      const readerProblems = await watchPage(reader, baseURL ?? "http://invalid");
      const problems = await guard(page, baseURL);
      await watchImages(page);
      await openDemo(page);
      const preview = editor(page).locator(".thumbnail");
      const seen: Record<string, string> = {};
      for (const file of files) {
        await startNewKit(page);
        await uploadLogo(page, `${CORPUS}${file}`);
        const outcome = await outcomeOf(page);
        seen[file] = outcome;
        const given = await givenToImages(page);
        // A file that was cleaned is drawn, so there is something here to look at.
        if (outcome.startsWith("accepted")) {
          expect(given.length, file).toBeGreaterThan(0);
          await expect
            .poll(() => drawnLogos(preview), { message: file })
            .toEqual({ count: 1, drawn: true });
        }
        for (const source of given) {
          expect(source, file).toMatch(/^data:image\/svg\+xml/);
          expect(await inertnessOf(reader, source), file).toEqual([]);
        }
      }
      expect(seen).toEqual(Object.fromEntries(files.map((file) => [file, expected(file)])));
      await readerContext.close();
      expect(readerProblems).toEqual([]);
      expect(await tripped(page)).toEqual([]);
      expect(problems).toEqual([]);
    },
  );
}

/**
 * Hand-written drawings that try every way an SVG has to run a script or reach beyond itself, each
 * with a size so that it is drawn. Address `attacker.invalid` is never answered: `guard` refuses
 * every request that is not for the site's own files and lists it.
 */
const SVG_OPEN =
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="20" height="20" viewBox="0 0 20 20">';
const SQUARE = '<rect width="20" height="20" fill="#0f766e"/>';
const NESTED = `data:image/svg+xml,${encodeURIComponent(`${SVG_OPEN}<image href="https://attacker.invalid/nested.png" width="20" height="20"/></svg>`)}`;
const BYPASSES: Readonly<Record<string, string>> = {
  "script element": `${SQUARE}<script>alert(1);fetch("https://attacker.invalid/s")</script>`,
  "script from an address": `${SQUARE}<script href="https://attacker.invalid/s.js"/>`,
  "load handler": `${SQUARE}<rect width="1" height="1" onload="alert(1)"/><set attributeName="x" to="1" onbegin="alert(1)"/>`,
  "javascript link": `<a href="javascript:alert(1)">${SQUARE}</a>`,
  "image href": `${SQUARE}<image href="https://attacker.invalid/i.png" width="20" height="20"/><image xlink:href="https://attacker.invalid/x.png" width="20" height="20"/>`,
  "use href": `${SQUARE}<use href="https://attacker.invalid/u.svg#a"/>`,
  "filter image": `<filter id="f"><feImage href="https://attacker.invalid/f.png"/></filter><rect width="20" height="20" filter="url(#f)"/>`,
  "CSS import": `<style>@import url(https://attacker.invalid/i.css);</style>${SQUARE}`,
  "CSS url": `<style>rect{fill:url(https://attacker.invalid/p.svg#g);background:url(https://attacker.invalid/b.png)}</style>${SQUARE}`,
  font: `<style>@font-face{font-family:f;src:url(https://attacker.invalid/f.woff)}text{font-family:f}</style>${SQUARE}<text y="15">x</text>`,
  "data address that refers out": `${SQUARE}<image href="${NESTED}" width="20" height="20"/>`,
  "foreign object": `${SQUARE}<foreignObject width="20" height="20"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://attacker.invalid/f"></iframe><img xmlns="http://www.w3.org/1999/xhtml" src="https://attacker.invalid/o.png"/></foreignObject>`,
};

/**
 * Draws each drawing through an `<img>` of the demo's page, under the page's policy and without the
 * sanitiser, and says which were drawn. This is what the policy's `img-src data:` lets through: a
 * picture, which the browser draws as an image, with no script and no request of its own.
 */
function drawRaw(page: Page, sources: readonly string[]): Promise<boolean[]> {
  return page.evaluate(async (urls) => {
    const images = urls.map((url) => {
      // Shown small: a drawing may name any size, which would only make the page long.
      const image = new Image(20, 20);
      image.src = url;
      document.body.append(image);
      return image;
    });
    await Promise.all(images.map((image) => image.decode().catch(() => undefined)));
    // A few frames more for anything a drawing might start once it is shown.
    for (let frame = 0; frame < 10; frame += 1) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    const drawn = images.map((image) => image.complete && image.naturalWidth > 0);
    for (const image of images) image.remove();
    return drawn;
  }, sources);
}

test(
  "draws a drawing that tries every way out through an image of the page, as the sanitiser would never let it, and nothing of it runs or loads",
  TAG,
  async ({ page, baseURL }) => {
    const problems = await guard(page, baseURL);
    await openDemo(page);
    const names = Object.keys(BYPASSES);
    const sources = names.map(
      (name) =>
        `data:image/svg+xml,${encodeURIComponent(`${SVG_OPEN}${BYPASSES[name] ?? ""}</svg>`)}`,
    );
    const drawn = await drawRaw(page, sources);
    expect(Object.fromEntries(names.map((name, index) => [name, drawn[index]]))).toEqual(
      Object.fromEntries(names.map((name) => [name, true])),
    );
    await page.waitForTimeout(500);
    expect(await tripped(page)).toEqual([]);
    expect(problems).toEqual([]);
  },
);

/**
 * The corpus's files that try a way out of the picture: a script, a handler, an address that is not
 * a reference inside the file, a style, a font, a foreign object, an animation. The rest try to make
 * a drawing cost too much, which the sanitiser refuses or rewrites and which is no way out; drawn as
 * they are, some hold the browser's drawing for a long time.
 */
const WAY_OUT =
  /script|\son[a-z]+\s*=|href|url\(\s*['"]?(?!#)|@import|@font-face|foreignobject|<iframe|<image|<use|javascript:|<feimage|<animate|<set/i;
/** What the sanitiser refuses for what drawing it would cost. */
const COSTLY =
  /^reject:(overdraw-too-large|drawing-too-costly|expansion-too-large|too-deep|reference-too-deep|reference-cycle)$/;

test(
  "draws the hostile corpus's files that try a way out as they are, without the sanitiser, through images of the page, and nothing of them runs or loads",
  TAG,
  async ({ page, baseURL }) => {
    const problems = await guard(page, baseURL);
    await openDemo(page);
    const files = FILES.filter(
      (file) =>
        !COSTLY.test(EXPECTATIONS[file]?.outcome ?? "") &&
        WAY_OUT.test(readFileSync(`${CORPUS}${file}`, "latin1")),
    );
    expect(files.length).toBeGreaterThan(100);
    let drawn = 0;
    for (let start = 0; start < files.length; start += 25) {
      const sources = files
        .slice(start, start + 25)
        .map(
          (file) =>
            `data:image/svg+xml;base64,${readFileSync(`${CORPUS}${file}`).toString("base64")}`,
        );
      drawn += (await drawRaw(page, sources)).filter(Boolean).length;
    }
    // Most of them are pictures the browser draws: what they hold is shown, and goes no further.
    expect(drawn).toBeGreaterThan(files.length / 2);
    await page.waitForTimeout(500);
    expect(await tripped(page)).toEqual([]);
    expect(problems).toEqual([]);
  },
);

test(
  "refuses a file over the byte limit of the sanitiser, and says so, with nothing drawn",
  TAG,
  async ({ page }) => {
    await watchImages(page);
    await openDemo(page);
    const big = Buffer.alloc(SVG_LOGO_LIMITS.inputBytes + 1, 32);
    big.write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>', 0);
    const chooser = page.waitForEvent("filechooser");
    await editor(page).getByRole("button", { name: "Logo optional" }).click();
    await (await chooser).setFiles({ name: "big.svg", mimeType: "image/svg+xml", buffer: big });
    expect(await outcomeOf(page)).toBe("refused");
    expect(await givenToImages(page)).toEqual([]);
  },
);

test(
  "keeps a clean logo as it is, says nothing was removed, and draws it through an image alone",
  TAG,
  async ({ page }) => {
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
    await expect
      .poll(() => drawnLogos(editor(page).locator(".thumbnail")))
      .toEqual({ count: 1, drawn: true });
  },
);

test(
  "draws a clean logo once it is uploaded and saved, in the editor's preview, the live guidelines and the saved kit, with no console message at all",
  TAG,
  async ({ page }) => {
    const messages: string[] = [];
    page.on("console", (message) => {
      messages.push(`${message.type()}: ${message.text().slice(0, 200)}`);
    });
    await openDemo(page);
    await page.getByRole("button", { name: "Show the live guidelines", exact: true }).click();
    const first = readdirSync(CLEAN)
      .filter((name) => name.endsWith(".svg"))
      .sort()[0];
    if (first === undefined) throw new Error("no clean logos");
    await uploadLogo(page, `${CLEAN}${first}`);
    expect(await outcomeOf(page)).toBe("accepted, 0 removed");
    await saveKit(page);
    for (const [where, holder, count] of [
      ["the editor's preview", editor(page).locator(".thumbnail"), 1],
      ["the live guidelines", editor(page).locator("idg-brand-guidelines"), 2],
      ["the saved kit", page.locator(".brand-logos"), 1],
    ] as const) {
      await expect
        .poll(() => drawnLogos(holder), { message: where })
        .toEqual({ count, drawn: true });
    }
    expect(messages).toEqual([]);
  },
);

const WWW = fileURLToPath(new URL("../www", import.meta.url));

/** Every built page, by its path in `www`. */
function htmlFilesIn(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return htmlFilesIn(path);
    return entry.name.endsWith(".html") ? [relative(WWW, path)] : [];
  });
}

/**
 * The pages besides the demo whose markup holds the brand editor, by their address: the build gives
 * each the logo policy, as it does the demo, which draws its editor on request.
 */
const EDITOR_PAGES = htmlFilesIn(WWW)
  .filter((file) => drawsVisitorsLogo(readFileSync(join(WWW, file), "utf8")))
  .map((file) => `/${file.replace(/index\.html$/, "")}`);

/** Files the editor's logo field cleans and keeps: one plain, and hostile ones the sanitiser cleans. */
const EDITOR_UPLOADS = [
  [`${CLEAN}figma-alpha-mask.svg`, "accepted, 0 removed"],
  [`${CORPUS}script-plain.svg`, expected("script-plain.svg")],
  [`${CORPUS}image-external.svg`, expected("image-external.svg")],
  [`${CORPUS}use-external-file.svg`, expected("use-external-file.svg")],
] as const;

test(
  "finds the brand editor's own component page among the pages that hold the editor",
  TAG,
  () => {
    expect(EDITOR_PAGES).toContain("/components/idg-brand-editor/");
  },
);

for (const path of EDITOR_PAGES) {
  test(
    `${path} draws a logo its editor's file field takes, a clean one and hostile ones cleaned, with nothing of them run or loaded and no console message`,
    TAG,
    async ({ page, browser, baseURL }) => {
      const readerContext = await browser.newContext();
      const reader = await readerContext.newPage();
      const readerProblems = await watchPage(reader, baseURL ?? "http://invalid");
      const problems = await guard(page, baseURL, path);
      await watchImages(page);
      for (const [file, outcome] of EDITOR_UPLOADS) {
        expect(outcome, file).toMatch(/^accepted/);
        await page.goto(path);
        const pageEditor = page.locator("idg-brand-editor").first();
        // The client build takes the server's editor over; a file chosen before then is not read.
        await pageEditor.evaluate(async (element) => {
          await customElements.whenDefined(element.localName);
          await (
            element as Element & { componentOnReady?: () => Promise<unknown> }
          ).componentOnReady?.();
        });
        await pageEditor.locator('input[type="file"]').first().setInputFiles(file);
        await expect
          .poll(() => drawnLogos(pageEditor.locator(".thumbnail")), { message: file })
          .toEqual({ count: 1, drawn: true });
        const given = await givenToImages(page);
        expect(given.length, file).toBeGreaterThan(0);
        for (const source of given) {
          expect(source, file).toMatch(/^data:image\/svg\+xml/);
          expect(await inertnessOf(reader, source), file).toEqual([]);
        }
        expect(await tripped(page), file).toEqual([]);
      }
      await readerContext.close();
      expect(readerProblems).toEqual([]);
      expect(problems).toEqual([]);
    },
  );
}

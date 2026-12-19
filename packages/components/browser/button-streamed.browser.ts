import { createServer, type Server } from "node:http";
import type { Page } from "@playwright/test";
import { BROWSER_PORT } from "./port";
import { expect, test } from "./fixtures";

// A button a server draws carries its shadow root as a declarative template, and its label is light
// DOM after it. On a slow connection or a busy machine the browser can paint while the parser sits
// between the two: a button drawn there, with its padding and no label, is narrower than it will
// be, and widens, moving what is beside it, when the label is parsed (issue 149). Until its label
// is parsed it is not painted at all, so its first painted box is its last.

/** An origin of this worker's own, after the suite's port, for the document sent in two parts. */
const PORT = BROWSER_PORT + 15 + Number(process.env.TEST_PARALLEL_INDEX ?? 0);
const ORIGIN = `http://127.0.0.1:${String(PORT)}`;
const SPLIT = "<!-- split -->";

/** The markup a server writes for a button: its shadow root drawn as the client draws it. */
async function serverMarkup(page: Page): Promise<string> {
  await page.goto("/fixtures/button.html");
  return page.evaluate(async () => {
    const button = document.createElement("idg-button");
    button.setAttribute("variant", "secondary");
    button.textContent = "Start again";
    document.body.append(button);
    await customElements.whenDefined("idg-button");
    await (button as HTMLElement & { componentOnReady(): Promise<unknown> }).componentOnReady();
    const root = button.shadowRoot;
    if (!root) throw new Error("no shadow root");
    const css = root.adoptedStyleSheets
      .flatMap((sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText))
      .join("\n");
    return `<idg-button variant="secondary" s-id="1"><template shadowrootmode="open"><style>${css}</style>${root.innerHTML}</template>`;
  });
}

interface Held {
  readonly release: () => void;
  readonly server: Server;
}

/** Serves `html` in two parts, split at SPLIT, the second held until `release`. */
async function serveInTwo(html: string): Promise<Held> {
  const [first, rest] = html.split(SPLIT);
  const opened: { release?: () => void } = {};
  const released = new Promise<undefined>((resolve) => {
    opened.release = () => {
      resolve(undefined);
    };
  });
  const release = () => opened.release?.();
  const server = createServer((request, response) => {
    // Nothing else is asked of it but an icon, which it has none of.
    if (request.url !== "/") {
      response.writeHead(204).end();
      return;
    }
    response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    response.write(first);
    void released.then(() => response.end(rest));
  });
  await new Promise<void>((resolve) => server.listen(PORT, "127.0.0.1", resolve));
  return { release, server };
}

test("a button the server draws is not painted until its label is parsed, so it never widens", async ({
  page,
  baseURL,
}) => {
  const markup = await serverMarkup(page);
  const html =
    `<!doctype html><html lang="en"><head><meta charset="utf-8">` +
    `<link rel="stylesheet" href="${baseURL ?? ""}/tokens/index.css"></head><body><main>` +
    `<p>Before the button.</p>${markup}${SPLIT}Start again</idg-button>` +
    `<p>After the button.</p></main></body></html>`;
  const held = await serveInTwo(html);
  try {
    await page.goto(`${ORIGIN}/`, { waitUntil: "commit" });
    // Frames may not come while the document is incomplete, so the page is polled by time.
    await page.waitForFunction(
      () => document.querySelector("idg-button")?.shadowRoot?.querySelector("button") != null,
      undefined,
      { polling: 100 },
    );
    const whileHeld = await page.evaluate(() => {
      const host = document.querySelector("idg-button") as HTMLElement;
      const box = host.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return { empty: host.textContent === "", painted: hit === host };
    });
    expect(whileHeld).toEqual({ empty: true, painted: false });
    held.release();
    await page.waitForFunction(() => document.readyState !== "loading", undefined, {
      polling: 100,
    });
    const after = await page.evaluate(() => {
      const host = document.querySelector("idg-button") as HTMLElement;
      const box = host.getBoundingClientRect();
      const hit = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return { painted: hit === host, label: host.textContent };
    });
    expect(after).toEqual({ painted: true, label: "Start again" });
  } finally {
    held.release();
    await new Promise((resolve) => held.server.close(resolve));
  }
});

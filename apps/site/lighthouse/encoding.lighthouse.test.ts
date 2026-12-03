import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromiumPath } from "./chromium-path.ts";
import { measureOnce } from "./measure.ts";

const FILES: Readonly<Record<string, readonly [string, string]>> = {
  "/": [
    "text/html",
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="description" content="A page."><title>A page</title><link rel="stylesheet" href="/a.css"><script src="/a.js" defer></script></head><body><main><h1>A page</h1></main></body></html>',
  ],
  "/a.css": ["text/css", "h1{color:#111}"],
  "/a.js": ["text/javascript", "document.title = 'A page';"],
  "/robots.txt": ["text/plain", "User-agent: *\nAllow: /\n"],
};

/**
 * Shared hosting reliably compresses with gzip and not always with Brotli, so the budgets are set
 * on what gzip sends: the run asks for gzip alone, whatever the browser would ask for.
 */
describe("what the measuring browser asks the server to compress with", () => {
  let server: Server;
  const asked: string[] = [];

  beforeAll(async () => {
    server = createServer((request, response) => {
      const path = (request.url ?? "/").split("?")[0] ?? "/";
      asked.push(`${path} ${String(request.headers["accept-encoding"])}`);
      const [type, body] = FILES[path] ?? ["text/plain", "missing"];
      response.writeHead(path in FILES ? 200 : 404, { "Content-Type": type }).end(body);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });

  afterAll(() => {
    server.close();
  });

  it("is gzip, and only gzip, for the page and everything it loads, which is what the bytes are counted from", async () => {
    const origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    const { summary } = await measureOnce(`${origin}/`, chromiumPath());
    const loaded = summary.requestUrls.map((url) => new URL(url).pathname);
    expect(loaded).toEqual(["/", "/a.css", "/a.js", "/favicon.ico"]);
    // The first request of each address is the page's; Lighthouse fetches a stylesheet again
    // afterwards to read it, which is not counted.
    const firstOfEach = loaded.map((path) => asked.find((line) => line.startsWith(`${path} `)));
    expect(firstOfEach).toEqual(["/ gzip", "/a.css gzip", "/a.js gzip", "/favicon.ico gzip"]);
  }, 120_000);
});

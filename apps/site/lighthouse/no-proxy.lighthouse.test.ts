import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startStaticServer } from "../scripts/static-server.ts";
import { chromiumPath } from "./chromium-path.ts";
import { measureOnce } from "./measure.ts";

/**
 * A machine that sends its traffic through a proxy (a runner's, a developer's) must not let
 * Chromium's own connections or a page's reach it: the name rules refuse every name but the local
 * one only for a connection Chromium makes itself, and a proxy resolves names on its side.
 */
describe("a page that asks another host while a proxy is set in the environment", () => {
  let root: string;
  let site: Server;
  let proxy: Server;
  const reached: string[] = [];
  const saved = { http: process.env.http_proxy, upper: process.env.HTTP_PROXY };

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "idg-noproxy-"));
    writeFileSync(join(root, "_headers.json"), JSON.stringify({ headers: {}, files: {} }));
    writeFileSync(join(root, "404.html"), "<!doctype html><title>missing</title>");
    writeFileSync(join(root, "robots.txt"), "User-agent: *\nAllow: /\n");
    writeFileSync(
      join(root, "index.html"),
      '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A page</title></head><body><p>A page</p><img src="http://elsewhere.example/a.png" alt="x"></body></html>',
    );
    site = await startStaticServer(root, 0);
    proxy = createServer((request, response) => {
      reached.push(`${String(request.method)} ${String(request.url)}`);
      response.writeHead(204).end();
    });
    proxy.on("connect", (request, socket) => {
      reached.push(`CONNECT ${String(request.url)}`);
      socket.destroy();
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const address = `http://127.0.0.1:${String((proxy.address() as AddressInfo).port)}`;
    process.env.http_proxy = address;
    process.env.HTTP_PROXY = address;
  });

  afterAll(() => {
    if (saved.http === undefined) delete process.env.http_proxy;
    else process.env.http_proxy = saved.http;
    if (saved.upper === undefined) delete process.env.HTTP_PROXY;
    else process.env.HTTP_PROXY = saved.upper;
    site.close();
    proxy.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("reaches neither the proxy nor the host, and the request is recorded for the budget check to refuse", async () => {
    const url = `http://127.0.0.1:${String((site.address() as AddressInfo).port)}/`;
    const { summary } = await measureOnce(url, chromiumPath());
    expect(summary.requestUrls).toContain("http://elsewhere.example/a.png");
    expect(reached).toEqual([]);
  }, 120_000);
});

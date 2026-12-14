import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import type { AddressInfo, Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HEADERS_FILE } from "./security-headers";
import { startStaticServer } from "./static-server";

interface Answer {
  readonly status: number;
  readonly location: string | undefined;
  readonly policy: string | undefined;
  readonly type: string | undefined;
  readonly cache: string | undefined;
  readonly robots: string | undefined;
}

/** Asks for a path exactly as written: fetch would tidy it first. */
function ask(port: number, path: string): Promise<Answer> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path }, (response) => {
      response.resume();
      resolve({
        status: response.statusCode ?? 0,
        location: response.headers.location,
        policy: response.headers["content-security-policy"] as string | undefined,
        type: response.headers["content-type"],
        cache: response.headers["cache-control"],
        robots: response.headers["x-robots-tag"] as string | undefined,
      });
    })
      .on("error", reject)
      .end();
  });
}

interface Encoded {
  readonly encoding: string | undefined;
  readonly vary: string | undefined;
  readonly length: string | undefined;
  readonly body: Buffer;
}

/** Asks for a path with the given Accept-Encoding, and keeps the body as it came over the wire. */
function askEncoded(port: number, path: string, acceptEncoding?: string): Promise<Encoded> {
  return new Promise((resolve, reject) => {
    request(
      {
        host: "127.0.0.1",
        port,
        path,
        headers: acceptEncoding === undefined ? {} : { "Accept-Encoding": acceptEncoding },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () => {
          resolve({
            encoding: response.headers["content-encoding"],
            vary: response.headers.vary,
            length: response.headers["content-length"],
            body: Buffer.concat(chunks),
          });
        });
      },
    )
      .on("error", reject)
      .end();
  });
}

describe("the static server", () => {
  let root: string;
  let server: Server;
  let port: number;

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "site-www-"));
    writeFileSync(
      join(root, HEADERS_FILE),
      JSON.stringify({
        headers: { "Content-Security-Policy": "x", "Cache-Control": "no-cache" },
        assets: { "Content-Security-Policy": "asset", "Cache-Control": "no-cache" },
        files: {
          "private/index.html": { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex" },
          "framed/index.html": { "Content-Security-Policy": "framed" },
        },
      }),
    );
    writeFileSync(join(root, "index.html"), "home");
    writeFileSync(join(root, "404.html"), "missing");
    writeFileSync(join(root, "sitemap.xml"), "<urlset/>");
    writeFileSync(join(root, "robots.txt"), "User-agent: *");
    writeFileSync(join(root, "page.css"), "a{color:red}".repeat(200));
    writeFileSync(join(root, "mark.png"), Buffer.alloc(300, 7));
    writeFileSync(join(root, ".htaccess"), "Header always set X y");
    writeFileSync(join(root, "page.css.map"), "{}");
    writeFileSync(join(root, "page.css.MAP"), "{}");
    for (const leftover of [
      "index.html~",
      "index.html.bak",
      "page.css.orig",
      "page.css.swp",
      "index.html.BAK",
      "page.css.Orig",
      "page.css.SWP",
    ]) {
      writeFileSync(join(root, leftover), "an editor's or a deployment's copy");
    }
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "config"), "[core]");
    mkdirSync(join(root, ".well-known"));
    writeFileSync(join(root, ".well-known", "security.txt"), "Contact: mailto:a@b.example");
    mkdirSync(join(root, "x"));
    writeFileSync(join(root, "x", "index.html"), "x");
    mkdirSync(join(root, "x", ".well-known"));
    writeFileSync(join(root, "x", ".well-known", "security.txt"), "Contact: mailto:a@b.example");
    mkdirSync(join(root, "private"));
    writeFileSync(join(root, "private", "index.html"), "mine");
    mkdirSync(join(root, "framed"));
    writeFileSync(join(root, "framed", "index.html"), "framed");
    server = await startStaticServer(root, 0);
    port = (server.address() as AddressInfo).port;
  });

  afterAll(() => {
    server.close();
    rmSync(root, { recursive: true, force: true });
  });

  it("serves a folder by its index, with the headers the build wrote", async () => {
    expect(await ask(port, "/x/")).toEqual({
      status: 200,
      location: undefined,
      policy: "x",
      type: "text/html; charset=utf-8",
      cache: "no-cache",
      robots: undefined,
    });
  });

  it("serves any other file with the headers the build wrote for every response that is not a page", async () => {
    expect(await ask(port, "/page.css")).toEqual({
      status: 200,
      location: undefined,
      policy: "asset",
      type: "text/css; charset=utf-8",
      cache: "no-cache",
      robots: undefined,
    });
  });

  it.each([
    "/.htaccess",
    "/%2ehtaccess",
    "/.git/config",
    "/x/../.git/config",
    "/page.css.map",
    "/_headers.json",
    "/x/.well-known/security.txt",
    "/index.html~",
    "/index.html.bak",
    "/page.css.orig",
    "/page.css.swp",
    "/index.html.BAK",
    "/page.css.Orig",
    "/page.css.SWP",
    "/page.css.MAP",
  ])(
    "refuses %s, a file of the deployment's and not of the site, with the 404 page",
    async (path) => {
      expect(await ask(port, path)).toEqual({
        status: 404,
        location: undefined,
        policy: "x",
        type: "text/html; charset=utf-8",
        cache: "no-cache",
        robots: undefined,
      });
    },
  );

  it("serves the one folder whose name starts with a dot that the site has, .well-known", async () => {
    expect(await ask(port, "/.well-known/security.txt")).toMatchObject({
      status: 200,
      policy: "asset",
      type: "text/plain; charset=utf-8",
    });
  });

  it("adds the headers the build wrote for a file to the response that serves it, however it is asked for", async () => {
    for (const path of ["/private/", "/private/index.html"]) {
      expect(await ask(port, path)).toEqual({
        status: 200,
        location: undefined,
        policy: "x",
        type: "text/html; charset=utf-8",
        cache: "private, no-store",
        robots: "noindex",
      });
    }
  });

  it("sends a file's own header in place of the one every response carries, never both", async () => {
    const answer = await new Promise<string[]>((resolve, reject) => {
      request({ host: "127.0.0.1", port, path: "/framed/" }, (response) => {
        response.resume();
        resolve(
          response.rawHeaders.filter(
            (_, index, all) => index % 2 === 1 && all[index - 1] === "Content-Security-Policy",
          ),
        );
      })
        .on("error", reject)
        .end();
    });
    expect(answer).toEqual(["framed"]);
  });

  it.each([
    ["/sitemap.xml", "application/xml; charset=utf-8"],
    ["/robots.txt", "text/plain; charset=utf-8"],
  ])("serves %s as %s", async (path, type) => {
    expect(await ask(port, path)).toMatchObject({ status: 200, type });
  });

  it("redirects a folder asked for without its slash to the folder, with the headers of a response that is not a page", async () => {
    expect(await ask(port, "/x")).toEqual({
      status: 308,
      location: "/x/",
      policy: "asset",
      type: undefined,
      cache: "no-cache",
      robots: undefined,
    });
  });

  it.each(["//x", "/.//x", "///x", "/./x"])(
    "redirects %s to a path on this site, never to another host",
    async (path) => {
      expect(await ask(port, path)).toMatchObject({ status: 308, location: "/x/" });
    },
  );

  it("answers anything else with the 404 page and its status", async () => {
    expect(await ask(port, "/nothing")).toMatchObject({ status: 404, policy: "x" });
  });

  describe("compression, as every host the site is deployed to does it", () => {
    const css = "a{color:red}".repeat(200);

    it("sends a text file in Brotli when the visitor accepts it, naming the header the answer varies by", async () => {
      const answer = await askEncoded(port, "/page.css", "gzip, deflate, br");
      expect(answer.encoding).toBe("br");
      expect(answer.vary).toBe("Accept-Encoding");
      expect(brotliDecompressSync(answer.body).toString()).toBe(css);
      expect(answer.length).toBe(String(answer.body.length));
      expect(answer.body.length).toBeLessThan(css.length);
    });

    it("sends it in gzip to a visitor that does not accept Brotli", async () => {
      const answer = await askEncoded(port, "/page.css", "gzip");
      expect(answer.encoding).toBe("gzip");
      expect(gunzipSync(answer.body).toString()).toBe(css);
    });

    it("does not send an encoding the visitor refuses with a weight of zero", async () => {
      const answer = await askEncoded(port, "/page.css", "br;q=0, gzip;q=0.5");
      expect(answer.encoding).toBe("gzip");
      expect(gunzipSync(answer.body).toString()).toBe(css);
      expect((await askEncoded(port, "/page.css", "br;q=0, gzip;q=0")).encoding).toBeUndefined();
    });

    it.each(["br;q=0.0, gzip", "br; q=0.000, gzip", "br;Q=0., gzip"])(
      "reads a weight of zero written with decimals (%s) as a refusal",
      async (accepted) => {
        expect((await askEncoded(port, "/page.css", accepted)).encoding).toBe("gzip");
      },
    );

    it("still sends Brotli to a visitor that weighs it above zero (br;q=0.01)", async () => {
      expect((await askEncoded(port, "/page.css", "br;q=0.01, gzip")).encoding).toBe("br");
    });

    it("sends it as it is to a visitor that accepts no encoding, still naming the header", async () => {
      const answer = await askEncoded(port, "/page.css");
      expect(answer.encoding).toBeUndefined();
      expect(answer.vary).toBe("Accept-Encoding");
      expect(answer.body.toString()).toBe(css);
    });

    it("compresses the 404 page, which is served as any other", async () => {
      const answer = await askEncoded(port, "/nothing", "gzip");
      expect(answer.encoding).toBe("gzip");
      expect(gunzipSync(answer.body).toString()).toBe("missing");
    });

    it("leaves a file that is not text as it is", async () => {
      const answer = await askEncoded(port, "/mark.png", "gzip, br");
      expect(answer.encoding).toBeUndefined();
      expect(answer.vary).toBeUndefined();
      expect(answer.body).toEqual(Buffer.alloc(300, 7));
    });
  });
});

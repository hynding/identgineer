import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { contentSecurityPolicy } from "../../apps/site/scripts/security-headers.ts";
import { createStaticServer, policyFor, STRICT_POLICY } from "./static-server.ts";

let root: string;
let server: Server;
let origin: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), "static-server-test-"));
  mkdirSync(join(root, "site/assets"), { recursive: true });
  writeFileSync(join(root, "site/index.html"), "<!doctype html><title>x</title>");
  writeFileSync(join(root, "site/assets/app.js"), "export {};");
  writeFileSync(join(root, "site/assets/app.css"), "a{}");
  writeFileSync(join(root, "secret.txt"), "secret");
  server = createStaticServer(join(root, "site"));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
});

afterEach(async () => {
  await new Promise((resolve) => server.close(resolve));
  rmSync(root, { recursive: true, force: true });
});

describe("policyFor", () => {
  it("is the site's policy, as it is, for an example that creates no Trusted Types policy of its own", () => {
    expect(policyFor([])).toBe(STRICT_POLICY);
  });

  it("names the one policy an example creates, and changes nothing else of the site's", () => {
    const own = policyFor(["vue"]).split("; ");
    const site = STRICT_POLICY.split("; ");
    expect(own).toHaveLength(site.length);
    expect(own.filter((directive, index) => directive !== site[index])).toEqual([
      "trusted-types vue",
    ]);
  });

  it("names every policy it is given, once", () => {
    expect(policyFor(["a", "b"])).toContain("; trusted-types a b");
  });

  it("refuses a name that is not a policy name, which could add a directive or a keyword", () => {
    for (const name of ["a; script-src *", "'none'", "*", "", "two words"]) {
      expect(() => policyFor([name]), name).toThrow(/Trusted Types policy name/);
    }
  });
});

describe("the static server of the smoke test", () => {
  it("serves the index at the root, with the strict policy and the type of the file", async () => {
    const response = await fetch(`${origin}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toBe(STRICT_POLICY);
    expect(await response.text()).toContain("<title>x</title>");
  });

  it("types scripts and stylesheets, and gives each the policy", async () => {
    const script = await fetch(`${origin}/assets/app.js`);
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(script.headers.get("content-security-policy")).toBe(STRICT_POLICY);
    const style = await fetch(`${origin}/assets/app.css`);
    expect(style.headers.get("content-type")).toBe("text/css; charset=utf-8");
  });

  it("holds the policy of the site, which it takes from the site's own function", () => {
    expect(STRICT_POLICY).toBe(contentSecurityPolicy([]));
    // Pinned, so that a change to the site's policy is seen here and not followed silently.
    expect(STRICT_POLICY).toBe(
      "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'",
    );
  });

  it("serves with the policy of the example it is made for: its own Trusted Types policy name, and the site's policy otherwise", async () => {
    const own = createStaticServer(join(root, "site"), ["vue"]);
    await new Promise<void>((resolve) => own.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = own.address() as AddressInfo;
      const response = await fetch(`http://127.0.0.1:${String(port)}/`);
      expect(response.headers.get("content-security-policy")).toBe(policyFor(["vue"]));
      mkdirSync(join(root, "site/dev"), { recursive: true });
      writeFileSync(join(root, "site/dev/page.html"), "<!doctype html>");
      const dev = await fetch(`http://127.0.0.1:${String(port)}/dev/page.html`);
      expect(dev.headers.get("content-security-policy")).toContain(
        "trusted-types server-markup vue",
      );
    } finally {
      await new Promise((resolve) => own.close(resolve));
    }
  });

  it("lets the development pages under /dev/ make one Trusted Types policy of their own, and no more", async () => {
    mkdirSync(join(root, "site/dev"), { recursive: true });
    writeFileSync(join(root, "site/dev/page.html"), "<!doctype html>");
    const dev = await fetch(`${origin}/dev/page.html`);
    expect(dev.headers.get("content-security-policy")).toBe(
      STRICT_POLICY.replace("trusted-types 'none'", "trusted-types server-markup"),
    );
    expect(dev.headers.get("content-security-policy")).toContain(
      "require-trusted-types-for 'script'",
    );
    expect((await fetch(`${origin}/`)).headers.get("content-security-policy")).toBe(STRICT_POLICY);
  });

  it("chooses the policy by the file it serves, not by the text of the URL", async () => {
    mkdirSync(join(root, "site/dev"), { recursive: true });
    writeFileSync(join(root, "site/dev/page.html"), "<!doctype html>");
    const { port } = server.address() as AddressInfo;
    const ask = (path: string) =>
      new Promise<{ status: number | undefined; policy: string | undefined }>((resolve) => {
        request({ host: "127.0.0.1", port, path }, (response) => {
          response.resume();
          response.on("end", () => {
            resolve({
              status: response.statusCode,
              policy: response.headers["content-security-policy"] as string | undefined,
            });
          });
        }).end();
      });
    // These begin with /dev/ and are the index, or a file elsewhere: the page's own policy applies.
    for (const path of ["/dev/../index.html", "/dev/%2e%2e/index.html", "/dev%2f..%2findex.html"]) {
      expect(await ask(path), path).toEqual({ status: 200, policy: STRICT_POLICY });
    }
    // These do not begin with /dev/ and are a development page.
    for (const path of ["/assets/../dev/page.html", "/./dev/page.html"]) {
      const found = await ask(path);
      expect(found.status, path).toBe(200);
      expect(found.policy, path).toContain("trusted-types server-markup");
    }
  });

  it("answers 404 for a file it does not have, and for a folder", async () => {
    expect((await fetch(`${origin}/missing.js`)).status).toBe(404);
    expect((await fetch(`${origin}/assets/`)).status).toBe(404);
  });

  it("does not leave its folder", async () => {
    const response = await fetch(`${origin}/%2e%2e/secret.txt`);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("secret");
  });

  it("does not leave its folder by an encoded slash, which no URL parser reads as a step up", async () => {
    const { port } = server.address() as AddressInfo;
    const answer = await new Promise<{ status: number | undefined; body: string }>((resolve) => {
      request({ host: "127.0.0.1", port, path: "/..%2fsecret.txt" }, (response) => {
        let body = "";
        response.on("data", (chunk: Buffer) => (body += chunk.toString()));
        response.on("end", () => {
          resolve({ status: response.statusCode, body });
        });
      }).end();
    });
    expect(answer).toEqual({ status: 404, body: "" });
  });

  it("serves only GET and HEAD", async () => {
    expect((await fetch(`${origin}/`, { method: "POST" })).status).toBe(405);
  });
});

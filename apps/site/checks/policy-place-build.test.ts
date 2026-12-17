import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHtmlToDocument } from "@stencil/core/mock-doc";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWithBackend } from "../scripts/build-with-backend";
import { HEADERS_FILE, metaPolicy, type HeadersFile } from "../scripts/security-headers";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const built = existsSync(join(WWW, HEADERS_FILE));
const PAGE_FILE = "docs/security/index.html";

/** What a page about policies may well show: the meta element, with a placeholder for its policy. */
const SAMPLE = '<meta http-equiv="Content-Security-Policy" content="{policy}">';

/** The security notes as an editor might write them in the CMS, with the sample in a code block. */
const SECURITY_RECORD = {
  id: 7,
  documentId: "doc-security",
  title: "Security",
  slug: "security",
  summary: "What a page states of its policy where its host drops the headers.",
  body: [
    { type: "heading", level: 2, children: [{ type: "text", text: "A policy in the markup" }] },
    { type: "paragraph", children: [{ type: "text", text: "A page states it so:" }] },
    { type: "code", language: "html", children: [{ type: "text", text: SAMPLE }] },
  ],
  seo: { id: 3, metaTitle: "Security", metaDescription: null, noIndex: false },
  createdAt: "2026-11-01T10:00:00.000Z",
  updatedAt: "2026-11-02T10:00:00.000Z",
  publishedAt: "2026-11-02T10:00:00.000Z",
};

/** One page of a collection, as Strapi 5 and strapi-php answer it. */
const collection = (data: readonly unknown[]): string =>
  JSON.stringify({
    data,
    meta: { pagination: { page: 1, pageSize: 25, pageCount: 1, total: data.length } },
  });

/**
 * A CMS with the security notes as its one page and no navigation labels, which gives fixed
 * answers. It runs in a process of its own, as the build is run synchronously from this one.
 */
const CMS = `
import { createServer } from "node:http";
const [pages, labels, port] = process.argv.slice(1);
const server = createServer((request, response) => {
  const path = new URL(request.url ?? "/", "http://cms.invalid").pathname;
  const body = path === "/api/pages" ? pages : path === "/api/navigation-items" ? labels : undefined;
  response.writeHead(body === undefined ? 404 : 200, { "Content-Type": "application/json" });
  response.end(body ?? "{}");
});
server.listen(Number(port), "127.0.0.1", () => console.log(String(server.address().port)));
`;

/**
 * The CMS's process, handed back at once so that it is stopped whatever happens next, and its origin
 * once it listens. Neither the process nor its output keeps the worker alive: the pipe is closed
 * once the port is read, and the process is unreferenced.
 */
function startCms(): { cms: ChildProcess; origin: Promise<string> } {
  // Any free port unless one is named, as a machine shared with other suites may need.
  const port = process.env.IDG_SITE_CHECKS_CMS_PORT ?? "0";
  const cms = spawn(
    process.execPath,
    ["--input-type=module", "-e", CMS, collection([SECURITY_RECORD]), collection([]), port],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  cms.unref();
  const origin = new Promise<string>((resolve, reject) => {
    cms.once("error", reject);
    cms.once("exit", (code) => {
      reject(new Error(`The CMS stopped (${String(code)})`));
    });
    cms.stdout.once("data", (data: Buffer) => {
      cms.stdout.destroy();
      resolve(`http://127.0.0.1:${data.toString().trim()}`);
    });
  });
  return { cms, origin };
}

// The build holds a page's policy at a place of its own until every page is rendered
// (`policyPlace` in scripts/document.ts). A page that shows the text a fixed place would be, as
// the security notes may, must still be built, with its sample as written and its policy stated.
describe.skipIf(!built)("a page whose content shows a meta policy with a placeholder", () => {
  let cms: ChildProcess | undefined;
  let folder: string | undefined;

  beforeAll(async () => {
    const started = startCms();
    cms = started.cms;
    folder = buildWithBackend(WWW, await started.origin, "pk_site_checks_0123456789");
  }, 120_000);

  afterAll(() => {
    cms?.kill();
    if (folder !== undefined) rmSync(folder, { recursive: true, force: true });
  });

  it("is built with the sample as written, and states its own policy once, before anything it loads", () => {
    const out = folder ?? "";
    const document = parseHtmlToDocument(
      readFileSync(join(out, PAGE_FILE), "utf8"),
    ) as unknown as Document;
    const samples = [...document.querySelectorAll("pre code")].map((code) => code.textContent);
    expect(samples).toContain(SAMPLE);
    const stated = [...document.querySelectorAll("meta[http-equiv]")];
    expect(stated).toHaveLength(1);
    expect(document.head.children[1]).toBe(stated[0]);
    const headers = JSON.parse(readFileSync(join(out, HEADERS_FILE), "utf8")) as HeadersFile;
    const served =
      headers.files[PAGE_FILE]?.["Content-Security-Policy"] ??
      headers.headers["Content-Security-Policy"] ??
      "";
    expect(served).not.toBe("");
    expect(stated[0]?.getAttribute("content")).toBe(metaPolicy(served));
  });
});

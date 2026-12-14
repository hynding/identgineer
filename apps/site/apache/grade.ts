import { readdirSync } from "node:fs";
import { request } from "node:http";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { siteUrlFrom } from "../scripts/site-url.ts";
import { apacheInstall, startApache } from "./apache-server.ts";
import { gradeReport, type PageGrade } from "./grade-report.ts";
import { CORS_ORIGIN, gradePage, type GradedAnswer } from "./header-grade.ts";

/**
 * Grades every page of the built site as Apache serves it with the site's `.htaccess`, by the
 * Observatory's rules (`header-grade.ts`), and fails (exit 1) when any page is under A+:
 *
 *   node apache/grade.ts      (after the build; IDG_APACHE names an Apache that is not installed)
 *
 * Each page is asked for three times, as the Observatory asks: as it is, with an `Origin` header,
 * and over plain HTTP by the site's own host, whose redirect is followed while it stays on plain
 * HTTP. Apache here answers over HTTP alone, so its answer stands for the HTTPS one, which carries the
 * same headers. The 404 page is not graded: the Observatory grades no page served as missing.
 */
const WWW = fileURLToPath(new URL("../www", import.meta.url));
const PORT = Number(process.env.IDG_APACHE_PORT ?? 6476);
const MOST_REDIRECTS = 5;

function askPage(
  origin: string,
  path: string,
  headers: Readonly<Record<string, string>> = {},
): Promise<GradedAnswer> {
  const { hostname, port } = new URL(origin);
  return new Promise((resolve, reject) => {
    request({ host: hostname, port, path, headers }, (response) => {
      const chunks: Buffer[] = [];
      response.on("data", (chunk: Buffer) => chunks.push(chunk));
      response.on("end", () => {
        const sent: Record<string, string[]> = {};
        for (let index = 0; index + 1 < response.rawHeaders.length; index += 2) {
          const name = (response.rawHeaders[index] ?? "").toLowerCase();
          (sent[name] ??= []).push(response.rawHeaders[index + 1] ?? "");
        }
        resolve({
          status: response.statusCode ?? 0,
          headers: sent,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      });
    })
      .on("error", reject)
      .end();
  });
}

/** The addresses of the pages: each folder's index by its folder's address, but the 404 page. */
function pageAddresses(): string[] {
  return readdirSync(WWW, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name === "index.html")
    .map((entry) => relative(WWW, join(entry.parentPath, entry.name)).split("\\").join("/"))
    .map((file) => `/${file.slice(0, -"index.html".length)}`)
    .sort();
}

/** The route from the page's plain HTTP address, followed while it stays on plain HTTP. */
async function routeFrom(origin: string, start: URL): Promise<URL[]> {
  const route = [start];
  let at = start;
  while (at.protocol === "http:" && route.length <= MOST_REDIRECTS) {
    const answer = await askPage(origin, `${at.pathname}${at.search}`, { Host: at.host });
    const location = answer.headers.location?.[0];
    if (answer.status < 300 || answer.status >= 400 || location === undefined) break;
    at = new URL(location, at);
    route.push(at);
  }
  return route;
}

async function main(): Promise<void> {
  const site = siteUrlFrom(process.env);
  const apache = await startApache({ install: apacheInstall(), root: WWW, port: PORT });
  const graded: PageGrade[] = [];
  try {
    for (const path of pageAddresses()) {
      const [page, cors, redirects] = await Promise.all([
        askPage(apache.origin, path),
        askPage(apache.origin, path, { Origin: CORS_ORIGIN }),
        routeFrom(apache.origin, new URL(path, `http://${site.host}`)),
      ]);
      if (page.status !== 200) throw new Error(`${path} is answered ${String(page.status)}`);
      const url = new URL(path, `https://${site.host}`);
      graded.push({ path, grade: gradePage({ url, page, cors, redirects }) });
    }
  } finally {
    await apache.stop();
  }
  const { passed, text } = gradeReport(graded);
  console.log(text);
  if (!passed) process.exitCode = 1;
}

await main();

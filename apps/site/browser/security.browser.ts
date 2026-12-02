import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { HEADERS_FILE, type HeadersFile } from "../scripts/security-headers.ts";
import { pageFile } from "../src/routes.ts";
import { expect, test } from "./fixtures";
import { MISSING_PATH, PAGES, hydrated } from "./pages";

const { headers: EVERY_RESPONSE, files: FILES } = JSON.parse(
  readFileSync(fileURLToPath(new URL(`../www/${HEADERS_FILE}`, import.meta.url)), "utf8"),
) as HeadersFile;

for (const { name, path, component } of PAGES) {
  const file = path === MISSING_PATH ? "404.html" : pageFile(path);
  const HEADERS = { ...EVERY_RESPONSE, ...FILES[file] };
  test(`${name} is served with the headers the build wrote, and hydrates under them`, async ({
    page,
  }) => {
    const violations: string[] = [];
    page.on("console", (message) => {
      if (/Content Security Policy|Trusted Type/i.test(message.text())) {
        violations.push(message.text());
      }
    });
    const response = await page.goto(path);
    const headers = response?.headers() ?? {};
    for (const [header, value] of Object.entries(HEADERS)) {
      expect(headers[header.toLowerCase()], header).toBe(value);
    }
    expect(HEADERS["Content-Security-Policy"]).toContain("require-trusted-types-for 'script'");
    await hydrated(page, component);
    // Proof that the module script ran under the policy: the client build defined the page.
    expect(await page.evaluate((tag) => customElements.get(tag) !== undefined, component)).toBe(
      true,
    );
    expect(violations).toEqual([]);
  });
}

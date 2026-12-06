import { readFileSync, readdirSync, rmSync } from "node:fs";
import { existsSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHtmlToDocument } from "@stencil/core/mock-doc";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { integrityOf } from "@identgineer/variations/bootstrap-tag";
import { CONSENT_ASKING_ATTRIBUTE } from "../src/account/site-tracker";
import { buildWithBackend } from "../scripts/build-with-backend";
import { HEAD_SCRIPT } from "../scripts/head-script";
import { HEADERS_FILE } from "../scripts/security-headers";
import { SANDBOX_FRAME_PAGE } from "../src/routes";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const built = existsSync(join(WWW, HEADERS_FILE));

function htmlFilesIn(root: string, directory = root): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return htmlFilesIn(root, path);
    return entry.name.endsWith(".html") ? [relative(root, path)] : [];
  });
}

/** The site's own consent banner of a page, not an example of the component on its page. */
function banners(folder: string, file: string): Element[] {
  const document = parseHtmlToDocument(
    readFileSync(join(folder, file), "utf8"),
  ) as unknown as Document;
  return [...document.querySelectorAll("idg-consent-banner.site-consent")];
}

// The pages of a build with a backend draw the consent banner, hidden, for the head script to show
// before the first paint to a visitor who has not chosen (src/shell/site-shell.tsx).
describe.skipIf(!built)("the consent banner of the build with a backend", () => {
  let folder: string;
  // Every page with the site's shell: the sandbox's preview frame has none, and is checked below.
  const files = built ? htmlFilesIn(WWW).filter((file) => file !== SANDBOX_FRAME_PAGE.file) : [];

  beforeAll(() => {
    folder = buildWithBackend(WWW, "http://127.0.0.1:41999", "pk_site_checks_0123456789");
  }, 120_000);

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it.each(files)(
    "%s draws it last, with its question, its three choices and nothing that needs the script",
    (file) => {
      const found = banners(folder, file);
      expect(found).toHaveLength(1);
      const banner = found[0];
      expect(banner?.classList.contains("site-consent")).toBe(true);
      expect(banner?.hasAttribute("asking")).toBe(true);
      expect(banner?.getAttribute("placement")).toBe("bottom");
      expect(banner?.parentElement?.lastElementChild).toBe(banner);
      const shadow = [...(banner?.children ?? [])].find(
        (child) =>
          child.localName === "template" && child.getAttribute("shadowrootmode") === "open",
      ) as HTMLTemplateElement | undefined;
      const region = shadow?.content.querySelector('[role="region"]');
      expect(region?.getAttribute("aria-label")).toBe("Analytics choice");
      expect(
        [...(shadow?.content.querySelectorAll("idg-button") ?? [])].map((button) =>
          button.textContent.trim(),
        ),
      ).toEqual(["Decline", "Accept analytics", "Choose"]);
    },
  );

  it("is drawn in neither build's preview frame, which runs no head script: it asks nothing and tracks nothing", () => {
    for (const root of [folder, WWW]) {
      expect(htmlFilesIn(root)).toContain(SANDBOX_FRAME_PAGE.file);
      expect(banners(root, SANDBOX_FRAME_PAGE.file)).toEqual([]);
      expect(headScriptIntegrity(root, SANDBOX_FRAME_PAGE.file)).toBeNull();
      expect(readFileSync(join(root, SANDBOX_FRAME_PAGE.file), "utf8")).not.toContain(HEAD_SCRIPT);
    }
  });

  it("is drawn in no page of the build without one", () => {
    for (const file of files) expect(banners(WWW, file), file).toEqual([]);
  });

  it("is shown by a head script that reads the consent key and marks the root, checked by its own integrity in every page", () => {
    const script = readFileSync(join(folder, HEAD_SCRIPT), "utf8");
    expect(script).toContain('"idg.tracking.consent.v1"');
    expect(script).toContain(`"${CONSENT_ASKING_ATTRIBUTE}"`);
    for (const file of files)
      expect(headScriptIntegrity(folder, file), file).toBe(integrityOf(script));
  });

  it("leaves the build without a tracking key a head script that neither reads the consent key nor marks the root, checked by its own integrity", () => {
    const script = readFileSync(join(WWW, HEAD_SCRIPT), "utf8");
    expect(script).not.toContain("idg.tracking.consent");
    expect(script).not.toContain(CONSENT_ASKING_ATTRIBUTE);
    for (const file of files)
      expect(headScriptIntegrity(WWW, file), file).toBe(integrityOf(script));
  });
});

/** The integrity the page gives its head script. */
function headScriptIntegrity(folder: string, file: string): string | null {
  const document = parseHtmlToDocument(
    readFileSync(join(folder, file), "utf8"),
  ) as unknown as Document;
  return document.querySelector(`script[src="/${HEAD_SCRIPT}"]`)?.getAttribute("integrity") ?? null;
}

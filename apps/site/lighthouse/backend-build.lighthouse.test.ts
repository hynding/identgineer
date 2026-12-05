import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildWithBackend } from "../scripts/build-with-backend.ts";
import { TRACKING_KEY } from "./measure-pages.ts";

const WWW = fileURLToPath(new URL("../www", import.meta.url));
const CMS = "http://127.0.0.1:41999";

describe("the build with a backend", () => {
  let folder: string;

  beforeAll(() => {
    folder = buildWithBackend(WWW, CMS, TRACKING_KEY);
  }, 120_000);

  afterAll(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it("names the backend and the key the site tracks itself under in every page, which the plain build does not", () => {
    const page = readFileSync(join(folder, "account", "sign-in", "index.html"), "utf8");
    expect(page).toContain(`<meta name="idg-backend" content="${CMS}/">`);
    expect(page).toContain(`<meta name="idg-tracking-key" content="${TRACKING_KEY}">`);
    expect(readFileSync(join(WWW, "account", "sign-in", "index.html"), "utf8")).not.toContain(
      "idg-backend",
    );
  });

  it("is served with a policy that lets the pages connect to the backend, and to nothing else", () => {
    const { headers } = JSON.parse(readFileSync(join(folder, "_headers.json"), "utf8")) as {
      headers: Record<string, string>;
    };
    expect(headers["Content-Security-Policy"]).toContain(`; connect-src ${CMS}; `);
  });
});

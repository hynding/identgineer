import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFakeCms } from "./fake-cms.ts";

const SITE = "http://127.0.0.1:4321";

describe("the fake CMS a signed-out visitor's pages talk to", () => {
  let origin: string;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const server = await startFakeCms(() => SITE);
    origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
    close = () =>
      new Promise((resolve) => {
        server.close(() => {
          resolve();
        });
      });
  });

  afterAll(async () => {
    await close();
  });

  it("refuses a session refresh as the CMS does for a visitor with no session, for the site's origin and credentials", async () => {
    const response = await fetch(`${origin}/api/auth/refresh`, {
      method: "POST",
      headers: { Origin: SITE, "X-Requested-With": "identgineer" },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      data: null,
      error: { status: 401, name: "UnauthorizedError", message: "Missing or invalid credentials" },
    });
    expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(response.headers.get("access-control-allow-credentials")).toBe("true");
    expect(response.headers.get("vary")).toBe("Origin");
  });

  it("answers a preflight for the site's origin with the headers the page asks to send", async () => {
    const response = await fetch(`${origin}/api/auth/refresh`, {
      method: "OPTIONS",
      headers: {
        Origin: SITE,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,x-requested-with",
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(response.headers.get("access-control-allow-headers")).toBe(
      "content-type,x-requested-with",
    );
    expect(response.headers.get("access-control-allow-methods")).toBe("GET, POST, PUT, DELETE");
  });

  it("allows no other origin", async () => {
    const response = await fetch(`${origin}/api/auth/refresh`, {
      method: "POST",
      headers: { Origin: "http://127.0.0.1:9999" },
    });
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("has nothing else: every other address is not found", async () => {
    const response = await fetch(`${origin}/api/anything`, { headers: { Origin: SITE } });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      data: null,
      error: { status: 404, name: "NotFoundError", message: "Not Found" },
    });
  });
});

import { describe, expect, it } from "vitest";
import { ROUTES } from "../routes";
import { ACCOUNT_HOME, nextPath, signInHref } from "./next-path";

const search = (next: string) => `?${new URLSearchParams({ next }).toString()}`;

describe("where a sign-in leads", () => {
  it("is the account when the address names nowhere", () => {
    expect(ACCOUNT_HOME).toBe("/account/");
    expect(nextPath("")).toBe("/account/");
    expect(nextPath("?other=/dashboard/")).toBe("/account/");
    expect(nextPath("?next=")).toBe("/account/");
  });

  it.each([
    "/dashboard/",
    "/account/properties/",
    "/account/",
    "/",
    "/docs/theming/",
    "/variations/",
  ])("is %s when the address asks for that page of the route table", (path) => {
    expect(nextPath(search(path))).toBe(path);
  });

  it("takes every live page of the table but the ones a signed-in visitor is sent away from", () => {
    const taken = ROUTES.filter((route) => nextPath(search(route.path)) === route.path).map(
      (route) => route.path,
    );
    expect(taken).toEqual([
      "/",
      "/features/",
      "/identity/",
      "/tracking/",
      "/components/",
      "/variations/",
      "/docs/",
      "/docs/getting-started/",
      "/docs/theming/",
      "/docs/security/",
      "/account/",
      "/account/properties/",
      "/dashboard/",
      "/sandbox/",
      "/sandbox/identity/",
      "/sandbox/tracking/",
      "/sandbox/brand/",
    ]);
  });

  it.each([
    ["another site", "https://evil.example/dashboard/"],
    ["a protocol-relative address", "//evil.example"],
    ["a protocol-relative address with a path", "//evil.example/dashboard/"],
    ["a backslash read as a slash", "/\\evil.example"],
    ["backslashes", "\\\\evil.example"],
    ["a script", "javascript:alert(1)"],
    ["a script in capitals", "JavaScript:alert(document.domain)"],
    ["data", "data:text/html,<script>alert(1)</script>"],
    ["an encoded protocol-relative address", "%2F%2Fevil.example"],
    ["an encoded slash after the first", "/%2Fevil.example"],
    ["an encoded backslash", "/%5Cevil.example"],
    ["a doubly encoded slash", "/%252Fevil.example"],
    ["a dot segment", "/dashboard/../"],
    ["an encoded dot segment", "/%2e%2e/dashboard/"],
    ["a tab inside", "/\tdashboard/"],
    ["a new line inside", "/dashboard/\n"],
    ["a space before", " /dashboard/"],
    ["a direction mark", "/dashboard/‮"],
    ["a path without its slash", "/dashboard"],
    ["a path in capitals", "/DASHBOARD/"],
    ["a query", "/dashboard/?property=x"],
    ["a fragment", "/dashboard/#figures"],
    ["a page the site does not have", "/admin/"],
    ["a component's page, which the table does not list", "/components/idg-button/"],
    ["sign-in itself, which would loop", "/account/sign-in/"],
    ["registration", "/account/register/"],
    ["the password reset", "/account/reset/"],
    ["the sandbox's preview frame, which the table does not list", "/sandbox/frame/"],
    ["a huge value", `/${"a".repeat(100_000)}/`],
  ])("is the account when the address names %s", (_, next) => {
    expect(nextPath(search(next))).toBe("/account/");
  });

  it.each([
    "?next=%2F%2Fevil.example",
    "?next=%2F%5Cevil.example",
    "?next=javascript%3Aalert(1)",
    "?next=%2Fdashboard%2F%2E%2E%2F",
    "?next=/dashboard/%0d%0aLocation:%20https://evil.example",
    "?next=%E2%80%AE/dashboard/",
    "?next=/dashboard/&next",
  ])("is the account for the address %s, read as a browser reads it", (raw) => {
    expect(nextPath(raw)).toBe("/account/");
  });

  it("is the account when the address names a page twice, as it cannot say which was meant", () => {
    expect(nextPath("?next=/dashboard/&next=/")).toBe("/account/");
  });

  it("reads the address's query with or without its question mark", () => {
    expect(nextPath("next=%2Fdashboard%2F")).toBe("/dashboard/");
  });
});

describe("the sign-in a signed-out visitor is sent to", () => {
  it("carries the page they asked for, encoded", () => {
    expect(signInHref("/dashboard/")).toBe("/account/sign-in/?next=%2Fdashboard%2F");
    expect(signInHref("/account/properties/")).toBe(
      "/account/sign-in/?next=%2Faccount%2Fproperties%2F",
    );
  });

  it("carries nothing for the account itself, where a sign-in leads anyway", () => {
    expect(signInHref("/account/")).toBe("/account/sign-in/");
  });

  it("leads back to the page it carries", () => {
    for (const path of ["/dashboard/", "/account/properties/", "/account/"] as const) {
      const href = new URL(signInHref(path), "https://identgineer.example");
      expect(nextPath(href.search)).toBe(path);
    }
  });
});

import { describe, expect, it } from "vitest";
import { accountRoutes, type AccountRoute } from "../routes";
import { accessOf, type AccessInput } from "./access";

function route(path: string): AccountRoute {
  const found = accountRoutes().find((candidate) => candidate.path === path);
  if (!found) throw new Error(`no account route ${path}`);
  return found;
}

const SIGNED_IN_PAGES = ["/account/", "/account/properties/", "/dashboard/"] as const;
const SIGNED_OUT_PAGES = ["/account/sign-in/", "/account/register/"] as const;

function input(path: string, given: Partial<AccessInput> = {}): AccessInput {
  return {
    route: route(path),
    backend: true,
    status: "unknown",
    unreachable: false,
    search: "",
    ...given,
  };
}

describe("what an account page shows", () => {
  it.each([...SIGNED_IN_PAGES, ...SIGNED_OUT_PAGES, "/account/reset/"])(
    "%s says the build has no backend when it has none, whoever is signed in",
    (path) => {
      for (const status of ["unknown", "signed-in", "signed-out"] as const) {
        expect(accessOf(input(path, { backend: false, status }))).toEqual({ kind: "no-backend" });
      }
    },
  );

  it.each([...SIGNED_IN_PAGES, ...SIGNED_OUT_PAGES])(
    "%s waits while nobody knows yet who is signed in, and says so when the server cannot be reached",
    (path) => {
      expect(accessOf(input(path))).toEqual({ kind: "checking" });
      expect(accessOf(input(path, { unreachable: true }))).toEqual({ kind: "unreachable" });
    },
  );

  it.each(SIGNED_IN_PAGES)("%s is shown to a signed-in visitor", (path) => {
    expect(accessOf(input(path, { status: "signed-in" }))).toEqual({ kind: "show" });
  });

  it("sends a signed-out visitor of a signed-in page to sign in, carrying the page", () => {
    expect(accessOf(input("/dashboard/", { status: "signed-out" }))).toEqual({
      kind: "redirect",
      to: "/account/sign-in/?next=%2Fdashboard%2F",
    });
    expect(accessOf(input("/account/properties/", { status: "signed-out" }))).toEqual({
      kind: "redirect",
      to: "/account/sign-in/?next=%2Faccount%2Fproperties%2F",
    });
    expect(accessOf(input("/account/", { status: "signed-out" }))).toEqual({
      kind: "redirect",
      to: "/account/sign-in/",
    });
  });

  it.each(SIGNED_OUT_PAGES)("%s is shown to a signed-out visitor", (path) => {
    expect(accessOf(input(path, { status: "signed-out" }))).toEqual({ kind: "show" });
  });

  it.each(SIGNED_OUT_PAGES)(
    "%s sends a signed-in visitor on, to the page the address names or the account",
    (path) => {
      expect(accessOf(input(path, { status: "signed-in" }))).toEqual({
        kind: "redirect",
        to: "/account/",
      });
      expect(
        accessOf(input(path, { status: "signed-in", search: "?next=%2Fdashboard%2F" })),
      ).toEqual({ kind: "redirect", to: "/dashboard/" });
      expect(
        accessOf(input(path, { status: "signed-in", search: "?next=%2F%2Fevil.example" })),
      ).toEqual({ kind: "redirect", to: "/account/" });
    },
  );

  it("shows the password reset to anyone at once, as the link in an email opens it", () => {
    for (const status of ["unknown", "signed-in", "signed-out"] as const) {
      for (const unreachable of [false, true]) {
        expect(accessOf(input("/account/reset/", { status, unreachable }))).toEqual({
          kind: "show",
        });
      }
    }
  });

  it("leaves a known state alone when an earlier restore could not reach the server", () => {
    expect(accessOf(input("/dashboard/", { status: "signed-in", unreachable: true }))).toEqual({
      kind: "show",
    });
    expect(
      accessOf(input("/account/sign-in/", { status: "signed-out", unreachable: true })),
    ).toEqual({ kind: "show" });
  });
});

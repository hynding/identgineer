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
  it.each([...SIGNED_IN_PAGES, ...SIGNED_OUT_PAGES, "/account/reset/", "/account/email/"])(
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

  it.each(["/account/reset/", "/account/email/"])(
    "shows %s to anyone at once, as the link in an email opens it",
    (path) => {
      for (const status of ["unknown", "signed-in", "signed-out"] as const) {
        for (const unreachable of [false, true]) {
          expect(accessOf(input(path, { status, unreachable }))).toEqual({ kind: "show" });
        }
      }
    },
  );

  it("leaves a known state alone when an earlier restore could not reach the server", () => {
    expect(accessOf(input("/dashboard/", { status: "signed-in", unreachable: true }))).toEqual({
      kind: "show",
    });
    expect(
      accessOf(input("/account/sign-in/", { status: "signed-out", unreachable: true })),
    ).toEqual({ kind: "show" });
  });

  it("waits on a signed-in page while a sign-out made on it is under way, instead of sending the visitor to sign in", () => {
    for (const path of SIGNED_IN_PAGES) {
      expect(accessOf(input(path, { status: "signed-out", reason: "user" }))).toEqual({
        kind: "signing-out",
      });
    }
  });

  it("says a sign-out made on the page could not reach the server, which the next page could not say", () => {
    expect(
      accessOf(
        input("/account/", { status: "signed-out", reason: "user", signOut: "server-unreachable" }),
      ),
    ).toEqual({ kind: "signed-out-unreachable" });
  });

  it("sends the visitor to sign in, carrying nothing, once a sign-out made on the page is done", () => {
    for (const signOut of ["signed-out", "superseded"] as const) {
      expect(
        accessOf(input("/dashboard/", { status: "signed-out", reason: "user", signOut })),
      ).toEqual({ kind: "redirect", to: "/account/sign-in/" });
    }
  });

  it.each(["expired", "other-tab", "no-session", "user-changed"] as const)(
    "sends a visitor signed out by %s to sign in again, carrying the page",
    (reason) => {
      expect(accessOf(input("/dashboard/", { status: "signed-out", reason }))).toEqual({
        kind: "redirect",
        to: "/account/sign-in/?next=%2Fdashboard%2F",
      });
    },
  );

  it("shows a signed-in page again when another tab's sign-in stands after a sign-out made on it", () => {
    expect(
      accessOf(input("/account/", { status: "signed-in", reason: "user", signOut: "superseded" })),
    ).toEqual({ kind: "show" });
  });

  it("keeps a visitor who has just registered on the registration page, as that session ends with the page", () => {
    expect(
      accessOf(input("/account/register/", { status: "signed-in", registeredHere: true })),
    ).toEqual({ kind: "registered" });
    expect(
      accessOf(input("/account/sign-in/", { status: "signed-in", registeredHere: true })),
    ).toEqual({ kind: "redirect", to: "/account/" });
    expect(accessOf(input("/account/register/", { status: "signed-in" }))).toEqual({
      kind: "redirect",
      to: "/account/",
    });
  });
});

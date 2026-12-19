import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { REGISTRY } from "@identgineer/variations";
import { describe, expect, it } from "vitest";
import { generatedRoutes } from "../src/reference/generated-routes.ts";
import { signInHref } from "../src/account/next-path.ts";
import { ROUTES, SANDBOX_FRAME_PAGE, accountRoutes, pageFile } from "../src/routes.ts";
import {
  LAYOUT_PAGES,
  NOT_FOUND_REQUEST,
  NO_BACKEND,
  NO_BACKEND_PAGES,
  SHARDS,
  shardProblems,
  shardTargets,
  slugOf,
  targets,
} from "./targets.ts";

const WWW = fileURLToPath(new URL("../www", import.meta.url));

const LAYOUTS = REGISTRY.layout.variations.map((layout) => layout.id);
const OTHER_LAYOUTS = LAYOUTS.filter((layout) => layout !== REGISTRY.layout.defaultId);

describe("the pages measured", () => {
  const all = targets();
  const deployed = all.filter((target) => target.build === "backend");
  const plain = all.filter((target) => target.build === "default");

  it("are every live route, every component's page, the sandbox's preview frame and the 404 page in the build a deployment makes, with a backend, each in the default layout", () => {
    const routes = ROUTES.filter((route) => route.status === "live").map((route) => route.path);
    const components = generatedRoutes().map((route) => route.path);
    expect(
      deployed.filter((target) => !target.id.includes("?")).map((target) => target.id),
    ).toEqual([...routes, ...components, SANDBOX_FRAME_PAGE.path, NOT_FOUND_REQUEST]);
  });

  it("include the home page and one reading page in each of the other seven layouts, in that build", () => {
    expect(LAYOUT_PAGES).toEqual(["/", "/identity/"]);
    expect(OTHER_LAYOUTS).toHaveLength(7);
    expect(
      deployed.filter((target) => target.id.includes("?")).map((target) => target.path),
    ).toEqual(
      LAYOUT_PAGES.flatMap((page) => OTHER_LAYOUTS.map((layout) => `${page}?idg-layout=${layout}`)),
    );
  });

  it("include a fixed few in the build without a backend, named as such: the home page, a reading page, a component's page, the sign-in page and the 404 page", () => {
    expect(NO_BACKEND).toBe("no-backend:");
    expect(NO_BACKEND_PAGES).toEqual([
      "/",
      "/identity/",
      "/components/idg-button/",
      "/account/sign-in/",
      NOT_FOUND_REQUEST,
    ]);
    expect(plain.map((target) => [target.id, target.path])).toEqual(
      NO_BACKEND_PAGES.map((page) => [`no-backend:${page}`, page]),
    );
    expect(all).toHaveLength(deployed.length + 5);
  });

  it("measure a page of the account that is for a signed-in visitor at the page a signed-out visitor is sent to, as a redirect cannot be scored: the first page's whole load comes before the first paint of the second", () => {
    const measured = (page: string) => all.find((target) => target.id === page)?.path;
    expect(accountRoutes()).toHaveLength(7);
    for (const route of accountRoutes().filter((each) => each.view !== "email")) {
      expect(measured(route.path), route.path).toBe(
        route.access === "signed-in" ? signInHref(route.path) : route.path,
      );
    }
    expect(measured("/dashboard/")).toBe("/account/sign-in/?next=%2Fdashboard%2F");
    // The address confirmation is opened only from the link a change mails, which holds a code.
    expect(measured("/account/email/")).toMatch(/^\/account\/email\/\?code=[A-Za-z0-9_-]{43}$/);
    expect(measured("/")).toBe("/");
  });

  it("are each named by the address they are asked for, but for those, and none twice, nor a file name twice", () => {
    const measuredElsewhere = new Set<string>(
      accountRoutes()
        .filter((route) => route.access === "signed-in" || route.view === "email")
        .map((route) => route.path),
    );
    expect(new Set(all.map((target) => target.id)).size).toBe(all.length);
    expect(
      deployed
        .filter((target) => !measuredElsewhere.has(target.id))
        .every((target) => target.id === target.path),
    ).toBe(true);
    expect(new Set(all.map((target) => slugOf(target))).size).toBe(all.length);
  });

  it("are all in the build, the 404 page served for the address the site does not have", () => {
    for (const target of all) {
      const file =
        target.path === NOT_FOUND_REQUEST
          ? "404.html"
          : pageFile(target.path.split("?")[0] as `/${string}`);
      expect(existsSync(`${WWW}/${file}`), `${target.id} is not in the build`).toBe(true);
    }
  });
});

describe("the shards", () => {
  it("hold every page in exactly one", () => {
    const parts = Object.fromEntries(
      SHARDS.map((shard) => [shard, shardTargets(shard).map((target) => target.id)]),
    );
    expect(
      shardProblems(
        targets().map((target) => target.id),
        parts,
      ),
    ).toEqual([]);
  });

  it("are six, each of about the same size", () => {
    expect(SHARDS).toEqual(["1", "2", "3", "4", "5", "6"]);
    const sizes = SHARDS.map((shard) => shardTargets(shard).length);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
  });

  it("are refused by name when unknown", () => {
    expect(() => shardTargets("9")).toThrow(
      'There is no shard "9"; the shards are 1, 2, 3, 4, 5, 6',
    );
  });

  it("are checked: a page in none or in two is named with the shards that hold it", () => {
    expect(
      shardProblems(["/a/", "/b/", "/c/"], { "1": ["/a/", "/b/"], "2": ["/b/", "/x/"] }),
    ).toEqual(["/b/: in 1, 2", "/c/: in no shard", "/x/: in 2, but not among the pages"]);
  });
});

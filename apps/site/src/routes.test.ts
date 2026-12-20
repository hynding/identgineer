import { describe, expect, it } from "vitest";
import {
  COMPONENTS_PATH,
  NOT_FOUND_PAGE,
  ROUTES,
  SANDBOX_FRAME_PAGE,
  accountRoutes,
  componentPath,
  isAccountPath,
  isComponentPath,
  routeOfContent,
  routeOfPath,
  isOverview,
  linkableRoutes,
  livePaths,
  navigationRoutes,
  neighboursOf,
  pageFile,
  prerenderedPages,
  sectionOf,
  type LiveRoute,
  type Route,
} from "./routes";

const live = ROUTES.filter((route): route is LiveRoute => route.status === "live");

describe("the route table", () => {
  it("has the home page at / and declares it live", () => {
    const home = ROUTES.find((route) => route.path === "/");
    expect(home?.status).toBe("live");
    expect(home?.status === "live" ? home.component : undefined).toBe("site-home");
  });

  it("names every path once", () => {
    const paths = ROUTES.map((route) => route.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it.each(ROUTES)("$path is a lower-case path that starts and ends with a slash", ({ path }) => {
    expect(path).toMatch(/^\/(?:[a-z0-9]+(?:-[a-z0-9]+)*\/)*$/);
  });

  it.each(ROUTES)("$path has a label, a title and a description of search length", (route) => {
    expect(route.label.trim()).not.toBe("");
    expect(route.title.trim()).not.toBe("");
    expect(route.description.length).toBeGreaterThanOrEqual(50);
    expect(route.description.length).toBeLessThanOrEqual(160);
  });

  it("has no page coming now that the sandbox is live", () => {
    const coming = ROUTES.filter((route) => route.status === "coming").map((route) => route.path);
    expect(coming).toEqual([]);
    expect(live.find((route) => route.path === "/sandbox/")?.component).toBe("site-sandbox-page");
  });

  it("has the reading pages live, each drawn from the content page of its own slug", () => {
    const reading = live.filter((route) => route.component === "site-content-page");
    expect(reading.map((route) => route.path)).toEqual([
      "/features/",
      "/identity/",
      "/tracking/",
      "/components/",
      "/docs/",
      "/docs/getting-started/",
      "/docs/theming/",
      "/docs/security/",
    ]);
    const slugs = reading.map((route) => route.content);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("puts a page under another only when that one is a live top-level page", () => {
    for (const route of ROUTES) {
      if (route.parent === undefined) continue;
      const parent = ROUTES.find((candidate) => candidate.path === route.parent);
      expect(parent?.status, route.path).toBe("live");
      expect(parent?.parent, route.path).toBeUndefined();
      expect(route.path.startsWith(route.parent), route.path).toBe(true);
    }
  });
});

describe("the docs section", () => {
  it("is the docs index and the guides under it, in table order", () => {
    expect(sectionOf("/docs/getting-started/").map((route) => route.path)).toEqual([
      "/docs/",
      "/docs/getting-started/",
      "/docs/theming/",
      "/docs/security/",
    ]);
    expect(sectionOf("/docs/").map((route) => route.path)).toEqual(
      sectionOf("/docs/security/").map((route) => route.path),
    );
  });

  it("is none for a page outside a section", () => {
    expect(sectionOf("/identity/")).toEqual([]);
    expect(sectionOf("/")).toEqual([]);
  });

  it("leads from each page to the one before and after it, and no further", () => {
    const paths = (path: "/docs/" | "/docs/theming/" | "/docs/security/") => {
      const { previous, next } = neighboursOf(path);
      return [previous?.path, next?.path];
    };
    expect(paths("/docs/")).toEqual([undefined, "/docs/getting-started/"]);
    expect(paths("/docs/theming/")).toEqual(["/docs/getting-started/", "/docs/security/"]);
    expect(paths("/docs/security/")).toEqual(["/docs/theming/", undefined]);
    expect(neighboursOf("/identity/")).toEqual({});
  });
});

describe("the navigation", () => {
  it("holds the live top-level routes in table order, nothing coming and no page of a section", () => {
    expect(navigationRoutes().map((route) => route.path)).toEqual([
      "/",
      "/features/",
      "/identity/",
      "/tracking/",
      "/components/",
      "/variations/",
      "/docs/",
      "/sandbox/",
    ]);
  });

  it("knows every live path, a section's pages among them, which links may point to", () => {
    expect([...livePaths()]).toEqual(live.map((route) => route.path));
  });

  it("leads the home page's links with the overview of the features, live or coming", () => {
    const [first, ...rest] = linkableRoutes();
    expect(first?.path).toBe("/features/");
    expect(first && isOverview(first)).toBe(true);
    expect(rest.some(isOverview)).toBe(false);
    if (!first) return;
    expect(
      isOverview({ ...first, status: "live", component: "site-content-page", content: "x" }),
    ).toBe(true);
    expect(isOverview({ ...first, status: "coming" })).toBe(true);
  });

  it("points the home page at every other top-level route, live or coming, but the account's", () => {
    const links = linkableRoutes();
    expect(links.every((route) => route.path !== "/" && route.parent === undefined)).toBe(true);
    expect(links.map((route) => route.path)).toEqual([
      "/features/",
      "/identity/",
      "/tracking/",
      "/components/",
      "/variations/",
      "/docs/",
      "/sandbox/",
    ]);
  });
});

describe("the account's pages", () => {
  it("are sign-in, registration, the password reset, the confirmation of a new address, the profile, the properties and the dashboard, each drawn in the browser for its visitor", () => {
    expect(
      accountRoutes().map(({ path, component, view, access }) => ({
        path,
        component,
        view,
        access,
      })),
    ).toEqual([
      {
        path: "/account/sign-in/",
        component: "site-account-page",
        view: "sign-in",
        access: "signed-out",
      },
      {
        path: "/account/register/",
        component: "site-account-page",
        view: "register",
        access: "signed-out",
      },
      { path: "/account/reset/", component: "site-account-page", view: "reset", access: "anyone" },
      { path: "/account/email/", component: "site-account-page", view: "email", access: "anyone" },
      { path: "/account/", component: "site-account-page", view: "profile", access: "signed-in" },
      {
        path: "/account/properties/",
        component: "site-account-page",
        view: "properties",
        access: "signed-in",
      },
      {
        path: "/dashboard/",
        component: "site-account-page",
        view: "dashboard",
        access: "signed-in",
      },
    ]);
  });

  it("are live, so a link may point to them, and in no navigation, footer or list of the home page", () => {
    const paths = accountRoutes().map((route) => route.path);
    for (const path of paths) {
      expect(livePaths().has(path), path).toBe(true);
      expect(isAccountPath(path), path).toBe(true);
    }
    const listed = [...navigationRoutes(), ...linkableRoutes()].map((route) => route.path);
    expect(listed.filter((path) => paths.includes(path))).toEqual([]);
  });

  it.each([
    "/",
    "/docs/",
    "/account",
    "/account/sign-in",
    "/account/x/",
    "/dashboard/x/",
    undefined,
  ])("do not include %s", (path) => {
    expect(isAccountPath(path)).toBe(false);
  });

  it("carry their view to the prerendered page, which no other page has", () => {
    const pages = prerenderedPages();
    expect(pages.find((page) => page.path === "/dashboard/")).toMatchObject({
      file: "dashboard/index.html",
      component: "site-account-page",
      view: "dashboard",
    });
    expect(pages.filter((page) => page.view !== undefined).map((page) => page.path)).toEqual(
      accountRoutes().map((route) => route.path),
    );
  });
});

describe("the pages of the library's components", () => {
  const generated = ["idg-button", "idg-input"].flatMap((tag) => {
    const route = routeOfContent(tag);
    return route === undefined ? [] : [route];
  });

  it("have a path under the components' index, by element name", () => {
    expect(COMPONENTS_PATH).toBe("/components/");
    expect(componentPath("idg-button")).toBe("/components/idg-button/");
    expect(isComponentPath("/components/idg-button/")).toBe(true);
    expect(isComponentPath("/components/idg-a-b-1/")).toBe(true);
  });

  it.each([
    "/components/",
    "/components/button/",
    "/components/idg-/",
    "/components/idg-Button/",
    "/components/idg-button",
    "/components/idg-button/extra/",
    "/components/idg-a/../idg-b/",
    "/docs/idg-button/",
    "//components/idg-button/",
  ])("do not include %s", (path) => {
    expect(isComponentPath(path)).toBe(false);
    expect(routeOfPath(path)).toBe(ROUTES.find((route) => route.path === path));
  });

  it("are routes the shell and the renderer can find without a list of them", () => {
    expect(routeOfPath("/components/idg-button/")).toMatchObject({
      path: "/components/idg-button/",
      parent: "/components/",
      label: "idg-button",
      status: "live",
      component: "site-content-page",
      content: "idg-button",
    });
    expect(routeOfContent("idg-button")?.path).toBe("/components/idg-button/");
    expect(routeOfContent("identity")?.path).toBe("/identity/");
    expect(routeOfContent("no such slug")).toBeUndefined();
    expect(routeOfContent("components")?.path).toBe("/components/");
  });

  it("add their paths to the live ones, after them, when a build gives them", () => {
    expect([...livePaths(generated)]).toEqual([
      ...live.map((route) => route.path),
      "/components/idg-button/",
      "/components/idg-input/",
    ]);
    expect([...livePaths()]).toEqual(live.map((route) => route.path));
  });

  it("are left out of the navigation and out of any section's list of pages", () => {
    expect(navigationRoutes().some((route) => route.path.startsWith("/components/idg-"))).toBe(
      false,
    );
    expect(sectionOf("/components/idg-button/")).toEqual([]);
    expect(neighboursOf("/components/idg-button/")).toEqual({});
  });

  it("each get a file of their own, between the live routes and the page not found", () => {
    const files = prerenderedPages(generated).map((page) => page.file);
    expect(files).toEqual([
      ...live.map((route) => pageFile(route.path)),
      "components/idg-button/index.html",
      "components/idg-input/index.html",
      "sandbox/frame/index.html",
      "404.html",
    ]);
    const page = prerenderedPages(generated).find((candidate) => candidate.file.includes("input"));
    expect(page).toMatchObject({
      path: "/components/idg-input/",
      component: "site-content-page",
      content: "idg-input",
    });
  });
});

describe("the gallery and the reference in the route table", () => {
  it("draw the gallery with its own component and the index from the library's documentation", () => {
    const gallery = live.find((route) => route.path === "/variations/");
    expect(gallery?.component).toBe("site-variations");
    const index = live.find((route) => route.path === "/components/");
    expect(index).toMatchObject({ component: "site-content-page", content: "components" });
    expect(index?.component === "site-content-page" && index.generated).toBe(true);
  });
});

describe("the prerendered files", () => {
  it.each([
    ["/", "index.html"],
    ["/docs/", "docs/index.html"],
    ["/docs/getting-started/", "docs/getting-started/index.html"],
  ] as const)("%s is written to %s", (path, file) => {
    expect(pageFile(path)).toBe(file);
  });

  it("are every live route, the sandbox's preview frame and the not found page, each with its own file", () => {
    const files = prerenderedPages().map((page) => page.file);
    expect(files).toEqual([
      ...live.map((route) => pageFile(route.path)),
      "sandbox/frame/index.html",
      "404.html",
    ]);
  });

  it("include the sandbox's preview frame, at an address no link, navigation or sitemap names", () => {
    expect(prerenderedPages().find((page) => page.component === "site-sandbox-frame")).toEqual({
      path: "/sandbox/frame/",
      file: "sandbox/frame/index.html",
      component: "site-sandbox-frame",
      title: SANDBOX_FRAME_PAGE.title,
      description: SANDBOX_FRAME_PAGE.description,
    });
    expect(livePaths().has(SANDBOX_FRAME_PAGE.path)).toBe(false);
    expect(routeOfPath(SANDBOX_FRAME_PAGE.path)).toBeUndefined();
    expect(pageFile(SANDBOX_FRAME_PAGE.path)).toBe(SANDBOX_FRAME_PAGE.file);
  });

  it("include the not found page, which has no address of its own", () => {
    expect(NOT_FOUND_PAGE.file).toBe("404.html");
    expect(NOT_FOUND_PAGE.path).toBeUndefined();
    expect(NOT_FOUND_PAGE.component).toBe("site-not-found");
  });

  it("carry their route's path, so the shell can mark the current page", () => {
    const home = prerenderedPages().find((page) => page.file === "index.html");
    expect(home?.path).toBe("/");
  });

  it("carry the slug of the content page a reading page is drawn from", () => {
    const theming = prerenderedPages().find((page) => page.path === "/docs/theming/");
    expect(theming?.component).toBe("site-content-page");
    expect(theming?.content).toBe("theming");
    expect(prerenderedPages().find((page) => page.path === "/")?.content).toBeUndefined();
  });
});

describe("the route type", () => {
  it("refuses a reading page without the slug of its content, at compile time", () => {
    const missingContent = {
      path: "/x/",
      label: "X",
      title: "X",
      description: "x".repeat(60),
      status: "live",
      component: "site-content-page",
    } as const;
    // @ts-expect-error a content route must name the page it draws
    const rejected: Route = missingContent;
    expect(rejected.status).toBe("live");
  });

  it("refuses a live route without a component, at compile time", () => {
    const missingComponent = {
      path: "/x/",
      label: "X",
      title: "X",
      description: "x".repeat(60),
      status: "live",
    } as const;
    // @ts-expect-error a live route must name its component
    const rejected: Route = missingComponent;
    expect(rejected.status).toBe("live");
  });
});

describe("the identity demo", () => {
  const demo = live.find((route) => route.path === "/sandbox/identity/");

  it("is a live page of the sandbox's section, drawn by a component of its own", () => {
    expect(demo).toMatchObject({
      parent: "/sandbox/",
      component: "site-identity-demo-page",
      label: "Identity demo",
    });
    expect(sectionOf("/sandbox/").map((route) => route.path)).toEqual([
      "/sandbox/",
      "/sandbox/identity/",
      "/sandbox/tracking/",
      "/sandbox/brand/",
    ]);
    expect(neighboursOf("/sandbox/identity/").previous?.path).toBe("/sandbox/");
  });

  it("is in no navigation, footer or list of the home page, whose links are the top-level pages", () => {
    expect(navigationRoutes().map((route) => route.path)).not.toContain("/sandbox/identity/");
    expect(linkableRoutes().map((route) => route.path)).not.toContain("/sandbox/identity/");
  });

  it("is prerendered to its own page, and is not an account page, which are one visitor's", () => {
    expect(prerenderedPages().find((page) => page.path === "/sandbox/identity/")).toMatchObject({
      file: "sandbox/identity/index.html",
      component: "site-identity-demo-page",
    });
    expect(isAccountPath("/sandbox/identity/")).toBe(false);
    expect(livePaths().has("/sandbox/identity/")).toBe(true);
  });
});

describe("the tracking demo", () => {
  const demo = live.find((route) => route.path === "/sandbox/tracking/");

  it("is a live page of the sandbox's section, drawn by a component of its own", () => {
    expect(demo).toMatchObject({
      parent: "/sandbox/",
      component: "site-tracking-demo-page",
      label: "Tracking demo",
    });
    expect(neighboursOf("/sandbox/tracking/")).toMatchObject({
      previous: { path: "/sandbox/identity/" },
    });
  });

  it("is in no navigation, footer or list of the home page, whose links are the top-level pages", () => {
    expect(navigationRoutes().map((route) => route.path)).not.toContain("/sandbox/tracking/");
    expect(linkableRoutes().map((route) => route.path)).not.toContain("/sandbox/tracking/");
  });

  it("is prerendered to its own page, and is not an account page, which are one visitor's", () => {
    expect(prerenderedPages().find((page) => page.path === "/sandbox/tracking/")).toMatchObject({
      file: "sandbox/tracking/index.html",
      component: "site-tracking-demo-page",
    });
    expect(isAccountPath("/sandbox/tracking/")).toBe(false);
    expect(livePaths().has("/sandbox/tracking/")).toBe(true);
  });
});

describe("the brand demo", () => {
  const demo = live.find((route) => route.path === "/sandbox/brand/");

  it("is a live page of the sandbox's section, drawn by a component of its own, after the tracking demo", () => {
    expect(demo).toMatchObject({
      parent: "/sandbox/",
      component: "site-brand-demo-page",
      label: "Brand demo",
    });
    expect(neighboursOf("/sandbox/brand/")).toMatchObject({
      previous: { path: "/sandbox/tracking/" },
    });
  });

  it("is in no navigation, footer or list of the home page, whose links are the top-level pages", () => {
    expect(navigationRoutes().map((route) => route.path)).not.toContain("/sandbox/brand/");
    expect(linkableRoutes().map((route) => route.path)).not.toContain("/sandbox/brand/");
  });

  it("is prerendered to its own page, and is not an account page, which are one visitor's", () => {
    expect(prerenderedPages().find((page) => page.path === "/sandbox/brand/")).toMatchObject({
      file: "sandbox/brand/index.html",
      component: "site-brand-demo-page",
    });
    expect(isAccountPath("/sandbox/brand/")).toBe(false);
    expect(livePaths().has("/sandbox/brand/")).toBe(true);
  });
});

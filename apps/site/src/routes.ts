import { countsLine } from "./gallery/gallery-counts.ts";

/** A path of the site: it starts and ends with a slash, and its file is `<path>index.html`. */
export type RoutePath = `/${string}`;

/** The index of the components, which the page of each component sits under. */
export const COMPONENTS_PATH: RoutePath = "/components/";

/** The page of one component of the library, by its element name. */
export function componentPath(tag: string): RoutePath {
  return `${COMPONENTS_PATH}${tag}/`;
}

/** The Stencil component that draws a whole page, shell included. */
export type PageComponent =
  | "site-home"
  | "site-variations"
  | "site-content-page"
  | "site-account-page"
  | "site-sandbox-page"
  | "site-identity-demo-page"
  | "site-tracking-demo-page"
  | "site-brand-demo-page"
  | "site-sandbox-frame"
  | "site-not-found";

interface RouteFields {
  readonly path: RoutePath;
  /**
   * The page a section's pages sit under (the docs index for a guide): they are left out of the
   * site's navigation and listed, with links to the one before and after, in the section's own.
   */
  readonly parent?: RoutePath;
  /** The short name, in the navigation and in links to the page. */
  readonly label: string;
  /** The document title, before the site's name is added. */
  readonly title: string;
  /** The meta description, which search results and link previews show. */
  readonly description: string;
}

interface LivePage extends RouteFields {
  readonly status: "live";
  readonly component:
    | "site-home"
    | "site-variations"
    | "site-sandbox-page"
    | "site-identity-demo-page"
    | "site-tracking-demo-page"
    | "site-brand-demo-page";
}

/** A reading page, drawn by one component from the content page of its slug. */
export interface ContentRoute extends RouteFields {
  readonly status: "live";
  readonly component: "site-content-page";
  /** The slug of its content page, in the repository and in the CMS. */
  readonly content: string;
  /**
   * The page is made at build time from the components package's documentation, so it is in none
   * of the repository's content pages and the CMS has no record for it.
   */
  readonly generated?: true;
}

/** What an account page shows, drawn in the browser by one component. */
export type AccountView =
  "sign-in" | "register" | "reset" | "email" | "profile" | "properties" | "dashboard";

/**
 * Whom an account page is for: a signed-out visitor (sign-in and registration, which send a
 * signed-in one on), a signed-in one (the rest, which send a signed-out one to sign in), or anyone
 * (the password reset and the confirmation of a new address, which a link in an email opens whoever
 * is signed in).
 */
export type AccountAccess = "signed-out" | "signed-in" | "anyone";

/**
 * A page of the account. Its content is one visitor's, so it is drawn in the browser from the
 * backend: the prerendered page is the shell and says what the page needs.
 */
export interface AccountRoute extends RouteFields {
  readonly status: "live";
  readonly component: "site-account-page";
  readonly view: AccountView;
  readonly access: AccountAccess;
}

export type LiveRoute = LivePage | ContentRoute | AccountRoute;

/**
 * A page a later task adds. It is listed so the home page can say it is coming, and it is left out
 * of the navigation and never linked until it is live, so no link on the site leads to a 404.
 */
export interface ComingRoute extends RouteFields {
  readonly status: "coming";
}

export type Route = LiveRoute | ComingRoute;

/**
 * Every page of the site, in navigation order. This is the one place a page is declared: the
 * prerenderer, the navigation and the home page's links all read it.
 */
export const ROUTES: readonly Route[] = [
  {
    path: "/",
    label: "Home",
    title: "Identgineer: identity, tracking and a UI that re-skins itself",
    description:
      "Accounts and sign-in, consent-first analytics, brand kits that become themes, and web components that take on any of 4,096 looks.",
    status: "live",
    component: "site-home",
  },
  {
    path: "/features/",
    label: "Features",
    title: "Features",
    description:
      "What Identgineer does, from sign-in and sessions to consent-first tracking, brand kits and the variation system.",
    status: "live",
    component: "site-content-page",
    content: "features",
  },
  {
    path: "/identity/",
    label: "Identity",
    title: "Identity",
    description:
      "User accounts, sign-in, sessions, password reset and profiles, as an SDK and as web components that run under a strict policy.",
    status: "live",
    component: "site-content-page",
    content: "identity",
  },
  {
    path: "/tracking/",
    label: "Tracking",
    title: "Tracking",
    description:
      "A privacy-first tracker that sends nothing until the visitor agrees, honours Global Privacy Control and keeps URLs to a path.",
    status: "live",
    component: "site-content-page",
    content: "tracking",
  },
  {
    path: "/components/",
    label: "Components",
    title: "Components",
    description:
      "Every idg- web component with its properties, slots, parts and live examples, generated from the component library itself.",
    status: "live",
    component: "site-content-page",
    content: "components",
    generated: true,
  },
  {
    path: "/variations/",
    label: "Variations",
    title: "Variations gallery",
    description: `${countsLine()}, side by side and ready to mix.`,
    status: "live",
    component: "site-variations",
  },
  {
    path: "/docs/",
    label: "Docs",
    title: "Documentation",
    description:
      "Getting started, the theming guide and the security notes: how to adopt Identgineer in a page or an app.",
    status: "live",
    component: "site-content-page",
    content: "docs",
  },
  {
    path: "/docs/getting-started/",
    parent: "/docs/",
    label: "Getting started",
    title: "Getting started",
    description:
      "Build the packages, copy the tokens, the bootstrap script and the components to your site, and put a first themed page together.",
    status: "live",
    component: "site-content-page",
    content: "getting-started",
  },
  {
    path: "/docs/theming/",
    parent: "/docs/",
    label: "Theming guide",
    title: "Theming guide",
    description:
      "The four variation axes, the tokens behind them, a visitor's choice without a flash, and a theme of your own from a brand kit.",
    status: "live",
    component: "site-content-page",
    content: "theming",
  },
  {
    path: "/docs/security/",
    parent: "/docs/",
    label: "Security",
    title: "Security notes",
    description:
      "What the components, the identity client and the tracker do for a page's security, what they leave to your server, and how to report a flaw.",
    status: "live",
    component: "site-content-page",
    content: "security",
  },
  {
    path: "/account/sign-in/",
    label: "Sign in",
    title: "Sign in",
    description:
      "Sign in to your Identgineer account to manage your profile, your tracked properties and their dashboard.",
    status: "live",
    component: "site-account-page",
    view: "sign-in",
    access: "signed-out",
  },
  {
    path: "/account/register/",
    label: "Create an account",
    title: "Create an account",
    description:
      "Create an Identgineer account to track your own sites with consent-first analytics and read them on the dashboard.",
    status: "live",
    component: "site-account-page",
    view: "register",
    access: "signed-out",
  },
  {
    path: "/account/reset/",
    label: "Reset your password",
    title: "Reset your password",
    description:
      "Ask for a link to reset the password of your Identgineer account, or set a new one from the link you were sent.",
    status: "live",
    component: "site-account-page",
    view: "reset",
    access: "anyone",
  },
  {
    path: "/account/email/",
    label: "Confirm your new address",
    title: "Confirm your new email address",
    description:
      "Confirm, from the link you were sent, the new email address of your Identgineer account.",
    status: "live",
    component: "site-account-page",
    view: "email",
    access: "anyone",
  },
  {
    path: "/account/",
    label: "Account",
    title: "Your account",
    description:
      "Your Identgineer profile, your password, the devices you are signed in on, and signing out.",
    status: "live",
    component: "site-account-page",
    view: "profile",
    access: "signed-in",
  },
  {
    path: "/account/properties/",
    label: "Properties",
    title: "Your properties",
    description:
      "The sites and apps your Identgineer account tracks, and the snippet that adds the tracker to a page.",
    status: "live",
    component: "site-account-page",
    view: "properties",
    access: "signed-in",
  },
  {
    path: "/dashboard/",
    label: "Dashboard",
    title: "Dashboard",
    description:
      "Visitors, page views and events of one of your tracked properties, over a day, a week or a month.",
    status: "live",
    component: "site-account-page",
    view: "dashboard",
    access: "signed-in",
  },
  {
    path: "/sandbox/",
    label: "Sandbox",
    title: "Sandbox",
    description:
      "Try every component live in an isolated frame: set each property, watch its events and share what you made by its address.",
    status: "live",
    component: "site-sandbox-page",
  },
  {
    path: "/sandbox/identity/",
    parent: "/sandbox/",
    label: "Identity demo",
    title: "Identity demo",
    description:
      "Register, sign in, edit a profile and reset a password with the real identity components, against a backend that lives only in this page.",
    status: "live",
    component: "site-identity-demo-page",
  },
  {
    path: "/sandbox/tracking/",
    parent: "/sandbox/",
    label: "Tracking demo",
    title: "Tracking demo",
    description:
      "Record events with the real tracker, behind consent, and watch them reach an ingest and a dashboard that live only in this page.",
    status: "live",
    component: "site-tracking-demo-page",
  },
  {
    path: "/sandbox/brand/",
    parent: "/sandbox/",
    label: "Brand demo",
    title: "Brand demo",
    description:
      "Build a brand with the real brand package and its components, and see the theme it generates on real components in any design, layout and UX mode.",
    status: "live",
    component: "site-brand-demo-page",
  },
];

/** The page a server sends for a path the site does not have. */
export interface NotFoundPage {
  readonly path?: undefined;
  readonly file: "404.html";
  readonly component: "site-not-found";
  readonly title: string;
  readonly description: string;
}

export const NOT_FOUND_PAGE: NotFoundPage = {
  file: "404.html",
  component: "site-not-found",
  title: "Page not found",
  description: "There is no page at this address. The home page lists everything the site has.",
};

/**
 * The page that draws the sandbox's preview, inside the sandbox's page and nowhere else: it is not a
 * route of the table, so no navigation, sitemap or link names it, and it has no shell of its own.
 */
export interface SandboxFramePage {
  readonly path: RoutePath;
  readonly file: string;
  readonly component: "site-sandbox-frame";
  readonly title: string;
  readonly description: string;
}

export const SANDBOX_FRAME_PAGE: SandboxFramePage = {
  path: "/sandbox/frame/",
  file: "sandbox/frame/index.html",
  component: "site-sandbox-frame",
  title: "Sandbox preview",
  description:
    "The frame the sandbox draws its previews in. It is shown inside the sandbox page, which sends it what to draw.",
};

/** A file the prerenderer writes, and the route it is the page of (none for the 404 page). */
export interface PrerenderedPage {
  readonly file: string;
  readonly path: RoutePath | undefined;
  readonly component: PageComponent;
  /** The slug of the content page a reading page is drawn from. */
  readonly content?: string;
  /** What an account page shows. */
  readonly view?: AccountView;
  readonly title: string;
  readonly description: string;
}

/** `/` is `index.html` and `/docs/` is `docs/index.html`: each route is a folder with its own page. */
export function pageFile(path: RoutePath): string {
  return `${path.slice(1)}index.html`;
}

function isLive(route: Route): route is LiveRoute {
  return route.status === "live";
}

function isAccountRoute(route: Route): route is AccountRoute {
  return route.status === "live" && route.component === "site-account-page";
}

/** The account's pages, in table order. */
export function accountRoutes(): readonly AccountRoute[] {
  return ROUTES.filter(isAccountRoute);
}

/** Whether a path is one of the account's pages, which are drawn for one visitor. */
export function isAccountPath(path: string | undefined): boolean {
  return accountRoutes().some((route) => route.path === path);
}

/**
 * The live pages of the site's navigation and footer: every top-level one, in table order, but the
 * account's, which the shell's actions lead to.
 */
export function navigationRoutes(): readonly LiveRoute[] {
  return ROUTES.filter(isLive).filter(
    (route) => route.parent === undefined && !isAccountRoute(route),
  );
}

/**
 * Every live path, a section's pages among them: what a link of the site may point to. The pages a
 * build generates (the components') follow the table's, when it gives them.
 */
export function livePaths(generated: readonly LiveRoute[] = []): ReadonlySet<RoutePath> {
  return new Set([...ROUTES.filter(isLive), ...generated].map((route) => route.path));
}

const COMPONENT_PATH = /^\/components\/(idg-[a-z0-9]+(?:-[a-z0-9]+)*)\/$/;

/** Whether a path is the page of a component, whose existence only the build knows. */
export function isComponentPath(path: string): path is RoutePath {
  return COMPONENT_PATH.test(path);
}

/**
 * The route of a component's page, from its tag alone. The build gives it the description it has
 * read from the documentation; the browser, which has no documentation, draws the page without one.
 */
export function routeOfComponent(tag: string, description = ""): ContentRoute {
  return {
    path: componentPath(tag),
    parent: COMPONENTS_PATH,
    label: tag,
    title: tag,
    description,
    status: "live",
    component: "site-content-page",
    content: tag,
    generated: true,
  };
}

/**
 * The route at a path: one of the table, or the page of a component, which is recognised by its
 * path. The browser has no list of the components, and needs none to draw the page it is given.
 */
export function routeOfPath(path: string | undefined): Route | undefined {
  const known = ROUTES.find((route) => route.path === path);
  if (known !== undefined || path === undefined) return known;
  const tag = COMPONENT_PATH.exec(path)?.[1];
  return tag === undefined ? undefined : routeOfComponent(tag);
}

/** The reading route a content page of this slug is drawn at, or none. */
export function routeOfContent(slug: string): ContentRoute | undefined {
  const known = ROUTES.find(
    (route): route is ContentRoute =>
      route.status === "live" && route.component === "site-content-page" && route.content === slug,
  );
  if (known !== undefined) return known;
  return /^idg-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ? routeOfComponent(slug) : undefined;
}

/** The pages of the section a path is in (its top page, then the pages under it), or none. */
export function sectionOf(path: RoutePath): readonly LiveRoute[] {
  const route = ROUTES.find((candidate) => candidate.path === path);
  const top = route?.parent ?? path;
  const pages = ROUTES.filter(isLive).filter((candidate) => candidate.parent === top);
  if (pages.length === 0) return [];
  const head = ROUTES.filter(isLive).find((candidate) => candidate.path === top);
  return head ? [head, ...pages] : pages;
}

/** The pages before and after a path in its section, where there are any. */
export function neighboursOf(path: RoutePath): {
  readonly previous?: LiveRoute;
  readonly next?: LiveRoute;
} {
  const section = sectionOf(path);
  const index = section.findIndex((route) => route.path === path);
  if (index < 0) return {};
  const previous = section[index - 1];
  const next = section[index + 1];
  return { ...(previous ? { previous } : {}), ...(next ? { next } : {}) };
}

/**
 * The overview of the features, which leads the home page's links: its card spans two columns and
 * lists what the features cover, whether the page is live yet or coming.
 */
export function isOverview(route: Route): boolean {
  return route.path === "/features/";
}

/**
 * The routes the home page points to: every top-level one but itself and the account's, live or
 * coming.
 */
export function linkableRoutes(): readonly Route[] {
  return ROUTES.filter(
    (route) => route.path !== "/" && route.parent === undefined && !isAccountRoute(route),
  );
}

export function prerenderedPages(generated: readonly LiveRoute[] = []): readonly PrerenderedPage[] {
  const routes = [...ROUTES.filter(isLive), ...generated].map((route): PrerenderedPage => {
    const { path, component, title, description } = route;
    const page = { file: pageFile(path), path, component, title, description };
    if (route.component === "site-content-page") return { ...page, content: route.content };
    return route.component === "site-account-page" ? { ...page, view: route.view } : page;
  });
  const { file, component, title, description } = NOT_FOUND_PAGE;
  return [
    ...routes,
    { ...SANDBOX_FRAME_PAGE },
    { file, path: undefined, component, title, description },
  ];
}

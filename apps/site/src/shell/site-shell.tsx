import { Build, h, type FunctionalComponent } from "@stencil/core";
// Brings the component library's collection into this build, so Stencil compiles, prerenders and
// hydrates its components together with the site's own.
import "@identgineer/components";
import { pageBackend } from "../account/page-backend";
import { pageTracker } from "../account/site-tracker";
import { readNavigationLabels } from "../content/navigation";
import { navigationRoutes, routeOfPath, type RoutePath } from "../routes";
import { BrandMark } from "./brand-mark";
import { colophonText } from "./colophon";

const APPEARANCE_DIALOG = "appearance";
const ANALYTICS_CHOICES = "analytics-choices";

interface SiteShellProps {
  /** The path of the page being drawn, which the navigation marks; none on the 404 page. */
  readonly current: RoutePath | undefined;
  /** The labels the CMS gives the navigation's pages, as JSON; a page without one keeps its own. */
  readonly navigation?: string;
}

export function openAppearance(): void {
  const dialog = document.getElementById(APPEARANCE_DIALOG) as HTMLIdgDialogElement | null;
  void dialog?.showModal();
}

function openAnalyticsChoices(): void {
  const panel = document.getElementById(
    ANALYTICS_CHOICES,
  ) as HTMLIdgConsentPreferencesElement | null;
  void panel?.open();
}

/**
 * The consent banner and the panel of the analytics choice, for a build that tracks itself: the
 * banner asks once, at the end of the page, and the panel, which the banner's "Choose" and the
 * footer open, changes or withdraws the choice. They are drawn in the browser only, as the choice
 * is the visitor's and is read from their storage. A build without a property tracks nothing, so
 * there is nothing to ask.
 */
function ConsentParts() {
  const backend = Build.isBrowser ? pageBackend() : undefined;
  const tracker = backend === undefined ? undefined : pageTracker(backend);
  if (tracker === undefined) return null;
  return [
    <idg-consent-preferences id={ANALYTICS_CHOICES} consent={tracker.consent} modal />,
    <idg-consent-banner
      class="site-consent"
      consent={tracker.consent}
      placement="bottom"
      preferences={ANALYTICS_CHOICES}
    />,
  ];
}

/**
 * The current page is marked as the page; the page a section's page sits under (the docs index for
 * a guide) is marked as the current one of its set.
 */
function currentness(path: RoutePath, current: RoutePath | undefined): "page" | "true" | undefined {
  if (path === current) return "page";
  const parent = routeOfPath(current)?.parent;
  return path === parent ? "true" : undefined;
}

function PageLinks(
  current: RoutePath | undefined,
  labels: Readonly<Record<string, string>>,
  slot?: string,
) {
  return navigationRoutes().map((route) => (
    <a slot={slot} href={route.path} aria-current={currentness(route.path, current)}>
      {labels[route.path] ?? route.label}
    </a>
  ));
}

/**
 * The frame of every page: the skip link and landmarks of `idg-layout`, the site's name, the
 * navigation, the appearance panel and the footer. The page's own content is its children, which
 * may fill the shell's `hero` and `aside` slots as well as the main content.
 *
 * The appearance button and its dialog are the only parts that need a script. The dialog is drawn
 * in the browser only: it is closed until asked for, so prerendering it would only add weight, and
 * it would show the default choices until the switcher had read the visitor's.
 */
export const SiteShell: FunctionalComponent<SiteShellProps> = (
  { current, navigation = "" },
  children,
) => {
  const labels = readNavigationLabels(navigation);
  const backend = pageBackend();
  const tracks = backend?.trackingKey !== undefined;
  return [
    <idg-layout class="site-layout">
      <a slot="brand" class="brand" href="/">
        <BrandMark />
        <span class="brand-name">Identgineer</span>
      </a>
      {PageLinks(current, labels.header, "navigation")}
      {/* The actions are drawn as their icons, their names out of sight: as words, the two of them
          take a row of links from a navigation that shares the bar with them, in some layouts at
          every width. A tooltip shows each name on hover and keyboard focus. */}
      <idg-tooltip
        slot="actions"
        class="needs-script shell-tooltip"
        text="Appearance"
        placement="bottom-end"
        repeats-name
      >
        <idg-button class="shell-action" variant="secondary" size="sm" onClick={openAppearance}>
          <idg-icon slot="start" name="settings" />
          <span class="visually-hidden">Appearance</span>
        </idg-button>
      </idg-tooltip>
      <site-account-link slot="actions" />
      {children}
      <div slot="footer" class="site-footer">
        <div class="site-footer-brand">
          <BrandMark />
          <p>
            <strong>Identgineer</strong> Identity, tracking and a UI that re-skins itself.
          </p>
        </div>
        <nav class="site-footer-pages" aria-label="Site pages">
          <ul>
            {PageLinks(current, labels.footer).map((link) => (
              <li>{link}</li>
            ))}
          </ul>
        </nav>
        {tracks ? (
          <p class="needs-script footer-choices">
            <button type="button" class="analytics-choices" onClick={openAnalyticsChoices}>
              <idg-icon name="shield" />
              Analytics choices
            </button>
          </p>
        ) : null}
        <p class="script-note">
          The appearance panel needs JavaScript. So do the account's pages; every other page reads
          and works without it.
        </p>
        <p class="colophon">{colophonText(backend)}</p>
      </div>
    </idg-layout>,
    Build.isBrowser ? (
      <idg-dialog id={APPEARANCE_DIALOG} heading="Appearance" size="lg">
        <idg-variation-switcher persist />
      </idg-dialog>
    ) : null,
    <ConsentParts />,
  ];
};

import { Build, Component, Prop, State, h } from "@stencil/core";
import type { Catalogue, CatalogueEntry } from "../../sandbox/catalogue";
import type { SandboxState } from "../../sandbox/state";
import { FRAMEWORK_TABS } from "../../sandbox/snippets/frameworks";

/**
 * How far below or above the window the placeholder is when the snippets mount. A page is read
 * downwards, so the snippets are mounted well before a visitor scrolls to them, and the placeholder
 * is seen only where a page opens, or a visitor jumps, to the panel.
 */
const NEAR = "1200px 0px";

/**
 * The heading and the note of the sandbox's snippet panel, and the panel itself once it is near.
 * The snippet writers, the tabs and their styles are the larger part of what the sandbox loads, and
 * a visitor who never scrolls to the panel does not need them: they are fetched when the panel nears
 * the window, when a visitor asks for it with the button, or at once where the browser cannot tell
 * what is near. The heading is always in the page, so a heading list and a link to it find the panel
 * before it has mounted.
 *
 * Until then the panel is drawn without the tabs' code: a list of four tab-shaped labels, which the
 * stylesheet gives the tabs' own measures (`.skeleton-*`, in sandbox.css, held equal to the real
 * list by a test over every design, layout, UX mode and text size), the box the snippet will fill,
 * whose block size is fixed (`--sandbox-snippets-box`), and the Copy row, which is the real button,
 * not yet to be used. What mounts replaces them with the same measures, so nothing outside the
 * panel moves, however the design, layout, UX mode and text size size the tabs. The panel is
 * fetched and drawn out of the flow, unseen, with those in place; only when it has drawn all of
 * itself (the tabs too) do they give way to it (`.sandbox-snippets-stack`, in sandbox.css), so the
 * page never holds a panel half drawn. The gate gives the panel's element its class as it mounts it.
 */
@Component({ tag: "site-sandbox-snippets-gate" })
export class SiteSandboxSnippetsGate {
  /** The component open in the sandbox. */
  @Prop() readonly entry!: CatalogueEntry;
  /** What is set on it: the properties and what is in its slots. */
  @Prop() readonly state!: SandboxState;
  /** The catalogue, which says what the properties of an element inside a slot are. */
  @Prop() readonly catalogue!: Catalogue;

  @State() mounted = false;
  /** Whether the visitor's focus is to move into the tabs once they are there. */
  @State() takeFocus = false;
  /** Whether the panel has drawn all of itself, the tabs too, so what stood in for it can go. */
  @State() drawn = false;

  private placeholder: HTMLElement | undefined;
  private button: HTMLButtonElement | undefined;
  private observer: IntersectionObserver | undefined;
  private waitingForPanel = false;

  componentDidLoad() {
    // Never at prerender: the page is saved with the placeholder, which is what hydrates.
    if (!Build.isBrowser) return;
    if (typeof IntersectionObserver === "undefined") {
      this.mounted = true;
      return;
    }
    this.observer = new IntersectionObserver(
      (observed) => {
        if (observed.some((observation) => observation.isIntersecting)) this.mount();
      },
      { rootMargin: NEAR },
    );
    if (this.placeholder !== undefined) this.observer.observe(this.placeholder);
  }

  disconnectedCallback() {
    this.observer?.disconnect();
  }

  private mount() {
    this.observer?.disconnect();
    this.mounted = true;
  }

  /**
   * Where a visitor in the stand-in is to be when the panel takes its place: the panel's open tab
   * for the button, the snippet's region for the region, and nowhere the page has not put them for
   * a visitor who is elsewhere. It is decided as the stand-in goes, not as the panel is mounted,
   * since the visitor may reach the stand-in while the panel's scripts are on their way.
   */
  private async handOver(panel: HTMLSiteSandboxSnippetsElement) {
    const active = document.activeElement;
    if (this.placeholder === undefined || active === null || !this.placeholder.contains(active)) {
      return;
    }
    if (active === this.button) {
      const tabs = Array.from(panel.querySelectorAll<HTMLIdgTabElement>("idg-tab"));
      await Promise.all(tabs.map((tab) => tab.componentOnReady()));
      panel.querySelector<HTMLElement>('idg-tab[aria-selected="true"]')?.focus();
    } else {
      panel
        .querySelector<HTMLElement>("idg-tab-panel:not([hidden]) .sandbox-snippet-scroll")
        ?.focus();
    }
  }

  private readonly watch = (panel: HTMLSiteSandboxSnippetsElement | undefined) => {
    if (panel === undefined || this.waitingForPanel) return;
    this.waitingForPanel = true;
    void panel.componentOnReady().then(async () => {
      await this.handOver(panel);
      this.drawn = true;
    });
  };

  private readonly ask = () => {
    this.takeFocus = true;
    this.mount();
  };

  render() {
    return (
      <section class="sandbox-snippets" aria-labelledby="sandbox-snippets-title">
        <h3 id="sandbox-snippets-title">Snippets</h3>
        <p class="sandbox-note">
          The React, Vue and Angular snippets use the custom element directly: wrapper packages for
          them are planned.
        </p>
        <div class="sandbox-snippets-stack">
          {this.mounted ? (
            <site-sandbox-snippets
              key="panel"
              ref={this.watch}
              class="sandbox-snippets-body"
              entry={this.entry}
              state={this.state}
              catalogue={this.catalogue}
              tabs={FRAMEWORK_TABS}
              takeFocus={this.takeFocus}
            />
          ) : null}
          {this.drawn ? null : (
            <div
              key="standin"
              class="sandbox-snippets-body sandbox-snippets-standin"
              ref={(element) => (this.placeholder = element)}
            >
              <div class="sandbox-snippets-skeleton">
                <div class="skeleton-list" aria-hidden="true">
                  {FRAMEWORK_TABS.map(({ label }) => (
                    <span class="skeleton-tab">
                      <span class="skeleton-face">{label}</span>
                    </span>
                  ))}
                </div>
                <div
                  class="sandbox-snippet-scroll"
                  role="region"
                  tabindex={0}
                  aria-label="Snippet and notes, shown on request"
                >
                  <button
                    type="button"
                    class="sandbox-snippets-show"
                    ref={(element) => (this.button = element)}
                    onClick={this.ask}
                  >
                    Show snippets
                  </button>
                </div>
              </div>
              <div class="sandbox-snippet-actions">
                <idg-button
                  variant="secondary"
                  size="sm"
                  disabled
                  accessibleDescription="Available once the snippets are shown."
                >
                  Copy snippet
                </idg-button>
                <p class="sandbox-snippet-status" role="status" />
              </div>
            </div>
          )}
        </div>
      </section>
    );
  }
}

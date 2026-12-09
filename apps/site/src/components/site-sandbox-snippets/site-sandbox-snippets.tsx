import { Build, Component, Element, Host, Prop, State, h } from "@stencil/core";
import type { Catalogue, CatalogueEntry } from "../../sandbox/catalogue";
import type { SandboxState } from "../../sandbox/state";
import { SNIPPET_WRITERS } from "../../sandbox/snippets";
import type { Framework, FrameworkTab } from "../../sandbox/snippets/frameworks";
import {
  readFrameworkPreference,
  saveFrameworkPreference,
} from "../../sandbox/snippets/preference";

/** How long "Copied" stays before the status is empty again. */
const STATUS_MS = 5_000;
const COPIED = "Copied";
const UNAVAILABLE = "Copying is not available here, so the snippet is selected: copy it by hand.";

/** Storage as the page may reach it, or none: the accessor itself throws where it is blocked. */
function pageStorage(): Storage | null {
  return Build.isBrowser ? window.localStorage : null;
}

/**
 * The snippet panel of the sandbox: the component and settings that are open, as a snippet for
 * HTML, React, Vue and Angular (`src/sandbox/snippets`), in the tabs of idg-tabs, which follow the
 * WAI-ARIA tabs pattern. A snippet is drawn as text in `pre` and `code`, never as markup, and
 * copied with the asynchronous clipboard API; where that is missing or refused the snippet is
 * selected and the status says so. The tab chosen is the visitor's own preference, kept in their
 * browser and not in the address.
 */
@Component({ tag: "site-sandbox-snippets" })
export class SiteSandboxSnippets {
  /** The component open in the sandbox. */
  @Prop() readonly entry!: CatalogueEntry;
  /** What is set on it: the properties and what is in its slots. */
  @Prop() readonly state!: SandboxState;
  /** The catalogue, which says what the properties of an element inside a slot are. */
  @Prop() readonly catalogue!: Catalogue;
  /** The tabs, which the gate draws before this panel is there and gives it. */
  @Prop() readonly tabs!: readonly FrameworkTab[];
  /** Whether the open tab takes the focus once the panel is there, for a visitor who asked for it. */
  @Prop() readonly takeFocus: boolean = false;

  @Element() host!: HTMLElement;

  @State() framework: Framework = "html";
  /** What the visitor was last told of the copy; empty until they copy, and again after a while. */
  @State() status = "";
  /** How many things have been said: each is a new node in the live region, which speaks again. */
  @State() said = 0;

  private readonly codes: Partial<Record<Framework, HTMLElement>> = {};
  private statusTimer: ReturnType<typeof setTimeout> | undefined;

  // After the first render and not before it: a tab list that is given a different tab than the first
  // as it is drawn keeps the first tab's `aria-selected` (issue 103, found when hydrating a prerendered
  // panel), so the choice is made as a later change, which the tabs follow as they do a click.
  componentDidLoad() {
    this.framework = readFrameworkPreference(
      pageStorage,
      this.tabs.map((tab) => tab.framework),
    );
    if (this.takeFocus) void this.focusOpenTab();
  }

  /** Waits for the tabs to be drawn: a tab that is not yet there cannot be focused. */
  private async focusOpenTab() {
    const tabs = Array.from(this.host.querySelectorAll<HTMLIdgTabElement>("idg-tab"));
    await Promise.all(tabs.map((tab) => tab.componentOnReady()));
    await new Promise((resolve) => requestAnimationFrame(resolve));
    this.host.querySelector<HTMLElement>('idg-tab[aria-selected="true"]')?.focus();
  }

  disconnectedCallback() {
    clearTimeout(this.statusTimer);
  }

  private say(status: string) {
    clearTimeout(this.statusTimer);
    this.status = status;
    this.said += 1;
    if (status !== "") this.statusTimer = setTimeout(() => (this.status = ""), STATUS_MS);
  }

  private readonly choose = (event: CustomEvent<{ readonly value: string }>) => {
    const { value } = event.detail;
    const tab = this.tabs.find((candidate) => candidate.framework === value);
    if (tab === undefined || tab.framework === this.framework) return;
    this.framework = tab.framework;
    saveFrameworkPreference(pageStorage, tab.framework);
    this.say("");
  };

  /** Selects the snippet shown, for a visitor whose browser would not copy it. */
  private selectShown() {
    const code = this.codes[this.framework];
    if (code === undefined) return;
    try {
      window.getSelection()?.selectAllChildren(code);
    } catch {
      // Left as it is: the status already says to copy by hand.
    }
  }

  private async write() {
    const { code } = SNIPPET_WRITERS[this.framework](this.state, this.entry, this.catalogue);
    try {
      await navigator.clipboard.writeText(code);
      this.say(COPIED);
    } catch {
      this.selectShown();
      this.say(UNAVAILABLE);
    }
  }

  private readonly copy = () => {
    void this.write();
  };

  render() {
    return (
      <Host class="sandbox-snippets-body">
        <idg-tabs label="Framework" value={this.framework} onIdgChange={this.choose}>
          {this.tabs.map(({ framework, label }) => (
            <idg-tab value={framework}>{label}</idg-tab>
          ))}
          {this.tabs.map(({ framework, label }) => {
            const { code, notes } = SNIPPET_WRITERS[framework](
              this.state,
              this.entry,
              this.catalogue,
            );
            return (
              <idg-tab-panel value={framework}>
                <div
                  class="sandbox-snippet-scroll"
                  role="region"
                  tabindex={0}
                  aria-label={`${label} snippet and notes`}
                >
                  <div
                    class="sandbox-snippet"
                    role="region"
                    tabindex={0}
                    aria-label={`${label} snippet`}
                  >
                    <pre>
                      <code
                        ref={(element) => {
                          this.codes[framework] = element;
                        }}
                      >
                        {code}
                      </code>
                    </pre>
                  </div>
                  {notes.length === 0 ? null : (
                    <ul class="sandbox-snippet-notes" aria-label={`Notes on the ${label} snippet`}>
                      {notes.map((note) => (
                        <li>{note}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </idg-tab-panel>
            );
          })}
        </idg-tabs>
        <div class="sandbox-snippet-actions">
          <idg-button variant="secondary" size="sm" onClick={this.copy}>
            Copy snippet
          </idg-button>
          <p class="sandbox-snippet-status" role="status">
            <span key={this.said}>{this.status}</span>
          </p>
        </div>
      </Host>
    );
  }
}

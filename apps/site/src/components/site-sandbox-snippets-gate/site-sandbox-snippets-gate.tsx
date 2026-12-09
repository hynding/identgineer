import { Build, Component, Prop, State, h } from "@stencil/core";
import type { CatalogueEntry } from "../../sandbox/catalogue";
import type { SandboxState } from "../../sandbox/state";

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
 * before it has mounted. The placeholder and the mounted panel have one block size, whatever the
 * panel holds (`--sandbox-snippets-height`, in sandbox.css): the snippet and its notes scroll inside
 * it. The gate gives the panel's element that size as it mounts it, before the panel has drawn
 * anything, so mounting changes the height of nothing outside the panel.
 */
@Component({ tag: "site-sandbox-snippets-gate" })
export class SiteSandboxSnippetsGate {
  /** The component open in the sandbox. */
  @Prop() readonly entry!: CatalogueEntry;
  /** What is set on it: the properties and the slot's text. */
  @Prop() readonly state!: SandboxState;

  @State() mounted = false;
  /** Whether the visitor's focus is to move into the tabs once they are there. */
  @State() takeFocus = false;

  private placeholder: HTMLElement | undefined;
  private button: HTMLButtonElement | undefined;
  private observer: IntersectionObserver | undefined;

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
    // A visitor who was on the button when the panel replaced it has not moved, and must not be
    // left without a place in the page.
    this.takeFocus = this.takeFocus || document.activeElement === this.button;
    this.mounted = true;
  }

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
        {this.mounted ? (
          <site-sandbox-snippets
            class="sandbox-snippets-body"
            entry={this.entry}
            state={this.state}
            takeFocus={this.takeFocus}
          />
        ) : (
          <div class="sandbox-snippets-placeholder" ref={(element) => (this.placeholder = element)}>
            <button
              type="button"
              class="sandbox-snippets-show"
              ref={(element) => (this.button = element)}
              onClick={this.ask}
            >
              Show snippets
            </button>
          </div>
        )}
      </section>
    );
  }
}

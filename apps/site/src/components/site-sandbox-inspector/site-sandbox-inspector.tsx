import { TOKEN_MANIFEST } from "@identgineer/tokens/manifest";
import type { VariationState } from "@identgineer/variations";
import { Build, Component, Element, Host, Prop, State, Watch, h } from "@stencil/core";
import { filterGroups, type TokenEntry } from "../../sandbox/inspector/filter-tokens";
import { loadStylesheet } from "../../sandbox/inspector/load-stylesheet";
import { readTokenValues } from "../../sandbox/inspector/token-values";

/** The panel's rules, which the sandbox's own stylesheet does not carry: the page pays for them when it is opened. */
const STYLESHEET = "/assets/sandbox-inspect.css";
const UNAVAILABLE = "Copying is not available here, so the name is selected: copy it by hand.";
const DARK = "(prefers-color-scheme: dark)";

const LOOKS = ["theme", "design", "layout", "ux", "scheme"] as const;
const NAMES = TOKEN_MANIFEST.flatMap((group) => group.tokens.map((token) => token.name));
const TOTAL = NAMES.length;
/** A colour or a gradient is shown as a swatch beside its value. */
const SWATCHED = ["color", "gradient"];

/**
 * The sandbox's token inspector: every design token of `@identgineer/tokens`, grouped as the
 * sources group them, with the value it has in the look the preview is shown in. The values are
 * read in the page, not in the preview's frame, from a hidden probe element that carries the look's
 * attributes (`readTokenValues`). The frame, its policy and its messages are not involved. The page
 * hands it the look (its own with each axis the preview sets, and again whenever either changes)
 * and the look in words, and it imports nothing the page and the frame also import: the bundler
 * would make a chunk of each such module that every visit fetches. It filters by name and copies a
 * token's name as `var(--idg-…)` on a press, saying how that went. Names and values are text, never
 * markup, and a swatch takes its colour from the style object, which the site's policy allows,
 * never from a style attribute. Nothing is stored or sent. The sandbox draws it only once it is
 * opened, in a box of one size, so what is drawn in it moves nothing; its stylesheet is fetched
 * with it.
 */
@Component({ tag: "site-sandbox-inspector" })
export class SiteSandboxInspector {
  /** The look to show the tokens in: the page's, with each axis the preview sets. */
  @Prop() readonly look!: VariationState;
  /** The look in words, to say which combination the values are those of. */
  @Prop() readonly words!: string;

  @Element() host!: HTMLElement;

  @State() styles: "loading" | "ready" | "failed" = "loading";
  @State() values: ReadonlyMap<string, string> = new Map();
  /** The filter's text, which is not kept in the address. */
  @State() query = "";
  /** What the visitor was last told of a copy, and how many things have been said. */
  @State() status = "";
  @State() said = 0;

  private colours: MediaQueryList | undefined;

  componentWillLoad() {
    if (!Build.isBrowser) return;
    this.read();
    loadStylesheet(document, STYLESHEET).then(
      () => {
        this.styles = "ready";
      },
      () => {
        this.styles = "failed";
      },
    );
  }

  connectedCallback() {
    if (!Build.isBrowser) return;
    // A system scheme follows the visitor's setting, which the page does not tell of.
    this.colours = window.matchMedia(DARK);
    this.colours.addEventListener("change", this.read);
  }

  disconnectedCallback() {
    this.colours?.removeEventListener("change", this.read);
  }

  @Watch("look")
  changed(next: VariationState, previous: VariationState) {
    // The page hands a new object whenever it draws, with the same look more often than not.
    if (LOOKS.some((key) => next[key] !== previous[key])) this.read();
  }

  private readonly read = () => {
    this.values = readTokenValues(this.host, this.look, NAMES);
  };

  private say(status: string) {
    this.status = status;
    this.said += 1;
  }

  private readonly filter = (event: Event) => {
    this.query = (event.target as HTMLInputElement).value;
    this.say("");
  };

  private async copy(name: string, button: HTMLElement) {
    const text = `var(${name})`;
    try {
      await navigator.clipboard.writeText(text);
      this.say(`Copied ${text}`);
    } catch {
      try {
        const code = button.closest("div")?.querySelector("code");
        if (code) window.getSelection()?.selectAllChildren(code);
      } catch {
        // Left as it is: the status already says to copy by hand.
      }
      this.say(UNAVAILABLE);
    }
  }

  private row({ name, type }: TokenEntry) {
    const value = this.values.get(name) ?? "";
    return (
      <div class="inspect-row" key={name}>
        <dt>
          <code>{name}</code>
        </dt>
        <dd class="inspect-value">
          {SWATCHED.includes(type) ? (
            <span
              class="inspect-swatch"
              aria-hidden="true"
              ref={(swatch) => swatch?.style.setProperty("--inspect-swatch", value)}
            />
          ) : null}
          <code>{value === "" ? "not set" : value}</code>
        </dd>
        <dd class="inspect-copy">
          <button
            type="button"
            class="idg-button-look idg-button-look-sm idg-button-look-ghost"
            onClick={(event) => {
              void this.copy(name, event.currentTarget as HTMLElement);
            }}
          >
            <span class="idg-button-look-label">
              Copy<span class="visually-hidden"> the name {name} as var()</span>
            </span>
          </button>
        </dd>
      </div>
    );
  }

  render() {
    if (this.styles === "failed") {
      return (
        <Host>
          <p role="alert">
            The token inspector's styles could not be loaded, so it is not shown. Close it and open
            it again to try once more.
          </p>
        </Host>
      );
    }
    if (this.styles === "loading") {
      return (
        <Host>
          <p>Loading the token inspector…</p>
        </Host>
      );
    }
    const { groups, count } = filterGroups(TOKEN_MANIFEST, this.query);
    return (
      <Host>
        <p class="inspect-look">Values in the preview's look: {this.words}.</p>
        <div class="inspect-filter">
          <label class="inspect-field">
            <span>Filter by name</span>
            <input
              type="search"
              value={this.query}
              autocomplete="off"
              spellcheck={false}
              onInput={this.filter}
            />
          </label>
          <div class="inspect-says">
            <p role="status">{`${String(count)} of ${String(TOTAL)} tokens shown`}</p>
            <p role="status">
              <span key={this.said}>{this.status}</span>
            </p>
          </div>
        </div>
        {count === 0 ? <p>No token has a name with every word of the filter in it.</p> : null}
        {groups.map((group) => (
          <div class="inspect-group">
            <h4>{group.label}</h4>
            <dl>{group.tokens.map((token) => this.row(token))}</dl>
          </div>
        ))}
      </Host>
    );
  }
}

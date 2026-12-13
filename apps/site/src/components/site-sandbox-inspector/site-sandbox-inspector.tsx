import { TOKEN_MANIFEST } from "@identgineer/tokens/manifest";
import type { VariationState } from "@identgineer/variations";
import { Build, Component, Element, Host, Prop, State, Watch, h } from "@stencil/core";
import { differingNames, onlyNamed } from "../../sandbox/inspector/differing";
import { filterGroups, type TokenEntry } from "../../sandbox/inspector/filter-tokens";
import { withBreaks } from "../../sandbox/inspector/with-breaks";
import { loadStylesheet } from "../../sandbox/inspector/load-stylesheet";
import {
  readTokenValues,
  type TokenToRead,
  type TokenValue,
} from "../../sandbox/inspector/token-values";

/** The panel's rules, which the sandbox's own stylesheet does not carry: the page pays for them when it is opened. */
const STYLESHEET = "/assets/sandbox-inspect.css";
const UNAVAILABLE = "Copying is not available here, so the name is selected: copy it by hand.";
const DARK = "(prefers-color-scheme: dark)";

const LOOKS = ["theme", "design", "layout", "ux", "scheme"] as const;
const TOKENS: TokenToRead[] = [];
for (const group of TOKEN_MANIFEST) {
  for (const token of group.tokens) {
    TOKENS.push("kind" in token ? { name: token.name, kind: token.kind } : { name: token.name });
  }
}
const TOTAL = TOKENS.length;
/** A colour or a gradient is shown as a swatch beside its value. */
const SWATCHED = ["colour", "gradient"];
/** A value as text nodes with a `wbr` where it may break, so a long one breaks at its own punctuation. */
const breakable = (value: string) =>
  withBreaks(value).flatMap((piece, at) => (at === 0 ? [piece] : [<wbr />, piece]));
/** A name's pieces, each ending at a hyphen that has a letter before it: where a name may break. */
const NAME_PIECES = /-*[^-]+-?/g;

/** A look to show the tokens in, and the look in words. */
export interface ComparedLook {
  readonly look: VariationState;
  readonly words: string;
}

/** The values read in each look, and the tokens whose values differ between the two. */
interface ReadValues {
  readonly first: ReadonlyMap<string, TokenValue>;
  readonly second?: ReadonlyMap<string, TokenValue>;
  readonly differing: ReadonlySet<string>;
}

const NONE_READ: ReadValues = { first: new Map(), differing: new Set() };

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
  /**
   * The compare view's second look and its words, while the preview is compared: the tokens are
   * shown in either look, and those whose values differ between the two are marked.
   */
  @Prop() readonly compared: ComparedLook | undefined;

  @Element() host!: HTMLElement;

  @State() styles: "loading" | "ready" | "failed" = "loading";
  @State() values: ReadValues = NONE_READ;
  /** Which look's values are shown while compared, and whether only those that differ are. */
  @State() view: { readonly second: boolean; readonly only: boolean } = {
    second: false,
    only: false,
  };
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

  @Watch("compared")
  comparedChanged(next: ComparedLook | undefined, previous: ComparedLook | undefined) {
    if (next === undefined) this.view = { second: false, only: false };
    if (
      next === undefined ||
      previous === undefined ||
      LOOKS.some((key) => next.look[key] !== previous.look[key])
    ) {
      this.read();
    }
  }

  private readonly read = () => {
    const first = readTokenValues(this.host, this.look, TOKENS);
    if (this.compared === undefined) {
      this.values = { first, differing: new Set() };
      return;
    }
    const second = readTokenValues(this.host, this.compared.look, TOKENS);
    this.values = { first, second, differing: differingNames(first, second) };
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
        const code = button.closest("div")?.querySelector("dt code");
        if (code) window.getSelection()?.selectAllChildren(code);
      } catch {
        // Left as it is: the status already says to copy by hand.
      }
      this.say(UNAVAILABLE);
    }
  }

  private row({ name, kind }: TokenEntry) {
    const shownLook =
      this.view.second && this.values.second !== undefined ? this.values.second : this.values.first;
    const differs = this.values.differing.has(name);
    const { shown, written, alsoWritten } = shownLook.get(name) ?? {
      shown: "",
      written: "",
      alsoWritten: false,
    };
    // Text nodes and `wbr` elements, so that a name wider than the room breaks after a hyphen.
    const pieces = (name.match(NAME_PIECES) ?? [name]).flatMap((piece, at) =>
      at === 0 ? [piece] : [<wbr />, piece],
    );
    return (
      <div class="inspect-row" key={name}>
        <dt>
          <code>{pieces}</code>
        </dt>
        <dd class="inspect-value">
          {kind !== undefined && SWATCHED.includes(kind) ? (
            <span
              class="inspect-swatch"
              aria-hidden="true"
              ref={(swatch) => swatch?.style.setProperty("--inspect-swatch", shown)}
            />
          ) : null}
          <span class="inspect-text">
            <code>{shown === "" ? "not set" : breakable(shown)}</code>
            {alsoWritten ? (
              // Read once with its value, "…, written as …", and drawn muted and smaller.
              <span class="inspect-written">
                <span class="visually-hidden">,</span>
                {" written as "}
                <code>{breakable(written)}</code>
              </span>
            ) : null}
            {differs ? (
              // A word, not a colour alone, and read with the value.
              <span class="inspect-differs">
                <span class="visually-hidden">,</span> differs
                <span class="visually-hidden"> between the two looks</span>
              </span>
            ) : null}
          </span>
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

  /**
   * While compared: which look's values are shown, which look that is in words, and the choice to
   * show only the tokens whose values differ, with how many do.
   */
  private renderCompared(compared: ComparedLook) {
    const { second, only } = this.view;
    const differing = this.values.differing.size;
    const choose = (next: boolean) => () => {
      this.view = { ...this.view, second: next };
    };
    return (
      <div class="inspect-compare">
        <fieldset class="inspect-sides">
          <legend>Show the values of</legend>
          <label>
            <input type="radio" name="inspect-side" checked={!second} onChange={choose(false)} />
            the first look
          </label>
          <label>
            <input type="radio" name="inspect-side" checked={second} onChange={choose(true)} />
            the second look
          </label>
        </fieldset>
        <p class="inspect-look">
          Values in the {second ? "second" : "first"} look: {second ? compared.words : this.words}.
        </p>
        <label class="inspect-only">
          <input
            type="checkbox"
            checked={only}
            onChange={(event) => {
              this.view = { ...this.view, only: (event.target as HTMLInputElement).checked };
            }}
          />
          Only the tokens that differ between the two looks ({String(differing)})
        </label>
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
    const compared = this.compared;
    const filtered = filterGroups(TOKEN_MANIFEST, this.query);
    const only = compared !== undefined && this.view.only;
    const { groups, count } = only ? onlyNamed(filtered, this.values.differing) : filtered;
    return (
      <Host>
        {compared === undefined ? (
          <p class="inspect-look">Values in the preview's look: {this.words}.</p>
        ) : (
          this.renderCompared(compared)
        )}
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
        {count === 0 ? (
          <p>
            {only
              ? "No token that differs between the two looks has a name with every word of the filter in it."
              : "No token has a name with every word of the filter in it."}
          </p>
        ) : null}
        {groups.map((group) => (
          <div class="inspect-group">
            <h3>{group.label}</h3>
            <dl>{group.tokens.map((token) => this.row(token))}</dl>
          </div>
        ))}
      </Host>
    );
  }
}

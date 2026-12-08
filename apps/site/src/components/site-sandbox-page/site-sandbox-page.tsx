import { Build, Component, Prop, State, h } from "@stencil/core";
import { getVariations } from "@identgineer/variations";
import { componentPath } from "../../routes";
import {
  SANDBOX_LIMITS,
  entryOf,
  fitsControl,
  readCatalogue,
  type Catalogue,
  type CatalogueEntry,
  type ControlledProp,
  type PropValue,
  type UrlKind,
} from "../../sandbox/catalogue";
import {
  FIRST_SIZING,
  FRAME_FLOOR,
  drawn,
  frameBounds,
  frameHeight,
  reported,
  shownHeight,
  type FrameBounds,
  type FrameSizing,
} from "../../sandbox/frame-height";
import { readFrameMessage, sandboxMessage } from "../../sandbox/protocol";
import {
  decodeState,
  editState,
  encodeState,
  onlyTextChanged,
  startState,
  type SandboxState,
  type StateEdit,
} from "../../sandbox/state";
import { followVariation } from "../../sandbox/variation-root";
import { SiteShell } from "../../shell/site-shell";
import { AccessibilityNotes } from "../site-sandbox-snippets/accessibility-notes";

/** The component the sandbox opens with when the address names none. */
const FIRST_COMPONENT = "idg-button";
/**
 * How long the page waits, once hydrated, to hear from its frame before it says the preview has not
 * started (a frame whose script never runs); a message from the frame later puts it right.
 */
const FRAME_ANSWER_MS = 8_000;
/** The longest the page waits for an idle moment before it loads the frame anyway. */
const FRAME_IDLE_WAIT_MS = 2_000;
/** The events the log keeps, the newest last. */
const LOG_SIZE = 50;

const FRAME_PATH = "/sandbox/frame/";
const UNSET = "unset";

interface LoggedEvent {
  readonly id: number;
  readonly name: string;
  readonly detail: string;
}

/** What a field shows while a visitor types a value its control does not take. */
const INVALID: Readonly<Record<"number" | UrlKind, string>> = {
  number: `A number from -${String(SANDBOX_LIMITS.number)} to ${String(SANDBOX_LIMITS.number)}.`,
  link: "An http or https address, or one relative to the site. Other schemes are not taken.",
};

/** What a choice's option is called: a sample picture by its name, empty text said as such. */
function optionLabel(option: string | number, pictures: boolean): string {
  if (pictures && typeof option === "string") {
    const name = option.slice(option.lastIndexOf("/") + 1).replace(/\.svg$/, "");
    return `Sample picture: ${name.replace("portrait-", "")} portrait`;
  }
  return option === "" ? "(empty text)" : String(option);
}

function plural(count: number, noun: string): string {
  return `${String(count)} ${noun}${count === 1 ? "" : "s"}`;
}

function shown(value: PropValue | undefined): string {
  if (value === undefined) return "";
  return typeof value === "string" ? value : String(value);
}

function defaultHint(prop: ControlledProp): string {
  const fallback = prop.control.default;
  const said =
    fallback === undefined ? "none" : fallback === "" ? "empty" : JSON.stringify(fallback);
  return [prop.description, `Default: ${said}.`].filter((part) => part !== "").join(" ");
}

/**
 * The sandbox: a catalogue of every component, generated from the library's documentation, and a
 * workbench where a visitor picks one, sees it live in the preview frame (`site-sandbox-frame`, an
 * isolated document in an opaque origin), sets each of its properties with a control made for its
 * type, gives its default slot text, and reads the events it fires. What is set is kept in the
 * address's fragment, read back as untrusted text, so a link shares it. The page sends the frame a
 * description of the preview and the page's variation, and nothing else, by `postMessage`, and
 * reads only what the frame sends back, checked against the catalogue. Without a script the
 * catalogue links to each component's reference page and says the preview needs JavaScript.
 */
@Component({ tag: "site-sandbox-page" })
export class SiteSandboxPage {
  /** The catalogue, as JSON, from the prerenderer. */
  @Prop() readonly catalogue: string = "";
  /** The labels the CMS gives the navigation's pages, as JSON, from the prerenderer. */
  @Prop() readonly navigation: string = "";

  @State() state: SandboxState | undefined;
  /** Settings of the address that were not used. */
  @State() dropped = 0;
  /** Text typed into a field, by property, while it is not a value its control takes. */
  @State() drafts: Readonly<Record<string, string>> = {};
  @State() frameShown = false;
  @State() refused = false;
  /** Whether the frame has said nothing since the page was hydrated, for longer than it should. */
  @State() frameSilent = false;
  /** The frame's height (`frame-height.ts`), from the least, which the page is prerendered with. */
  @State() sizing: FrameSizing = FIRST_SIZING;
  @State() bounds: FrameBounds = { floor: FRAME_FLOOR, cap: FRAME_FLOOR };
  @State() log: readonly LoggedEvent[] = [];

  private parsed: Catalogue | undefined;
  private frame: HTMLIFrameElement | undefined;
  private heading: HTMLElement | undefined;
  private stopVariations: (() => void) | undefined;
  private nextEventId = 0;
  private heard = false;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;

  /**
   * The component an address that names none opens: the first component, or the catalogue's first.
   */
  private firstEntry() {
    return this.parsed && (entryOf(this.parsed, FIRST_COMPONENT) ?? this.parsed.components[0]);
  }

  componentWillLoad() {
    this.parsed = readCatalogue(this.catalogue);
    const first = this.firstEntry();
    if (this.parsed === undefined || first === undefined) return;
    if (!Build.isBrowser) {
      this.state = startState(first);
      return;
    }
    const decoded = decodeState(window.location.hash, this.parsed, first);
    this.state = decoded.state;
    this.dropped = decoded.dropped;
  }

  connectedCallback() {
    if (!Build.isBrowser) return;
    this.bounds = frameBounds(document.documentElement.clientHeight);
    window.addEventListener("message", this.received);
    window.addEventListener("hashchange", this.addressChanged);
    window.addEventListener("resize", this.windowResized);
    this.stopVariations = followVariation(document.documentElement, () => {
      this.send(true);
    });
  }

  componentDidLoad() {
    this.loadFrameWhenIdle();
    this.silenceTimer = setTimeout(() => {
      if (!this.heard) this.frameSilent = true;
    }, FRAME_ANSWER_MS);
  }

  /**
   * Gives the frame its address once the page is idle, not in the prerendered page: the frame's
   * document, script and drawing then come after the page's own work, which they would otherwise
   * lengthen (the page's total blocking time went from about 205 to 65ms in Lighthouse). The frame
   * says it is ready once it listens, and the page sends it the state then. Its address is set once:
   * setting it again would load the frame again, even to the same address.
   */
  private loadFrameWhenIdle() {
    const load = () => {
      if (this.frame !== undefined && !this.frame.hasAttribute("src")) this.frame.src = FRAME_PATH;
    };
    if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: FRAME_IDLE_WAIT_MS });
    else setTimeout(load, 0);
  }

  disconnectedCallback() {
    clearTimeout(this.silenceTimer);
    window.removeEventListener("message", this.received);
    window.removeEventListener("hashchange", this.addressChanged);
    window.removeEventListener("resize", this.windowResized);
    this.stopVariations?.();
  }

  private entry(): CatalogueEntry | undefined {
    return this.parsed && this.state && entryOf(this.parsed, this.state.tag);
  }

  /**
   * Sends the frame what to draw, numbered, and measured from the frame's most height unless only
   * the slot's text changed; as a new element when it is opened, so nothing the visitor did in the
   * one drawn before stays, and otherwise as an update of it. Its origin is opaque, so no target
   * origin can name it.
   */
  private send(measure: boolean, fresh = false) {
    if (this.state === undefined) return;
    this.sizing = drawn(this.sizing, measure, this.bounds);
    this.frame?.contentWindow?.postMessage(
      sandboxMessage({
        type: "render",
        variation: getVariations(),
        preview: this.state,
        draw: this.sizing.draw,
        fresh,
      }),
      "*",
    );
  }

  /**
   * A new most is measured from: the frame is asked for its height again, and never sent the state
   * again, which would undo what the visitor did in the preview (an item opened, a box ticked, a
   * dialog closed). Before the frame has had a state, it has nothing to measure.
   */
  private readonly windowResized = () => {
    const before = this.bounds;
    this.bounds = frameBounds(document.documentElement.clientHeight);
    if (this.bounds.cap === before.cap || this.sizing.draw === 0) return;
    this.sizing = drawn(this.sizing, true, before);
    this.frame?.contentWindow?.postMessage(
      sandboxMessage({ type: "measure", draw: this.sizing.draw }),
      "*",
    );
  };

  /** Keeps a new state in the address, without a new entry in the history, and draws it. */
  private change(state: SandboxState, fresh = false) {
    const measure = fresh || !onlyTextChanged(this.state, state);
    this.state = state;
    history.replaceState(history.state, "", `#${encodeState(state)}`);
    this.send(measure, fresh);
  }

  private readonly received = (event: MessageEvent) => {
    const entry = this.entry();
    // Only the preview frame, in its opaque origin, is heard.
    if (
      entry === undefined ||
      event.source !== this.frame?.contentWindow ||
      event.origin !== "null"
    ) {
      return;
    }
    const message = readFrameMessage(event.data, entry);
    if (message !== undefined) {
      this.heard = true;
      this.frameSilent = false;
    }
    switch (message?.type) {
      case "ready":
        this.send(true);
        break;
      case "rendered":
        this.frameShown = true;
        this.refused = false;
        break;
      case "refused":
        this.refused = true;
        break;
      case "size":
        this.sizing = reported(this.sizing, message, this.bounds);
        break;
      case "event":
        this.log = [
          ...this.log.slice(1 - LOG_SIZE),
          { id: (this.nextEventId += 1), name: message.name, detail: message.detail },
        ];
        break;
      default:
        break;
    }
  };

  private readonly addressChanged = () => {
    const first = this.firstEntry();
    if (this.parsed === undefined || first === undefined) return;
    const decoded = decodeState(window.location.hash, this.parsed, first);
    this.open(decoded.state, decoded.dropped);
    this.heading?.focus();
  };

  /**
   * Opens a state of another component, or the same one anew, drawn as a new element: nothing typed
   * or done in the preview is kept, even where the state is the one already open, and the log is
   * kept only for the same component.
   */
  private open(state: SandboxState, dropped = 0) {
    if (state.tag !== this.state?.tag) this.log = [];
    this.drafts = {};
    this.dropped = dropped;
    this.change(state, true);
  }

  /** Opens a component of the catalogue in the workbench, and takes the visitor there. */
  private tryComponent(entry: CatalogueEntry) {
    this.open(startState(entry));
    this.heading?.scrollIntoView({ block: "start" });
    this.heading?.focus({ preventScroll: true });
  }

  private readonly chooseComponent = (event: CustomEvent<{ readonly value: string }>) => {
    const entry = this.parsed && entryOf(this.parsed, event.detail.value);
    if (entry !== undefined && entry.tag !== this.state?.tag) this.open(startState(entry));
  };

  /**
   * Makes an edit from a control, which names the component whose control made it: every edit goes
   * through editState, which starts from the state as it is now (an edit can come before the page has
   * drawn the one before it), drops one from a control of a component no longer open, and never
   * makes a state the catalogue refuses. A text a property's control refuses is kept as a draft.
   */
  private edit(edit: StateEdit, draft?: string) {
    if (this.parsed === undefined) return;
    const next = editState(this.state, edit, this.parsed);
    if (next === undefined) return;
    if (edit.kind === "prop") {
      const drafts = Object.fromEntries(
        Object.entries(this.drafts).filter(([name]) => name !== edit.name),
      );
      this.drafts = draft === undefined ? drafts : { ...drafts, [edit.name]: draft };
    }
    this.change(next);
  }

  private setProp(tag: string, prop: ControlledProp, value: PropValue | undefined, draft?: string) {
    this.edit({ tag, kind: "prop", name: prop.name, value }, draft);
  }

  /**
   * Text typed for a property: its value when the control takes it, unset when empty or refused, so
   * a refused text never leaves the part of it typed before it was refused (`javascript` before
   * `javascript:`) drawn.
   */
  private typed(tag: string, prop: ControlledProp, text: string) {
    const value: unknown = prop.control.kind === "number" ? Number(text) : text;
    if (text === "") this.setProp(tag, prop, undefined);
    else if (fitsControl(prop.control, value) && text.trim() !== "") {
      this.setProp(tag, prop, value);
    } else this.setProp(tag, prop, undefined, text);
  }

  private readonly reset = () => {
    const entry = this.entry();
    if (entry !== undefined) this.open(startState(entry));
  };

  private renderControl(prop: ControlledProp, state: SandboxState) {
    const { control } = prop;
    const value = state.props[prop.name];
    const hint = defaultHint(prop);
    switch (control.kind) {
      case "boolean":
        return (
          <idg-checkbox
            class="sandbox-control"
            checked={value === true || (value === undefined && control.default === true)}
            accessible-description={hint}
            onIdgChange={(event: CustomEvent<{ readonly checked: boolean }>) => {
              this.setProp(state.tag, prop, event.detail.checked);
            }}
          >
            {prop.name}
          </idg-checkbox>
        );
      case "choice": {
        const index = control.options.findIndex((option) => option === value);
        return (
          <idg-field class="sandbox-control" label={prop.name} hint={hint}>
            <idg-select
              value={index < 0 ? UNSET : String(index)}
              onIdgChange={(event: CustomEvent<{ readonly value: string }>) => {
                const chosen = control.options[Number(event.detail.value)];
                this.setProp(state.tag, prop, event.detail.value === UNSET ? undefined : chosen);
              }}
            >
              {index < 0 || control.optional ? (
                <option value={UNSET} selected={index < 0}>
                  Not set
                </option>
              ) : null}
              {control.options.map((option, position) => (
                <option value={String(position)} selected={position === index}>
                  {optionLabel(option, control.pictures === true)}
                </option>
              ))}
            </idg-select>
          </idg-field>
        );
      }
      case "number":
      case "text": {
        const draft = this.drafts[prop.name];
        const kind = control.kind === "number" ? "number" : control.url;
        return (
          <idg-field
            class="sandbox-control"
            label={prop.name}
            hint={hint}
            {...(draft !== undefined && kind !== undefined ? { error: INVALID[kind] } : {})}
          >
            <idg-input
              type={control.kind === "number" ? "number" : "text"}
              value={draft ?? shown(value)}
              maxlength={SANDBOX_LIMITS.text}
              invalid={draft !== undefined}
              onIdgInput={(event: CustomEvent<{ readonly value: string }>) => {
                this.typed(state.tag, prop, event.detail.value);
              }}
            />
          </idg-field>
        );
      }
    }
  }

  private renderSlot(entry: CatalogueEntry, state: SandboxState) {
    const named =
      entry.namedSlots.length === 0 ? null : (
        <p class="sandbox-note">
          Its named slots ({entry.namedSlots.join(", ")}) are left empty here.
        </p>
      );
    if (!entry.defaultSlot) {
      return [<p class="sandbox-note">It has no default slot.</p>, named];
    }
    return [
      <idg-field class="sandbox-control" label="Default slot" hint="Set as text, never as markup.">
        {/* One line, as the slot's text is drawn; and a prerendered input shows its value, which a
            prerendered idg-textarea does not until it has run. */}
        <idg-input
          value={state.slot}
          maxlength={SANDBOX_LIMITS.slot}
          onIdgInput={(event: CustomEvent<{ readonly value: string }>) => {
            this.edit({ tag: state.tag, kind: "slot", text: event.detail.value });
          }}
        />
      </idg-field>,
      named,
    ];
  }

  private renderEvents(entry: CatalogueEntry) {
    if (entry.events.length === 0) {
      return <p class="sandbox-note">It declares no events.</p>;
    }
    return [
      <p class="sandbox-note">
        Listening for{" "}
        {entry.events.map((event, index) => [index === 0 ? "" : ", ", <code>{event.name}</code>])}.
      </p>,
      // The log's role is on a wrapper: on the list itself it would take away the list's own.
      <div class="sandbox-log" role="log" aria-label="Events fired" tabindex={0}>
        {this.log.length === 0 ? (
          <p class="sandbox-log-empty">No events yet.</p>
        ) : (
          <ol>
            {this.log.map((logged) => (
              <li key={logged.id}>
                <code>{logged.name}</code> <span class="sandbox-log-detail">{logged.detail}</span>
              </li>
            ))}
          </ol>
        )}
      </div>,
      <idg-button
        variant="secondary"
        size="sm"
        unavailable={this.log.length === 0}
        onClick={() => {
          this.log = [];
        }}
      >
        Clear the log
      </idg-button>,
    ];
  }

  private renderWorkbench(catalogue: Catalogue, entry: CatalogueEntry, state: SandboxState) {
    const groups = [...new Set(catalogue.components.map((component) => component.group))];
    return (
      <section class="sandbox-workbench needs-script" aria-labelledby="workbench-title">
        <div class="sandbox-head">
          <h2
            id="workbench-title"
            tabindex={-1}
            ref={(element) => {
              this.heading = element;
            }}
          >
            <code>{entry.tag}</code>
          </h2>
          <p class="sandbox-summary">
            {entry.summary} <a href={componentPath(entry.tag)}>Its reference page</a>
          </p>
          {/* The chosen option is marked as well as given as the value, so the prerendered page shows
              it before the select has run. */}
          <idg-field class="sandbox-picker" label="Component">
            <idg-select value={entry.tag} onIdgChange={this.chooseComponent}>
              {groups.map((group) => (
                <optgroup label={group}>
                  {catalogue.components
                    .filter((component) => component.group === group)
                    .map((component) => (
                      <option value={component.tag} selected={component.tag === entry.tag}>
                        {component.tag}
                      </option>
                    ))}
                </optgroup>
              ))}
            </idg-select>
          </idg-field>
          <p class="sandbox-address-note" role="status" hidden={this.dropped === 0}>
            {this.dropped === 0
              ? ""
              : `${plural(this.dropped, "setting")} in the address could not be used and ${this.dropped === 1 ? "was" : "were"} left out.`}
          </p>
        </div>
        <div
          class={{
            "sandbox-stage": true,
            "is-shown": this.frameShown,
            "is-measuring": this.sizing.measuring,
          }}
          // While the frame is measured at its most, the stage keeps the height it showed.
          style={
            this.sizing.measuring
              ? { blockSize: `${String(shownHeight(this.sizing, this.bounds))}px` }
              : undefined
          }
        >
          <iframe
            class="sandbox-frame"
            // No address until the page is idle (loadFrameWhenIdle).
            sandbox="allow-scripts"
            title={`Preview of ${entry.tag}`}
            height={String(frameHeight(this.sizing, this.bounds))}
            ref={(element) => {
              this.frame = element;
            }}
          />
          <p class="sandbox-stage-note" aria-hidden={this.frameShown ? "true" : undefined}>
            {this.refused
              ? "The preview could not draw these settings."
              : this.frameSilent
                ? "The preview has not started: it needs a browser that runs scripts in a sandboxed frame. Each component's reference page shows it with an example."
                : "Loading the preview…"}
          </p>
        </div>
        <div class="sandbox-panels">
          <section class="sandbox-panel" aria-labelledby="sandbox-properties">
            <h3 id="sandbox-properties">Properties</h3>
            {entry.props.length === 0 ? (
              <p class="sandbox-note">No property of it can be set here.</p>
            ) : (
              <div class="sandbox-controls">
                {entry.props.map((prop) => this.renderControl(prop, state))}
              </div>
            )}
            <idg-button variant="secondary" size="sm" onClick={this.reset}>
              Start again
            </idg-button>
            {entry.uncontrolled.length === 0 ? null : (
              <div class="sandbox-uncontrolled">
                <h4>Set from a script</h4>
                <dl>
                  {entry.uncontrolled.map((prop) => [
                    <dt>
                      <code>{prop.name}</code>
                    </dt>,
                    <dd>{prop.reason}</dd>,
                  ])}
                </dl>
              </div>
            )}
          </section>
          <section class="sandbox-panel" aria-labelledby="sandbox-slots">
            <h3 id="sandbox-slots">Content</h3>
            {this.renderSlot(entry, state)}
          </section>
          <section class="sandbox-panel" aria-labelledby="sandbox-events">
            <h3 id="sandbox-events">Events</h3>
            {this.renderEvents(entry)}
          </section>
          <AccessibilityNotes entry={entry} />
        </div>
        <site-sandbox-snippets-gate entry={entry} state={state} />
      </section>
    );
  }

  private renderCatalogue(catalogue: Catalogue) {
    const groups = [...new Set(catalogue.components.map((component) => component.group))];
    return (
      <section class="sandbox-catalogue" aria-labelledby="catalogue-title">
        <h2 id="catalogue-title">Every component</h2>
        <p>
          {plural(catalogue.components.length, "component")} in {plural(groups.length, "group")},
          from the library's own documentation. Each name leads to its reference page.
        </p>
        {groups.map((group) => (
          <section class="sandbox-group" aria-label={group}>
            <h3>{group}</h3>
            <ul class="sandbox-catalogue-list">
              {catalogue.components
                .filter((component) => component.group === group)
                .map((component) => (
                  <li>
                    <a href={componentPath(component.tag)}>
                      <code>{component.tag}</code>
                    </a>
                    <span class="sandbox-catalogue-summary">{component.summary}</span>
                    {/* A native button in idg-button's small ghost look (made from its own rules and
                        written at the head of the sandbox's stylesheet): 62 components of a button would each hydrate as the page
                        loads, the most of its blocking time. */}
                    <button
                      type="button"
                      class="needs-script sandbox-try idg-button-look idg-button-look-sm idg-button-look-ghost"
                      onClick={() => {
                        this.tryComponent(component);
                      }}
                    >
                      <span class="idg-button-look-label">
                        Try<span class="visually-hidden"> {component.tag}</span>
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </section>
    );
  }

  render() {
    const catalogue = this.parsed;
    const state = this.state;
    const entry = this.entry();
    return (
      <SiteShell current="/sandbox/" navigation={this.navigation}>
        <div slot="hero" class="page-hero">
          <p class="eyebrow">Sandbox</p>
          <h1 id="page-title">Sandbox</h1>
          <p class="lede">
            Try every component in a frame of its own: set its properties, give it text and watch
            the events it fires. The address keeps what you set, so a link shares it.
          </p>
        </div>
        <div class="sandbox">
          <p class="sandbox-script-note">
            The live preview needs JavaScript. Every component below links to its reference page,
            which shows it with an example.
          </p>
          {catalogue === undefined || state === undefined || entry === undefined ? (
            <p class="sandbox-note">The catalogue could not be read, so there is nothing to try.</p>
          ) : (
            [this.renderWorkbench(catalogue, entry, state), this.renderCatalogue(catalogue)]
          )}
        </div>
      </SiteShell>
    );
  }
}

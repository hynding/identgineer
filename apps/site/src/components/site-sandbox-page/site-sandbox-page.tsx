import { Build, Component, Prop, State, h } from "@stencil/core";
import { getVariations } from "@identgineer/variations";
import { componentPath } from "../../routes";
import {
  SANDBOX_LIMITS,
  entryOf,
  fitsControl,
  holdsControl,
  isWellFormed,
  readCatalogue,
  type Catalogue,
  type CatalogueEntry,
  type CatalogueSlot,
  type ControlledProp,
  type PropValue,
  type UrlKind,
} from "../../sandbox/catalogue";
import {
  FRAME_FLOOR,
  drawn,
  frameBounds,
  frameHeight,
  shownHeight,
  type FrameBounds,
} from "../../sandbox/frame-height";
import { FIRST_VIEW, sideOf, viewAfter, type FrameView } from "../../sandbox/frame-sides";
import { COMPARE_MARK } from "../../sandbox/compare-mark";
import {
  PRESET_WIDTHS,
  WIDTH_MAX,
  WIDTH_MIN,
  parseWidth,
  shownVariation,
  variationChoices,
  type PreviewVariation,
  type VariationChoice,
} from "../../sandbox/preview-look";
import { describeLook } from "../../sandbox/inspector/describe-look";
import { readFrameMessage, sandboxMessage } from "../../sandbox/protocol";
import { renderMessage } from "../../sandbox/render-message";
import {
  blockOf,
  newBlock,
  nodesToFill,
  type BlockEdit,
  type BlockView,
} from "../../sandbox/slot-blocks";
import {
  CONTENT_LIMITS,
  SLOT_CONTENT,
  TEXT,
  contentSize,
  propsOfElement,
  type SlotNode,
} from "../../sandbox/slot-content";
import {
  decodeState,
  encodeState,
  frameState,
  onlyInspectChanged,
  onlyTextChanged,
  startState,
  tryEdit,
  withInspectOf,
  withLookOf,
  type EditRefusal,
  type FrameSide,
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
/** The events the log keeps of each look, the newest last. */
const LOG_SIZE = 50;

const FRAME_PATH = "/sandbox/frame/";
const UNSET = "unset";
/** The width choice's option for a width that is none of the presets, which is no choice to make. */
const CUSTOM_WIDTH = "custom";
const BAR_CONTROLS = variationChoices();

/** The compare view's frames, the first always there. */
const SIDES: readonly FrameSide[] = ["first", "second"];

interface LoggedEvent {
  readonly id: number;
  readonly name: string;
  readonly detail: string;
  /** The frame it came from, said while the preview is compared. */
  readonly side?: FrameSide;
}

/** What a field shows while a visitor types a value its control does not take. */
const INVALID: Readonly<Record<"number" | UrlKind, string>> = {
  number: `A number from -${String(SANDBOX_LIMITS.number)} to ${String(SANDBOX_LIMITS.number)}.`,
  link: "An http or https address, or one relative to the site. Other schemes are not taken.",
};

/**
 * What the bounds of text count: a character outside the first 65,536 of Unicode, as most emoji
 * are, takes two of the units a script's string and an address count, and the bounds count those.
 */
const TWO_UNITS = "and some characters, such as emoji, count as two";

/** Why a text typed in the width field is not used. */
const WIDTH_REFUSED = `Not used: a whole number of pixels from ${String(WIDTH_MIN)} to ${String(WIDTH_MAX)}. The preview keeps the width it has.`;

/** Why an edit was not made, or a block cannot be added, by the bound it would pass. */
const REFUSED: Readonly<Record<Exclude<EditRefusal, "gone">, string>> = {
  nodes: `The slots hold at most ${String(CONTENT_LIMITS.nodes)} blocks and pieces of text, all of them together.`,
  text: `A text holds at most ${String(CONTENT_LIMITS.text)} characters, ${TWO_UNITS}.`,
  characters: `The slots hold at most ${String(CONTENT_LIMITS.characters)} characters of text and properties, all of them together, ${TWO_UNITS}.`,
  depth: `Elements go at most ${String(CONTENT_LIMITS.depth)} deep.`,
  address: `The address of this state would be longer than the ${String(SANDBOX_LIMITS.fragment)} characters a link keeps; letters outside a to z and other symbols take more of it.`,
  unpaired: "It holds half of a character, which a link cannot keep.",
  control: "It holds a control character, which a link cannot keep.",
};

/** A field's element, whose shown value the page puts back when an edit typed into it is not made. */
type FieldElement = EventTarget & { value: string };

/** What a choice's option is called: a sample picture by its name, empty text said as such. */
function optionLabel(option: string | number, pictures: boolean): string {
  if (pictures && typeof option === "string") {
    const name = option.slice(option.lastIndexOf("/") + 1).replace(/\.svg$/, "");
    return `Sample picture: ${name.replace("portrait-", "")} portrait`;
  }
  return option === "" ? "(empty text)" : String(option);
}

/** What the choice of a block to add calls each node a slot can take. */
const NODE_NAMES: Readonly<Record<string, string>> = {
  [TEXT]: "Text",
  strong: "strong: important text",
  em: "em: emphasised text",
  code: "code: a piece of code",
  span: "span: a run of text",
  br: "br: a line break",
  p: "p: a paragraph",
  ul: "ul: a list",
  ol: "ol: a numbered list",
};

/** A slot as the editor names it: the default slot, or a named one by its name. */
function slotLabel(slot: CatalogueSlot, start = true): string {
  if (slot.name === "") return start ? "Default slot" : "default slot";
  const name = start ? `${slot.name.charAt(0).toUpperCase()}${slot.name.slice(1)}` : slot.name;
  return `${name} slot`;
}

/**
 * Puts focus on a control of the library: its own method where it has one (a field), else the
 * native control inside it (a button), else itself.
 */
function focusControl(element: Element | null | undefined) {
  if (!(element instanceof HTMLElement)) return;
  const control = element as HTMLElement & { setFocus?: () => Promise<void> };
  if (typeof control.setFocus === "function") {
    void control.setFocus();
    return;
  }
  const inner = element.shadowRoot?.querySelector<HTMLElement>("button, a[href], input, textarea");
  (inner ?? element).focus();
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
 * Text typed for a property, as what to set it to: its value when the control takes it, unset when
 * empty, and unset with the text kept as a draft when the control refuses it. A text holding half
 * of a character is set as it is, for the edit to be refused whole (`tryEdit`) and the property to
 * keep its value, as a text field's is: unset with a draft, it would lose the value for a character
 * no address can keep.
 */
function typedValue(
  prop: ControlledProp,
  text: string,
  set: (value: PropValue | undefined, draft?: string) => void,
) {
  const value: unknown = prop.control.kind === "number" ? Number(text) : text;
  if (text === "") set(undefined);
  else if (!isWellFormed(text) || holdsControl(text)) set(text);
  else if (fitsControl(prop.control, value) && text.trim() !== "") set(value);
  else set(undefined, text);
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
  /** Text typed in the width field while it is not a width: the preview keeps the width it had. */
  @State() widthDraft: string | undefined;
  /**
   * What the page shows of the preview's frame: whether it has drawn, refused or not started, and
   * its height (`frame-height.ts`), from the least, which the page is prerendered with.
   */
  @State() first: FrameView = FIRST_VIEW;
  /** The same of the compare view's second frame, only while the preview is compared. */
  @State() second: FrameView | undefined;
  /** How many times the page's own look has changed, which the inspector, open, shows the tokens in. */
  @State() appearance = 0;
  @State() bounds: FrameBounds = { floor: FRAME_FLOOR, cap: FRAME_FLOOR };
  @State() log: readonly LoggedEvent[] = [];
  /** Text typed for a property of a component in a slot's block, by slot, block and property. */
  @State() blockDrafts: Readonly<Record<string, string>> = {};
  /** The kind of block each slot's editor would add next, by slot. */
  @State() addChoices: Readonly<Record<string, string>> = {};
  /**
   * What the last change of a slot's blocks did, or why an edit was not made, said in the Content
   * panel's live region; its number is new with each, so the same words said again are said again.
   */
  @State() announcement: { readonly text: string; readonly id: number } = { text: "", id: 0 };
  /**
   * The last edit not made, by the control it came from, and why: the control shows its value as
   * the state holds it, and the reason beside it, until an edit is made.
   */
  @State() refusal: { readonly control: string; readonly text: string } | undefined;

  /**
   * How many states the page has opened, by an address, a component chosen or a reset. Each control
   * keeps the count it was drawn at, and an edit from one drawn before the latest opening is dropped
   * whole (`tryEdit`): the state opened is the one to show, so an edit the visitor made to the one
   * before is not written over it, even where a control of the same name or a block of the same kind
   * is in its place.
   */
  private generation = 0;
  private parsed: Catalogue | undefined;
  /** The frame of each side there is; the second only while it is drawn. */
  private readonly frames: Record<FrameSide, HTMLIFrameElement | undefined> = {
    first: undefined,
    second: undefined,
  };
  private heading: HTMLElement | undefined;
  private stopVariations: (() => void) | undefined;
  private nextEventId = 0;
  /** Each side heard from since it was given its address. */
  private readonly heard = new Set<FrameSide>();
  private readonly silenceTimers: Partial<Record<FrameSide, ReturnType<typeof setTimeout>>> = {};
  /** Whether the page has loaded, after which a frame drawn is given its address when the page is idle. */
  private loaded = false;
  /** What to focus once the blocks are drawn again after a block was added, moved or removed. */
  private focusNext:
    { readonly slot: string; readonly index: number; readonly action: string } | undefined;
  /**
   * Each slot's blocks by a key of their own, in the order of the slot's nodes. An edit names the
   * block it was made in by its key and reaches that block wherever it is now, or nothing once it
   * is gone, even from a control fired before the editor was drawn again, whose place may no longer
   * be what it shows. The keys follow each block added, moved and removed; a slot whose blocks are
   * no longer as many as its keys, as after another state was opened, gets new ones.
   */
  private readonly blockKeys = new Map<string, readonly number[]>();
  /** The key of each empty slot's unsaved text block, which the block keeps once typed into. */
  private readonly emptyKeys = new Map<string, number>();
  private lastKey = 0;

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
    if (decoded.state.compare !== undefined) this.second = FIRST_VIEW;
  }

  connectedCallback() {
    if (!Build.isBrowser) return;
    this.bounds = frameBounds(document.documentElement.clientHeight);
    window.addEventListener("message", this.received);
    window.addEventListener("hashchange", this.addressChanged);
    window.addEventListener("resize", this.windowResized);
    this.stopVariations = followVariation(document.documentElement, () => {
      for (const side of SIDES) this.send(side, true);
      this.appearance += 1;
    });
  }

  /**
   * The root's compare mark (`COMPARE_MARK`), which the head's script sets from the address before
   * the first paint and the stylesheet holds the second look's place by, is the page's state from
   * the first render on: set while the second look is drawn and taken off while it is not, before
   * the render that draws or removes it, so no place is held for a look that is not drawn.
   */
  componentWillRender() {
    const root = document.documentElement;
    if (this.second === undefined) root.removeAttribute(COMPARE_MARK);
    else root.setAttribute(COMPARE_MARK, "");
  }

  componentDidLoad() {
    this.loaded = true;
    for (const side of SIDES) this.loadFrameWhenIdle(side);
  }

  /**
   * Gives a frame its address once the page is idle, not in the prerendered page: the frame's
   * document, script and drawing then come after the page's own work, which they would otherwise
   * lengthen (the page's total blocking time went from about 205 to 65ms in Lighthouse). The frame
   * says it is ready once it listens, and the page sends it the state then. Its address is set once:
   * setting it again would load the frame again, even to the same address. A frame that says nothing
   * for a while after that is said not to have started.
   */
  private loadFrameWhenIdle(side: FrameSide) {
    const frame = this.frames[side];
    if (frame === undefined) return;
    clearTimeout(this.silenceTimers[side]);
    this.heard.delete(side);
    this.silenceTimers[side] = setTimeout(() => {
      const view = this.viewOf(side);
      if (!this.heard.has(side) && view !== undefined)
        this.setView(side, { ...view, silent: true });
    }, FRAME_ANSWER_MS);
    const load = () => {
      if (this.frames[side] === frame && !frame.hasAttribute("src")) frame.src = FRAME_PATH;
    };
    if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: FRAME_IDLE_WAIT_MS });
    else setTimeout(load, 0);
  }

  /**
   * Keeps the frame element of a side as it is drawn, or gone, and gives a new one drawn once the
   * page has loaded its address (the second frame, as the compare view is turned on).
   */
  private frameDrawn(side: FrameSide, element: HTMLIFrameElement | undefined) {
    const before = this.frames[side];
    if (element === before) return;
    if (element === undefined) {
      this.frames[side] = undefined;
      clearTimeout(this.silenceTimers[side]);
      return;
    }
    this.frames[side] = element;
    if (this.loaded) this.loadFrameWhenIdle(side);
  }

  private viewOf(side: FrameSide): FrameView | undefined {
    return side === "first" ? this.first : this.second;
  }

  /** Sets a side's view; the second's only while the preview is compared. */
  private setView(side: FrameSide, view: FrameView) {
    if (side === "first") this.first = view;
    else if (this.second !== undefined) this.second = view;
  }

  disconnectedCallback() {
    document.documentElement.removeAttribute(COMPARE_MARK);
    for (const side of SIDES) clearTimeout(this.silenceTimers[side]);
    window.removeEventListener("message", this.received);
    window.removeEventListener("hashchange", this.addressChanged);
    window.removeEventListener("resize", this.windowResized);
    this.stopVariations?.();
  }

  private entry(): CatalogueEntry | undefined {
    return this.parsed && this.state && entryOf(this.parsed, this.state.tag);
  }

  /**
   * Sends a frame what it draws (`frameState`: the component in that frame's own look), numbered,
   * and measured from the frame's most height unless only the slot's text changed; as a new element
   * when it is opened, so nothing the visitor did in the one drawn before stays, and otherwise as an
   * update of it. Its origin is opaque, so no target origin can name it.
   */
  private send(side: FrameSide, measure: boolean, fresh = false) {
    const state = this.state === undefined ? undefined : frameState(this.state, side);
    const view = this.viewOf(side);
    if (state === undefined || view === undefined) return;
    const sizing = drawn(view.sizing, measure, this.bounds);
    this.setView(side, { ...view, sizing });
    this.frames[side]?.contentWindow?.postMessage(
      renderMessage(getVariations(), state, sizing.draw, fresh),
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
    if (this.bounds.cap === before.cap) return;
    for (const side of SIDES) {
      const view = this.viewOf(side);
      if (view === undefined || view.sizing.draw === 0) continue;
      const sizing = drawn(view.sizing, true, before);
      this.setView(side, { ...view, sizing });
      this.frames[side]?.contentWindow?.postMessage(
        sandboxMessage({ type: "measure", draw: sizing.draw }),
        "*",
      );
    }
  };

  /**
   * Keeps a new state in the address, without a new entry in the history, and draws it: each frame
   * is sent what it draws where that changed (a frame's look, the component, its properties or
   * content), or where the compare view was turned on or off, which changes the first frame's width.
   */
  private change(state: SandboxState, fresh = false) {
    const before = this.state;
    // Opening the inspector changes nothing a frame draws: none is asked to draw or measure again.
    const quiet = !fresh && onlyInspectChanged(before, state);
    const toggled = (before?.compare === undefined) !== (state.compare === undefined);
    if (toggled) this.second = state.compare === undefined ? undefined : FIRST_VIEW;
    this.state = state;
    history.replaceState(history.state, "", `#${encodeState(state)}`);
    if (quiet) return;
    for (const side of SIDES) {
      const next = frameState(state, side);
      const previous = before === undefined ? undefined : frameState(before, side);
      if (next === undefined) continue;
      const same = previous !== undefined && encodeState(previous) === encodeState(next);
      if (fresh || toggled || !same) {
        this.send(side, fresh || toggled || !onlyTextChanged(previous, next), fresh);
      }
    }
  }

  /**
   * Hears each frame by its window alone: a message is the frame's whose window sent it, in the
   * opaque origin, and changes that frame's view and nothing of the other's; any other window is not
   * heard, nor a message that is not one of the protocol's for the component open.
   */
  private readonly received = (event: MessageEvent) => {
    const entry = this.entry();
    const side = sideOf(event.source, event.origin, {
      first: this.frames.first?.contentWindow,
      second: this.frames.second?.contentWindow,
    });
    const view = side === undefined ? undefined : this.viewOf(side);
    if (entry === undefined || side === undefined || view === undefined) return;
    const message = readFrameMessage(event.data, entry);
    if (message === undefined) return;
    this.heard.add(side);
    this.setView(side, viewAfter(view, message, this.bounds));
    if (message.type === "ready") this.send(side, true);
    else if (message.type === "event") {
      const logged = { id: (this.nextEventId += 1), name: message.name, detail: message.detail };
      // Each look keeps its own last events, so a busy one does not push the other's out.
      const own = this.log.filter((kept) => (kept.side ?? "first") === side);
      const dropped = own.length < LOG_SIZE ? undefined : own[0];
      this.log = [
        ...this.log.filter((kept) => kept !== dropped),
        this.second === undefined ? logged : { ...logged, side },
      ];
      if (message.name === "idgClose") this.closed(entry);
    }
  };

  /**
   * An element opened by its `open` property and closed inside the preview (a dialog has nothing
   * there to open it again) has the property read back, so its control says so and opens it again.
   */
  private closed(entry: CatalogueEntry) {
    const prop = entry.props.find(({ name }) => name === "open");
    const state = this.state;
    if (prop?.control.kind !== "boolean" || state?.props.open !== true) return;
    this.setProp(
      state.tag,
      this.generation,
      prop,
      prop.control.default === undefined ? undefined : false,
    );
  }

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
    // Every control drawn until now is of the state before: its edits are dropped from now on.
    this.generation += 1;
    if (state.tag !== this.state?.tag) {
      this.log = [];
      this.blockKeys.clear();
      this.emptyKeys.clear();
    }
    // The same component's blocks keep their keys where a slot holds as many as before, so a
    // block's properties left open stay open where the same element is in its place; the drafts
    // typed for those keys belong to the state before, and go.
    this.drafts = {};
    this.widthDraft = undefined;
    this.blockDrafts = {};
    this.refusal = undefined;
    this.announce("");
    this.dropped = dropped;
    this.change(state, true);
  }

  /** Opens a component of the catalogue in the workbench, and takes the visitor there. */
  private tryComponent(entry: CatalogueEntry) {
    this.open(withLookOf(startState(entry), this.state));
    this.heading?.scrollIntoView({ block: "start" });
    this.heading?.focus({ preventScroll: true });
  }

  private readonly chooseComponent = (event: CustomEvent<{ readonly value: string }>) => {
    const entry = this.parsed && entryOf(this.parsed, event.detail.value);
    // How the preview is seen is the visitor's choice of viewport, not the component's: it is kept.
    if (entry !== undefined && entry.tag !== this.state?.tag) {
      this.open(withLookOf(startState(entry), this.state));
    }
  };

  private announce(text: string) {
    this.announcement = { text, id: this.announcement.id + 1 };
  }

  /**
   * Makes an edit from a control, which names the component whose control made it, and whether it
   * was made: every edit goes through `tryEdit`, which starts from the state as it is now (an edit
   * can come before the page has drawn the one before it), drops one from a control drawn before
   * the state now open was opened or of a block no longer there, refuses one past a bound, and
   * never makes a state the catalogue
   * refuses. An edit past a bound is not made in part: the control (`control`, its name for the
   * refusal) is told why, and shows the value the state holds again. A text a property's control
   * refuses is kept as a draft.
   */
  private edit(edit: StateEdit, control: string, draft?: string): boolean {
    if (this.parsed === undefined) return false;
    const outcome = tryEdit(this.state, edit, this.parsed, this.generation);
    if (!("state" in outcome)) {
      if (outcome.refused !== "gone") {
        this.refusal = { control, text: `Not made. ${REFUSED[outcome.refused]}` };
      }
      return false;
    }
    this.refusal = undefined;
    if (edit.kind === "width-refused") {
      // The field's alert is announced when its text appears; one more refusal leaves its text as
      // it is, so that one is said again here.
      if (this.widthDraft !== undefined) this.announce(WIDTH_REFUSED);
      this.widthDraft = edit.text;
      return true;
    }
    if (edit.kind === "prop") {
      const drafts = Object.fromEntries(
        Object.entries(this.drafts).filter(([name]) => name !== edit.name),
      );
      this.drafts = draft === undefined ? drafts : { ...drafts, [edit.name]: draft };
    }
    this.change(outcome.state);
    return true;
  }

  /** The refusal to show at a control, if the last edit not made came from it. */
  private refusalAt(control: string): string | undefined {
    return this.refusal?.control === control ? this.refusal.text : undefined;
  }

  private setProp(
    tag: string,
    drawnIn: number,
    prop: ControlledProp,
    value: PropValue | undefined,
    draft?: string,
  ): boolean {
    return this.edit(
      { tag, drawnIn, kind: "prop", name: prop.name, value },
      `prop/${prop.name}`,
      draft,
    );
  }

  /**
   * Text typed for a property, set as `typedValue` gives it: its value when the control takes it,
   * unset when empty, and unset with the text kept as a draft when the control refuses it, so a
   * refused text never leaves the part of it typed before it was refused (`javascript` before
   * `javascript:`) drawn; a text holding half of a character is refused whole, and the property
   * keeps its value.
   */
  private typed(tag: string, drawnIn: number, prop: ControlledProp, text: string): boolean {
    let made = false;
    typedValue(prop, text, (value, draft) => {
      made = this.setProp(tag, drawnIn, prop, value, draft);
    });
    return made;
  }

  private readonly reset = () => {
    const entry = this.entry();
    if (entry !== undefined) this.open(withInspectOf(startState(entry), this.state));
  };

  /** Opens or closes the inspector as the visitor does, and puts the disclosure back where an edit is not made. */
  private readonly inspectToggled = (event: Event) => {
    const disclosure = event.currentTarget as HTMLDetailsElement;
    const state = this.state;
    if (state === undefined || (state.inspect === true) === disclosure.open) return;
    const open = disclosure.open;
    if (this.edit({ tag: state.tag, drawnIn: this.generation, kind: "inspect", open }, "inspect")) {
      return;
    }
    disclosure.open = !open;
    const refused = this.refusalAt("inspect");
    if (refused !== undefined) this.announce(refused);
  };

  /**
   * Makes an edit of the preview's look, through `tryEdit` like any other, and says what it did in
   * the panel's live region. One not made puts the control back to what the state holds (`undo`),
   * with the reason beside it if there is one.
   */
  private editLook(edit: StateEdit, control: string, said: string, undo: () => void): boolean {
    const made = this.edit(edit, control);
    if (made) this.announce(said);
    else undo();
    return made;
  }

  /**
   * One axis (or the scheme) of the preview's variation, or of the compare view's second look
   * (`second`): a choice of "Follow the page", which is the default and sets nothing, or a value of
   * the registry.
   */
  private renderLookChoice(choice: VariationChoice, state: SandboxState, second = false) {
    const drawnIn = this.generation;
    const control = `${second ? "second" : "look"}/${choice.key}`;
    const refused = this.refusalAt(control);
    const lookOf = (from: SandboxState | undefined) =>
      second ? from?.compare?.variation : from?.variation;
    const value = lookOf(state)?.[choice.key];
    const held = () => lookOf(this.state)?.[choice.key] ?? UNSET;
    const label = second ? choice.label.replace("Preview", "Second") : choice.label;
    return (
      <idg-field
        class="sandbox-control"
        label={label}
        {...(refused === undefined ? {} : { error: refused })}
      >
        <idg-select
          size="sm"
          value={value ?? UNSET}
          onIdgChange={(event: CustomEvent<{ readonly value: string }>) => {
            const next = event.detail.value === UNSET ? undefined : event.detail.value;
            const named = choice.options.find((option) => option.value === next)?.label;
            const edit: StateEdit = {
              tag: state.tag,
              drawnIn,
              kind: "variation",
              key: choice.key,
              value: next,
            };
            this.editLook(
              second ? { ...edit, second } : edit,
              control,
              `${label}: ${named ?? "follows the page"}.`,
              () => {
                (event.target as FieldElement).value = held();
              },
            );
          }}
        >
          <option value={UNSET} selected={value === undefined}>
            Follow the page
          </option>
          {choice.options.map((option) => (
            <option value={option.value} selected={option.value === value}>
              {option.label}
            </option>
          ))}
        </idg-select>
      </idg-field>
    );
  }

  /** Sets the preview's width, or fit with none, and takes back what was typed that was no width. */
  private setWidth(
    tag: string,
    drawnIn: number,
    width: number | undefined,
    control: string,
    undo: () => void,
  ) {
    const said = width === undefined ? "fit to the stage" : `${String(width)} pixels`;
    const edit: StateEdit = { tag, drawnIn, kind: "width", value: width };
    if (this.editLook(edit, control, `Preview width: ${said}.`, undo)) {
      this.widthDraft = undefined;
    }
  }

  /**
   * The preview's width: a choice of the presets and fit, which is the default, and a field for any
   * whole number of CSS pixels in range. What is typed in the field is applied when it is committed
   * (Enter, or leaving the field), never as it is typed, so that no prefix of a width is ever
   * taken for one: a width then is set and announced once, empty fits the stage, and a text that
   * is no width is refused whole, kept as a draft beside the reason, the preview keeping its width.
   */
  private renderWidth(state: SandboxState) {
    const { tag, width } = state;
    const drawnIn = this.generation;
    const refused = this.refusalAt("look/width");
    const refusedField = this.refusalAt("look/width-field");
    const preset = width === undefined || PRESET_WIDTHS.includes(width);
    const held = () => String(this.state?.width ?? "");
    const choice = width === undefined ? UNSET : preset ? String(width) : CUSTOM_WIDTH;
    return [
      <idg-field
        class="sandbox-control"
        label="Preview width"
        {...(refused === undefined ? {} : { error: refused })}
      >
        <idg-select
          size="sm"
          value={choice}
          onIdgChange={(event: CustomEvent<{ readonly value: string }>) => {
            const chosen = event.detail.value;
            const next = chosen === UNSET ? undefined : parseWidth(chosen);
            // "Custom" is shown, not chosen: the field below sets a width of one's own.
            const unchanged = chosen !== UNSET && next === undefined;
            const select = event.target as FieldElement;
            if (unchanged) select.value = choice;
            else this.setWidth(tag, drawnIn, next, "look/width", () => (select.value = choice));
          }}
        >
          <option value={UNSET} selected={width === undefined}>
            Fit
          </option>
          {preset ? null : (
            <option value={CUSTOM_WIDTH} selected>
              Custom
            </option>
          )}
          {PRESET_WIDTHS.map((option) => (
            <option value={String(option)} selected={option === width}>
              {String(option)} pixels
            </option>
          ))}
        </idg-select>
      </idg-field>,
      <idg-field
        class="sandbox-control"
        label="Preview width in CSS pixels"
        {...(refusedField === undefined && this.widthDraft === undefined
          ? {}
          : {
              error: refusedField ?? WIDTH_REFUSED,
            })}
      >
        <idg-input
          size="sm"
          type="text"
          inputmode="numeric"
          // The range is in the field and its description, not a hint line under it: the bar is two rows.
          placeholder={`${String(WIDTH_MIN)} to ${String(WIDTH_MAX)}`}
          accessibleDescription={`${String(WIDTH_MIN)} to ${String(WIDTH_MAX)} CSS pixels. Empty fits the stage.`}
          value={this.widthDraft ?? held()}
          invalid={this.widthDraft !== undefined}
          onIdgChange={(event: CustomEvent<{ readonly value: string }>) => {
            const text = event.detail.value.trim();
            const next = parseWidth(text);
            const field = event.target as FieldElement;
            if (text !== "" && next === undefined) {
              this.edit(
                { tag, drawnIn, kind: "width-refused", text: event.detail.value },
                "look/width-field",
              );
              return;
            }
            this.setWidth(tag, drawnIn, next, "look/width-field", () => {
              field.value = held();
            });
          }}
        />
      </idg-field>,
    ];
  }

  /**
   * The look in words, for a bar's summary: what is chosen, or that the page's look is followed, and
   * the width, for the first bar, where it is set.
   */
  private lookInWords(variation: PreviewVariation | undefined, width?: number | "shared"): string {
    const chosen = BAR_CONTROLS.flatMap((choice) => {
      const value = variation?.[choice.key];
      const named = choice.options.find((option) => option.value === value)?.label;
      return named === undefined
        ? []
        : [`${choice.key === "ux" ? "UX mode" : choice.key} ${named}`];
    });
    if (width === "shared") return chosen.length === 0 ? "following the page" : chosen.join(", ");
    const wide = width === undefined ? "Fit" : `${String(width)} pixels wide`;
    if (chosen.length === 0) return `following the page, ${wide}`;
    return width === undefined ? chosen.join(", ") : `${chosen.join(", ")}, ${wide}`;
  }

  /**
   * The bar above the preview: how the preview is seen, apart from the page around it: each axis
   * of the variation and the scheme (which follow the page until chosen) and the width of the frame.
   * A disclosure, closed until opened at every width. Closed, its summary says the look in words;
   * open, it is only the bar's name, so that the controls in use do not move when the look changes
   * (above the preview, they do not move when its height does).
   */
  private renderBar(state: SandboxState) {
    const drawnIn = this.generation;
    const follows = state.variation === undefined;
    return (
      <details class="sandbox-bar" role="group" aria-label="Preview look">
        {/* The words are for the closed bar; open, the controls say the look and the summary is
            only its name, so no change of the look can wrap it and move a control in use. */}
        <summary>
          Preview look
          <span class="sandbox-bar-words">: {this.lookInWords(state.variation, state.width)}</span>
        </summary>
        <div class="sandbox-bar-controls">
          {BAR_CONTROLS.map((choice) => this.renderLookChoice(choice, state))}
          {this.renderWidth(state)}
          {/* One cell for both, so the bar's eight cells are as they were. */}
          <div class="sandbox-bar-actions">
            <idg-button
              class="sandbox-bar-follow"
              variant="secondary"
              size="sm"
              unavailable={follows}
              onClick={() => {
                this.editLook(
                  { tag: state.tag, drawnIn, kind: "follow" },
                  "look/follow",
                  "The preview follows the page in every choice.",
                  () => undefined,
                );
              }}
            >
              Follow the page<span class="visually-hidden"> in every choice of the preview</span>
            </idg-button>
            {this.renderCompareToggle(state)}
          </div>
        </div>
      </details>
    );
  }

  /**
   * Turns the compare view on or off: on, the preview is drawn a second time, in a frame of its own,
   * in a second look with its own bar; off, that frame and its look are gone.
   */
  private renderCompareToggle(state: SandboxState) {
    const drawnIn = this.generation;
    const refused = this.refusalAt("compare");
    return (
      <idg-checkbox
        class="sandbox-compare-toggle"
        checked={state.compare !== undefined}
        accessible-description={`Draws the preview a second time, beside this one, in a second look of its own.${refused === undefined ? "" : ` ${refused}`}`}
        onIdgChange={(event: CustomEvent<{ readonly checked: boolean }>) => {
          const on = event.detail.checked;
          this.editLook(
            { tag: state.tag, drawnIn, kind: "compare", on },
            "compare",
            on
              ? "Compare: the preview is drawn a second time, in the second look."
              : "Compare is off: the second preview is gone.",
            () => {
              (event.target as EventTarget & { checked: boolean }).checked =
                this.state?.compare !== undefined;
              if (this.refusal !== undefined) this.announce(this.refusal.text);
            },
          );
        }}
      >
        Compare
      </idg-checkbox>
    );
  }

  /**
   * The compare view's second bar: the axes and the scheme of the second look, which follow the page
   * until chosen; the width is the first bar's, as both frames are seen in one window. A disclosure,
   * closed until opened, as the first bar is.
   */
  private renderSecondBar(state: SandboxState) {
    const drawnIn = this.generation;
    const variation = state.compare?.variation;
    return (
      <details class="sandbox-bar-second" role="group" aria-label="Second look">
        <summary>
          Second look
          <span class="sandbox-bar-words">: {this.lookInWords(variation, "shared")}</span>
        </summary>
        <div class="sandbox-bar-controls">
          {BAR_CONTROLS.map((choice) => this.renderLookChoice(choice, state, true))}
          <idg-button
            class="sandbox-bar-follow"
            variant="secondary"
            size="sm"
            unavailable={variation === undefined}
            onClick={() => {
              this.editLook(
                { tag: state.tag, drawnIn, kind: "follow", second: true },
                "second/follow",
                "The second look follows the page in every choice.",
                () => undefined,
              );
            }}
          >
            Follow the page<span class="visually-hidden"> in every choice of the second look</span>
          </idg-button>
        </div>
      </details>
    );
  }

  /**
   * A frame's stage: the frame, hidden until it has drawn what the page sent, and the note shown
   * until then, at the height the frame's view gives it.
   */
  private renderStage(
    side: FrameSide,
    entry: CatalogueEntry,
    state: SandboxState,
    view: FrameView,
  ) {
    const second = side === "second";
    const { sizing } = view;
    return (
      <div
        class={{
          "sandbox-stage": true,
          "is-shown": view.shown,
          "is-measuring": sizing.measuring,
          "has-width": state.width !== undefined,
        }}
        // A stage that may scroll sideways is a region the keyboard reaches and names.
        {...(state.width === undefined
          ? {}
          : {
              role: "region",
              tabindex: 0,
              "aria-label": second ? "Second preview stage" : "Preview stage",
            })}
        // While the frame is measured at its most, the stage keeps the height it showed.
        style={
          sizing.measuring
            ? { blockSize: `${String(shownHeight(sizing, this.bounds))}px` }
            : undefined
        }
      >
        <iframe
          class="sandbox-frame"
          // No address until the page is idle (loadFrameWhenIdle).
          sandbox="allow-scripts"
          title={second ? `Preview of ${entry.tag}, second look` : `Preview of ${entry.tag}`}
          height={String(frameHeight(sizing, this.bounds))}
          // The frame takes the width chosen, and its window is that wide: the preview's media and
          // container queries answer to it. The stage scrolls sideways when the frame is wider.
          style={state.width === undefined ? undefined : { inlineSize: `${String(state.width)}px` }}
          ref={(element) => {
            this.frameDrawn(side, element ?? undefined);
          }}
        />
        <p class="sandbox-stage-note" aria-hidden={view.shown ? "true" : undefined}>
          {view.refused
            ? "The preview could not draw these settings."
            : view.silent
              ? "The preview has not started: it needs a browser that runs scripts in a sandboxed frame. Each component's reference page shows it with an example."
              : "Loading the preview…"}
        </p>
      </div>
    );
  }

  /**
   * The inspector, given the look the preview is shown in and the look in words, and the second
   * look and its words while the preview is compared.
   */
  private renderInspector(state: SandboxState) {
    const page = getVariations();
    const look = shownVariation(page, state.variation);
    const second =
      state.compare === undefined ? undefined : shownVariation(page, state.compare.variation);
    return (
      <site-sandbox-inspector
        look={look}
        words={describeLook(look)}
        compared={second === undefined ? undefined : { look: second, words: describeLook(second) }}
      />
    );
  }

  private renderControl(prop: ControlledProp, state: SandboxState) {
    const drawnIn = this.generation;
    return this.renderPropControl(
      prop,
      state.props[prop.name],
      this.drafts[prop.name],
      `prop/${prop.name}`,
      () => ({ value: this.state?.props[prop.name], draft: this.drafts[prop.name] }),
      (value) => this.setProp(state.tag, drawnIn, prop, value),
      (text) => this.typed(state.tag, drawnIn, prop, text),
    );
  }

  /**
   * A property's control: a choice, a switch, or a field for text or a number, which shows the text
   * typed (`draft`) while its control does not take it. Used for the component's own properties and
   * for those of a component in its slots. Each change says whether it was made (`set`, `type`);
   * one not made puts the control back to what the state holds (`now`), with the reason beside it.
   */
  private renderPropControl(
    prop: ControlledProp,
    value: PropValue | undefined,
    draft: string | undefined,
    name: string,
    now: () => { readonly value: PropValue | undefined; readonly draft: string | undefined },
    set: (value: PropValue | undefined) => boolean,
    type: (text: string) => boolean,
  ) {
    const { control } = prop;
    const hint = defaultHint(prop);
    const refused = this.refusalAt(name);
    const isChecked = (current: PropValue | undefined) =>
      current === true || (current === undefined && control.default === true);
    const position = (current: PropValue | undefined) => {
      const index = control.kind === "choice" ? control.options.indexOf(current as never) : -1;
      return index < 0 ? UNSET : String(index);
    };
    switch (control.kind) {
      case "boolean":
        return [
          <idg-checkbox
            class="sandbox-control"
            checked={isChecked(value)}
            invalid={refused !== undefined}
            accessible-description={refused === undefined ? hint : `${hint} ${refused}`}
            onIdgChange={(event: CustomEvent<{ readonly checked: boolean }>) => {
              // Unticking a property with no default unsets it: it has no false.
              const next =
                event.detail.checked || control.default !== undefined
                  ? event.detail.checked
                  : undefined;
              if (set(next)) return;
              (event.target as EventTarget & { checked: boolean }).checked = isChecked(now().value);
              // A checkbox has no field to say it: the panel's live region does.
              if (this.refusal !== undefined) this.announce(this.refusal.text);
            }}
          >
            {prop.name}
          </idg-checkbox>,
          refused === undefined ? null : <p class="sandbox-note">{refused}</p>,
        ];
      case "choice": {
        const index = control.options.findIndex((option) => option === value);
        return (
          <idg-field
            class="sandbox-control"
            label={prop.name}
            hint={hint}
            {...(refused === undefined ? {} : { error: refused })}
          >
            <idg-select
              value={index < 0 ? UNSET : String(index)}
              onIdgChange={(event: CustomEvent<{ readonly value: string }>) => {
                const chosen = control.options[Number(event.detail.value)];
                if (set(event.detail.value === UNSET ? undefined : chosen)) return;
                (event.target as FieldElement).value = position(now().value);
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
        const kind = control.kind === "number" ? "number" : control.url;
        const error =
          refused ?? (draft !== undefined && kind !== undefined ? INVALID[kind] : undefined);
        return (
          <idg-field
            class="sandbox-control"
            label={prop.name}
            hint={hint}
            {...(error === undefined ? {} : { error })}
          >
            <idg-input
              type={control.kind === "number" ? "number" : "text"}
              value={draft ?? shown(value)}
              maxlength={SANDBOX_LIMITS.text}
              invalid={draft !== undefined}
              onIdgInput={(event: CustomEvent<{ readonly value: string }>) => {
                if (type(event.detail.value)) return;
                const current = now();
                (event.target as FieldElement).value = current.draft ?? shown(current.value);
              }}
            />
          </idg-field>
        );
      }
    }
  }

  private newKey(): number {
    this.lastKey += 1;
    return this.lastKey;
  }

  /** The keys of a slot's blocks, new ones where the slot's blocks are not as many as its keys. */
  private keysOf(slot: string, count: number): readonly number[] {
    const known = this.blockKeys.get(slot);
    if (known?.length === count) return known;
    const fresh = Array.from({ length: count }, () => this.newKey());
    this.blockKeys.set(slot, fresh);
    return fresh;
  }

  private emptyKey(slot: string): number {
    const key = this.emptyKeys.get(slot) ?? this.newKey();
    this.emptyKeys.set(slot, key);
    return key;
  }

  /** Where the block of a key is in its slot now, among how many, or undefined once it is gone. */
  private blockAt(
    slot: string,
    key: number,
  ): { readonly index: number; readonly count: number } | undefined {
    const count = (this.state?.slots[slot] ?? []).length;
    const index = this.keysOf(slot, count).indexOf(key);
    return index < 0 ? undefined : { index, count };
  }

  /** The node of the block of a key as the state holds it now, or undefined once it is gone. */
  private blockNode(slot: string, key: number): SlotNode | undefined {
    const at = this.blockAt(slot, key);
    return at === undefined ? undefined : this.state?.slots[slot]?.[at.index];
  }

  /** The text a block's field shows for the block of a key as the state holds it now. */
  private blockText(slot: string, key: number): string {
    const node = this.blockNode(slot, key);
    const view = node === undefined ? undefined : blockOf(node);
    return view === undefined || view.kind === "nested" ? "" : (view.text ?? "");
  }

  /** Makes an edit of a slot's blocks, which `tryEdit` checks whole like any other. */
  private editBlocks(
    tag: string,
    drawnIn: number,
    slot: string,
    edit: BlockEdit,
    control: string,
  ): boolean {
    return this.edit({ tag, drawnIn, kind: "content", slot, edit }, control);
  }

  /**
   * Makes an edit that adds, moves or removes a block: says what it did in the panel's live region,
   * and puts focus where the visitor's next step is, once the blocks are drawn again. The blocks'
   * keys follow it, and with them each block's open properties and drafts.
   */
  private restructure(
    tag: string,
    drawnIn: number,
    slot: CatalogueSlot,
    edit: BlockEdit,
    said: (count: number) => string,
    focus: { readonly index: number; readonly action: string } | undefined,
    rekey: (keys: readonly number[]) => readonly number[],
  ) {
    const keys = this.keysOf(slot.name, (this.state?.slots[slot.name] ?? []).length);
    // An addition is offered only where it is made (`addBlocked`), and a move or removal passes
    // no bound, so an edit here is not made only when it is gone, which says nothing.
    if (!this.editBlocks(tag, drawnIn, slot.name, edit, `add/${slot.name}`)) return;
    this.blockKeys.set(slot.name, rekey(keys));
    this.announce(said((this.state?.slots[slot.name] ?? []).length));
    this.focusNext = { slot: slot.name, ...(focus ?? { index: -1, action: "add" }) };
  }

  /** Focuses what the last change of the blocks left for the visitor's next step, once drawn. */
  componentDidRender() {
    const next = this.focusNext;
    if (next === undefined) return;
    this.focusNext = undefined;
    const editor = Array.from(document.querySelectorAll(".sandbox-slot")).find(
      (candidate) => candidate.getAttribute("data-slot") === next.slot,
    );
    const block = editor?.querySelectorAll(".sandbox-block").item(next.index);
    const target =
      next.action === "add"
        ? editor?.querySelector(".sandbox-add idg-button")
        : (block?.querySelector(`[data-action="${next.action}"]`) ??
          block?.querySelector("[data-action]"));
    focusControl(target);
  }

  private renderBlockText(
    tag: string,
    slot: CatalogueSlot,
    key: number,
    index: number,
    view: BlockView,
    unsaved: boolean,
  ) {
    if (view.kind === "nested") {
      return (
        <p class="sandbox-note">
          It holds more than text, as the address gave it: it is kept as it is, and can be moved or
          removed.
        </p>
      );
    }
    if (view.kind === "element" && view.text === undefined) return null;
    const text = view.text ?? "";
    const label = index === 0 ? slotLabel(slot) : `${slotLabel(slot)}, block ${String(index + 1)}`;
    const control = `block/${slot.name}/${String(key)}`;
    const refused = this.refusalAt(control);
    const drawnIn = this.generation;
    // No length is set on the field: a text past a bound is refused whole, and said so, rather
    // than cut by the field to a text the visitor did not type.
    const typed = (event: CustomEvent<{ readonly value: string }>) => {
      const text = event.detail.value;
      const field = event.target as FieldElement;
      const at = this.blockAt(slot.name, key);
      if (at !== undefined) {
        const edit: BlockEdit = { op: "text", index: at.index, text };
        if (!this.editBlocks(tag, drawnIn, slot.name, edit, control)) {
          field.value = this.blockText(slot.name, key);
        } else if (this.state?.slots[slot.name] === undefined) {
          // Its text typed away, the slot is empty again, and its unsaved block is this one.
          this.emptyKeys.set(slot.name, key);
        }
        return;
      }
      // The unsaved block is added by the first key typed into it, and keeps its key, so the keys
      // typed before the editor is drawn again reach it too; once the slot holds another block, a
      // key typed into a field drawn for it as empty reaches nothing.
      if (!unsaved || (this.state?.slots[slot.name] ?? []).length > 0) return;
      if (!this.editBlocks(tag, drawnIn, slot.name, { op: "add", node: text }, control)) {
        field.value = "";
        return;
      }
      this.blockKeys.set(slot.name, [key]);
      this.emptyKeys.delete(slot.name);
    };
    const error = refused === undefined ? {} : { error: refused };
    if (view.kind === "list") {
      return (
        <idg-field class="sandbox-control" label={label} hint="One item on each line." {...error}>
          <idg-textarea data-action="text" value={text} rows={3} onIdgInput={typed} />
        </idg-field>
      );
    }
    return (
      <idg-field
        class="sandbox-control"
        label={label}
        hint="Set as text, never as markup."
        {...error}
      >
        {/* One line, as the slot's text is drawn; and a prerendered input shows its value, which a
            prerendered idg-textarea does not until it has run. */}
        <idg-input data-action="text" value={text} onIdgInput={typed} />
      </idg-field>
    );
  }

  /** The controls of a component's properties in a block, folded away until asked for. */
  private renderBlockProps(tag: string, slot: CatalogueSlot, key: number, node: SlotNode) {
    if (typeof node === "string" || this.parsed === undefined) return null;
    const props = propsOfElement(node.tag, this.parsed);
    if (props.length === 0) return null;
    const set = Object.keys(node.props).length;
    const drawnIn = this.generation;
    return (
      // Keyed by the element, so the panel a block keeps open across an opening of the same
      // component is open only while the same element is in its place: another starts folded away.
      <details class="sandbox-block-props" key={`props ${node.tag}`}>
        <summary>
          Properties of <code>{node.tag}</code> ({String(set)} set)
        </summary>
        <div class="sandbox-block-controls">
          {props.map((prop) => {
            const draftKey = `${slot.name}/${String(key)}/${prop.name}`;
            const change = (value: PropValue | undefined, draft?: string): boolean => {
              const at = this.blockAt(slot.name, key);
              if (at === undefined) return false;
              const edit: BlockEdit = { op: "prop", index: at.index, name: prop.name, value };
              if (!this.editBlocks(tag, drawnIn, slot.name, edit, `block/${draftKey}`)) {
                return false;
              }
              const drafts = Object.fromEntries(
                Object.entries(this.blockDrafts).filter(([name]) => name !== draftKey),
              );
              this.blockDrafts = draft === undefined ? drafts : { ...drafts, [draftKey]: draft };
              return true;
            };
            return this.renderPropControl(
              prop,
              node.props[prop.name],
              this.blockDrafts[draftKey],
              `block/${draftKey}`,
              () => {
                const current = this.blockNode(slot.name, key);
                return {
                  value: typeof current === "string" ? undefined : current?.props[prop.name],
                  draft: this.blockDrafts[draftKey],
                };
              },
              (value) => change(value),
              (text) => {
                let made = false;
                typedValue(prop, text, (value, draft) => {
                  made = change(value, draft);
                });
                return made;
              },
            );
          })}
        </div>
      </details>
    );
  }

  /**
   * A block of a slot: its text, its properties and its buttons. An empty slot that takes text
   * shows an empty text block that is not yet in the state (`unsaved`), so typing into a slot is as
   * it always was; its first character adds it, in the same field, and it can be moved or removed
   * from then on.
   */
  private renderBlock(
    tag: string,
    slot: CatalogueSlot,
    nodes: readonly SlotNode[],
    keys: readonly number[],
    index: number,
    unsaved: boolean,
  ) {
    const node = nodes[index];
    const key = keys[index];
    if (node === undefined || key === undefined) return null;
    const view = blockOf(node);
    const drawnIn = this.generation;
    const name = view.kind === "text" ? "text" : view.tag;
    const whereAt = (at: number) => `block ${String(at + 1)} of the ${slotLabel(slot, false)}`;
    const where = whereAt(index);
    const last = index === nodes.length - 1;
    // Each button acts on its block where the block is when it is pressed, not where it was drawn.
    const swap =
      (at: number, by: -1 | 1) =>
      (current: readonly number[]): readonly number[] => {
        const next = [...current];
        next.splice(at + by, 0, ...next.splice(at, 1));
        return next;
      };
    return (
      <li class="sandbox-block" key={key}>
        <div
          class="sandbox-block-body"
          role="group"
          aria-label={`${slotLabel(slot)}, block ${String(index + 1)} of ${String(nodes.length)}: ${name}`}
        >
          <p class="sandbox-note" aria-hidden="true">
            {String(index + 1)}. {view.kind === "text" ? "Text" : <code>{view.tag}</code>}
          </p>
          {this.renderBlockText(tag, slot, key, index, view, unsaved)}
          {this.renderBlockProps(tag, slot, key, node)}
          <div class="sandbox-block-actions">
            <idg-button
              data-action="up"
              variant="secondary"
              size="sm"
              unavailable={index === 0}
              onClick={() => {
                const at = this.blockAt(slot.name, key);
                if (at === undefined || at.index === 0) return;
                this.restructure(
                  tag,
                  drawnIn,
                  slot,
                  { op: "move", index: at.index, by: -1 },
                  () => `Moved ${whereAt(at.index)} up: it is block ${String(at.index)} now.`,
                  { index: at.index - 1, action: "up" },
                  swap(at.index, -1),
                );
              }}
            >
              Move up<span class="visually-hidden"> {where}</span>
            </idg-button>
            <idg-button
              data-action="down"
              variant="secondary"
              size="sm"
              unavailable={last}
              onClick={() => {
                const at = this.blockAt(slot.name, key);
                if (at === undefined || at.index === at.count - 1) return;
                this.restructure(
                  tag,
                  drawnIn,
                  slot,
                  { op: "move", index: at.index, by: 1 },
                  () => `Moved ${whereAt(at.index)} down: it is block ${String(at.index + 2)} now.`,
                  { index: at.index + 1, action: "down" },
                  swap(at.index, 1),
                );
              }}
            >
              Move down<span class="visually-hidden"> {where}</span>
            </idg-button>
            <idg-button
              data-action="remove"
              variant="secondary"
              size="sm"
              unavailable={unsaved}
              onClick={() => {
                const at = this.blockAt(slot.name, key);
                if (unsaved || at === undefined) return;
                const next = at.index === at.count - 1 ? at.index - 1 : at.index;
                this.restructure(
                  tag,
                  drawnIn,
                  slot,
                  { op: "remove", index: at.index },
                  (count) =>
                    `Removed ${whereAt(at.index)}, ${name}: ${count === 0 ? "the slot is empty" : `${plural(count, "block")} left`}.`,
                  next < 0 ? undefined : { index: next, action: "remove" },
                  (current) => current.filter((_key, place) => place !== at.index),
                );
              }}
            >
              Remove<span class="visually-hidden"> {where}</span>
            </idg-button>
          </div>
        </div>
      </li>
    );
  }

  /**
   * Why a block of a kind cannot be added to a slot now, or undefined when it can: the slots have no
   * room for it and the text it is added to hold, or adding it would pass another bound.
   */
  private addBlocked(tag: string, slot: CatalogueSlot, kind: string): string | undefined {
    const state = this.state;
    if (state === undefined || this.parsed === undefined) return undefined;
    const what = kind === TEXT ? "text" : kind;
    const left = CONTENT_LIMITS.nodes - contentSize(state.slots).nodes;
    const needs = nodesToFill(kind);
    if (needs > left) {
      return `No room to add ${what}: with its text it takes ${String(needs)} of the ${String(CONTENT_LIMITS.nodes)} blocks and pieces of text the slots hold, and ${String(left)} ${left === 1 ? "is" : "are"} left.`;
    }
    const edit: StateEdit = {
      tag,
      drawnIn: this.generation,
      kind: "content",
      slot: slot.name,
      edit: { op: "add", node: newBlock(kind) },
    };
    const outcome = tryEdit(state, edit, this.parsed, this.generation);
    return "refused" in outcome && outcome.refused !== "gone"
      ? `No room to add ${what}. ${REFUSED[outcome.refused]}`
      : undefined;
  }

  /** The control that adds a block: a choice of what the slot takes, unless it takes one thing. */
  private renderAdd(tag: string, slot: CatalogueSlot, takes: readonly string[]) {
    // Read when the button is pressed, so a choice made just before is the one added.
    const choice = () =>
      takes.find((candidate) => candidate === this.addChoices[slot.name]) ?? takes[0];
    const chosen = choice();
    if (chosen === undefined) return null;
    const blocked = this.addBlocked(tag, slot, chosen);
    const drawnIn = this.generation;
    const add = () => {
      const adding = choice();
      if (adding === undefined || this.addBlocked(tag, slot, adding) !== undefined) return;
      const count = (this.state?.slots[slot.name] ?? []).length;
      this.restructure(
        tag,
        drawnIn,
        slot,
        { op: "add", node: newBlock(adding) },
        () =>
          `Added block ${String(count + 1)} to the ${slotLabel(slot, false)}: ${adding === TEXT ? "text" : adding}.`,
        { index: count, action: "text" },
        (current) => [...current, this.newKey()],
      );
    };
    return (
      <div class="sandbox-add">
        {takes.length === 1 ? null : (
          <idg-field class="sandbox-control" label={`Add to the ${slotLabel(slot, false)}`}>
            <idg-select
              value={chosen}
              onIdgChange={(event: CustomEvent<{ readonly value: string }>) => {
                this.addChoices = { ...this.addChoices, [slot.name]: event.detail.value };
              }}
            >
              {takes.map((candidate) => (
                <option value={candidate} selected={candidate === chosen}>
                  {NODE_NAMES[candidate] ?? candidate}
                </option>
              ))}
            </idg-select>
          </idg-field>
        )}
        <idg-button
          variant="secondary"
          size="sm"
          unavailable={blocked !== undefined}
          {...(blocked === undefined ? {} : { "accessible-description": blocked })}
          onClick={add}
        >
          {takes.length === 1 ? (
            <span>
              Add <code>{chosen}</code>
            </span>
          ) : (
            "Add"
          )}
          <span class="visually-hidden"> to the {slotLabel(slot, false)}</span>
        </idg-button>
        {blocked === undefined ? null : <p class="sandbox-note">{blocked}</p>}
      </div>
    );
  }

  /**
   * Each slot's editor: its content as a list of blocks, each text or one element with its text and
   * its properties, which the visitor adds, changes, moves and removes, or the reason it has none.
   */
  private renderSlots(entry: CatalogueEntry, state: SandboxState) {
    const status = (
      <p class="visually-hidden" role="status">
        <span key={this.announcement.id}>{this.announcement.text}</span>
      </p>
    );
    if (entry.slots.length === 0) return [<p class="sandbox-note">It has no slots.</p>, status];
    const full = contentSize(state.slots).nodes >= CONTENT_LIMITS.nodes;
    return [
      ...entry.slots.map((slot) => {
        const saved = state.slots[slot.name] ?? [];
        const unsaved =
          saved.length === 0 &&
          slot.content !== undefined &&
          SLOT_CONTENT[slot.content].includes(TEXT);
        const nodes: readonly SlotNode[] = unsaved ? [""] : saved;
        const keys = unsaved ? [this.emptyKey(slot.name)] : this.keysOf(slot.name, saved.length);
        const heading = `${slot.name === "" ? "default" : slot.name}-slot-heading`;
        return (
          <section class="sandbox-slot" data-slot={slot.name} aria-labelledby={heading}>
            <h4 id={heading}>{slotLabel(slot)}</h4>
            {slot.description === "" ? null : <p class="sandbox-note">{slot.description}</p>}
            {slot.content === undefined ? (
              <p class="sandbox-note">{slot.reason}</p>
            ) : (
              [
                nodes.length === 0 ? (
                  <p class="sandbox-note">Empty.</p>
                ) : (
                  <ol class="sandbox-blocks">
                    {nodes.map((_node, index) =>
                      this.renderBlock(state.tag, slot, nodes, keys, index, unsaved),
                    )}
                  </ol>
                ),
                this.renderAdd(state.tag, slot, SLOT_CONTENT[slot.content]),
              ]
            )}
          </section>
        );
      }),
      full ? (
        <p class="sandbox-note">
          The slots hold {String(CONTENT_LIMITS.nodes)} blocks and pieces of text, the most they
          take.
        </p>
      ) : null,
      status,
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
                {logged.side === undefined ? null : (
                  <span class="sandbox-log-side">
                    {logged.side === "first" ? "First look: " : "Second look: "}
                  </span>
                )}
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
        {/* Compared, the second bar and stage follow the first stage: beside it where there is room
            for two, the bars side by side while the first is closed, and under it where not. */}
        <div class="sandbox-preview">
          {this.renderBar(state)}
          {this.renderStage("first", entry, state, this.first)}
          {this.second === undefined
            ? null
            : [this.renderSecondBar(state), this.renderStage("second", entry, state, this.second)]}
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
            {this.renderSlots(entry, state)}
          </section>
          <section class="sandbox-panel" aria-labelledby="sandbox-events">
            <h3 id="sandbox-events">Events</h3>
            {this.renderEvents(entry)}
          </section>
          <AccessibilityNotes entry={entry} />
        </div>
        <site-sandbox-snippets-gate entry={entry} state={state} catalogue={catalogue} />
      </section>
    );
  }

  /**
   * The token inspector, last in the page: what it draws as it opens, or as a link opens it at load,
   * is below everything the visitor has been shown, so nothing in view is moved.
   */
  private renderInspectorSection(state: SandboxState) {
    return (
      <section class="sandbox-inspect" aria-labelledby="sandbox-inspect-title">
        <h2 id="sandbox-inspect-title">Tokens</h2>
        <p class="sandbox-note">
          Every design token, with the value it has in the look the preview is shown in.{" "}
          <span class="inspect-resolved-note">
            Colours, shadows and gradients are shown as the browser resolves them for this look,
            with what the look writes beside them; every other value is shown as written, since what
            a length or a font comes to depends on where it is used.
          </span>
        </p>
        <details
          class="sandbox-inspect-body"
          open={state.inspect === true}
          onToggle={this.inspectToggled}
        >
          <summary>Token inspector</summary>
          {state.inspect === true ? (
            // Its own size from the first, whatever it holds, so what arrives in it moves nothing.
            <div class="sandbox-inspect-box" role="region" tabindex={0} aria-label="Token values">
              {this.renderInspector(state)}
            </div>
          ) : null}
        </details>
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
        {/* A heading block of the page's content, not a hero, and the demos after the preview, so
            the preview is in the window as the page loads (issue 114). */}
        <div class="page-hero">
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
            [
              this.renderWorkbench(catalogue, entry, state),
              <p class="sandbox-demos">
                The <a href="/sandbox/identity/">identity demo</a> runs the whole account flow in
                the page, against a backend that lives only there. The{" "}
                <a href="/sandbox/tracking/">tracking demo</a> does the same for the tracker, and
                the <a href="/sandbox/brand/">brand demo</a> for brand kits.
              </p>,
              this.renderCatalogue(catalogue),
              this.renderInspectorSection(state),
            ]
          )}
        </div>
      </SiteShell>
    );
  }
}

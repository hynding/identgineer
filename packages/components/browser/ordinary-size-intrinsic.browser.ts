import type { Page } from "@playwright/test";
import { DESIGNS, applyAxes } from "./axes";
import { HARBOUR_THEME } from "./brand-page";
import { expect, test } from "./fixtures";
import { hydrated, settleFrames } from "./reflow";
import { withoutCalcSize } from "./without-calc-size";

// The adjustments for a large text size in a narrow window (padding that gives way, labels that
// wrap, a list drawn above its panel) must not change a component anywhere there is room. Each
// component below is placed in the parents that size it by its content, beside text that competes
// for the room, and in narrow columns of a fixed width, and measured twice: as it is, and with those
// adjustments taken back out by a reference sheet that restores the rules the component had before
// them. The two must be the same size. Comparing in the page, and not with numbers measured once,
// holds in every face a machine may have (a machine without Inter falls back to a wider face) and in
// every design.

const LONG =
  "Some sibling text that is long enough to compete for room in the row and to wrap over lines";

/**
 * An element as data: its name, its attributes and what it holds, built in the page with DOM calls.
 * An attribute whose name starts with a full stop is a property, given as JSON.
 */
type Markup = string | readonly [string, Readonly<Record<string, string>>, ...Markup[]];

const element = (
  name: string,
  attributes: Record<string, string>,
  ...children: Markup[]
): Markup => [name, attributes, ...children];

const tabs = (
  orientation: "horizontal" | "vertical",
  labels: readonly (string | readonly Markup[])[],
  panels: string[],
  attributes: Readonly<Record<string, string>> = {},
): Markup =>
  element(
    "idg-tabs",
    { label: "Sections", orientation, ...attributes },
    ...labels.map((label, index) =>
      element(
        "idg-tab",
        { value: String(index) },
        ...(typeof label === "string" ? [label] : label),
      ),
    ),
    ...panels.map((text, index) =>
      element("idg-tab-panel", { value: String(index) }, element("p", {}, text)),
    ),
  );

/** A tab holding an icon and a word, and one holding a word and a badge. */
const MIXED: readonly (readonly Markup[])[] = [
  [element("img", { src: "/fixtures/avatar.svg", width: "24", height: "24", alt: "" }), "Inbox"],
  ["Sent ", element("idg-badge", {}, "3")],
];

/** Styles a page may give a tab's part, which lay out what the tab holds, by the tabs' `data-part`. */
const PART_STYLES: Readonly<Record<string, string>> = {
  column: "flex-direction: column; gap: 4px",
  baseline: "align-items: baseline",
};

const COMPONENTS: Readonly<Record<string, Markup>> = {
  badge: element("idg-badge", { variant: "warning" }, "In review today"),
  "small badge with a dot": element(
    "idg-badge",
    { variant: "success", dot: "", size: "sm" },
    "Subscription active",
  ),
  "avatar group": element(
    "idg-avatar-group",
    { label: "Team", max: "4" },
    ...[
      "Ada Lovelace",
      "Grace Hopper",
      "Alan Turing",
      "Margaret Hamilton",
      "Edsger Dijkstra",
      "Barbara Liskov",
    ].map((name) => element("idg-avatar", { name })),
  ),
  "horizontal tabs": tabs(
    "horizontal",
    ["Overview", "Activity", "Billing settings"],
    ["Summary text.", "b", "c"],
  ),
  "vertical tabs": tabs(
    "vertical",
    ["Profile", "Security", "Notifications"],
    ["Your name, picture and pronouns.", "b", "c"],
  ),
  "short vertical tabs": tabs("vertical", ["A", "B"], ["Hi", "Yo"]),
  "tabs with an icon and a badge": tabs("horizontal", MIXED, ["x", "y"]),
  "vertical tabs with an icon and a badge": tabs("vertical", MIXED, ["x", "y"]),
  "tabs with an icon and a badge in a column": tabs("horizontal", MIXED, ["x", "y"], {
    "data-part": "column",
  }),
  "tabs with an icon and a badge on a baseline": tabs("horizontal", MIXED, ["x", "y"], {
    "data-part": "baseline",
  }),
  progress: element("idg-progress", { label: "Sprint fourteen", value: "64", "show-value": "" }),
  stat: element("idg-stat", { label: "Revenue", value: "$48.2k", delta: "12.4%", direction: "up" }),
  "stat without calc-size()": element("idg-stat", {
    label: "Revenue",
    value: "$48.2k",
    delta: "12.4%",
    direction: "up",
  }),
  button: element("idg-button", {}, "Save all changes"),
  "large button": element("idg-button", { size: "lg" }, "Compare plans"),
  card: element(
    "idg-card",
    { heading: "Release notes for version", variant: "raised" },
    "Faster builds, a calmer settings page and internationalisation everywhere.",
    element("idg-button", { slot: "footer", variant: "secondary" }, "Compare plans"),
  ),
  select: element(
    "idg-select",
    { label: "Typeface" },
    element("option", {}, "Old-style serif over system sans"),
    element("option", {}, "Short"),
  ),
  "large select": element(
    "idg-select",
    { label: "Typeface", size: "lg" },
    element("option", {}, "Old-style serif over system sans"),
  ),
  "small select": element(
    "idg-select",
    { label: "Typeface", size: "sm" },
    element("option", {}, "Old-style serif over system sans"),
  ),
  alert: element(
    "idg-alert",
    { variant: "warning", dismissible: "" },
    element("span", { slot: "title" }, "Card expires soon"),
    "Update the payment method before September.",
  ),
  "brand logo": element("idg-brand-logo", { name: "Harbour Lights", size: "lg" }),
  "brand swatches": element("idg-brand-swatches", {
    label: "Colours of the kit",
    ".theme": JSON.stringify(HARBOUR_THEME),
  }),
  "brand export": element("idg-brand-export", {
    label: "Files of the kit",
    ".theme": JSON.stringify(HARBOUR_THEME),
  }),
  // An open dialog, not modal so that the eight copies the probe draws do not wait for one another.
  // Its box is fixed to the window, so the parents change nothing of it: what is compared is the
  // box itself, which a rule that changed the dialog's gutters, padding or heading would move.
  dialog: element(
    "idg-dialog",
    { heading: "Demo choices and everything about them", open: "", modal: "false" },
    element("p", {}, "Choose what this demo may record about what you do in it."),
  ),
  "consent banner": element("idg-consent-banner", { placement: "inline", asking: "" }),
  accordion: element(
    "idg-accordion",
    {},
    element(
      "idg-accordion-item",
      { heading: "Shipping and international returns", open: "" },
      element("p", {}, "Orders ship within two days."),
    ),
  ),
};

/**
 * Each parent: its style, whether it sizes the component by its content or gives it a fixed width,
 * and whether long text sits beside the component in it.
 */
const CONTEXTS: Readonly<
  Record<string, { style: string; sized: "content" | "fixed"; beside: "none" | "flex" | "cell" }>
> = {
  "a flex row beside long text": {
    style: "display: flex; gap: 8px",
    sized: "content",
    beside: "flex",
  },
  "a table cell beside long text": {
    style: "display: table; inline-size: 100%",
    sized: "content",
    beside: "cell",
  },
  "a min-content grid track": {
    style: "display: grid; grid-template-columns: min-content",
    sized: "content",
    beside: "none",
  },
  "a max-content grid track": {
    style: "display: grid; grid-template-columns: max-content",
    sized: "content",
    beside: "none",
  },
  "an inline block": { style: "display: inline-block", sized: "content", beside: "none" },
  "a 150px column": { style: "inline-size: 150px", sized: "fixed", beside: "none" },
  "a 160px column": { style: "inline-size: 160px", sized: "fixed", beside: "none" },
  "a 200px column": { style: "inline-size: 200px", sized: "fixed", beside: "none" },
  "a 260px column": { style: "inline-size: 260px", sized: "fixed", beside: "none" },
};

// What each component had before the narrow adjustments, by the rules those adjustments changed.
// A true comparison would be against the components as main builds them, but the suite has only
// this branch's build to serve (CI builds one tree, and a second build of main's components for a
// test alone is not something it has), so each rule the adjustments changed is set back here to
// main's value, in a sheet adopted after the component's own, which therefore wins at an equal
// specificity. The probe sees only what this sheet sets back: a narrow adjustment it does not undo
// is in both measurements and so is never compared, and a component with no entry is compared with
// itself. Every new adjustment for a narrow window or a large text size needs its entry here. It
// neutralises, and must be kept in step with:
// - idg-badge: the host's and the badge's percentage maximum, the badge's max-content width and
//   break-word (main: one line, nowrap, the label cut off with an ellipsis), the padding's reach;
// - idg-avatar-group: the host's and the row's maximum, its max-content width and its wrapping;
// - idg-tab: the host's and the tab's maximum (to the list's end padding, none beside a vertical
//   list, the list's width under 20rem), the max-content width, overflow-wrap and the padding's
//   reach;
// - idg-tabs: the vertical list's calc-size minimum, the drawing of a vertical list above its panel
//   under 20rem, and the panel's break-word;
// - idg-progress: the label's zero minimum and the label's and value's break-word;
// - idg-stat: the delta's maximum and break-word, and, without calc-size() under 16rem of window,
//   the figure's max-content width, its maximum and its breaking anywhere (main: break-word). The
//   stat compared without calc-size() checks the fallback's other rules at 320 and 768px, where at
//   100% text that rule does not apply; it does not check the rule's threshold either, since in the
//   probe's contexts the rule leaves the stat's size as it was (a threshold of 60rem passes too);
// - idg-button: the host's and the control's maximum, their minimum (no narrower than the longest
//   word, unless the window is narrow against the text) and the padding's reach;
// - idg-card: the padding's reach, the heading's break-word and the card's break-word up to 40rem
//   (main: break-word and the smaller padding under 28rem), and, under 14rem of window, the UX
//   mode's type scale, the padding and the heading's size;
// - idg-select: the padding's, the chevron room's, the invalid mark's and the chevron's reach;
// - idg-dialog: the body's positioning (main: static), the heading's and the body's break-word
//   (main: break anywhere), the header as a size container whose close button wraps above titles
//   whose longest word does not fit beside it (main: one row, the titles shrinking to nothing), the
//   heading's size, which shrinks to a ninth of the row (main: the step-2 size), and, under 14rem
//   of window, the gutter, the padding, the gap and the heading's size, which are set back to what
//   the dialog has at any window (the rule has no effect at 320px or more at 100% text, so any
//   threshold raised into a phone's width is seen here);
// - idg-consent-preferences: in a modal, the buttons' minimum of their longest word and no maximum
//   (main: none and the room), which only a dialog's body holds, whose size the window sets, and,
//   under 14rem of window, the buttons' labels' size and, in the page, hyphenation;
// - idg-consent-banner: the buttons' minimum width (main: none, so a long label let a control
//   overflow its host and overlap its neighbour);
// - idg-alert: break-word on the content, and, under 14rem of window, the UX mode's type scale, the
//   padding and the gap;
// - idg-brand-logo: under 14rem of window, the wordmark's size;
// - idg-brand-swatches and idg-brand-export: under 14rem of window, the UX mode's type scale, the
//   padding, the gaps and the titles' size (and the export's buttons' labels);
// - idg-accordion-item: break-word on the heading.
const REFERENCE: Readonly<Record<string, string>> = {
  "idg-badge": `
    :host { max-inline-size: none; }
    .badge { inline-size: auto; max-inline-size: none; white-space: nowrap; overflow-wrap: normal; }
    .badge:not(.size-sm) { padding-inline: var(--idg-space-xs); }
    .label { overflow: hidden; text-overflow: ellipsis; }`,
  "idg-avatar-group": `
    :host { max-inline-size: none; }
    .group { inline-size: auto; max-inline-size: none; flex-wrap: nowrap; }`,
  "idg-tab": `
    :host, :host([orientation]) { max-inline-size: none; }
    .tab, :host([orientation]) .tab {
      inline-size: auto;
      max-inline-size: none;
      padding-inline: calc(var(--idg-space-m) * var(--idg-density-gap-scale));
      white-space: nowrap;
      overflow-wrap: normal;
    }`,
  "idg-tabs": `
    :host([orientation="vertical"]) .tabs { flex-direction: row; align-items: flex-start; }
    :host([orientation="vertical"]) .list {
      flex-direction: column;
      max-inline-size: 40%;
      min-inline-size: auto;
      border-block-end: 0;
      border-inline-end-width: var(--idg-border-width);
      border-inline-end-style: var(--idg-border-style);
      border-inline-end-color: var(--idg-border-color);
    }
    .panels { overflow-wrap: normal; }`,
  "idg-progress": `
    .label { min-inline-size: auto; overflow-wrap: normal; }
    .value { overflow-wrap: normal; }`,
  "idg-stat": `
    .delta { max-inline-size: none; overflow-wrap: normal; }
    @media (width <= 16rem) {
      .value { inline-size: auto; max-inline-size: none; overflow-wrap: break-word; }
    }`,
  "idg-button": `
    :host { min-inline-size: auto; max-inline-size: none; }
    .control {
      min-inline-size: auto;
      max-inline-size: none;
      padding-inline: calc(var(--idg-density-control-padding-inline) * var(--_padding-scale));
    }`,
  "idg-card": `
    .header, .body, .footer { padding-inline: var(--_pad); }
    .card { overflow-wrap: normal; }
    .card { --idg-ux-type-scale: inherit; }
    .heading {
      overflow-wrap: inherit;
      font-size: calc(var(--idg-font-size-step-1) * var(--idg-ux-type-scale));
    }
    @media (max-width: 28rem) {
      .card { overflow-wrap: break-word; }
      .header, .body, .footer { padding-inline: min(var(--_pad), var(--idg-space-s)); }
    }`,
  "idg-select": `
    .box { padding-inline: calc(var(--idg-density-control-padding-inline) * var(--_padding-scale)); }
    .native, .invalid .native { padding-inline-end: calc(1.5em + var(--idg-space-2xs)); }
    .invalid-mark { margin-inline-end: 1.5em; }
    .chevron { inset-inline-end: var(--idg-density-control-padding-inline); }`,
  "idg-dialog": `
    .dialog {
      --_gutter: calc(var(--idg-space-s) * var(--idg-density-gap-scale));
      --_pad: calc(var(--idg-space-m) * var(--idg-density-gap-scale));
      --_gap: calc(var(--idg-space-s) * var(--idg-density-gap-scale));
    }
    .header { container-type: normal; flex-wrap: nowrap; align-items: flex-start; }
    .titles { flex-basis: auto; min-inline-size: 0; }
    .close { margin-inline-start: 0; }
    .heading {
      font-size: calc(var(--idg-font-size-step-2) * var(--idg-ux-type-scale));
      overflow-wrap: anywhere;
    }
    .body { position: static; overflow-wrap: anywhere; }`,
  "idg-consent-preferences": `
    :host([modal]) .actions > idg-button { min-inline-size: 0; max-inline-size: 100%; }
    :host { hyphens: manual; }
    .actions > idg-button::part(control) {
      font-size: calc(var(--idg-font-size-step-0) * var(--idg-ux-type-scale));
    }`,
  "idg-consent-banner": `.choices > idg-button { min-inline-size: 0; }`,
  "idg-alert": `
    .alert {
      --idg-ux-type-scale: inherit;
      gap: calc(var(--idg-space-s) * var(--idg-density-gap-scale));
      padding: calc(var(--idg-space-s) * var(--idg-density-gap-scale));
    }
    .content { overflow-wrap: normal; }`,
  "idg-brand-logo": `.wordmark { font-size: calc(var(--_text) * var(--idg-ux-type-scale)); }`,
  "idg-brand-swatches": `
    :host { --idg-ux-type-scale: inherit; }
    .swatches { --_gap: calc(var(--idg-layout-gap) * var(--idg-density-gap-scale)); }
    .scheme { padding: calc(var(--idg-space-m) * var(--idg-density-gap-scale)); }
    .scheme-title { font-size: calc(var(--idg-font-size-step-1) * var(--idg-ux-type-scale)); }`,
  "idg-brand-export": `
    :host { --idg-ux-type-scale: inherit; }
    .export { --_gap: calc(var(--idg-layout-gap) * var(--idg-density-gap-scale)); }
    .artefact { padding: calc(var(--idg-space-s) * var(--idg-density-gap-scale)); }
    .title { font-size: calc(var(--idg-font-size-step-1) * var(--idg-ux-type-scale)); }
    .actions idg-button::part(control) {
      font-size: calc(var(--idg-font-size-step-neg1) * var(--idg-ux-type-scale));
    }`,
  "idg-accordion-item": `.title { overflow-wrap: normal; }`,
};

interface Size {
  context: string;
  width: number;
  height: number;
  /** Whether the host is as wide as its content: an inline box, or in a parent that sizes it so. */
  contentSized: boolean;
  /**
   * How far, in pixels and summed over every run of text, the component's text reaches past the
   * component, the column it is in, or a box inside it that clips it; and how far a box the
   * component draws reaches past the component or the column (a tab, past its list by more than a
   * pixel). Text that only stands in the component's own padding is not counted: it is not broken.
   */
  overflow: number;
  /** Whether the component is a card whose heading has a word wider than the heading's box. */
  headingWordWider: boolean;
  /** How far, in pixels, an accordion heading's text runs across its chevron, at most over its lines. */
  overChevron: number;
  /** A consent banner's buttons: each one's width, and how far its control (the native button) reaches past the button's own box. */
  buttons: { width: number; controlOver: number }[];
}

async function place(page: Page, component: Markup): Promise<void> {
  await page.evaluate(
    ({ tree, contexts, long }) => {
      type Built = string | readonly [string, Record<string, string>, ...Built[]];
      const build = (node: Built): Node => {
        if (typeof node === "string") return document.createTextNode(node);
        const [name, attributes, ...children] = node;
        const made = document.createElement(name);
        for (const [key, value] of Object.entries(attributes)) {
          if (key.startsWith(".")) {
            (made as unknown as Record<string, unknown>)[key.slice(1)] = JSON.parse(value);
          } else made.setAttribute(key, value);
        }
        for (const child of children) made.append(build(child));
        return made;
      };
      const text = (style: string, words: string) => {
        const span = document.createElement("div");
        span.style.cssText = style;
        span.textContent = words;
        return span;
      };
      document.querySelector("#probe")?.remove();
      const holder = document.createElement("div");
      holder.id = "probe";
      for (const [name, context] of contexts) {
        const parent = document.createElement("div");
        parent.dataset.context = name;
        parent.dataset.sized = context.sized;
        parent.style.cssText = `${context.style}; margin-block-end: 24px`;
        if (context.beside === "cell") {
          const cell = document.createElement("div");
          cell.style.cssText = "display: table-cell";
          cell.append(build(JSON.parse(tree) as Built));
          parent.append(cell, text("display: table-cell", `${long} ${long}`));
        } else {
          parent.append(build(JSON.parse(tree) as Built));
          if (context.beside === "flex") parent.append(text("flex: 1 1 auto", long));
        }
        holder.append(parent);
      }
      document.body.prepend(holder);
    },
    { tree: JSON.stringify(component), contexts: Object.entries(CONTEXTS), long: LONG },
  );
  await hydrated(page);
  await settleFrames(page);
  // A dialog rises and fades in over a fraction of a second, and is measured where it stands.
  await page.evaluate(() => {
    for (const dialog of document.querySelectorAll("idg-dialog")) {
      const native = dialog.shadowRoot?.querySelector(".dialog");
      if (!native) throw new Error("a dialog of the probe draws no box");
      for (const animation of native.getAnimations()) animation.finish();
    }
  });
}

function sizes(page: Page): Promise<Size[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("#probe > [data-context]")].map((parent) => {
      const host = parent.querySelector('[class~="hydrated"]');
      if (!host) throw new Error(`no component in ${parent.dataset.context ?? ""}`);
      const contentSized =
        parent.dataset.sized === "content" || getComputedStyle(host).display.startsWith("inline");
      // A dialog's host draws no box of its own: its box is the native dialog, fixed to the window.
      const subject =
        host.localName === "idg-dialog" ? host.shadowRoot?.querySelector(".dialog") : host;
      if (!subject) throw new Error(`no box to measure in ${parent.dataset.context ?? ""}`);
      const own = subject.getBoundingClientRect();
      const room = subject === host ? parent.getBoundingClientRect() : own;
      interface Edges {
        left: number;
        right: number;
      }
      const narrower = (one: Edges, other: Edges): Edges => ({
        left: Math.max(one.left, other.left),
        right: Math.min(one.right, other.right),
      });
      const past = (box: Edges, limit: Edges) =>
        Math.max(0, box.right - limit.right, limit.left - box.left);
      const up = (element: Element): Element | null => {
        const next: Node | null = element.assignedSlot ?? element.parentNode;
        return next instanceof ShadowRoot ? next.host : next instanceof Element ? next : null;
      };
      // Every box between a run of text and the host that clips what leaves it, by its padding box.
      const clips = (text: Text): Edges[] => {
        const found: Edges[] = [];
        for (
          let element: Element | null = text.assignedSlot ?? text.parentElement;
          element;
          element = up(element)
        ) {
          if (getComputedStyle(element).overflowX !== "visible") {
            const box = element.getBoundingClientRect();
            const left = box.left + element.clientLeft;
            found.push({ left, right: left + element.clientWidth });
          }
          if (element === host) break;
        }
        return found;
      };
      const drawn = (style: CSSStyleDeclaration) =>
        style.backgroundColor !== "rgba(0, 0, 0, 0)" ||
        style.backgroundImage !== "none" ||
        (style.borderRightStyle !== "none" && Number.parseFloat(style.borderRightWidth) > 0);
      let overflow = 0;
      const walk = (node: Node): void => {
        if (node instanceof Text && node.data.trim()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          const limits = [narrower(own, room), ...clips(node)];
          let most = 0;
          for (const line of range.getClientRects()) {
            if (line.width > 0) {
              for (const limit of limits) most = Math.max(most, past(line, limit));
            }
          }
          overflow += most;
        }
        if (node instanceof Element && node.getRootNode() instanceof ShadowRoot) {
          // A box the component draws (a background or a border), past the component or the column
          // it is in; and a tab, which is drawn when it is chosen, hovered or focused, past its list
          // by more than the pixel a tab is allowed, so that a fraction of one does not wrap its
          // label.
          const tabs = node.classList.contains("tab")
            ? (node.getRootNode() as ShadowRoot).host.closest("idg-tabs")
            : null;
          const list = tabs?.shadowRoot?.querySelector(".list");
          if (list) {
            const beyond = past(node.getBoundingClientRect(), list.getBoundingClientRect());
            if (beyond > 1.01) overflow += beyond;
          } else if (drawn(getComputedStyle(node)))
            overflow += past(node.getBoundingClientRect(), narrower(own, room));
        }
        if (node instanceof Element && node.shadowRoot) walk(node.shadowRoot);
        node.childNodes.forEach(walk);
      };
      walk(host);
      // A card's heading: whether its longest word is wider than the heading's content box.
      let headingWordWider = false;
      const heading =
        host.localName === "idg-card" ? host.shadowRoot?.querySelector(".heading") : null;
      if (heading) {
        const style = getComputedStyle(heading);
        const context = document.createElement("canvas").getContext("2d");
        if (!context) throw new Error("no canvas");
        context.font = style.font;
        const text = heading.textContent;
        const shown = style.textTransform === "uppercase" ? text.toUpperCase() : text;
        const spacing = Number.parseFloat(style.letterSpacing) || 0;
        const widest = Math.max(
          ...shown
            .split(/\s+/)
            .filter(Boolean)
            .map((word) => context.measureText(word).width + spacing * word.length),
        );
        const content =
          heading.clientWidth -
          Number.parseFloat(style.paddingLeft) -
          Number.parseFloat(style.paddingRight);
        headingWordWider = widest > content + 0.5;
      }
      // An accordion heading's text drawn across its chevron, by the width the two share on a line.
      let overChevron = 0;
      for (const item of host.localName === "idg-accordion"
        ? host.querySelectorAll("idg-accordion-item")
        : []) {
        const chevron = item.shadowRoot?.querySelector(".chevron")?.getBoundingClientRect();
        const slot = item.shadowRoot?.querySelector(".title slot");
        if (!chevron || !(slot instanceof HTMLSlotElement)) continue;
        const assigned = slot.assignedNodes({ flatten: true });
        for (const node of assigned.length > 0 ? assigned : [...slot.childNodes]) {
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const line of range.getClientRects()) {
            const across = Math.min(line.right, chevron.right) - Math.max(line.left, chevron.left);
            const down = Math.min(line.bottom, chevron.bottom) - Math.max(line.top, chevron.top);
            if (down > 0) overChevron = Math.max(overChevron, across);
          }
        }
      }
      const buttons: { width: number; controlOver: number }[] = [];
      for (const button of host.localName === "idg-consent-banner"
        ? (host.shadowRoot?.querySelectorAll("idg-button") ?? [])
        : []) {
        const control = button.shadowRoot?.querySelector("button, a")?.getBoundingClientRect();
        if (!control) throw new Error("a banner's button draws no control");
        const box = button.getBoundingClientRect();
        buttons.push({
          width: box.width,
          controlOver: Math.max(0, control.right - box.right, box.left - control.left),
        });
      }
      return {
        context: parent.dataset.context ?? "",
        width: own.width,
        height: own.height,
        contentSized,
        overflow,
        headingWordWider,
        overChevron,
        buttons,
      };
    }),
  );
}

/**
 * The components whose entry takes back only their own rules: what they draw inside them (the
 * banner's and the export's buttons) keeps the adjustments it has, since those have entries and tests of their own and
 * the banner's rule is compared by itself.
 */
const OWN_RULES_ONLY = new Set(["idg-consent-banner", "idg-dialog", "idg-brand-export"]);

/** Takes the narrow adjustments out of every component in the probe, nested ones too. */
async function withReference(page: Page): Promise<void> {
  await page.evaluate(
    ([reference, ownOnly]) => {
      const walk = (root: ParentNode): void => {
        for (const element of root.querySelectorAll("*")) {
          const inner = element.shadowRoot;
          if (!inner) continue;
          const css = reference[element.localName];
          if (css !== undefined) {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync(css);
            inner.adoptedStyleSheets = [...inner.adoptedStyleSheets, sheet];
          }
          if (!ownOnly.includes(element.localName)) walk(inner);
        }
      };
      const probe = document.querySelector("#probe");
      if (!probe) throw new Error("no probe");
      walk(probe);
    },
    [REFERENCE, [...OWN_RULES_ONLY]] as const,
  );
  await settleFrames(page);
}

// Every design, since each sets its own borders, padding and faces, in the narrowest window and a
// tablet's (above that nothing changes the components again), and at 375px for the card and the
// vertical tabs, whose rules change between the two.
const AT_375 = new Set([
  "card",
  "vertical tabs",
  "short vertical tabs",
  "vertical tabs with an icon and a badge",
]);
// The consent banner's buttons are also compared at 1280px, where a design's own sizes are largest and
// a column of 160px was once drawn 0.58px wider than it was.
const AT_1280 = new Set(["consent banner"]);
// Compared as an engine without calc-size() (Firefox, Safari) draws them.
const WITHOUT_CALC_SIZE = new Set(["stat without calc-size()"]);
for (const width of [320, 375, 768, 1280]) {
  test.describe(`at ${String(width)}px and 100% text a component is the size it was in a parent sized by its content or a narrow column`, () => {
    for (const [name, component] of Object.entries(COMPONENTS)) {
      if (width === 375 && !AT_375.has(name)) continue;
      if (width === 1280 && !AT_1280.has(name)) continue;
      test(name, async ({ page }) => {
        test.setTimeout(120_000);
        await page.setViewportSize({ width, height: 900 });
        await page.goto("/fixtures/surfaces.html");
        await hydrated(page);
        await page.evaluate((styles) => {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(
            Object.entries(styles)
              .map(([name, style]) => `[data-part="${name}"] idg-tab::part(tab) { ${style} }`)
              .join("\n"),
          );
          document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
        }, PART_STYLES);
        let stripped = 0;
        const failures: string[] = [];
        for (const design of DESIGNS) {
          await applyAxes(page, { design });
          await place(page, component);
          if (WITHOUT_CALC_SIZE.has(name)) stripped += await withoutCalcSize(page);
          const found = await sizes(page);
          await withReference(page);
          const expected = await sizes(page);
          expect(found.length).toBe(Object.keys(CONTEXTS).length);
          found.forEach((size, index) => {
            const reference = expected[index];
            if (!reference) return;
            size.buttons.forEach((button, at) => {
              const before = reference.buttons[at];
              if (!before) return;
              // The one difference allowed of a banner's button, which is never narrower than its
              // longest word and padding now (its host's minimum was zero): where its control was
              // wider than the button's box, drawn over what was beside it or past the banner's
              // padding, the button is as wide as the control, and no wider. So a button is the
              // width it was, but for the width its control reached past it, which is 0.58px in a
              // 160px column in brutalist at 1280px and wider, and more in a banner squeezed in a
              // flex row at 320 to 390px. Never narrower, and the control is inside it.
              const same = Math.abs(button.width - before.width) <= 0.5;
              const mended =
                before.controlOver > 0.5 &&
                button.controlOver <= 0.5 &&
                button.width >= before.width - 0.5 &&
                button.width <= before.width + before.controlOver + 0.5;
              if (!same && !mended) {
                failures.push(
                  `${design}, ${size.context}: button ${String(at + 1)} is ${button.width.toFixed(2)}px wide, was ${before.width.toFixed(2)}px, its control ${before.controlOver.toFixed(2)}px past it, now ${button.controlOver.toFixed(2)}px`,
                );
              }
            });
          });
          found.forEach((size, index) => {
            const reference = expected[index];
            if (!reference) return;
            const sameWidth = Math.abs(size.width - reference.width) <= 0.5;
            const sameHeight = Math.abs(size.height - reference.height) <= 0.5;
            // A difference is allowed only where the text reached past the component before (a
            // component squeezed below its content, in a flex row or a narrow column), and now
            // reaches less far: the text wraps, so the component may grow taller, and it may be
            // wider only where it is as wide as its content, which reached past it.
            const mended =
              reference.overflow > 1 &&
              size.overflow < reference.overflow - 0.5 &&
              (sameWidth || size.contentSized);
            // The one exception: a card's heading breaks a word wider than its box, at any width,
            // where it used to stand in the card's padding. It is what keeps a heading word from
            // being clipped by the card's edge with a large root font size, which no media query
            // sees. Only a card, only taller, and only where a heading word was wider than its box.
            const heading =
              component[0] === "idg-card" &&
              sameWidth &&
              size.height > reference.height &&
              reference.headingWordWider;
            // On main a heading word wider than the room beside an accordion's chevron ran across the
            // chevron, which is broken though it stays inside the item. Only an accordion, only
            // where its heading's text crossed the chevron by more than a pixel and now does not,
            // no narrower or shorter, and wider only where it is as wide as its content.
            const chevron =
              component[0] === "idg-accordion" &&
              reference.overChevron > 1 &&
              size.overChevron <= 1 &&
              (sameWidth || size.contentSized) &&
              size.width >= reference.width - 0.5 &&
              size.height >= reference.height - 0.5;
            if (!(sameWidth && sameHeight) && !mended && !heading && !chevron) {
              failures.push(
                `${design}, ${size.context}: ${String(Math.round(size.width))}x${String(Math.round(size.height))}, was ${String(Math.round(reference.width))}x${String(Math.round(reference.height))}${size.overflow > 1 || reference.overflow > 1 ? `, text ${String(Math.round(size.overflow))}px past it, was ${String(Math.round(reference.overflow))}px` : ""}`,
              );
            }
          });
        }
        if (WITHOUT_CALC_SIZE.has(name)) expect(stripped).toBeGreaterThan(0);
        expect(failures).toEqual([]);
      });
    }
  });
}

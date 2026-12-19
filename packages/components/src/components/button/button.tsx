import {
  AttachInternals,
  Component,
  h,
  Listen,
  Prop,
  Watch,
  type FunctionalComponent,
} from "@stencil/core";
import { linkRel, oneOf, safeUrl } from "../../utils/controls-copies";
import {
  BUTTON_SIZES,
  BUTTON_TYPES,
  BUTTON_VARIANTS,
  type ButtonSize,
  type ButtonType,
  type ButtonVariant,
} from "./button-options";

/** The native input types Enter submits a form from, through its default button. */
const SINGLE_LINE = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

interface SubmitCandidate extends Element {
  readonly type?: unknown;
  readonly href?: unknown;
}

/** A form's first submit button: a native one, an image input or an idg-button that is no link. */
function defaultButton(form: HTMLFormElement): Element | undefined {
  return (Array.from(form.elements) as SubmitCandidate[]).find(
    (element) =>
      (element.type === "submit" || (element.type === "image" && element.localName === "input")) &&
      !element.href,
  );
}

/**
 * A button, or a link drawn as one when it has an `href`. It is form associated, so a submit or
 * reset button acts on its form with no script in the page.
 *
 * @slot - The label.
 * @slot start - Content before the label, such as an icon.
 * @slot end - Content after the label.
 * @part control - The native button or link.
 * @part label - The wrapper around the default slot.
 * @part spinner - The loading indicator.
 * @a11yRole A native `button`, or a native `a` when it has an `href` (a link drawn as a button).
 *   `loading` adds `aria-busy`; an `unavailable` or loading button has `aria-disabled`.
 * @a11yKeyboard Tab focuses it; Enter and Space activate a button, and Enter follows a link.
 *   `disabled` takes it out of the tab order; `unavailable` and `loading` keep it focusable and
 *   make a press do nothing. A submit or reset button acts on its form. As its form's default
 *   button (its first submit button) it is what Enter in a single-line field of the form presses,
 *   and one that is disabled, busy or unavailable submits nothing.
 * @a11yName Named by its default slot. The spinner and a `shortcut` hint are hidden from assistive
 *   technology, and `shortcut` is also given as `aria-keyshortcuts`. `accessible-description` is
 *   read as its description, not part of its name.
 * @a11yAuthor Give every button text, or an accessible name where the slot holds only an icon. Use
 *   `href` for navigation and a button for an action. The `accessible-` properties are for overlays
 *   and tooltips to set.
 */
@Component({
  tag: "idg-button",
  styleUrls: ["../../styles/control.css", "../../styles/visually-hidden.css", "button.css"],
  shadow: true,
  formAssociated: true,
})
export class IdgButton {
  @AttachInternals() internals!: ElementInternals;

  /** Visual emphasis. */
  @Prop({ reflect: true }) variant: ButtonVariant = "primary";

  /** Control size. Never smaller than the design's minimum target size. */
  @Prop({ reflect: true }) size: ButtonSize = "md";

  /** What activating the button does inside a form. Ignored when `href` is set. */
  @Prop() type: ButtonType = "button";

  /** Blocks activation and takes the control out of the tab order. */
  @Prop({ reflect: true }) disabled = false;

  /** Shows a spinner and blocks activation, but keeps the control focusable. */
  @Prop({ reflect: true }) loading = false;

  /**
   * Unavailable for now: marked `aria-disabled`, drawn faded and kept in the tab order, so focus
   * stays on it, and a press does nothing. For an action that is not ready yet, such as one that
   * waits for an object the page gives later; unlike `loading`, no spinner replaces the start slot,
   * so nothing changes size when it becomes available.
   */
  @Prop({ reflect: true }) unavailable = false;

  /** Renders a link. Only http, https, mailto, tel and relative urls are kept. */
  @Prop() href?: string;

  /** Where a link opens. Anything but `_self` adds `rel="noopener noreferrer"`. */
  @Prop() target?: string;

  /** Link relationship. */
  @Prop() rel?: string;

  /** Stretches the button to its container. */
  @Prop({ attribute: "full-width", reflect: true }) fullWidth = false;

  /** A hint such as `Enter`, shown only when the UX mode turns shortcuts on. */
  @Prop() shortcut?: string;

  /** Set by an overlay this button opens: whether it is open (`aria-expanded`). */
  @Prop() accessibleExpanded?: boolean;

  /** Set by an overlay this button opens: what kind of popup it is (`aria-haspopup`). */
  @Prop() accessibleHaspopup?: string;

  /** Set by an overlay this button opens: the element it opens (`aria-controls`). */
  @Prop() accessibleControls?: Element[];

  /** Set by idg-tooltip: the hint, as the control's accessible description. */
  @Prop() accessibleDescription?: string;

  private native?: HTMLElement;
  /** Set from a change of variant until the render that draws it has been styled. */
  private restyling = false;

  // A new variant is drawn at once, not eased from the old one by the control's transition, which
  // is for the user's hover and press: a framework that reuses a button for another (a list
  // patched without keys) would otherwise show the old look fading into the new, the text's
  // contrast dipping on the way.
  @Watch("variant")
  variantChanged(): void {
    this.restyling = true;
  }

  // An element reference cannot be an attribute, so the controls relation is set as a property.
  // Pointing out of this root to the overlay's host is allowed by element reflection.
  componentDidRender(): void {
    const native = this.native as
      (HTMLElement & { ariaControlsElements?: Element[] | null }) | undefined;
    if (native && "ariaControlsElements" in native) {
      native.ariaControlsElements = this.accessibleControls ?? null;
    }
    this.reconcileUnavailable();
    this.endRestyle();
  }

  // The new look is computed while transitions are off, so turning them back on starts none.
  private endRestyle(): void {
    const native = this.native;
    if (!this.restyling || !native) return;
    this.restyling = false;
    // A method call, which a minifier keeps where it would drop a bare property read.
    getComputedStyle(native).getPropertyValue("color");
    native.classList.remove("restyled");
  }

  // A button drawn on the server while unavailable carries aria-disabled in its markup. Hydration
  // keeps an attribute the browser's first render leaves out, so one that has become available
  // before its script ran would stay marked unavailable; the state decides it after every render,
  // and it is written only when it changes, so an observer of the control sees no false changes.
  private reconcileUnavailable(): void {
    const native = this.native;
    if (!native) return;
    const wanted = this.markedUnavailable() ? "true" : null;
    if (native.getAttribute("aria-disabled") === wanted) return;
    if (wanted) native.setAttribute("aria-disabled", wanted);
    else native.removeAttribute("aria-disabled");
  }

  // Enter in a native single-line field submits its form through its default button, the first
  // submit button, which the browser looks for among native buttons only. As that default button,
  // this one takes the keypress over at window, the end of its path, so a listener before it can
  // still cancel it: it is clicked, as a native one is (with Control, Alt or Meta nothing is), and
  // a disabled, busy or unavailable one submits nothing. The submitter is null, as for a click: a
  // form-associated element cannot be one.
  @Listen("keypress", { target: "window" })
  handleWindowKeypress(event: KeyboardEvent): void {
    if (event.key !== "Enter" || !event.isTrusted || event.defaultPrevented || event.isComposing) {
      return;
    }
    const field = event.composedPath()[0];
    if (!(field instanceof HTMLInputElement) || !SINGLE_LINE.has(field.type)) return;
    const form = this.internals.form;
    const host = (this.native?.getRootNode() as ShadowRoot | undefined)?.host;
    if (!form || field.form !== form || defaultButton(form) !== host) return;
    event.preventDefault();
    if (!this.isBlocked() && !event.ctrlKey && !event.altKey && !event.metaKey)
      this.native?.click();
  }

  // Handled on the inner control, which every pointer and keyboard activation passes through,
  // so a blocked click never reaches the consumer's listeners on the host.
  private handleClick = (event: MouseEvent): void => {
    if (this.isBlocked()) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (!this.isLink()) this.activateForm();
  };

  // What aria-disabled says: a link with no href left, or a button that is busy or unavailable
  // (a disabled button says it with the native attribute).
  private markedUnavailable(): boolean {
    if (this.isLink()) return this.isBlocked() || safeUrl(this.href) === undefined;
    return (this.loading || this.unavailable) && !this.disabled;
  }

  private isBlocked(): boolean {
    return this.disabled || this.loading || this.unavailable;
  }

  private isLink(): boolean {
    return Boolean(this.href);
  }

  // A button inside a shadow root is not associated with the outer form, so the host does it.
  private activateForm(): void {
    const form = this.internals.form;
    const type = oneOf(BUTTON_TYPES, this.type, "button");
    if (type === "submit") form?.requestSubmit();
    else if (type === "reset") form?.reset();
  }

  render() {
    const variant = oneOf(BUTTON_VARIANTS, this.variant, "primary");
    const size = oneOf(BUTTON_SIZES, this.size, "md");
    const shared = {
      class: {
        control: true,
        [`variant-${variant}`]: true,
        [`size-${size}`]: true,
        restyled: this.restyling,
      },
      part: "control",
      onClick: this.handleClick,
      "aria-busy": this.loading ? "true" : undefined,
      "aria-keyshortcuts": this.shortcut === "" ? undefined : this.shortcut,
      "aria-expanded":
        this.accessibleExpanded === undefined ? undefined : String(this.accessibleExpanded),
      "aria-haspopup": this.accessibleHaspopup === "" ? undefined : this.accessibleHaspopup,
      "aria-describedby": this.accessibleDescription ? "description" : undefined,
      ref: (element?: HTMLElement) => (this.native = element),
    };

    const content = <Content loading={this.loading} shortcut={this.shortcut} />;
    // Outside the control, so the description is not read as part of the button's name.
    const description = this.accessibleDescription ? (
      <span id="description" class="visually-hidden">
        {this.accessibleDescription}
      </span>
    ) : null;

    if (this.isLink()) {
      // Without an href an anchor is neither focusable nor a link, so it is given the role back
      // and marked unavailable, which is also how a disabled or unsafe link is shown.
      const href = this.isBlocked() ? undefined : safeUrl(this.href);
      const unavailable = href === undefined;
      return [
        <a
          {...shared}
          href={href}
          role={unavailable ? "link" : undefined}
          aria-disabled={this.markedUnavailable() ? "true" : undefined}
          target={unavailable ? undefined : this.target}
          rel={unavailable ? undefined : linkRel(this.target, this.rel)}
        >
          {content}
        </a>,
        description,
      ];
    }

    return [
      <button
        {...shared}
        type={oneOf(BUTTON_TYPES, this.type, "button")}
        disabled={this.disabled}
        aria-disabled={this.markedUnavailable() ? "true" : undefined}
      >
        {content}
      </button>,
      description,
    ];
  }
}

interface ContentProps {
  loading: boolean;
  shortcut: string | undefined;
}

const Content: FunctionalComponent<ContentProps> = ({ loading, shortcut }) => [
  loading ? <span class="spinner" part="spinner" aria-hidden="true" /> : null,
  <slot name="start" />,
  <span class="label" part="label">
    <slot />
  </span>,
  <slot name="end" />,
  shortcut ? (
    <kbd class="shortcut" aria-hidden="true">
      {shortcut}
    </kbd>
  ) : null,
];

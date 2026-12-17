// The HTML implicit submission algorithm, for controls whose native input sits in a shadow root:
// such an input has no form owner, so the browser never submits the form on Enter by itself.
// https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#implicit-submission

/**
 * The input types that block implicit submission; every type of idg-input is one of them. The
 * spec lists the date and time types too, but Chromium leaves them out (a date field next to one
 * text field does not keep it from submitting), and the comparison is with the browser.
 */
const BLOCKING_TYPES = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

interface TypedElement extends Element {
  readonly type?: unknown;
  readonly loading?: unknown;
  readonly unavailable?: unknown;
  readonly href?: unknown;
}

function isSubmitButton(element: TypedElement): boolean {
  switch (element.localName) {
    case "button":
      return element.type === "submit";
    case "input":
      return element.type === "submit" || element.type === "image";
    case "idg-button":
      // With an href it is a link, whatever its type: Enter must never follow it.
      return element.type === "submit" && !element.href && !element.hasAttribute("href");
    default:
      return false;
  }
}

function blocksImplicitSubmission(element: TypedElement): boolean {
  if (element.localName === "idg-input") return true;
  return element.localName === "input" && BLOCKING_TYPES.has(String(element.type));
}

function isUnavailable(element: TypedElement): boolean {
  return element.matches(":disabled") || element.loading === true || element.unavailable === true;
}

// Implicit submission clicks the default button, so the click listeners run and the button is the
// submitter. An idg-button handles activation on its inner control, which is what is clicked.
function activate(button: HTMLElement): void {
  if (button.localName !== "idg-button") {
    button.click();
    return;
  }
  button.shadowRoot?.querySelector<HTMLElement>('[part="control"]')?.click();
}

/** The parts of a keypress the decision reads. */
export type ImplicitSubmissionKey = Pick<
  KeyboardEvent,
  "key" | "isTrusted" | "isComposing" | "defaultPrevented" | "ctrlKey" | "altKey" | "metaKey"
>;

/**
 * Whether a keypress in a single-line field asks for implicit submission, as the browser decides
 * for a native input: Enter the user pressed (a script's synthetic event never submits), not while
 * an input method is composing, not cancelled, and without Control, Alt or Meta (Shift+Enter
 * submits, as in Chromium).
 */
export function asksForImplicitSubmission(event: ImplicitSubmissionKey): boolean {
  return (
    event.key === "Enter" &&
    event.isTrusted &&
    !event.isComposing &&
    !event.defaultPrevented &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey
  );
}

/**
 * What Enter in a single-line field does to its form: the default button (the first submit
 * button) is clicked unless it is disabled, busy or unavailable; without one, the form is submitted only when
 * it has no other field that blocks implicit submission.
 */
export function submitImplicitly(form: HTMLFormElement): void {
  const elements = Array.from(form.elements) as TypedElement[];
  const button = elements.find(isSubmitButton);
  if (button) {
    if (!isUnavailable(button)) activate(button as HTMLElement);
    return;
  }
  if (elements.filter(blocksImplicitSubmission).length === 1) form.requestSubmit();
}

/**
 * The form of the native single-line field a keypress asks for implicit submission in, when
 * `button` is that form's default button. The browser looks for the default button among native
 * buttons only, so it would submit past an idg-button that is disabled, busy or unavailable, and
 * with no click: the idg-button takes such a keypress over.
 */
export function formLeftToButton(event: KeyboardEvent, button: Element): HTMLFormElement | null {
  if (!asksForImplicitSubmission(event)) return null;
  const field = event.composedPath()[0];
  if (!(field instanceof HTMLInputElement) || !blocksImplicitSubmission(field)) return null;
  const form = field.form;
  if (!form) return null;
  const elements = Array.from(form.elements) as TypedElement[];
  return elements.find(isSubmitButton) === button ? form : null;
}

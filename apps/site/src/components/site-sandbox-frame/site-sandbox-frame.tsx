import { Build, Component, Prop, State, h, readTask, writeTask } from "@stencil/core";
import { REGISTRY, type VariationState } from "@identgineer/variations";
import { entryOf, readCatalogue, type Catalogue } from "../../sandbox/catalogue";
import { detailText } from "../../sandbox/detail-text";
import { heightReading, type HeightReport } from "../../sandbox/frame-height";
import { drawPreview, type Preview } from "../../sandbox/frame-preview";
import { readPageMessage, sandboxMessage, type FrameMessage } from "../../sandbox/protocol";
import { showVariation } from "../../sandbox/variation-root";

/** What the frame shows: a note until it has drawn a state the page sent, then the preview. */
type Status = "no-script" | "top-level" | "waiting" | "drawn" | "refused";

const NOTES: Readonly<Record<Exclude<Status, "drawn">, string>> = {
  "no-script": "The live preview needs JavaScript.",
  "top-level":
    "This page draws the sandbox's previews, inside the sandbox page at /sandbox/, which tells it what to draw.",
  waiting: "Waiting for the sandbox page to say what to draw.",
  refused: "The sandbox page asked for a preview this frame does not draw.",
};

/** The longest the frame waits for a drawn element to render before it says it has drawn it. */
const READY_WAIT_MS = 3_000;

/**
 * Settles once every update the components have queued by now has rendered. An element already
 * drawn is ready at once, and renders a changed property later, in the frame's next write of the
 * components' task queue, as do the elements that update in turn; a read queued from a write of that
 * queue comes only after all its writes, so the state read then is the one drawn, unless the queue
 * ran out of its time in that frame and put writes off to the next. The read is the promise's, after
 * the frame's whole turn of the queue, so a read queued alone would come after its writes as well
 * but for that same case, where it is not held behind the update at all.
 */
function rendered(): Promise<void> {
  return new Promise((resolve) => {
    writeTask(() => {
      readTask(() => {
        resolve();
      });
    });
  });
}

/** Every axis at its default, which an axis the page did not send, or sent wrong, falls back to. */
const DEFAULT_VARIATION: VariationState = {
  theme: REGISTRY.theme.defaultId,
  design: REGISTRY.design.defaultId,
  layout: REGISTRY.layout.defaultId,
  ux: REGISTRY.ux.defaultId,
  scheme: "system",
};

/**
 * The sandbox's preview frame: the page `/sandbox/frame/`, which the sandbox's page loads in an
 * `<iframe sandbox="allow-scripts">`, so it runs in an opaque origin, under a policy of its own,
 * and can read nothing of the site's storage, cookies or page. It listens to its parent alone, reads
 * each message as untrusted (`readPageMessage`, against the catalogue), applies the variation to its
 * own root and draws the state (`drawPreview`); it tells the parent when it is ready, what it drew,
 * how tall its content is and every event of the element, its detail as text. A link or a form in
 * the preview does nothing: the frame stays on its page.
 */
@Component({ tag: "site-sandbox-frame" })
export class SiteSandboxFrame {
  /** The catalogue, as JSON, from the prerenderer. */
  @Prop() readonly catalogue: string = "";

  @State() status: Status = "no-script";

  private parsed: Catalogue | undefined;
  private root: HTMLElement | undefined;
  private preview: Preview | undefined;
  private resizes: ResizeObserver | undefined;
  /** The number of the last message the page sent, which the frame's reports carry. */
  private draw = 0;
  /** What the frame reported last, so it says nothing while nothing changes. */
  private reported: HeightReport | undefined;
  /** How many states have been drawn, so only the last is said to be drawn once it is ready. */
  private drawing = 0;
  /** How many messages have been answered, so only the last is reported once it is rendered. */
  private answering = 0;
  /** Settles once the last state's element is ready, or has been waited for long enough. */
  private ready: Promise<unknown> = Promise.resolve();
  /** Whether the last message is rendered, so the height reported is its own. */
  private measuring = false;
  /** The site's origin, the origin of the frame's address, which its parent's messages come from. */
  private siteOrigin = "";

  connectedCallback() {
    if (!Build.isBrowser) return;
    this.parsed = readCatalogue(this.catalogue);
    this.siteOrigin = new URL(window.location.href).origin;
    if (window.parent === window) {
      this.status = "top-level";
      return;
    }
    this.status = "waiting";
    window.addEventListener("message", this.received);
    window.addEventListener("click", this.stayOnPage, true);
    window.addEventListener("submit", this.stayOnPage, true);
    // The page sets the frame's height and the window its width, which the preview may not follow:
    // read then too, so the last reading has the frame's height as it is.
    window.addEventListener("resize", this.resized);
    // Made on each connection, which disconnecting ends, so an element taken out and put back keeps
    // reporting. The browser does not lay out a frame of another origin while it is out of view, so
    // a change made then is reported once the frame comes into view.
    this.resizes = new ResizeObserver(() => {
      this.reportHeight();
    });
    if (this.root !== undefined) this.resizes.observe(this.root);
    this.post({ type: "ready" });
  }

  disconnectedCallback() {
    window.removeEventListener("message", this.received);
    window.removeEventListener("click", this.stayOnPage, true);
    window.removeEventListener("submit", this.stayOnPage, true);
    window.removeEventListener("resize", this.resized);
    this.resizes?.disconnect();
    this.resizes = undefined;
  }

  componentDidLoad() {
    if (this.root !== undefined) this.resizes?.observe(this.root);
  }

  private post(message: FrameMessage) {
    window.parent.postMessage(sandboxMessage(message), this.siteOrigin);
  }

  private reportHeight() {
    if (this.root === undefined || !this.measuring) return;
    const reading = heightReading({
      box: this.root.getBoundingClientRect().height,
      frame: window.innerHeight,
      visible: document.documentElement.clientHeight,
    });
    const report = { height: reading.content, viewport: reading.viewport, draw: this.draw };
    const last = this.reported;
    if (
      last?.height === report.height &&
      last.viewport === report.viewport &&
      last.draw === report.draw
    ) {
      return;
    }
    this.reported = report;
    this.post({ type: "size", ...report });
  }

  private readonly resized = () => {
    this.reportHeight();
  };

  /** A link or a form in the preview would take the frame off its page: none is followed. */
  private readonly stayOnPage = (event: Event) => {
    const leaves =
      event.type === "submit" ||
      event
        .composedPath()
        .some((node) => node instanceof Element && node.closest("a[href], area[href]") !== null);
    if (leaves) event.preventDefault();
  };

  private readonly received = (event: MessageEvent) => {
    if (event.source !== window.parent || event.origin !== this.siteOrigin) return;
    const catalogue = this.parsed;
    if (catalogue === undefined || this.root === undefined) return;
    const message = readPageMessage(event.data, catalogue);
    if (message === undefined) return;
    if (message.type === "refused") {
      if (this.preview === undefined) this.status = "refused";
      this.post(message);
      return;
    }
    if (message.type === "measure") {
      this.answer(message.draw);
      return;
    }
    const entry = entryOf(catalogue, message.preview.tag);
    if (entry === undefined) return;
    showVariation(document.documentElement, { ...DEFAULT_VARIATION, ...message.variation });
    const previous = message.fresh ? undefined : this.preview;
    this.preview = drawPreview(
      this.root,
      entry,
      message.preview,
      previous,
      (name, detail) => {
        this.post({ type: "event", tag: entry.tag, name, detail: detailText(detail) });
      },
      catalogue,
    );
    // Said once the element has rendered, so the page never shows a preview the component has not
    // drawn yet; a state sent meanwhile replaces this one, and only the last is said to be drawn.
    const drawing = (this.drawing += 1);
    const element = this.preview.element as HTMLElement & {
      componentOnReady?: () => Promise<unknown>;
    };
    this.ready = Promise.race([
      element.componentOnReady?.() ?? Promise.resolve(),
      new Promise((resolve) => setTimeout(resolve, READY_WAIT_MS)),
    ]);
    void this.ready.then(() => {
      if (drawing !== this.drawing) return;
      this.status = "drawn";
      this.post({ type: "rendered", tag: entry.tag });
    });
    this.answer(message.draw);
  };

  /**
   * Reports the height for a message once the last state drawn has rendered, numbered as the
   * message is, and from then on as it changes. An element drawn before is ready at once and
   * renders the state later: its height is reported once it has, so no report of this state is of
   * the one before it. While the frame is out of view the browser may render nothing, and the
   * report waits until it does.
   */
  private answer(draw: number) {
    this.measuring = false;
    this.draw = draw;
    const answering = (this.answering += 1);
    void this.ready.then(rendered).then(() => {
      if (answering !== this.answering) return;
      this.measuring = true;
      this.reportHeight();
    });
  }

  render() {
    const note = this.status === "drawn" ? undefined : NOTES[this.status];
    // The frame is a document of its own, so it has a main landmark of its own.
    return (
      <main>
        {note === undefined ? null : <p class="sandbox-frame-note">{note}</p>}
        <div
          class="sandbox-frame-root"
          ref={(element) => {
            this.root = element;
          }}
        />
      </main>
    );
  }
}

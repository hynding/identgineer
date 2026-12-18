import {
  Component,
  Element,
  Event,
  h,
  Listen,
  Prop,
  State,
  Watch,
  type EventEmitter,
} from "@stencil/core";
import { reflectControls } from "../../utils/aria-reflection";
import { deepActiveElement, firstFocusable, isWithin } from "../../utils/focus";
import { lockScroll, unlockScroll } from "../../utils/scroll-lock";
import {
  pinInset,
  releaseScrollPadding,
  reserveScrollPadding,
  revealAddressTarget,
} from "../../utils/scroll-padding";
import { itemsInSlot, watchItems } from "../../utils/slot-items";
import {
  navigationModeOf,
  type NavigationMode,
  type NavigationToggleDetail,
} from "./layout-options";
import {
  restoreViewport,
  takeViewport,
  watchLayoutAttribute,
  type Viewport,
} from "./layout-switch";

const REGIONS = ["brand", "navigation", "actions", "hero", "aside", "footer"] as const;

type Region = (typeof REGIONS)[number];
type Presence = Readonly<Record<Region, boolean>>;

function readPresence(host: HTMLElement): Presence {
  const has = (name: Region) => itemsInSlot(host, name).length > 0;
  return {
    brand: has("brand"),
    navigation: has("navigation"),
    actions: has("actions"),
    hero: has("hero"),
    aside: has("aside"),
    footer: has("footer"),
  };
}

function isSamePresence(a: Presence, b: Presence): boolean {
  return REGIONS.every((region) => a[region] === b[region]);
}

// Focus a change took away rests on the page itself, not on another control.
function isFocusDropped(active: Element | null): boolean {
  return active === null || active === document.body || active === document.documentElement;
}

function isVisible(element: Element): boolean {
  const candidate = element as HTMLElement;
  return (
    element.isConnected &&
    (typeof candidate.checkVisibility !== "function" || candidate.checkVisibility()) &&
    element.closest("[inert]") === null
  );
}

/**
 * The page shell. One page, written once, is housed in the structure the `data-layout` attribute of
 * the root (or of an ancestor) names: the same landmarks in the same reading order in all eight, and
 * only a stylesheet that places them differently. The shell never reorders its own tree, so the
 * order a reader and the Tab key meet things is the order of the markup in every layout.
 *
 * It is a size container, and every layout decides its small, medium and large arrangement from its
 * own width, never the viewport's. Where a layout collapses the navigation behind a toggle, the
 * stylesheet decides that too, and the script only reads what it decided (`--_nav`).
 *
 * A layout that gives the aside a column beside the content gives that column to the content when
 * nothing is slotted into the aside. `bento` pads its main tile as it pads the others below 40rem
 * of its own width, and twice that from there.
 *
 * @slot brand - The name or logo, which is also the way home.
 * @slot navigation - The navigation items, as direct children laid out in a row or a column.
 * @slot actions - Buttons and links for the whole page, such as signing in.
 * @slot hero - An optional leading section, drawn prominently by some layouts.
 * @slot - The main content.
 * @slot aside - Related content.
 * @slot footer - The page footer.
 * @part shell - The element that arranges every region.
 * @part skip - The skip link.
 * @part header - The banner.
 * @part brand - The wrapper around the brand slot.
 * @part toggle - The button that opens the collapsed navigation.
 * @part drawer - The panel that holds the navigation, in the page or over it.
 * @part close - The button that closes a navigation drawer.
 * @part navigation - The navigation landmark.
 * @part actions - The wrapper around the actions slot.
 * @part hero - The wrapper around the hero slot.
 * @part main - The main landmark.
 * @part aside - The complementary landmark.
 * @part footer - The footer landmark.
 * @a11yRole The page shell: a `header` (banner), `nav` (named "Main navigation"), `main` (focusable
 *   with tabindex -1, the skip link's target), an `aside` (named "Related content") and a `footer`,
 *   in the same order in all eight layouts. Where the navigation collapses, it is a drawer opened
 *   by a toggle button with `aria-expanded`.
 * @a11yKeyboard A skip link, "Skip to content", is the first control and moves focus to `main`. Tab
 *   order is the order of the markup in every layout. In a modal drawer the browser's close request
 *   (Escape) closes it and focus returns to the toggle; a non-modal drawer closes on Escape pressed
 *   inside it, and following a link in it closes it.
 * @a11yName Landmarks are named by `navigation-label`, `aside-label`; the toggle by `menu-label`
 *   ("Menu") and the drawer's close button by `close-label` ("Close"); the skip link by
 *   `skip-label`.
 * @a11yAuthor Put one `h1` in the page, content in the main slot and each region in its own slot.
 *   Translate the five labels. Keep the order of the markup the order it should be read.
 */
@Component({
  tag: "idg-layout",
  styleUrls: ["../../styles/focus-ring.css", "layout.css"],
  shadow: true,
})
export class IdgLayout {
  @Element() host!: HTMLElement;

  /** The accessible name of the navigation landmark. */
  @Prop({ attribute: "navigation-label" }) navigationLabel = "Main navigation";

  /** The accessible name of the aside landmark. */
  @Prop({ attribute: "aside-label" }) asideLabel = "Related content";

  /** The text of the skip link, the first control on the page. */
  @Prop({ attribute: "skip-label" }) skipLabel = "Skip to content";

  /** The text of the button that opens the collapsed navigation. */
  @Prop({ attribute: "menu-label" }) menuLabel = "Menu";

  /** The accessible name of the button that closes the navigation drawer. */
  @Prop({ attribute: "close-label" }) closeLabel = "Close";

  /**
   * Whether the collapsed navigation is open. It can only be open while the layout collapses the
   * navigation: it goes back to false when the container grows and the navigation is drawn inline.
   */
  @Prop({ mutable: true, reflect: true, attribute: "navigation-open" }) navigationOpen = false;

  /**
   * Whether the shell sits inside a page rather than being the page. An embedded shell does not
   * claim the height of the window, which a shell that is the page does.
   */
  @Prop({ reflect: true }) embedded = false;

  /** Fires when the collapsed navigation opens or closes. */
  @Event() idgNavigationToggle!: EventEmitter<NavigationToggleDetail>;

  @State() private presence: Presence = {
    brand: false,
    navigation: false,
    actions: false,
    hero: false,
    aside: false,
    footer: false,
  };

  @State() private modalOpen = false;

  private shell?: HTMLElement;
  private toggle?: HTMLButtonElement;
  private drawer?: HTMLDialogElement;
  private main?: HTMLElement;
  private headerElement?: HTMLElement;
  private actionsElement?: HTMLElement;
  private heldBar?: CSSStyleSheet;
  private mode: NavigationMode = "inline";
  private scrollLocked = false;
  private skipFocusRestore = false;
  private loaded = false;
  private holdingScrollPadding = false;
  private stopWatchingItems?: () => void;
  private stopWatchingLayout?: () => void;
  private resizeObserver?: ResizeObserver;
  private frame?: number;
  private waiting?: Viewport;

  connectedCallback(): void {
    this.holdScrollPadding();
    this.stopWatchingItems = watchItems(this.host, this.readPresence);
    this.stopWatchingLayout = watchLayoutAttribute(this.host, this.handleLayoutChange);
    if (this.loaded) {
      // Nothing was watching while it was detached.
      this.readPresence();
      this.observeSizes();
      this.readSizes();
    }
  }

  disconnectedCallback(): void {
    pinInset(document, this, undefined);
    this.dropScrollPadding();
    this.stopWatchingItems?.();
    this.stopWatchingLayout?.();
    this.resizeObserver?.disconnect();
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.waiting = undefined;
    // A drawer left open would keep the page inert and locked once it has gone.
    if (this.drawer?.open === true) this.drawer.close();
    this.releaseBar();
    this.releaseScroll();
    this.modalOpen = false;
    this.navigationOpen = false;
  }

  componentWillLoad(): void {
    this.presence = readPresence(this.host);
  }

  componentDidLoad(): void {
    this.loaded = true;
    this.readPresence();
    revealAddressTarget(document, this.host);
    this.observeSizes();
    this.readSizes();
    // The attribute was in the markup, so nothing changed for the watcher to see.
    if (this.navigationOpen) this.openDrawer();
  }

  componentDidRender(): void {
    if (this.toggle && this.drawer) reflectControls(this.toggle, [this.drawer]);
  }

  @Watch("embedded")
  embeddedChanged(): void {
    if (this.embedded) this.dropScrollPadding();
    else this.holdScrollPadding();
    this.readPinned();
  }

  // The page is kept clear of the chrome of a shell that is the page. One inside it has none to keep
  // clear of, and padding the page for it would pad a page whose own bar is not there.
  private holdScrollPadding(): void {
    if (this.embedded || this.holdingScrollPadding) return;
    reserveScrollPadding(document);
    this.holdingScrollPadding = true;
  }

  private dropScrollPadding(): void {
    if (!this.holdingScrollPadding) return;
    releaseScrollPadding(document);
    this.holdingScrollPadding = false;
  }

  @Watch("navigationOpen")
  navigationOpenChanged(open: boolean): void {
    if (open) this.openDrawer();
    else this.closeDrawer();
  }

  @Listen("keydown")
  handleKeyDown(event: KeyboardEvent): void {
    // A modal drawer is closed by the browser's own close request, handled as `cancel`. Escape that
    // something else already used, or that happens elsewhere on the page, is not a request to
    // close the panel.
    if (event.key !== "Escape" || event.defaultPrevented) return;
    if (!this.navigationOpen || this.modalOpen || !this.isInPanel(event)) return;
    this.navigationOpen = false;
  }

  // A link followed inside the drawer ends the visit to it, so it is not left open over the next
  // page, or over the part of this one the link points at.
  @Listen("click")
  handleClick(event: MouseEvent): void {
    if (!this.navigationOpen) return;
    // A click that opens the link somewhere else, or is not the primary button, leaves the page.
    if (event.button > 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
      return;
    }
    const target = event.target as Element | null;
    if (target?.closest('[slot="navigation"]')?.closest("[href]") != null) {
      this.navigationOpen = false;
    }
  }

  private isInPanel(event: Event): boolean {
    const path = typeof event.composedPath === "function" ? event.composedPath() : [];
    if (path.some((node) => node === this.toggle || node === this.drawer)) return true;
    return this.isInNavigation(event.target as Node | null);
  }

  // The panel is the toggle and the drawer, whose navigation items belong to the page.
  private isInNavigation(node: Node | null): boolean {
    if (!node) return false;
    if (node === this.toggle || (this.drawer && isWithin(node, this.drawer))) return true;
    return itemsInSlot(this.host, "navigation").some((item) => isWithin(node, item));
  }

  private readonly readPresence = (): void => {
    const next = readPresence(this.host);
    if (!isSamePresence(next, this.presence)) this.presence = next;
  };

  // The stylesheet is the one that knows how wide the container is and what the layout does with
  // it, so the script asks it. A change of layout or width changes the size of the toggle or the
  // drawer, which is what the observer watches.
  private observeSizes(): void {
    if (typeof ResizeObserver === "undefined") return;
    this.resizeObserver?.disconnect();
    this.resizeObserver = new ResizeObserver(this.readSizes);
    this.resizeObserver.observe(this.host);
    if (this.headerElement) this.resizeObserver.observe(this.headerElement);
    if (this.actionsElement) this.resizeObserver.observe(this.actionsElement);
    if (this.toggle) this.resizeObserver.observe(this.toggle);
    if (this.drawer) this.resizeObserver.observe(this.drawer);
  }

  private readonly readSizes = (): void => {
    this.readMode();
    this.readPinned();
  };

  // What the layout pins to the top of the window is as tall as it is drawn: a navigation that wraps
  // makes the bar taller than the one row the token names. The bar and the strip of actions are the
  // two things a layout pins there; a box that is not pinned, or is not drawn as a box, is not one.
  private readPinned(): void {
    // A shell inside the page is not the page's chrome: what scrolls under it is its own.
    if (this.embedded) {
      pinInset(document, this, undefined);
      return;
    }
    const pinnedHeights = [this.headerElement, this.actionsElement].flatMap((element) => {
      if (!element) return [];
      const { position, display } = getComputedStyle(element);
      if (position !== "sticky" || display === "contents") return [];
      return [element.getBoundingClientRect().height];
    });
    // A bar that is not pinned, as the top bar's below 72rem, scrolls away: the page keeps no room
    // for it, whatever its token says.
    pinInset(document, this, Math.max(0, ...pinnedHeights));
  }

  private readonly readMode = (): void => {
    if (!this.shell) return;
    const next = navigationModeOf(getComputedStyle(this.shell).getPropertyValue("--_nav"));
    if (next === this.mode) return;
    this.mode = next;
    if (!this.navigationOpen) return;
    if (next === "inline") this.resetOpen();
    else this.reopen();
  };

  private openDrawer(): void {
    const native = this.drawer;
    if (!native || native.open) return;
    this.readMode();
    if (this.mode === "inline") {
      this.navigationOpen = false;
      return;
    }
    this.show(native);
    this.idgNavigationToggle.emit({ open: true });
  }

  private show(native: HTMLDialogElement): void {
    if (this.mode === "drawer") {
      native.showModal();
      this.modalOpen = true;
      lockScroll(document);
      this.scrollLocked = true;
      firstFocusable(native)?.focus();
    } else {
      const before = deepActiveElement();
      this.holdBar();
      native.show();
      this.modalOpen = false;
      // show() moves focus into the panel; a disclosure leaves it on the toggle that opened it.
      if (before && before !== document.body && deepActiveElement() !== before) {
        (before as HTMLElement).focus({ preventScroll: true });
      }
    }
  }

  private closeDrawer(): void {
    const native = this.drawer;
    const wasOpen = native?.open === true;
    // Focus that is inside, or that has been dropped on the page because the dialog closed under
    // it, goes back to the toggle. Focus the page's own code put elsewhere stays there.
    const active = deepActiveElement();
    const hadFocusInside =
      wasOpen && (!active || active === document.body || this.isInNavigation(active));
    if (wasOpen) native.close();
    this.releaseBar();
    this.releaseScroll();
    this.modalOpen = false;
    if (!wasOpen) return;
    if (!this.skipFocusRestore && hadFocusInside) this.toggle?.focus();
    this.idgNavigationToggle.emit({ open: false });
  }

  // The container grew, or the layout changed, and the navigation is no longer collapsed. Whatever
  // had focus keeps it when it is still on the page.
  private resetOpen(): void {
    const focused = deepActiveElement();
    this.skipFocusRestore = true;
    this.navigationOpen = false;
    this.skipFocusRestore = false;
    if (focused && isVisible(focused)) {
      if (deepActiveElement() !== focused) (focused as HTMLElement).focus({ preventScroll: true });
      return;
    }
    // What had focus is gone, a Close button for one: the navigation it opened is now on the page.
    if (focused && this.isInNavigation(focused)) this.focusNavigation();
  }

  private focusNavigation(): void {
    const target =
      this.toggle && isVisible(this.toggle)
        ? this.toggle
        : firstFocusable(this.drawer ?? this.host);
    target?.focus({ preventScroll: true });
  }

  // Modal and non-modal are different calls, so a change from one to the other while open closes
  // the panel and opens it again the other way.
  private reopen(): void {
    const native = this.drawer;
    if (!native?.open) return;
    native.close();
    this.releaseBar();
    this.releaseScroll();
    this.show(native);
  }

  // The first row of the header holds the menu button, and it is as tall as the actions made it. An
  // open panel moves the actions out of it, so the row is held at the height it had, which keeps the
  // button, and the pointer that just pressed it, where they were. The rule lives in a stylesheet of
  // the shadow root, which a strict `style-src` does not govern, and only a measured length is used.
  private holdBar(): void {
    const header = this.headerElement;
    const root = this.host.shadowRoot;
    if (!header || !root || typeof CSSStyleSheet === "undefined") return;
    // A stubbed style, as under test, may know nothing of grid rows, and then nothing matches.
    const rows = getComputedStyle(header).gridTemplateRows as string | undefined;
    const row = rows?.split(" ")[0] ?? "";
    if (!/^\d+(\.\d+)?px$/.test(row)) return;
    const held = (this.heldBar ??= new CSSStyleSheet());
    held.replaceSync(
      `.shell .header:has(.drawer[open]) { grid-template-rows: minmax(${row}, auto); }`,
    );
    if (!root.adoptedStyleSheets.includes(held)) {
      root.adoptedStyleSheets = [...root.adoptedStyleSheets, held];
    }
  }

  private releaseBar(): void {
    const held = this.heldBar;
    const root = this.host.shadowRoot;
    if (!held || !root) return;
    root.adoptedStyleSheets = root.adoptedStyleSheets.filter((other) => other !== held);
  }

  private releaseScroll(): void {
    if (!this.scrollLocked) return;
    unlockScroll(document);
    this.scrollLocked = false;
  }

  private readonly handleLayoutChange = (): void => {
    this.waiting ??= takeViewport(window);
    if (this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      const taken = this.waiting;
      this.frame = undefined;
      this.waiting = undefined;
      this.settleLayout(taken);
    });
  };

  // A new layout changes the height of the page and may take away the control that had focus. The
  // scroll goes back where it was and focus stays where it was, or goes to the toggle if the
  // navigation it was in has collapsed. The frame callback runs before the page paints, so none of
  // it is seen.
  private settleLayout(taken: Viewport | undefined): void {
    // Read before readMode(), which can move focus itself when it reopens the navigation.
    const active = deepActiveElement();
    // Only the mode is read here, not what the layout pins: a layout that pins something other than
    // the last one draws the bar and the strip of actions differently, which the observer of both
    // sees (`layout-pinned-inset` switches the layout and reads what is published).
    this.readMode();
    if (!taken) return;
    const previous = taken.focused;
    // The frame comes after the change, and a key pressed in between may have moved focus on. That
    // choice is the visitor's and is not undone, nor is the scroll the browser made to show it; an
    // element the change hides is still active here.
    if (previous && active !== previous && !isFocusDropped(active)) return;
    restoreViewport(window, taken);
    if (!previous) return;
    if (isVisible(previous)) {
      if (deepActiveElement() !== previous)
        (previous as HTMLElement).focus({ preventScroll: true });
      return;
    }
    const inNavigation =
      previous === this.toggle ||
      itemsInSlot(this.host, "navigation").some((item) => item.contains(previous));
    if (!inNavigation) return;
    this.focusNavigation();
  }

  private readonly skip = (event: MouseEvent): void => {
    event.preventDefault();
    this.main?.focus();
  };

  private readonly toggleNavigation = (): void => {
    this.navigationOpen = !this.navigationOpen;
  };

  private readonly closeNavigation = (): void => {
    this.navigationOpen = false;
  };

  // The browser's own Escape. It is taken over so one path closes the drawer, whoever asked.
  private readonly handleCancel = (event: globalThis.Event): void => {
    event.preventDefault();
    this.navigationOpen = false;
  };

  // The browser closes a modal dialog by itself on a second Escape with nothing in between.
  private readonly handleClose = (): void => {
    if (this.navigationOpen && this.drawer?.open !== true) this.navigationOpen = false;
  };

  // A press on the backdrop reaches the dialog itself, outside the box the panel draws.
  private readonly handleDrawerClick = (event: MouseEvent): void => {
    const native = this.drawer;
    if (!native || event.target !== native || !this.modalOpen) return;
    const box = native.getBoundingClientRect();
    const outside =
      event.clientX < box.left ||
      event.clientX > box.right ||
      event.clientY < box.top ||
      event.clientY > box.bottom;
    if (outside) this.navigationOpen = false;
  };

  render() {
    const { presence } = this;
    const hasHeader = presence.brand || presence.navigation || presence.actions;
    return (
      <div
        class={{ shell: true, "no-hero": !presence.hero, "no-aside": !presence.aside }}
        part="shell"
        ref={(element) => (this.shell = element)}
      >
        <a class="skip focusable" part="skip" href="#main" onClick={this.skip}>
          {this.skipLabel}
        </a>
        <header
          class="header"
          part="header"
          hidden={!hasHeader}
          ref={(element) => (this.headerElement = element)}
        >
          <div class="start">
            <div class="brand" part="brand" hidden={!presence.brand}>
              <slot name="brand" onSlotchange={this.readPresence} />
            </div>
            <button
              class="toggle focusable"
              part="toggle"
              type="button"
              hidden={!presence.navigation}
              aria-expanded={this.navigationOpen ? "true" : "false"}
              ref={(element) => (this.toggle = element)}
              onClick={this.toggleNavigation}
            >
              <idg-icon name={this.navigationOpen ? "close" : "menu"} />
              <span class="toggle-label">{this.menuLabel}</span>
            </button>
            <dialog
              class="drawer"
              part="drawer"
              hidden={!presence.navigation}
              // Chrome keeps a dialog's own role under role=none, and axe rejects generic, so a group stands in.
              role={this.modalOpen ? undefined : "group"}
              aria-label={this.modalOpen ? this.menuLabel : undefined}
              ref={(element) => (this.drawer = element)}
              onCancel={this.handleCancel}
              onClose={this.handleClose}
              onClick={this.handleDrawerClick}
            >
              <button
                class="close focusable"
                part="close"
                type="button"
                aria-label={this.closeLabel}
                onClick={this.closeNavigation}
              >
                <idg-icon name="close" />
              </button>
              <nav class="navigation" part="navigation" aria-label={this.navigationLabel}>
                <slot name="navigation" onSlotchange={this.readPresence} />
              </nav>
            </dialog>
          </div>
          <div
            class="actions"
            part="actions"
            hidden={!presence.actions}
            ref={(element) => (this.actionsElement = element)}
          >
            <slot name="actions" onSlotchange={this.readPresence} />
          </div>
        </header>
        <div class="page">
          <div class="hero" part="hero" hidden={!presence.hero}>
            <slot name="hero" onSlotchange={this.readPresence} />
          </div>
          <main
            class="main"
            part="main"
            id="main"
            tabindex="-1"
            ref={(element) => (this.main = element)}
          >
            <slot />
          </main>
          <aside class="aside" part="aside" aria-label={this.asideLabel} hidden={!presence.aside}>
            <slot name="aside" onSlotchange={this.readPresence} />
          </aside>
          <footer class="footer" part="footer" hidden={!presence.footer}>
            <slot name="footer" onSlotchange={this.readPresence} />
          </footer>
        </div>
      </div>
    );
  }
}

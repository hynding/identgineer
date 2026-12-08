import { Component, h, Host, Prop } from "@stencil/core";
import type { TabsOrientation } from "../tabs/tabs-options";

/**
 * One tab of an idg-tabs, which owns the keyboard, the selection and the link to its panel. The
 * host carries the tab role and state itself, so the relations to the panel, which sits beside it
 * in the page, can be made between the two hosts.
 *
 * @slot - The tab's label.
 * @part tab - The drawn tab.
 * @a11yRole `role="tab"` on the host with `aria-selected`, `aria-disabled` when disabled and
 *   `aria-controls` pointing at its panel.
 * @a11yKeyboard Owned by the idg-tabs: the selected tab is the one tab stop (`tabindex` 0, others
 *   -1).
 * @a11yName Named by its slot text. Its panel is labelled by it.
 * @a11yAuthor Write a short, distinct label for every tab. Use it only inside an idg-tabs, with a
 *   panel of the same `value`.
 */
@Component({
  tag: "idg-tab",
  styleUrls: ["../../styles/host-focus-ring.css", "tab.css"],
  shadow: true,
})
export class IdgTab {
  /** Pairs the tab with the panel of the same value. */
  @Prop({ reflect: true }) value = "";

  /** Keeps the tab in the list, where it is announced, but stops it being selected. */
  @Prop({ reflect: true }) disabled = false;

  /** Set by the tabs: whether this tab is selected. */
  @Prop({ reflect: true }) selected = false;

  /** Set by the tabs: whether this tab is the one tab stop of the list. */
  @Prop() tabbable = false;

  /** Set by the tabs: which way the list runs. */
  @Prop({ reflect: true }) orientation: TabsOrientation = "horizontal";

  render() {
    return (
      <Host
        role="tab"
        tabindex={this.tabbable && !this.disabled ? "0" : "-1"}
        aria-selected={String(this.selected)}
        aria-disabled={this.disabled ? "true" : undefined}
      >
        <span class="tab" part="tab">
          <slot />
        </span>
      </Host>
    );
  }
}

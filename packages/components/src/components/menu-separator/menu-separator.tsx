import { Component, h } from "@stencil/core";

/**
 * A rule between groups of items in an idg-menu.
 *
 * @part separator - The rule.
 * @a11yRole A `role="separator"` between groups of items.
 * @a11yKeyboard None: it is skipped by the menu's keys.
 * @a11yName It has no name.
 * @a11yAuthor Use it between groups of related items, not for spacing.
 */
@Component({
  tag: "idg-menu-separator",
  styleUrl: "menu-separator.css",
  shadow: true,
})
export class IdgMenuSeparator {
  render() {
    return <div class="separator" part="separator" role="separator" />;
  }
}

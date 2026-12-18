---
"@identgineer/components": patch
---

idg-layout: magazine's hero starts one gap under the masthead on a phone; bento's brand has a row of its own in one column, with the menu button and the actions under it; a bar of one row no longer moves the page by a pixel as it hydrates; an embedded shell's drawer keeps no scroll padding for the page's bar; a section the address names is brought into view as the shell that holds it first renders on a page that is not prerendered, embedded or not; and a layout that pins nothing publishes `--idg-layout-pinned-inset: 0px`, so a section a link opens is not kept clear of a bar that scrolls away.

idg-stat: without `calc-size()`, in a window no wider than sixteen times the text size, a figure wider than the stat breaks inside it rather than being clipped.

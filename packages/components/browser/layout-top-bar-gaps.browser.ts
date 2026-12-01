import { UX_MODES } from "./axes";
import { expect, test } from "./fixtures";
import { frames, openShell } from "./layout-shell-page";
import { gapsOf, inspectBar, rowsOf, setLinkCount } from "./top-bar-navigation";

// The top bar's navigation takes the room beside it before it wraps: the gaps between the links and
// the brand and the actions give way down to the least the layout keeps, and only then does a second
// row begin. So at the first width, going wider, where the links stand in one row, the gaps on both
// sides are what is left over from a step of the sweep, never a gap the links could have had.

const STEP = 16;
const FROM = 1152;
const TO = 1920;
/** Each link keeps half a gap at its ends, so the links of a row stand that much in from its box. */
const END_MARGIN = 4;
const LINK_COUNTS = [8, 10, 12, 14, 16] as const;

for (const ux of UX_MODES) {
  test(`${ux}: the gaps beside the links are at their least before a second row begins`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await openShell(page, { width: FROM, height: 700, layout: "top-bar", ux });
    const problems: string[] = [];
    let transitions = 0;
    for (const count of LINK_COUNTS) {
      await setLinkCount(page, count);
      let before: number | undefined;
      for (let width = FROM; width <= TO; width += STEP) {
        await page.setViewportSize({ width, height: 700 });
        await frames(page, 2);
        const bar = await inspectBar(page);
        const rows = rowsOf(bar).length;
        // Whatever the width, the links keep at least the least gap from the brand and the actions.
        for (const [side, gap] of Object.entries(gapsOf(bar))) {
          if (gap < bar.least - 1) {
            problems.push(
              `${String(count)} links at ${String(width)}px: ${String(Math.round(gap))}px on the ${side}, the least being ${String(Math.round(bar.least))}px`,
            );
          }
        }
        if (before !== undefined && before > 1 && rows === 1) {
          transitions += 1;
          const gaps = gapsOf(bar);
          // The width that left a second row was less than a step short of what the links need with
          // their least gaps, and what the step added is shared by the two sides.
          for (const [side, gap] of Object.entries(gaps)) {
            if (gap > bar.least + STEP / 2 + END_MARGIN) {
              problems.push(
                `${String(count)} links at ${String(width)}px: ${String(Math.round(gap))}px on the ${side} of one row of links, the least being ${String(Math.round(bar.least))}px`,
              );
            }
          }
        }
        before = rows;
      }
    }
    expect(transitions, "the sweep sees a second row give way").toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });
}

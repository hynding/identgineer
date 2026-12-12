import { UX_MODES, applyAxes } from "./axes";
import { expect, test } from "./fixtures";
import { hydrated, settleFrames } from "./reflow";
import { withoutCalcSize } from "./without-calc-size";

// On a 320px window a page gives its content about 197px (a tile's padding and the page's gutters),
// and a page in a wide window may give a card the same. The banner's own padding is part of that,
// and in the larger modes it must give way, so that its buttons stay inside it and the words of
// their labels have the room they need: it is the box that decides, never the window.

const WINDOWS = [320, 1280] as const;

for (const [design, window] of ["flat", "pixel", "brutalist"].flatMap((each) =>
  WINDOWS.map((width) => [each, width] as const),
)) {
  test(`keeps its buttons inside it in a 197px box on a ${String(window)}px window, in every UX mode, in ${design}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: window, height: 800 });
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await page.evaluate(() => {
      const holder = document.createElement("div");
      holder.id = "phone-box";
      holder.style.inlineSize = "197px";
      const banner = document.createElement("idg-consent-banner") as HTMLElement & {
        consent: unknown;
      };
      banner.setAttribute("placement", "inline");
      banner.consent = {
        get: () => ({ state: "unknown", decidedAt: null }),
        grant: () => true,
        deny: () => true,
        reset: () => true,
        onChange: () => () => undefined,
      };
      holder.append(banner);
      document.body.prepend(holder);
    });
    await hydrated(page);
    const problems: string[] = [];
    for (const ux of UX_MODES) {
      await applyAxes(page, { design, ux, theme: "terminal", scheme: "light" });
      await settleFrames(page);
      const found = await page.evaluate(() => {
        const box = document.getElementById("phone-box")?.getBoundingClientRect();
        const banner = document
          .querySelector("#phone-box idg-consent-banner")
          ?.shadowRoot?.querySelector(".banner");
        if (!box || !banner) throw new Error("no banner");
        const past: string[] = [];
        for (const part of [banner, ...banner.querySelectorAll("idg-button")]) {
          const edge = part.getBoundingClientRect();
          if (edge.right > box.right + 1)
            past.push(`${part.localName} by ${String(Math.round(edge.right - box.right))}px`);
          const control = part.shadowRoot?.querySelector(".control")?.getBoundingClientRect();
          if (control && control.right > box.right + 1) past.push("a control past the box");
        }
        return past;
      });
      for (const each of found) problems.push(`${ux}: ${each}`);
    }
    expect(problems).toEqual([]);
  });
}

for (const window of WINDOWS) {
  test(`keeps the words of the preferences' save button whole in a 197px box on a ${String(window)}px window, without calc-size(), in every UX mode`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: window, height: 800 });
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await page.evaluate(() => {
      const holder = document.createElement("div");
      holder.id = "phone-box";
      holder.style.inlineSize = "197px";
      const preferences = document.createElement("idg-consent-preferences") as HTMLElement & {
        consent: unknown;
      };
      preferences.consent = {
        get: () => ({ state: "unknown", decidedAt: null }),
        grant: () => true,
        deny: () => true,
        reset: () => true,
        onChange: () => () => undefined,
      };
      holder.append(preferences);
      document.body.prepend(holder);
    });
    await hydrated(page);
    expect(await withoutCalcSize(page), "taken out").toBeGreaterThan(0);
    const problems: string[] = [];
    for (const ux of UX_MODES) {
      await applyAxes(page, { design: "pixel", ux, theme: "terminal", scheme: "light" });
      await settleFrames(page);
      const broken = await page.evaluate(() => {
        const found: string[] = [];
        const visit = (root: Node) => {
          const walker = document.createTreeWalker(
            root,
            NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
          );
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            if (node instanceof Element) {
              if (node.shadowRoot) visit(node.shadowRoot);
              continue;
            }
            if (!node.parentElement?.checkVisibility()) continue;
            for (const word of (node.textContent ?? "").matchAll(/\S+/g)) {
              const range = document.createRange();
              range.setStart(node, word.index);
              range.setEnd(node, word.index + word[0].length);
              const tops = new Set(
                [...range.getClientRects()]
                  .filter((r) => r.width > 0)
                  .map((r) => Math.round(r.top)),
              );
              if (tops.size > 1) found.push(word[0]);
            }
          }
        };
        const holder = document.getElementById("phone-box");
        if (holder) visit(holder);
        return found;
      });
      for (const word of broken) problems.push(`${ux}: "${word}" broken`);
    }
    expect(problems).toEqual([]);
  });
}

// A translation, or a page that names its banner for a purpose, gives Accept and Decline longer
// words than the defaults. Two buttons in a row share its room equally, and a button's smallest
// size is its longest word and its padding, so where the share is smaller the row must break into
// two lines rather than draw one button over the other.
for (const design of ["flat", "pixel", "brutalist"]) {
  test(`keeps Accept and Decline apart when their words are long for the room, in every UX mode, in ${design}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/fixtures/button.html");
    await hydrated(page);
    await page.evaluate(() => {
      const holder = document.createElement("div");
      holder.id = "wide-box";
      const banner = document.createElement("idg-consent-banner") as HTMLElement & {
        consent: unknown;
        labels: unknown;
      };
      banner.setAttribute("placement", "inline");
      banner.labels = { accept: "Accept demo analytics", decline: "Decline demo analytics" };
      banner.consent = {
        get: () => ({ state: "unknown", decidedAt: null }),
        grant: () => true,
        deny: () => true,
        reset: () => true,
        onChange: () => () => undefined,
      };
      holder.append(banner);
      document.body.prepend(holder);
    });
    await hydrated(page);
    const problems: string[] = [];
    for (const ux of UX_MODES) {
      await applyAxes(page, { design, ux, theme: "terminal", scheme: "light" });
      for (const width of [340, 380, 420, 460, 500, 560]) {
        await page.evaluate((inlineSize) => {
          const holder = document.getElementById("wide-box");
          if (!holder) throw new Error("no box");
          holder.style.inlineSize = `${String(inlineSize)}px`;
        }, width);
        await settleFrames(page);
        const overlap = await page.evaluate(() => {
          const banner = document.querySelector("#wide-box idg-consent-banner");
          const controls = [".decline", ".accept"].map((name) => {
            const button = banner?.shadowRoot?.querySelector(`idg-button${name}`);
            const control = button?.shadowRoot?.querySelector(".control");
            if (!control) throw new Error(`${name} is not drawn`);
            return control.getBoundingClientRect();
          });
          const [first, second] = controls;
          if (!first || !second) throw new Error("the banner has no two buttons");
          const across = Math.min(first.right, second.right) - Math.max(first.left, second.left);
          const down = Math.min(first.bottom, second.bottom) - Math.max(first.top, second.top);
          return across > 1 && down > 1 ? `${String(Math.round(across))}px across` : "";
        });
        if (overlap !== "") problems.push(`${ux} in a ${String(width)}px box: ${overlap}`);
      }
    }
    expect(problems).toEqual([]);
  });
}

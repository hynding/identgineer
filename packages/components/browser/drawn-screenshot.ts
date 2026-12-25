/** What a screenshot is taken of: a page, or an element of one. */
interface Drawn<Options> {
  evaluate(work: () => Promise<void>): Promise<void>;
  screenshot(options?: Options): Promise<Buffer>;
}

/**
 * A screenshot of a page or an element, taken once the page has been drawn as it now is.
 *
 * A screenshot copies the frame Chromium last drew of the page, and fails ("Unable to capture
 * screenshot") when there is none yet: a page just resized or loaded may not have been drawn by the
 * time the test goes on, on a loaded runner. Two animation frames in, it has been: the second begins
 * only once the frame of the first has been taken by the compositor. Nothing is retried and no
 * failure is caught, so a page that cannot be drawn, or is drawn wrongly, still fails its test.
 * `tests/browser-screenshots.test.ts` keeps every screenshot of the browser suites to this function.
 */
export async function drawnScreenshot<Options>(
  target: Drawn<Options>,
  options?: Options,
): Promise<Buffer> {
  await target.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            resolve();
          });
        });
      }),
  );
  return target.screenshot(options);
}

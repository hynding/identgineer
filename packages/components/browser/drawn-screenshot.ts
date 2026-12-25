/** What a screenshot is taken of: a page, or an element of one. */
interface Drawn<Options> {
  evaluate(work: () => Promise<void>): Promise<void>;
  screenshot(options?: Options): Promise<Buffer>;
}

/** A screenshot of a page or an element. */
export async function drawnScreenshot<Options>(
  target: Drawn<Options>,
  options?: Options,
): Promise<Buffer> {
  return target.screenshot(options);
}

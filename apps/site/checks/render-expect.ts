/**
 * The targets a page's render-blocking expect links name (`#id`), in order. A browser holds the
 * first paint until each has been parsed.
 */
export function expectedTargets(document: Document): string[] {
  return [...document.querySelectorAll('link[rel="expect"][blocking="render"]')].map(
    (link) => link.getAttribute("href") ?? "",
  );
}

/**
 * The targets no element of the document's own tree carries: a browser looks for them there only,
 * not in a template's content or a declarative shadow root, so one that is missing from it holds the
 * paint until the whole page has been parsed.
 */
export function missingExpectTargets(document: Document): string[] {
  // querySelectorAll does not enter a template's content, where a declarative shadow root's is too.
  const own = new Set([...document.querySelectorAll("[id]")].map((element) => `#${element.id}`));
  return expectedTargets(document).filter((href) => !own.has(href));
}

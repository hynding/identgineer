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
  const own = new Set(
    flattened(document)
      .filter((element) => element.id !== "" && element.closest("template") === null)
      .map((element) => `#${element.id}`),
  );
  return expectedTargets(document).filter((href) => !own.has(href));
}

/** Every element, those in each template's content included, as the built-site check reads a page. */
function flattened(root: ParentNode): Element[] {
  return [...root.querySelectorAll("*")].flatMap((element) =>
    element.nodeName === "TEMPLATE"
      ? [element, ...flattened((element as HTMLTemplateElement).content)]
      : [element],
  );
}

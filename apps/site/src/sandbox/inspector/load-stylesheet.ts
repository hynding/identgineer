/**
 * The integrity the page's import map gives a file of the site, which the build writes into every
 * page (`scripts/subresource-integrity.ts`), or `undefined` when it gives none.
 */
function integrityOf(document: Document, href: string): string | undefined {
  const map = document.head.querySelector<HTMLScriptElement>('script[type="importmap"]');
  if (map === null) return undefined;
  try {
    const parsed = JSON.parse(map.text) as { integrity?: Record<string, unknown> } | null;
    const integrity = parsed?.integrity?.[href];
    return typeof integrity === "string" ? integrity : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Loads a stylesheet of the site into the page, once, checked by the integrity the page gives it: a
 * second ask for the same address waits for the link already there, and a link that failed is taken
 * out again, so that asking again tries again. It settles when the browser has applied the sheet,
 * which is what a panel that is drawn only in its own styles waits for, and rejects when it could
 * not be fetched, did not match its integrity, or the page gives it none.
 */
export function loadStylesheet(document: Document, href: string): Promise<void> {
  const known = document.head.querySelector<HTMLLinkElement>(
    `link[rel="stylesheet"][href="${href}"]`,
  );
  if (known?.sheet) return Promise.resolve();
  const integrity = integrityOf(document, href);
  if (known === null && integrity === undefined) {
    return Promise.reject(new Error(`The page gives no integrity for ${href}`));
  }
  return new Promise((resolve, reject) => {
    const link = known ?? document.createElement("link");
    link.addEventListener("load", () => {
      resolve();
    });
    link.addEventListener("error", () => {
      link.remove();
      reject(new Error(`The stylesheet ${href} could not be loaded`));
    });
    if (known === null) {
      link.setAttribute("rel", "stylesheet");
      link.setAttribute("integrity", integrity ?? "");
      link.setAttribute("href", href);
      document.head.append(link);
    }
  });
}

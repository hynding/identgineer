/**
 * Loads a stylesheet of the site into the page, once: a second ask for the same address waits for
 * the link already there, and a link that failed is taken out again, so that asking again tries
 * again. It settles when the browser has applied the sheet, which is what a panel that is drawn
 * only in its own styles waits for, and rejects when it could not be fetched.
 */
export function loadStylesheet(document: Document, href: string): Promise<void> {
  const known = document.head.querySelector<HTMLLinkElement>(
    `link[rel="stylesheet"][href="${href}"]`,
  );
  if (known?.sheet) return Promise.resolve();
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
      link.rel = "stylesheet";
      link.href = href;
      document.head.append(link);
    }
  });
}

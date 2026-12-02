const START_TAG = /<[a-zA-Z](?:[^>"']|"[^"]*"|'[^']*')*>/g;
const QUOTED_VALUE = /"[^"]*"|'[^']*'/g;

/**
 * Every start tag in a page's markup that carries a `style` attribute. A scan of its own, not the
 * prerender's tag reader, so a gap in that reader cannot hide what it missed. Each start tag is
 * taken whole, quoted values included, and its values are emptied before the attribute names are
 * read, so text such as `<div style=` inside a `content` attribute is not taken for an attribute.
 */
export function styleAttributesWrittenIn(html: string): string[] {
  return [...html.matchAll(START_TAG)]
    .map((match) => match[0])
    .filter((tag) => /\sstyle\s*=/i.test(tag.replace(QUOTED_VALUE, '""')))
    .map((tag) => tag.slice(0, 80));
}

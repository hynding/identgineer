/** A token as the manifest lists it: its custom property, its type and, where it has one, its kind. */
export interface TokenEntry {
  readonly name: string;
  readonly type: string;
  readonly kind?: "colour" | "shadow" | "gradient";
}

/** A group of the manifest, as the token sources group them. */
export interface TokenGroup {
  readonly id: string;
  readonly label: string;
  readonly tokens: readonly TokenEntry[];
}

export interface Filtered {
  readonly groups: readonly TokenGroup[];
  readonly count: number;
}

/** A copied `var(--idg-…)` is searched by the name inside it. */
const VAR_WRAPPER = /^var\(|\)$/g;

/**
 * The tokens whose name has every word of the query in it, whatever the case, in their groups
 * (those with none are left out), and how many that is. The query is text: it is never a pattern.
 */
export function filterGroups(groups: readonly TokenGroup[], query: string): Filtered {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.replace(VAR_WRAPPER, ""))
    .filter((word) => word !== "");
  if (words.length === 0) {
    return { groups, count: groups.reduce((sum, group) => sum + group.tokens.length, 0) };
  }
  const shown = groups
    .map((group) => ({
      ...group,
      tokens: group.tokens.filter((token) => words.every((word) => token.name.includes(word))),
    }))
    .filter((group) => group.tokens.length > 0);
  return { groups: shown, count: shown.reduce((sum, group) => sum + group.tokens.length, 0) };
}

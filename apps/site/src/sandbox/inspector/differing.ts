import type { Filtered } from "./filter-tokens";
import type { TokenValue } from "./token-values";

/**
 * The tokens whose value the inspector shows differently in two looks (the compare view's), by
 * name: what the browser resolves for a colour, a shadow or a gradient, and the value as written for
 * the rest. A token one look sets and the other does not differs too.
 */
export function differingNames(
  first: ReadonlyMap<string, TokenValue>,
  second: ReadonlyMap<string, TokenValue>,
): ReadonlySet<string> {
  const names = new Set([...first.keys(), ...second.keys()]);
  return new Set(
    [...names].filter((name) => (first.get(name)?.shown ?? "") !== (second.get(name)?.shown ?? "")),
  );
}

/** The groups kept to the tokens named, in their order, a group left with none left out. */
export function onlyNamed(filtered: Filtered, names: ReadonlySet<string>): Filtered {
  const groups = filtered.groups
    .map((group) => ({ ...group, tokens: group.tokens.filter((token) => names.has(token.name)) }))
    .filter((group) => group.tokens.length > 0);
  return { groups, count: groups.reduce((sum, group) => sum + group.tokens.length, 0) };
}

import { SANDBOX_LIMITS } from "./catalogue.ts";

/** How deep into an event's detail its description goes before it writes `…`. */
const DEPTH = 4;
/** How many entries of one object or list it describes before it writes `…`. */
const ENTRIES = 20;

function describe(value: unknown, depth: number, seen: Set<object>): string {
  switch (typeof value) {
    case "string":
      return JSON.stringify(
        value.length > SANDBOX_LIMITS.detail ? value.slice(0, SANDBOX_LIMITS.detail) : value,
      );
    case "number":
    case "boolean":
      return String(value);
    case "bigint":
      return `${value.toString()}n`;
    case "undefined":
      return "undefined";
    case "symbol":
      return "Symbol";
    case "function":
      return "function";
    default:
      break;
  }
  if (value === null) return "null";
  const object = value as object;
  if (typeof Element !== "undefined" && object instanceof Element) {
    return `<${object.localName}>`;
  }
  if (seen.has(object)) return "(circular)";
  if (depth >= DEPTH) return Array.isArray(object) ? "[…]" : "{…}";
  seen.add(object);
  try {
    if (Array.isArray(object)) {
      const items = object.slice(0, ENTRIES).map((item) => describe(item, depth + 1, seen));
      return `[${[...items, ...(object.length > ENTRIES ? ["…"] : [])].join(", ")}]`;
    }
    const keys = Object.keys(object);
    const entries = keys
      .slice(0, ENTRIES)
      .map(
        (key) => `${JSON.stringify(key)}: ${describe(Reflect.get(object, key), depth + 1, seen)}`,
      );
    return `{${[...entries, ...(keys.length > ENTRIES ? ["…"] : [])].join(", ")}}`;
  } catch {
    // A getter that throws, or an object a script made hostile: its shape is all that is said.
    return "(unreadable)";
  } finally {
    seen.delete(object);
  }
}

/**
 * An event's detail as one line of text for the event log: strings quoted, objects and lists as
 * their entries, an element as its tag, at most a few levels deep and a bound in length, ending
 * with `…` where it stops short. It reads the detail's own properties (which runs a getter) and
 * calls no function it finds; a part it cannot read is said to be so.
 */
export function detailText(detail: unknown): string {
  const text = describe(detail, 0, new Set());
  return text.length > SANDBOX_LIMITS.detail
    ? `${text.slice(0, SANDBOX_LIMITS.detail - 1)}…`
    : text;
}

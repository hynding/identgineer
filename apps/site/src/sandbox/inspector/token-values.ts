import type { VariationState } from "@identgineer/variations";
import { readableColours } from "./readable-colours";

/** The axes and the scheme in the order the registry has them; each is an attribute named for it on a root. */
const AXES = ["theme", "design", "layout", "ux", "scheme"] as const;

/** What a token holds, for the properties that can say what a look makes of it. */
export type TokenKind = "colour" | "shadow" | "gradient";

/** A token to read: its custom property, and its kind where it is a colour, a shadow or a gradient. */
export interface TokenToRead {
  readonly name: string;
  readonly kind?: TokenKind;
}

/** What a token is shown as, and what its look writes for it: the same where nothing is resolved. */
export interface TokenValue {
  readonly shown: string;
  readonly written: string;
  /** Whether what is written says something that what is shown does not: a function or a borrowed colour, not another notation. */
  readonly alsoWritten: boolean;
}

/**
 * Words that name no colour of their own: `currentcolor` is the text's, and a CSS-wide keyword takes one
 * from elsewhere. What the browser makes of them is shown, and the word kept beside it.
 */
const BORROWED_COLOUR = /^(?:currentcolor|inherit|initial|unset|revert|revert-layer)$/i;
/** A form that is not another notation of one colour: it depends on a scheme, a mix or a calculation. */
const SAYS_MORE = /light-dark\(|color-mix\(|var\(|calc\(/i;
/** A colour written as a plain hex or by its name (`transparent`), which the browser would only renotate. */
const PLAIN_COLOUR = /^(?:#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]+)$/i;

/** The property through which the browser resolves a value of each kind, `light-dark()` and `color-mix()` among it. */
const RESOLVED_BY: Readonly<Record<TokenKind, string>> = {
  colour: "color",
  shadow: "box-shadow",
  gradient: "background-image",
};

/** What a reader gives back for an element: the computed value of a custom property by its name. */
export type StyleReader = (element: Element) => Pick<CSSStyleDeclaration, "getPropertyValue">;

function windowStyle(element: Element): ReturnType<StyleReader> {
  const view = element.ownerDocument.defaultView;
  if (view === null) throw new Error("The probe is not in a document that has a window");
  return view.getComputedStyle(element);
}

/**
 * The value each token has in a look, read as the browser resolves it: a hidden element, put in the
 * page, carries the look's five attributes as a document's root would, and each custom property is
 * read from its computed style. The tokens' stylesheets select by those attributes, on any element,
 * and every rule that sets a token from another (a shadow from the theme's colours) is on the same
 * element as the theme, so the values are those the look gives and not the page's. The element is
 * taken out again before this returns, so a look is read without a trace; it takes the look as an
 * argument, so another look can be read the same way.
 *
 * A custom property's computed value is the text its look writes with `var()` replaced, so a colour
 * that is `light-dark(a, b)` there is still that text. A colour, a shadow or a gradient is therefore
 * also put through the property that takes such a value on the probe, whose used colour scheme is
 * the look's (the stylesheets set it with the scheme's attribute, or follow the visitor's where there
 * is none), and what the browser makes of it is what is shown, with the written form kept beside it.
 * Any other token (a length with `clamp()`, a font, a duration) is shown as written, since what it
 * comes to depends on where it is used.
 */
export function readTokenValues(
  host: Element,
  look: VariationState,
  tokens: readonly TokenToRead[],
  reader: StyleReader = windowStyle,
): ReadonlyMap<string, TokenValue> {
  const probe = host.ownerDocument.createElement("div");
  probe.setAttribute("hidden", "");
  probe.setAttribute("aria-hidden", "true");
  // As `showVariation` writes them, without importing it: the inspector is fetched when it is
  // opened, and a module it shares with the page and the frame would be a chunk of its own that
  // every visit fetches. A test holds the two equal for every value of the registry.
  for (const axis of AXES) {
    if (axis !== "scheme" || look.scheme !== "system")
      probe.setAttribute(`data-${axis}`, look[axis]);
  }
  host.append(probe);
  try {
    const style = reader(probe);
    const resolve = (name: string, kind: TokenKind) => {
      const property = RESOLVED_BY[kind];
      (probe as HTMLElement).style.setProperty(property, `var(${name})`);
      try {
        return style.getPropertyValue(property).trim();
      } finally {
        (probe as HTMLElement).style.removeProperty(property);
      }
    };
    return new Map(
      tokens.map(({ name, kind }) => {
        const written = style.getPropertyValue(name).trim();
        const resolved = kind === undefined || written === "" ? "" : resolve(name, kind);
        // A colour written as a plain hex or a name is shown as it is written; the browser's rgb()
        // of it would be the same colour in another notation, and lose the name.
        const shown =
          kind === "colour" && PLAIN_COLOUR.test(written) && !BORROWED_COLOUR.test(written)
            ? written
            : resolved === ""
              ? written
              : readableColours(resolved);
        return [
          name,
          {
            shown,
            written,
            alsoWritten:
              shown !== written && (SAYS_MORE.test(written) || BORROWED_COLOUR.test(written)),
          },
        ];
      }),
    );
  } finally {
    probe.remove();
  }
}

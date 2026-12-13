import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

// What every token is in a look, worked out from the stylesheets the tokens package builds and the
// site ships, by reading them as CSS and doing the cascade by hand: the base, the theme (its dark
// rule over its light one for the dark scheme), then the design, the layout and the UX mode, each
// in its layer, with `var()` replaced by the value of the token it names in the same look. Nothing
// here is read from the page or from the inspector's own manifest.

export interface Look {
  readonly theme: string;
  readonly design: string;
  readonly layout: string;
  readonly ux: string;
  readonly scheme: "light" | "dark";
}

interface Rule {
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

const require = createRequire(import.meta.url);

/** The rules of a stylesheet that apply without a condition: those inside `@media` and `@supports` are left out. */
function plainRules(css: string): Rule[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: Rule[] = [];
  const walk = (block: string, conditional: boolean) => {
    let at = 0;
    while (at < block.length) {
      const open = block.indexOf("{", at);
      const semicolon = block.indexOf(";", at);
      if (open === -1 || (semicolon !== -1 && semicolon < open)) {
        at = semicolon === -1 ? block.length : semicolon + 1;
        continue;
      }
      let depth = 1;
      let close = open + 1;
      while (depth > 0) {
        const next = /[{}]/.exec(block.slice(close));
        if (next === null) throw new Error("Unbalanced braces in a token stylesheet");
        depth += next[0] === "{" ? 1 : -1;
        close += next.index + 1;
      }
      const prelude = block.slice(at, open).trim();
      const body = block.slice(open + 1, close - 1);
      if (prelude.startsWith("@layer")) walk(body, conditional);
      else if (prelude.startsWith("@")) walk(body, true);
      else if (!conditional) {
        const declarations = new Map<string, string>();
        for (const line of body.split("\n")) {
          const declaration = /^\s*(--[\w-]+):\s*(.*);\s*$/.exec(line);
          if (declaration?.[1] !== undefined && declaration[2] !== undefined) {
            declarations.set(declaration[1], declaration[2]);
          }
        }
        rules.push({
          selectors: prelude.split(",").map((selector) => selector.trim()),
          declarations,
        });
      }
      at = close;
    }
  };
  walk(text, false);
  return rules;
}

function sheet(path: string): Rule[] {
  return plainRules(readFileSync(require.resolve(`@identgineer/tokens/${path}`), "utf8"));
}

/** The declarations of the rule that has this selector, which a stylesheet has once. */
function declared(rules: readonly Rule[], selector: string): ReadonlyMap<string, string> {
  const found = rules.filter((rule) => rule.selectors.includes(selector));
  if (found.length !== 1) {
    throw new Error(`${selector}: ${String(found.length)} rules, where one was expected`);
  }
  return found[0]?.declarations ?? new Map();
}

/** Every token's value in a look, `var()` resolved, by custom property name. */
export function expectedTokens(look: Look): ReadonlyMap<string, string> {
  const theme = sheet(`themes/${look.theme}.css`);
  const cascade = new Map<string, string>([
    ...declared(sheet("tokens.css"), ":root"),
    ...declared(theme, `[data-theme="${look.theme}"]`),
    ...(look.scheme === "dark"
      ? declared(theme, `[data-theme="${look.theme}"][data-scheme="dark"]`)
      : []),
    ...declared(sheet(`designs/${look.design}.css`), `[data-design="${look.design}"]`),
    ...declared(sheet(`layouts/${look.layout}.css`), `[data-layout="${look.layout}"]`),
    ...declared(sheet(`ux/${look.ux}.css`), `[data-ux="${look.ux}"]`),
  ]);
  // A design that follows a brand's corners reads `var(--idg-brand-radius-md, 0.5rem)`: no theme of
  // the package sets that property, so the fallback is the value.
  const resolve = (value: string, trail: readonly string[]): string =>
    value.replace(
      /var\((--[\w-]+)(?:,\s*([^()]*))?\)/g,
      (_match, name: string, fallback?: string) => {
        const target = cascade.get(name);
        if (target === undefined) {
          if (fallback === undefined) throw new Error(`${name} is not a token of the look`);
          return fallback;
        }
        if (trail.includes(name)) throw new Error(`${name} refers to itself`);
        return resolve(target, [...trail, name]);
      },
    );
  return new Map(
    [...cascade]
      .filter(([name]) => name.startsWith("--idg-"))
      .map(([name, value]) => [name, resolve(value, [name])]),
  );
}

/**
 * A component stylesheet with each run of whitespace made one space, and the whitespace right after
 * an opening parenthesis, right before a closing one, beside a comma, after a colon, beside > < =
 * and /, after an at-rule's name, and beside * in a calculation taken out. Stencil's minifier
 * leaves the line breaks and indentation inside a value written over several lines (a `min()` or
 * `max()` the formatter wraps), and every page that loads or draws the component carries them, a
 * server-drawn one in each copy of its inline stylesheet. CSS reads a run of whitespace as one
 * whitespace token, and needs none beside those delimiters (calc()'s + and - keep theirs), so the
 * rules mean the same. What is not read that way is left as written: quoted strings, what is inside
 * `url()`, comments and the whitespace beside them, an escape and the whitespace that ends a hex
 * escape, and the value of a public custom property, which a script reading it sees as written. A
 * component's private one (`--_`), which only its own `var()` reads, is collapsed as any other
 * value. The whitespace after a colon goes only in a declaration and in an at-rule's condition: in
 * a selector, `a: hover` is no selector, and `a:hover` would be one.
 */
export function collapseCssWhitespace(css: string): string {
  let out = "";
  let index = 0;
  // Whether the next non-whitespace character starts a statement: a declaration, which may be a
  // custom property, a rule or an at-rule.
  let statementStart = true;
  let statement: Statement = "declaration";
  // Whether a comment was the last thing written.
  let afterComment = false;
  // Each parenthesis open: whether it is a math function's (or a group inside one), and whether it
  // is in `selector()`, whose argument is a selector.
  const groups: Group[] = [];
  while (index < css.length) {
    const char = css.charAt(index);
    if (isWhitespace(char)) {
      let end = index;
      while (end < css.length && isWhitespace(css.charAt(end))) end++;
      const group = groups.at(-1);
      if (keepsSpace(out, css, end, afterComment, group, colonStrips(statement, group))) out += " ";
      index = end;
      continue;
    }
    if (css.startsWith("/*", index)) {
      const end = css.indexOf("*/", index + 2);
      const stop = end === -1 ? css.length : end + 2;
      out += css.slice(index, stop);
      index = stop;
      afterComment = true;
      continue;
    }
    afterComment = false;
    if (statementStart && css.startsWith("--", index) && css.charAt(index + 2) !== "_") {
      const stop = endOfDeclaration(css, index);
      out += css.slice(index, stop);
      index = stop;
      continue;
    }
    if (statementStart) statement = statementAt(css, index);
    let stop = index + 1;
    if (char === '"' || char === "'") stop = endOfString(css, index);
    else if (char === "\\") stop = endOfEscape(css, index);
    else if (isUrlStart(css, index)) stop = endOfUrl(css, index);
    else if (char === "(") groups.push(groupAfter(nameBefore(out), groups.at(-1)));
    else if (char === ")") groups.pop();
    out += css.slice(index, stop);
    index = stop;
    statementStart = char === "{" || char === ";" || char === "}";
  }
  return out;
}

/** What a statement is, which decides whether the whitespace after a colon in it can go. */
type Statement = "declaration" | "rule" | "at-rule";

interface Group {
  readonly math: boolean;
  readonly selector: boolean;
}

function groupAfter(name: string, outer: Group | undefined): Group {
  return {
    math: MATH_FUNCTIONS.has(name) || (name === "" && outer?.math === true),
    selector: name === "selector" || outer?.selector === true,
  };
}

/**
 * The kind of the statement that starts at `start`: an at-rule, a rule if a `{` comes before any
 * `;` or `}` outside its brackets, strings and comments, or else a declaration.
 */
function statementAt(css: string, start: number): Statement {
  if (css.charAt(start) === "@") return "at-rule";
  const end = endOfDeclaration(css, start, true);
  return css.charAt(end) === "{" ? "rule" : "declaration";
}

/**
 * Whether the whitespace after a colon can go: in a declaration, or in an at-rule's condition
 * (`(forced-colors: active)`, `style(--a: 1)`) outside `selector()`.
 */
function colonStrips(statement: Statement, group: Group | undefined): boolean {
  if (statement === "declaration") return true;
  return statement === "at-rule" && group !== undefined && !group.selector;
}

/** The functions whose arguments are a calculation, where * and / need no whitespace beside them. */
const MATH_FUNCTIONS = new Set([
  "calc",
  "min",
  "max",
  "clamp",
  "round",
  "mod",
  "rem",
  "abs",
  "sign",
  "pow",
  "sqrt",
  "hypot",
  "log",
  "exp",
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
]);

/** The name of the function whose parenthesis follows `out`, in lower case, or "" for a group. */
function nameBefore(out: string): string {
  return (/[\w-]*$/.exec(out)?.[0] ?? "").toLowerCase();
}

/**
 * Whether the whitespace before `css[end]` must stay, as one space: not at the start or the end, not
 * after an opening parenthesis or before a closing one, not beside a comma, not after a colon where
 * `colonStrips`, not
 * beside > < = or /, not between an at-rule's name and a parenthesis, and in a calculation not
 * beside *. Beside a comment it stays, so that taking the comment out joins no tokens, and so does
 * one between a / and a *, which joined would start a comment. The space before a colon stays
 * (`.a :hover` is not `.a:hover`), and so does one between a word and a parenthesis (`and (` would
 * become a function).
 */
function keepsSpace(
  out: string,
  css: string,
  end: number,
  afterComment: boolean,
  group: Group | undefined,
  colonStrips: boolean,
): boolean {
  if (out === "" || end >= css.length) return false;
  if (afterComment || css.startsWith("/*", end)) return true;
  const before = out.charAt(out.length - 1);
  const next = css.charAt(end);
  if (before === "(" || next === ")" || before === "," || next === ",") return false;
  if ((before === ":" && colonStrips) || COMPARISONS.has(before) || COMPARISONS.has(next)) {
    return false;
  }
  if (next === "(" && /@[\w-]+$/.test(out)) return false;
  // Joined, a / and the * after it would start a comment.
  if (before === "/") return next === "*";
  if (next === "/") return false;
  return !(group?.math === true && (before === "*" || next === "*"));
}

/**
 * A selector's child combinator and attribute operator, and a range condition's comparisons, which
 * need no whitespace beside them. The ~ and + combinators keep theirs, as + in calc() needs it.
 */
const COMPARISONS = new Set([">", "<", "="]);

function isWhitespace(char: string): boolean {
  return char === " " || char === "\t" || char === "\n" || char === "\r" || char === "\f";
}

function isHexDigit(char: string): boolean {
  return /^[0-9a-fA-F]$/.test(char);
}

/** The index after a quoted string that starts at `start`, its escapes included. */
function endOfString(css: string, start: number): number {
  const quote = css.charAt(start);
  let index = start + 1;
  while (index < css.length) {
    const char = css.charAt(index);
    if (char === "\\") index += 2;
    else if (char === quote) return index + 1;
    else index++;
  }
  return css.length;
}

/**
 * The index after an escape that starts at `start`: the backslash and the character it escapes, or
 * up to six hex digits and the one whitespace character that ends them.
 */
function endOfEscape(css: string, start: number): number {
  let index = start + 1;
  if (!isHexDigit(css.charAt(index))) return Math.min(index + 1, css.length);
  while (index < css.length && index - start <= 6 && isHexDigit(css.charAt(index))) index++;
  return isWhitespace(css.charAt(index)) ? index + 1 : index;
}

/** Whether `url(` starts at `index`, as a function's name and not the end of a longer one. */
function isUrlStart(css: string, index: number): boolean {
  if (css.slice(index, index + 4).toLowerCase() !== "url(") return false;
  return index === 0 || !/[\w-]/.test(css.charAt(index - 1));
}

/** The index after the `)` that closes the `url(` at `start`, a quoted argument's text skipped. */
function endOfUrl(css: string, start: number): number {
  let index = start + 4;
  while (index < css.length) {
    const char = css.charAt(index);
    if (char === '"' || char === "'") index = endOfString(css, index);
    else if (char === "\\") index = endOfEscape(css, index);
    else if (char === ")") return index + 1;
    else index++;
  }
  return css.length;
}

/**
 * The index of the `;` or `}` that ends the declaration starting at `start`, outside the brackets,
 * strings and comments of its value, or with `atBlock` of a `{` there too, which would open a rule's
 * block.
 */
function endOfDeclaration(css: string, start: number, atBlock = false): number {
  let depth = 0;
  let index = start;
  while (index < css.length) {
    const char = css.charAt(index);
    if (char === '"' || char === "'") {
      index = endOfString(css, index);
      continue;
    }
    if (char === "\\") {
      index = endOfEscape(css, index);
      continue;
    }
    if (css.startsWith("/*", index)) {
      const end = css.indexOf("*/", index + 2);
      index = end === -1 ? css.length : end + 2;
      continue;
    }
    if (char === "{" && atBlock && depth === 0) return index;
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]") depth--;
    else if (char === "}") {
      if (depth === 0) return index;
      depth--;
    } else if (char === ";" && depth === 0) return index;
    index++;
  }
  return css.length;
}

/**
 * A Stencil plugin that collapses the whitespace of every stylesheet a build imports, the
 * collection's of a library it compiles included.
 */
export const cssWhitespace = {
  name: "css-whitespace",
  transform(code: string, id: string): string | null {
    return /\.css$/i.test(id.split("?")[0] ?? id) ? collapseCssWhitespace(code) : null;
  },
};

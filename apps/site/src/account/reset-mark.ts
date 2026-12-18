import { CODE } from "./reset-code.ts";

/**
 * The attribute the reset page has on its root when its address holds a code: `code` for one the
 * page will take, which it answers with the form that sets a new password, and `invalid` for any
 * other, which it answers with a warning above the form that asks for a link. It is set before the
 * first paint by `RESET_MARK_SCRIPT`, so that the page's stylesheet draws what the page will from
 * the first paint, and is read only until the page has hydrated.
 */
export const RESET_MARK = "data-reset-code";

/**
 * The script inlined into the reset page's head, which the page's policy allows by its hash and
 * nothing else: it reads the query's codes as `takeResetCode` does (one code, of the characters and
 * length a code has) and sets the one attribute on the root. It does not take the code out of the
 * address, which the page does as it runs, writes nothing else, reads no storage and leaves no
 * global.
 */
export const RESET_MARK_SCRIPT = `(function(){var c=new URLSearchParams(location.search).getAll("code");if(c.length>0)document.documentElement.setAttribute("${RESET_MARK}",c.length===1&&${CODE.toString()}.test(c[0])?"code":"invalid")})();`;

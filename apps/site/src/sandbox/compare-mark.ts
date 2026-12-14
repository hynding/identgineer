import { SANDBOX_LIMITS } from "./catalogue.ts";

/**
 * The attribute the sandbox's page has on its root while its compare view is on: set before the
 * first paint by `COMPARE_MARK_SCRIPT` when the address turns the view on, so that the page's
 * stylesheet holds the second look's place from the first paint, and kept equal to the page's state
 * by the page from then on.
 */
export const COMPARE_MARK = "data-sandbox-compare";

/**
 * The script inlined into the sandbox page's head, which the page's policy allows by its hash and
 * nothing else: it reads the address's fragment as `decodeState` does (a fragment no longer than
 * the address is read; `component` and `v` given once, `v` as `1`; `compare` given once, as `1`)
 * and sets the one attribute, empty, on the root. It cannot know the catalogue, so a fragment that
 * names a component the catalogue has not is marked, and the page, which then opens no compare
 * view, takes the mark off as it hydrates. It writes nothing else, reads no storage and leaves no
 * global.
 */
export const COMPARE_MARK_SCRIPT = `(function(){var h=location.hash.slice(1);if(h===""||h.length>${String(SANDBOX_LIMITS.fragment)})return;var p=new URLSearchParams(h),k=[];p.forEach(function(v,n){k.push(n)});function once(n,v){return k.filter(function(x){return x===n}).length===1&&(v===undefined||p.get(n)===v)}if(once("component")&&once("v","1")&&once("compare","1"))document.documentElement.setAttribute("${COMPARE_MARK}","")})();`;

import { MAX_RECORD_LENGTH } from "./consent-record.ts";
import { STORAGE_KEYS } from "./storage-keys.ts";
import { MAX_TIMESTAMP } from "./wire-format.ts";

export interface ConsentAskingOptions {
  /** The consent version the page's tracker is created with: a choice of another one is none. */
  readonly version: number;
  /** The attribute set on the root element when the visitor will be asked. */
  readonly attribute: string;
}

/**
 * A statement for a page's head script, run before the first paint, that sets `attribute` on the
 * root element when the tracker will ask the visitor for consent: nothing is stored that the tracker
 * would read as a choice of this version, and no browser privacy signal is set. It reads what the
 * tracker reads, the same way (`createConsentController`, `parseConsentRecord` and the page's
 * signals; a test runs both over the same visitors), so a page can show a consent question it drew
 * on the server from its first paint, and hide it from a visitor who has chosen, without waiting for
 * its script. It is plain ES5 and never throws.
 */
export function consentAskingStatement({ version, attribute }: ConsentAskingOptions): string {
  if (!/^data-[a-z]+(-[a-z]+)*$/.test(attribute)) {
    throw new Error(
      `The attribute ${JSON.stringify(attribute)} is not a data attribute of lower-case letters and hyphens`,
    );
  }
  if (!Number.isInteger(version)) {
    throw new Error(`The consent version ${String(version)} is not a whole number`);
  }
  return [
    "(function(){",
    "try{",
    "var n=navigator,r,o,w;",
    // The window's own value is read apart, and one that throws is none, as the tracker reads it.
    "try{w=window.doNotTrack}catch(e){}",
    "try{if(n.globalPrivacyControl===true)return;",
    'if([n.doNotTrack,w,n.msDoNotTrack].indexOf("1")>=0)return}catch(e){}',
    `try{r=localStorage.getItem(${JSON.stringify(STORAGE_KEYS.consent)})}catch(e){}`,
    `if(typeof r=="string"&&r.length<=${String(MAX_RECORD_LENGTH)}){`,
    "try{o=JSON.parse(r)}catch(e){}",
    'if(o&&typeof o=="object"&&!Array.isArray(o)',
    '&&Object.keys(o).sort().join()=="decidedAt,state,version"',
    '&&(o.state=="granted"||o.state=="denied")',
    `&&o.version===${String(version)}`,
    '&&typeof o.decidedAt=="number"&&o.decidedAt%1===0',
    `&&o.decidedAt>=0&&o.decidedAt<=${String(MAX_TIMESTAMP)})return}`,
    `document.documentElement.setAttribute(${JSON.stringify(attribute)},"")`,
    "}catch(e){}",
    "})();",
  ].join("");
}

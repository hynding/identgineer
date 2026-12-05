import type { Unsubscribe } from "./page-environment.ts";
import type { ConsentApi, ConsentStatus } from "./tracker-types.ts";

/** The element a page marks while the tracker asks: the root element, or a stand-in in a test. */
export interface AskingRoot {
  readonly setAttribute: (name: string, value: string) => void;
  readonly removeAttribute: (name: string) => void;
}

export interface FollowConsentAskingOptions {
  /** The `data-` attribute the page's head script sets (`consentAskingStatement`). */
  readonly attribute: string;
  /** Where it is set; the document's root element when left out. */
  readonly root?: AskingRoot;
}

/** Throws unless `attribute` is a `data-` attribute of lower-case letters and hyphens. */
export function checkAskingAttribute(attribute: string): void {
  if (!/^data-[a-z]+(-[a-z]+)*$/.test(attribute)) {
    throw new Error(
      `The attribute ${JSON.stringify(attribute)} is not a data attribute of lower-case letters and hyphens`,
    );
  }
}

/** Whether a tracker in this state asks the visitor: nothing chosen, and no signal set. */
export function isAsking(status: ConsentStatus): boolean {
  return status.state === "unknown" && status.reason === undefined;
}

/**
 * Keeps `attribute` on the root element exactly while the tracker asks for consent, from now on:
 * set when the choice is taken back or cleared in another tab, removed when one is made or a
 * privacy signal appears. It takes over from the head script's statement, which marks the root
 * before the first paint and cannot follow what happens after; the two agree on the page's first
 * state, so binding changes nothing then. Returns what stops it.
 */
export function followConsentAsking(
  consent: ConsentApi,
  { attribute, root }: FollowConsentAskingOptions,
): Unsubscribe {
  checkAskingAttribute(attribute);
  const element = root ?? document.documentElement;
  const apply = (status: ConsentStatus): void => {
    if (isAsking(status)) element.setAttribute(attribute, "");
    else element.removeAttribute(attribute);
  };
  apply(consent.get());
  return consent.onChange(apply);
}

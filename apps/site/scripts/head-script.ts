import { consentAskingStatement } from "@identgineer/tracking/consent-bootstrap";
import { bootstrapScript, integrityOf } from "@identgineer/variations/bootstrap-tag";
import { CONSENT_ASKING_ATTRIBUTE, SITE_TRACKER_OPTIONS } from "../src/account/site-tracker.ts";

/** Where the head script is written in the build, and served from. */
export const HEAD_SCRIPT = "assets/bootstrap.js";

/**
 * The one script of every page's head, which runs before the first paint: the variation bootstrap,
 * which applies the visitor's saved look, then the site tracker's own reading of whether it will
 * ask for consent, which marks the root element so that the consent banner drawn into the page is
 * shown from the first paint to a visitor who has not chosen, and to no one else. A page of a build
 * without a property draws no banner, so the mark changes nothing there.
 */
export function headScript(): string {
  return `${bootstrapScript()}${consentAskingStatement({
    version: SITE_TRACKER_OPTIONS.consentVersion,
    attribute: CONSENT_ASKING_ATTRIBUTE,
  })}`;
}

/** The attributes of the head script's tag: its address and the integrity of its text. */
export function headScriptAttributes(): { readonly src: string; readonly integrity: string } {
  return { src: `/${HEAD_SCRIPT}`, integrity: integrityOf(headScript()) };
}

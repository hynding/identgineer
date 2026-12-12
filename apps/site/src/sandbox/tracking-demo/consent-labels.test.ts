import { describe, expect, it } from "vitest";
import { BANNER_LABELS, PREFERENCES_LABELS } from "./consent-labels";

const BANNER_KEYS = [
  "acceptedAnnouncement",
  "accept",
  "choose",
  "declinedAnnouncement",
  "decline",
  "message",
  "regionName",
  "saveError",
  "signalDnt",
  "signalGpc",
  "unavailable",
];

const PREFERENCES_KEYS = [
  "analyticsDescription",
  "analyticsTitle",
  "changedElsewhere",
  "close",
  "decided",
  "discarded",
  "erase",
  "eraseCancel",
  "eraseConfirm",
  "eraseDismissed",
  "eraseError",
  "eraseQuestion",
  "erased",
  "intro",
  "necessaryDescription",
  "necessaryState",
  "necessaryTitle",
  "save",
  "saveError",
  "savedOff",
  "savedOn",
  "signalDnt",
  "signalGpc",
  "title",
  "unavailable",
];

const SITE_OR_BROWSER = /this site|your browser|this browser|the site\b/i;

describe("the consent wording of the tracking demo", () => {
  it("overrides every label of the banner", () => {
    expect(Object.keys(BANNER_LABELS).sort()).toEqual([...BANNER_KEYS].sort());
  });

  it("overrides every label of the preferences", () => {
    expect(Object.keys(PREFERENCES_LABELS).sort()).toEqual([...PREFERENCES_KEYS].sort());
  });

  it.each([
    ["banner", BANNER_LABELS],
    ["preferences", PREFERENCES_LABELS],
  ])("never speaks of the site, or of the visitor's browser, in the %s", (_name, labels) => {
    for (const [key, text] of Object.entries(labels)) {
      expect(text, key).not.toMatch(SITE_OR_BROWSER);
    }
  });

  it("names the demo in every label that says where the choice is kept", () => {
    expect(BANNER_LABELS.message).toContain("this demo");
    expect(PREFERENCES_LABELS.erased).toContain("this demo");
    expect(PREFERENCES_LABELS.eraseQuestion).toContain("this demo");
  });

  it("says that it is the demo's consent that is withdrawn, not the visitor's on the site", () => {
    expect(PREFERENCES_LABELS.eraseQuestion).toContain("your demo consent");
    expect(PREFERENCES_LABELS.erased).toContain("Your demo consent");
  });

  it("gives the buttons names that differ from the site's own banner", () => {
    expect([BANNER_LABELS.accept, BANNER_LABELS.decline, BANNER_LABELS.choose]).not.toContain(
      "Accept analytics",
    );
    expect(BANNER_LABELS.decline).not.toBe("Decline");
    expect(BANNER_LABELS.choose).not.toBe("Choose");
    expect(BANNER_LABELS.regionName).not.toBe("Analytics choice");
  });
});

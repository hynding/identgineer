import type { ConsentBannerLabels, ConsentPreferencesLabels } from "@identgineer/components";

/*
 * The demo's consent components sit on a page that has a banner of its own on the self-tracking
 * build, and what they store is the demo's in-page memory, not the visitor's browser. Every
 * default that says "this site", "your browser" or "this browser" would claim otherwise, so each
 * label is stated here, and the buttons are named so that a screen reader can tell the two
 * banners apart.
 */
export const BANNER_LABELS: ConsentBannerLabels = {
  regionName: "Analytics in this demo",
  message:
    "May this demo count what you do in it? The demo keeps a small record in its own in-page memory, which is gone when the page closes. Nothing is sent unless you accept.",
  accept: "Accept demo analytics",
  decline: "Decline demo analytics",
  choose: "Choose for the demo",
  acceptedAnnouncement: "Demo analytics accepted.",
  declinedAnnouncement: "Demo analytics declined.",
  signalGpc:
    "The browser's Global Privacy Control signal is on, so analytics in this demo are off. The demo respects it and does not ask.",
  signalDnt:
    "The browser's Do Not Track signal is on, so analytics in this demo are off. The demo respects it and does not ask.",
  saveError:
    "The choice could not be saved in the demo's memory, so it has not taken effect. Please try again.",
  unavailable: "The demo's analytics choice is not available right now. Analytics stay off.",
};

export const PREFERENCES_LABELS: ConsentPreferencesLabels = {
  title: "Demo choices",
  intro:
    "Choose what this demo may record about what you do in it. Nothing changes until you save.",
  necessaryTitle: "Necessary",
  necessaryState: "Always on",
  necessaryDescription:
    "Always on. This is what the demo needs to work, and it is not tracked or measured.",
  analyticsTitle: "Demo analytics",
  analyticsDescription:
    "Counts the demo's page view and the events it lists, without a name or email. Off until you turn it on.",
  signalGpc:
    "Analytics in this demo are off because the browser's Global Privacy Control signal is on. Turn the signal off to choose.",
  signalDnt:
    "Analytics in this demo are off because the browser's Do Not Track signal is on. Turn the signal off to choose.",
  decided: "Your choice in this demo was made on {time}.",
  save: "Save demo preferences",
  erase: "Withdraw and erase demo data",
  eraseQuestion:
    "Withdraw your demo consent and erase what analytics stored in this demo's memory? The demo will ask again.",
  eraseConfirm: "Yes, withdraw and erase demo data",
  eraseCancel: "Keep my demo choice",
  changedElsewhere:
    "Your choice in this demo changed elsewhere, so your unsaved change was discarded.",
  discarded: "Changes were not saved.",
  eraseDismissed:
    "Your choice in this demo was changed elsewhere, so the question about erasing was closed.",
  savedOn: "Demo preferences saved. Analytics are on.",
  savedOff: "Demo preferences saved. Analytics are off.",
  erased:
    "Your demo consent is withdrawn and what analytics stored in this demo's memory is erased.",
  saveError:
    "Your preferences could not be saved in the demo's memory, so nothing has changed. Please try again.",
  eraseError: "Your choice could not be erased from the demo's memory. Please try again.",
  unavailable: "The demo's analytics choice is not available right now. Analytics stay off.",
  close: "Close",
};

import type { CmsDashboardErrorCode } from "./cms-dashboard-error.ts";

/** The dashboard source's codes, and the two only a write answers. */
export type CmsPropertyErrorCode = CmsDashboardErrorCode | "limit-reached" | "refused";

export type CmsPropertyMethod =
  "createProperty" | "renameProperty" | "removeProperty" | "revealIngestKey" | "countEvents";

// Fixed text per code: nothing the server sent, no id, no key and no URL is ever part of a message.
const MESSAGES: Readonly<Record<CmsPropertyErrorCode, string>> = {
  unauthenticated: "no one is signed in, or the session has ended",
  "not-found": "the property was not found",
  unavailable: "the CMS could not answer",
  "invalid-request": "the call's arguments are not valid; nothing was sent",
  "invalid-response": "the CMS answered something that is not the answer asked for",
  "limit-reached": "the account holds as many properties as it may",
  refused: "the CMS refused the change",
};

/** The only error the CMS property manager rejects with. */
export class CmsPropertyError extends Error {
  override readonly name = "CmsPropertyError";
  readonly code: CmsPropertyErrorCode;

  constructor(method: CmsPropertyMethod, code: CmsPropertyErrorCode) {
    super(`${method}: ${MESSAGES[code]}`);
    this.code = code;
  }
}

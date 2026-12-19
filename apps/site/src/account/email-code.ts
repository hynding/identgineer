import { takeLinkCode, type Address, type History, type LinkCode } from "./reset-code.ts";

/** What both backends put in a change of address's link: 32 random bytes in base64url. */
export const EMAIL_CODE = /^[A-Za-z0-9_-]{43}$/;

/** Takes the code of a change of address's link: see `takeLinkCode`. */
export function takeEmailCode(location: Address, history: History): LinkCode {
  return takeLinkCode(location, history, EMAIL_CODE);
}

import { isVisiblePropertyName, MAX_PROPERTY_NAME_LENGTH } from "@identgineer/tracking/dashboard";

// Property.domain's pattern and length in cms/camis.json, which the property manager checks too.
const DOMAIN = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MAX_DOMAIN_LENGTH = 253;

/** What the properties page says, in one place. */
export const PROPERTY_TEXT = {
  nameMissing: "Give the property a name.",
  nameTooLong: `A name holds at most ${String(MAX_PROPERTY_NAME_LENGTH)} characters.`,
  domainInvalid: "Write the site's host name alone, in lower case, such as shop.example.com.",
  limitReached: "Your account holds 25 properties, as many as it may. Remove one to make room.",
} as const;

/** Why a name would be refused, or undefined. Counted in UTF-16 units, as Strapi counts. */
export function nameError(name: string): string | undefined {
  const trimmed = name.trim();
  if (!isVisiblePropertyName(trimmed)) return PROPERTY_TEXT.nameMissing;
  return trimmed.length > MAX_PROPERTY_NAME_LENGTH ? PROPERTY_TEXT.nameTooLong : undefined;
}

/** Why a domain would be refused, or undefined. */
export function domainError(domain: string): string | undefined {
  const trimmed = domain.trim();
  return trimmed.length <= MAX_DOMAIN_LENGTH && DOMAIN.test(trimmed)
    ? undefined
    : PROPERTY_TEXT.domainInvalid;
}

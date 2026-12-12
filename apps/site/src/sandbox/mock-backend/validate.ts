import { validationError, type Answer, type FieldError } from "./strapi-answer.ts";

export type Body = Readonly<Record<string, unknown>>;

type Rule = "string" | "required" | "email" | "maxPassword" | `max:${number}` | `same:${string}`;

/** yup's printed value, as users-permissions quotes it in a type error. */
const printed = (value: unknown): string =>
  typeof value === "string" ? `"${value}"` : JSON.stringify(value);

const messageOf = (rule: Rule, field: string, value: unknown): string => {
  if (rule === "string") {
    return `${field} must be a \`string\` type, but the final value was: \`${printed(value)}\`.`;
  }
  if (rule === "required") return `${field} is a required field`;
  if (rule === "email") return `${field} must be a valid email`;
  if (rule === "maxPassword") return "Password must be less than 73 bytes";
  if (rule.startsWith("max:")) return `${field} must be at most ${rule.slice(4)} characters`;
  return "Passwords do not match";
};

export const present = (value: unknown): boolean =>
  value !== undefined && value !== null && value !== "";

/** What PHP's `mb_strlen` counts: characters, not UTF-16 units. */
export const characters = (value: string): number => Array.from(value).length;

/** The longest password bcrypt reads, which camis counts in bytes. */
const MAX_PASSWORD_BYTES = 72;

const fails = (body: Body, field: string, rule: Rule): boolean => {
  const value = Object.hasOwn(body, field) ? body[field] : undefined;
  // Strapi validates strictly: a number, boolean or null is no string either.
  if (rule === "string") return Object.hasOwn(body, field) && typeof value !== "string";
  if (rule === "required") return !present(value);
  if (rule === "email") return present(value) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value));
  if (rule === "maxPassword") {
    return typeof value === "string" && new TextEncoder().encode(value).length > MAX_PASSWORD_BYTES;
  }
  if (rule.startsWith("max:")) {
    return typeof value === "string" && characters(value) > Number(rule.slice(4));
  }
  const other = rule.slice("same:".length);
  return present(value) && value !== (Object.hasOwn(body, other) ? body[other] : undefined);
};

/**
 * users-permissions' body validation, with its messages and field paths: for each field its first
 * failing rule, in the order the fields are given. A field is read only as the body's own property,
 * so a key that names a member of `Object.prototype` is a field that is not there.
 */
export const validate = (
  body: Body,
  rules: Readonly<Record<string, readonly Rule[]>>,
): Answer | undefined => {
  const errors: FieldError[] = [];
  for (const [field, checks] of Object.entries(rules)) {
    const failed = checks.find((rule) => fails(body, field, rule));
    if (failed === undefined) continue;
    const value = Object.hasOwn(body, field) ? body[field] : undefined;
    errors.push({ field, message: messageOf(failed, field, value) });
  }
  return errors.length === 0 ? undefined : validationError(errors);
};

/** A field's text, or "" when it is not text (a gate has checked the types that matter). */
export const text = (value: unknown): string => (typeof value === "string" ? value : "");

/** A field of the body that is its own property, or undefined. */
export const field = (body: Body, name: string): unknown =>
  Object.hasOwn(body, name) ? body[name] : undefined;

import type { ProfileInputView, ProfileView } from "../../identity/identity-types";
import type { ProfileDetail } from "./profile-types";

/** The values the details form holds when it is sent. */
export interface DetailsValues {
  readonly displayName: string;
  readonly bio: string;
  readonly locale: string;
  readonly timezone: string;
  readonly marketingOptIn: boolean;
}

/**
 * What `saveProfile` is sent. An empty bio clears it; an empty language or time zone is left out,
 * which keeps what is stored (the CMS has no way to clear those).
 */
export function profileInput(values: DetailsValues): ProfileInputView {
  return {
    displayName: values.displayName,
    bio: values.bio === "" ? null : values.bio,
    ...(values.locale === "" ? {} : { locale: values.locale }),
    ...(values.timezone === "" ? {} : { timezone: values.timezone }),
    marketingOptIn: values.marketingOptIn,
  };
}

export function profileDetail(profile: ProfileView): ProfileDetail {
  return {
    displayName: profile.displayName,
    bio: profile.bio,
    locale: profile.locale,
    timezone: profile.timezone,
    marketingOptIn: profile.marketingOptIn,
  };
}

/** The shape of an IANA zone's name: `Area/Location`, of letters, digits, `_`, `+` and `-`. */
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;
const ZONE_NAME_LENGTH = 64;

/**
 * The browser's IANA time zones, sorted, with a saved one it does not list kept in, when that is
 * the name of a zone (a browser may lack a newer one); anything else the backend sent is left out.
 */
export function timeZoneOptions(saved: string | null | undefined): readonly string[] {
  let zones: string[];
  try {
    zones = Intl.supportedValuesOf("timeZone");
  } catch {
    zones = [];
  }
  const keep =
    saved && saved.length <= ZONE_NAME_LENGTH && ZONE_NAME.test(saved) && !zones.includes(saved);
  return (keep ? [...zones, saved] : [...zones]).sort();
}

/** A date and time as the backend sends one: ISO 8601, to the minute at least. */
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Whether the calendar date as written exists: the browser rolls 30 February over to March. */
function isCalendarDate(year: number, month: number, day: number): boolean {
  // setUTCFullYear, unlike Date.UTC, takes years 0 to 99 as written rather than as 1900 to 1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

const TIME_STYLE: Intl.DateTimeFormatOptions = { dateStyle: "medium", timeStyle: "short" };
// A date style cannot name the era, and draws year 0 (1 BC) as year 1: before year 1 the parts are
// named one by one, with the era.
const ERA_STYLE: Intl.DateTimeFormatOptions = {
  era: "short",
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
};

/**
 * A time from the backend in the page's language, or nothing when it is not a date and time: a
 * value the backend sent is never drawn as it came. A page language that is not a tag falls back to
 * the browser's rather than failing the list.
 */
export function formatTime(value: string, locale: string | undefined): string | undefined {
  const parts = DATE_TIME.exec(value);
  if (!parts || !isCalendarDate(Number(parts[1]), Number(parts[2]), Number(parts[3]))) {
    return undefined;
  }
  const time = new Date(value);
  if (Number.isNaN(time.getTime())) return undefined;
  // The year where the time is drawn, the browser's time zone, which the formatter uses too.
  return dateTimeFormat(locale, time.getFullYear() < 1 ? ERA_STYLE : TIME_STYLE).format(time);
}

function dateTimeFormat(
  locale: string | undefined,
  style: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  try {
    return new Intl.DateTimeFormat(locale, style);
  } catch {
    return new Intl.DateTimeFormat(undefined, style);
  }
}

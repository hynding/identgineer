import { describe, expect, it } from "vitest";
import { formatTime, profileInput, timeZoneOptions } from "./profile-values";

const VALUES = {
  displayName: "Ada",
  bio: "",
  locale: "",
  timezone: "",
  marketingOptIn: false,
};

describe("profileInput", () => {
  it("clears an empty bio and leaves an empty language and time zone out", () => {
    expect(profileInput(VALUES)).toEqual({ displayName: "Ada", bio: null, marketingOptIn: false });
  });

  it("sends what is filled in", () => {
    expect(
      profileInput({ ...VALUES, bio: "Hi", locale: "en-GB", timezone: "Europe/London" }),
    ).toEqual({
      displayName: "Ada",
      bio: "Hi",
      locale: "en-GB",
      timezone: "Europe/London",
      marketingOptIn: false,
    });
  });
});

describe("timeZoneOptions", () => {
  it("lists the browser's zones in order and adds a saved one it lacks", () => {
    const zones = timeZoneOptions("Mars/Olympus_Mons");
    expect(zones).toContain("Europe/London");
    expect(zones).toContain("Mars/Olympus_Mons");
    expect([...zones].sort()).toEqual(zones);
    expect(timeZoneOptions(null)).not.toContain("Mars/Olympus_Mons");
  });
});

describe("timeZoneOptions, for a saved zone the browser lacks", () => {
  it.each([`Zone/${"Z".repeat(3000)}`, "<b>x</b>", "Europe/London;x", "a zone with spaces", ""])(
    "leaves out %s, which is not the name of a zone",
    (saved) => {
      expect(timeZoneOptions(saved)).not.toContain(saved);
    },
  );
});

describe("formatTime", () => {
  it("draws a date and time from the backend in the page's language", () => {
    expect(formatTime("2026-01-02T03:04:05.000Z", "en-GB")).toMatch(/2026/);
  });

  it.each(["0024-02-29T00:00Z", "0001-01-01T00:00:00Z", "0099-12-31T23:59Z"])(
    "draws %s, a date in the first century",
    (value) => {
      expect(formatTime(value, "en-GB")).toBeTypeOf("string");
    },
  );

  it("draws a time in year 0, 1 BC, with its era, so it is not taken for year 1 AD", () => {
    const zero = formatTime("0000-06-15T12:00:00.000Z", "en-GB");
    const one = formatTime("0001-06-15T12:00:00.000Z", "en-GB");
    expect(zero).toMatch(/\bBC\b/);
    expect(zero).not.toBe(one);
    expect(one).not.toMatch(/\bBC\b/);
    expect(formatTime("0000-03-01T00:00Z", "en-GB")).toMatch(/\bBC\b/);
  });

  it.each(["0023-02-29T00:00Z", "0099-02-30T00:00Z"])(
    "draws nothing for %s, a first-century date that does not exist",
    (value) => {
      expect(formatTime(value, "en-GB")).toBeUndefined();
    },
  );

  it("draws a leap day, and a time whose offset moves it to another day in UTC", () => {
    expect(formatTime("2024-02-29T10:00Z", "en-GB")).toMatch(/2024/);
    expect(formatTime("2026-01-01T00:30:00+02:00", "en-GB")).toMatch(/2025|2026/);
  });

  it.each(["en_GB", "x".repeat(300)])(
    "draws the time in the browser's language when the page's, %s, is not a language tag",
    (locale) => {
      expect(formatTime("2026-01-02T03:04:05.000Z", locale)).toMatch(/2026/);
    },
  );

  it.each([
    "9".repeat(3000),
    "1",
    "2026",
    "not a date at all",
    "2026-13-45T00:00:00.000Z",
    "2024-02-30T10:00Z",
    "2023-02-29T10:00:00Z",
    "2026-04-31T00:00:00+02:00",
    "2026-01-02T24:30:00Z",
    "2026-01-02T10:60:00Z",
    "<b>2026-01-02T03:04:05.000Z</b>",
    "",
  ])("draws nothing for %s, which is not a date and time", (value) => {
    expect(formatTime(value, "en-GB")).toBeUndefined();
  });
});

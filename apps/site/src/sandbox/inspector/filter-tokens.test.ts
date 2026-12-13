import { describe, expect, it } from "vitest";
import { filterGroups, type TokenGroup } from "./filter-tokens.ts";

const GROUPS: readonly TokenGroup[] = [
  {
    id: "color",
    label: "Colour",
    tokens: [
      { name: "--idg-color-bg", type: "color" },
      { name: "--idg-color-bg-subtle", type: "color" },
      { name: "--idg-color-text", type: "color" },
    ],
  },
  { id: "space", label: "Space", tokens: [{ name: "--idg-space-m", type: "dimension" }] },
  { id: "motion", label: "Motion", tokens: [{ name: "--idg-motion-enabled", type: "number" }] },
];

const names = (query: string) =>
  filterGroups(GROUPS, query).groups.map((group) => [
    group.id,
    group.tokens.map((token) => token.name),
  ]);

describe("filtering the tokens by name", () => {
  it("shows every token for an empty or blank filter", () => {
    expect(filterGroups(GROUPS, "").count).toBe(5);
    expect(filterGroups(GROUPS, "   ").count).toBe(5);
    expect(filterGroups(GROUPS, "").groups).toEqual(GROUPS);
  });

  it("matches a part of the name, without regard to case", () => {
    expect(names("BG")).toEqual([["color", ["--idg-color-bg", "--idg-color-bg-subtle"]]]);
    expect(names("e-m")).toEqual([["space", ["--idg-space-m"]]]);
  });

  it("matches the whole custom property as it is written, with or without var( )", () => {
    expect(names("--idg-color-text")).toEqual([["color", ["--idg-color-text"]]]);
    expect(names("var(--idg-color-text)")).toEqual([["color", ["--idg-color-text"]]]);
    expect(names("var(--idg-color-te")).toEqual([["color", ["--idg-color-text"]]]);
  });

  it("needs every word of the filter, in any order", () => {
    expect(names("subtle color")).toEqual([["color", ["--idg-color-bg-subtle"]]]);
    expect(names("subtle motion")).toEqual([]);
  });

  it("leaves out a group with nothing in it, counts what is shown, and says none for no match", () => {
    const result = filterGroups(GROUPS, "motion");
    expect(result.groups.map((group) => group.id)).toEqual(["motion"]);
    expect(result.count).toBe(1);
    expect(filterGroups(GROUPS, "zzz")).toEqual({ groups: [], count: 0 });
  });

  it("takes the text as text: nothing in it is a pattern", () => {
    expect(names(".*")).toEqual([]);
    expect(names("(")).toEqual([]);
    expect(names("[")).toEqual([]);
  });

  it("does not match the label of a group, which is not a name", () => {
    expect(names("colour")).toEqual([]);
  });
});

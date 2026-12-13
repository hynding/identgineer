import { describe, expect, it } from "vitest";
import { differingNames, onlyNamed } from "./differing";
import type { TokenGroup } from "./filter-tokens";
import type { TokenValue } from "./token-values";

// The compare view's two looks, read token by token: a token differs where what the inspector shows
// for it (the value the browser resolves, or the value as written) is not the same in both.

const value = (shown: string, written = shown): TokenValue => ({
  shown,
  written,
  alsoWritten: shown !== written,
});

describe("the tokens that differ between two looks", () => {
  it("are those whose shown values are not the same, and only those", () => {
    const first = new Map([
      ["--idg-color-bg", value("rgb(255 255 255)", "light-dark(#fff, #000)")],
      ["--idg-color-text", value("rgb(0 0 0)")],
      ["--idg-space-m", value("1rem")],
    ]);
    const second = new Map([
      ["--idg-color-bg", value("rgb(0 0 0)", "light-dark(#fff, #000)")],
      ["--idg-color-text", value("rgb(0 0 0)")],
      ["--idg-space-m", value("1.25rem")],
    ]);
    expect([...differingNames(first, second)]).toEqual(["--idg-color-bg", "--idg-space-m"]);
  });

  it("are not those written differently that come to the same", () => {
    const first = new Map([["--idg-color-bg", value("rgb(0 0 0)", "#000")]]);
    const second = new Map([["--idg-color-bg", value("rgb(0 0 0)", "black")]]);
    expect([...differingNames(first, second)]).toEqual([]);
  });

  it("count a token one look sets and the other does not, from either side", () => {
    const first = new Map([
      ["--idg-a", value("1px")],
      ["--idg-b", value("")],
    ]);
    const second = new Map([["--idg-b", value("2px")]]);
    expect([...differingNames(first, second)].sort()).toEqual(["--idg-a", "--idg-b"]);
    expect([...differingNames(second, first)].sort()).toEqual(["--idg-a", "--idg-b"]);
  });

  it("are none for the same look read twice", () => {
    const look = new Map([["--idg-a", value("1px")]]);
    expect([...differingNames(look, new Map(look))]).toEqual([]);
  });
});

describe("the groups kept to the tokens named", () => {
  const groups: TokenGroup[] = [
    {
      id: "color",
      label: "Colour",
      tokens: [
        { name: "--idg-color-bg", type: "color", kind: "colour" },
        { name: "--idg-color-text", type: "color", kind: "colour" },
      ],
    },
    { id: "space", label: "Space", tokens: [{ name: "--idg-space-m", type: "dimension" }] },
  ];

  it("keep each group's order and leave out a group with none of them", () => {
    expect(onlyNamed({ groups, count: 3 }, new Set(["--idg-color-text"]))).toEqual({
      groups: [{ ...groups[0], tokens: [groups[0]?.tokens[1]] }],
      count: 1,
    });
  });

  it("are none where no token is named, and all where every one is", () => {
    expect(onlyNamed({ groups, count: 3 }, new Set())).toEqual({ groups: [], count: 0 });
    const all = new Set(["--idg-color-bg", "--idg-color-text", "--idg-space-m"]);
    expect(onlyNamed({ groups, count: 3 }, all)).toEqual({ groups, count: 3 });
  });
});

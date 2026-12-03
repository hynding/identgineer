import { describe, expect, it } from "vitest";
import { parseArguments } from "./run.ts";

describe("the arguments of the Lighthouse run", () => {
  it("default to every page, with the reports in lighthouse-reports", () => {
    const options = parseArguments([]);
    expect(options).toMatchObject({ shard: "all", only: [], list: false, check: false });
    expect(options.out).toMatch(/\/apps\/site\/lighthouse-reports$/);
  });

  it("take a shard, an output folder, any number of pages, and the two ways of not measuring", () => {
    expect(
      parseArguments([
        "--shard",
        "2",
        "--out",
        "/tmp/x",
        "--only",
        "/a/",
        "--only",
        "/b/",
        "--list",
      ]),
    ).toEqual({ shard: "2", out: "/tmp/x", only: ["/a/", "/b/"], list: true, check: false });
    expect(parseArguments(["--check"])).toMatchObject({ check: true });
  });

  it("refuse an argument they do not know", () => {
    expect(() => parseArguments(["--shards", "2"])).toThrow("Unknown argument --shards");
  });

  it("refuse a flag without its value", () => {
    expect(() => parseArguments(["--shard"])).toThrow("--shard needs a value");
  });
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const readme = readFileSync(fileURLToPath(new URL("../README.md", import.meta.url)), "utf8")
  .split("\n")
  .join(" ")
  .split(/\s+/)
  .join(" ");

describe("what the README says of the elements and of refs", () => {
  it("says that of two copies of the components the first to define a tag keeps it, silently", () => {
    expect(readme).not.toContain("the second definition of a tag fails");
    expect(readme).toContain("the copy that defines a tag first keeps it, with no error");
  });

  it("names the two attributes that are not properties: `form`, and the button's `name`", () => {
    const bullet = readme.slice(readme.indexOf("**Properties are set as properties"));
    expect(bullet.slice(0, bullet.indexOf("**Events are"))).toMatch(
      /`form`.*button's `name`.*attributes/,
    );
  });

  it("says that a callback ref's cleanup is called in React 18 as well, since the wrapper calls it", () => {
    expect(readme).toMatch(
      /returns a cleanup function[^.]*is called in React 18 as well as 19[^.]*the wrapper/i,
    );
  });
});

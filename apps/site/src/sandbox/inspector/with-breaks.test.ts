import { describe, expect, it } from "vitest";
import { withBreaks } from "./with-breaks";

describe("the places a value may break", () => {
  it("are after an opening parenthesis, a comma, a slash and a hyphen inside a word, and the pieces make the value again", () => {
    const value = "linear-gradient(135deg, rgb(20 184 166 / 0.4) 0%, #4f46e5 100%)";
    const pieces = withBreaks(value);
    expect(pieces.join("")).toBe(value);
    expect(pieces).toEqual([
      "linear-",
      "gradient(",
      "135deg,",
      " rgb(",
      "20 184 166 /",
      " 0.4) 0%,",
      " #4f46e5 100%)",
    ]);
  });

  it("leave a minus sign with its number and a value with none to break at in one piece", () => {
    expect(withBreaks("-0.03em")).toEqual(["-0.03em"]);
    expect(withBreaks("calc(-1 * 2px)")).toEqual(["calc(", "-1 * 2px)"]);
    expect(withBreaks("1rem")).toEqual(["1rem"]);
    expect(withBreaks("")).toEqual([]);
  });
});

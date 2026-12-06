import { describe, expect, it } from "vitest";
import { RECORDED_ROWS } from "./navigation-rows";

describe("the rows the navigation was recorded taking", () => {
  it("are never more than two, in either font, at any recorded width", () => {
    const over = Object.entries(RECORDED_ROWS).flatMap(([font, record]) =>
      Object.entries(record).flatMap(([look, points]) =>
        points
          .split(" ")
          .filter((point) => Number(point.split(":")[1]) > 2)
          .map((point) => `${font} ${look} ${point}`),
      ),
    );
    expect(over).toEqual([]);
  });
});

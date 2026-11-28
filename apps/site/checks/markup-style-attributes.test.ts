import { describe, expect, it } from "vitest";
import { styleAttributesWrittenIn } from "./markup-style-attributes";

describe("the style attributes written in markup", () => {
  it("finds one in a start tag, among other attributes", () => {
    expect(styleAttributesWrittenIn('<p class="a" style="color: red">x</p>')).toHaveLength(1);
    expect(styleAttributesWrittenIn("<p STYLE = 'a'></p>")).toHaveLength(1);
  });

  it("finds one inside a declarative shadow root's markup", () => {
    expect(
      styleAttributesWrittenIn(
        '<i><template shadowrootmode="open"><b style="x"></b></template></i>',
      ),
    ).toHaveLength(1);
  });

  it("does not take text inside an attribute's value for an attribute", () => {
    expect(styleAttributesWrittenIn('<meta content="<div style=x>" name="a">')).toEqual([]);
    expect(styleAttributesWrittenIn("<meta content='a style=b' name=\"a\">")).toEqual([]);
  });

  it("does not take text outside a tag for an attribute", () => {
    expect(styleAttributesWrittenIn("<p>a style=b</p>")).toEqual([]);
  });
});

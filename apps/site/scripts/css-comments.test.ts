import { describe, expect, it } from "vitest";
import { withoutComments } from "./css-comments.ts";

describe("a stylesheet without its comments", () => {
  it("drops a comment that spans lines, and the lines it leaves empty", () => {
    expect(withoutComments("a {}\n/* why\n   it is so */\nb {}\n")).toBe("a {}\nb {}\n");
  });

  it("drops a comment that shares a line with a rule", () => {
    expect(withoutComments("a { color: red; /* why */ }")).toBe("a { color: red;  }");
  });

  it("ends a comment at the first closing mark, not the last", () => {
    expect(withoutComments("/* a */ x {} /* b */")).toBe(" x {} ");
  });

  it("keeps a stylesheet that has none as it is", () => {
    expect(withoutComments("a {\n  color: red;\n}\n")).toBe("a {\n  color: red;\n}\n");
  });

  it("keeps the comment marks inside a string", () => {
    expect(withoutComments('a::before { content: "/* not */"; }')).toBe(
      'a::before { content: "/* not */"; }',
    );
  });
});

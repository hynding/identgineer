import { describe, expect, it } from "vitest";
import { browserStarts } from "./chromium-starts.ts";

describe("whether a browser starts", () => {
  it("is yes for a program that runs, asked for its version without a window", () => {
    const { starts, said } = browserStarts("/bin/echo");
    expect(starts).toBe(true);
    expect(said).toBe("--headless=new --version");
  });

  it("is no, with why, for one that cannot be run", () => {
    const { starts, said } = browserStarts("/nonexistent/chrome");
    expect(starts).toBe(false);
    expect(said).toContain("ENOENT");
  });
});

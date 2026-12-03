import { describe, expect, it } from "vitest";
import { colophonText } from "./colophon";

const BACKEND = { baseUrl: "https://cms.example.com/", origin: "https://cms.example.com" };

describe("the colophon", () => {
  it("says a build without a backend sends no request to any other site", () => {
    expect(colophonText(undefined)).toBe(
      "Built from its own components and tokens, with no request to any other site. MIT licence.",
    );
  });

  it("names the CMS as the only other site a build with a backend sends requests to", () => {
    expect(colophonText(BACKEND)).toBe(
      "Built from its own components and tokens. The only other site it sends requests to is its CMS, for your account. MIT licence.",
    );
  });

  it("says page views are counted there only once the visitor agrees, where the build tracks itself", () => {
    expect(colophonText({ ...BACKEND, trackingKey: "pk_0123456789abcdef" })).toBe(
      "Built from its own components and tokens. The only other site it sends requests to is its CMS, for your account and, once you agree, to count page views. MIT licence.",
    );
  });
});

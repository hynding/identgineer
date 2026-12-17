import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { seeded } from "./seeded-random.ts";
import { sha256Base64 } from "./sha256.ts";

function nodeDigest(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("base64");
}

describe("sha256Base64", () => {
  it("gives the published digests of the FIPS 180 examples", () => {
    expect(sha256Base64("")).toBe("47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=");
    expect(sha256Base64("abc")).toBe("ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=");
    expect(sha256Base64("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "JI1qYdIGOLjlwCaTDD5gOaM85Flk/yFn9uzt1BnbBsE=",
    );
  });

  it("gives Node's digest of the UTF-8 bytes for every length around a block boundary", () => {
    for (let length = 0; length <= 200; length += 1) {
      const input = "é€😀a".repeat(length).slice(0, length);
      expect(sha256Base64(input)).toBe(nodeDigest(input));
    }
  });

  it("gives Node's digest for random text, long text included", () => {
    const random = seeded(7);
    for (let round = 0; round < 50; round += 1) {
      const length = Math.floor(random() * 5_000);
      let input = "";
      for (let index = 0; index < length; index += 1) {
        input += String.fromCodePoint(Math.floor(random() * 0x2fff) + 0x20);
      }
      expect(sha256Base64(input)).toBe(nodeDigest(input));
    }
    const long = "body { color: red; }\n".repeat(20_000);
    expect(sha256Base64(long)).toBe(nodeDigest(long));
  });
});

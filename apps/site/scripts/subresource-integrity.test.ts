import { describe, expect, it } from "vitest";
import { importMapText, integrityOfBytes } from "./subresource-integrity";

describe("a file's integrity", () => {
  it("is the SHA-384 digest of its bytes, in base64, as a browser checks it", () => {
    // FIPS 180-2's example: SHA-384 of "abc".
    expect(integrityOfBytes(Buffer.from("abc"))).toBe(
      "sha384-ywB1P0WjXou1oD1pmsZQBycsMqsO3tFjGotgWkP/W+2AhgcroefMI1i67KE0yCWn",
    );
  });
});

describe("the pages' import map", () => {
  it("gives the integrity of each file a page may load without an element of its own, by its address, in a stable order", () => {
    expect(
      importMapText(
        new Map([
          ["/build/p-b.js", "sha384-b"],
          ["/assets/sandbox-inspect.css", "sha384-c"],
          ["/build/p-a.entry.js", "sha384-a"],
        ]),
      ),
    ).toBe(
      '{"integrity":{"/assets/sandbox-inspect.css":"sha384-c","/build/p-a.entry.js":"sha384-a","/build/p-b.js":"sha384-b"}}',
    );
  });

  it.each(["build/p-a.js", "https://cdn.example/p-a.js", "//cdn.example/p-a.js"])(
    "refuses an address that is not a path of the site's own, %s",
    (address) => {
      expect(() => importMapText(new Map([[address, "sha384-a"]]))).toThrow(
        `The import map names ${address}, which is not a path of the site's own`,
      );
    },
  );

  it("refuses an integrity that is not a SHA-384 digest", () => {
    expect(() => importMapText(new Map([["/build/p-a.js", "sha256-a"]]))).toThrow(
      "The import map gives /build/p-a.js the integrity sha256-a, which is not a SHA-384 digest",
    );
  });
});

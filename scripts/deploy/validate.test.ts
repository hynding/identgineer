import { describe, expect, it } from "vitest";
import {
  checkedBaseUrl,
  checkedHost,
  checkedPort,
  checkedReleaseId,
  checkedTarget,
  checkedUser,
  checkedLocalPath,
  checkedRelativePath,
} from "./validate.ts";

const HOSTILE = [
  "",
  " ",
  "a b",
  "a;b",
  "$(id)",
  "`id`",
  "a'b",
  'a"b',
  "-oProxyCommand=x",
  "..",
  "a\nb",
  "a\0b",
];

describe("checkedReleaseId", () => {
  it("takes a release id: the UTC time to the second, then seven hex digits of the commit", () => {
    expect(checkedReleaseId("20261216T101500Z-0123abc")).toBe("20261216T101500Z-0123abc");
  });

  it.each([
    ...HOSTILE,
    "20261216T101500Z-0123ABC",
    "20261216T101500Z-0123abcd",
    "20261216T101500-0123abc",
    "../20261216T101500Z-0123abc",
    "20261216T101500Z-0123abc/..",
    "current",
  ])("refuses %j", (value) => {
    expect(() => checkedReleaseId(value)).toThrow(/release id/);
  });
});

describe("checkedTarget", () => {
  it("takes site or backend only", () => {
    expect(checkedTarget("site")).toBe("site");
    expect(checkedTarget("backend")).toBe("backend");
    for (const value of [...HOSTILE, "both", "Site", "site "]) {
      expect(() => checkedTarget(value)).toThrow(/target/);
    }
  });
});

describe("checkedHost", () => {
  it.each(["example.org", "deploy.host-name.example", "192.0.2.10"])("takes %j", (value) => {
    expect(checkedHost(value)).toBe(value);
  });

  it.each([...HOSTILE, "-host", "host-", "Host.Example", "a..b", "a_b.example", "[::1]", "a.b."])(
    "refuses %j",
    (value) => {
      expect(() => checkedHost(value)).toThrow(/host/);
    },
  );
});

describe("checkedUser", () => {
  it.each(["deploy", "u_1", "web-user"])("takes %j", (value) => {
    expect(checkedUser(value)).toBe(value);
  });

  it.each([...HOSTILE, "Deploy", "1user", "-user", "a".repeat(33), "a@b"])(
    "refuses %j",
    (value) => {
      expect(() => checkedUser(value)).toThrow(/user/);
    },
  );
});

describe("checkedPort", () => {
  it("takes 1 to 65535", () => {
    expect(checkedPort("22")).toBe(22);
    expect(checkedPort("65535")).toBe(65535);
  });

  it.each([...HOSTILE, "0", "65536", "022", "2 2", "22x", "-22", "1e3"])("refuses %j", (value) => {
    expect(() => checkedPort(value)).toThrow(/port/);
  });
});

describe("checkedBaseUrl", () => {
  it("takes the root of an https origin", () => {
    expect(checkedBaseUrl("https://identgineer.example/").href).toBe(
      "https://identgineer.example/",
    );
    expect(checkedBaseUrl("https://cms.example.org").href).toBe("https://cms.example.org/");
  });

  it("takes plain http only on this machine's own address, for the tests", () => {
    expect(checkedBaseUrl("http://127.0.0.1:6990/").href).toBe("http://127.0.0.1:6990/");
    expect(() => checkedBaseUrl("http://example.org/")).toThrow(/https/);
    expect(() => checkedBaseUrl("http://127.0.0.1.example.org/")).toThrow(/https/);
  });

  it.each([
    ...HOSTILE,
    "ftp://example.org/",
    "https://user:pass@example.org/",
    "https://example.org/path",
    "https://example.org/?q",
    "https://example.org/#x",
    "javascript:alert(1)",
    "//example.org/",
  ])("refuses %j", (value) => {
    expect(() => checkedBaseUrl(value)).toThrow(/address/);
  });
});

// A release's file names reach rsync's file list and sha256sum, never a shell, so any printable name
// is carried as it is: Composer's packages ship names such as "Casing rules.md", "-test" and
// "Arrays.get().phpt".
describe("checkedRelativePath", () => {
  it.each([
    "index.html",
    "build/p-1a2b.js",
    ".htaccess",
    ".well-known/security.txt",
    "a+b@c,d=e~",
    "docs/rules/Casing rules.md",
    "tests/-test",
    "tests/Arrays.get().phpt",
    "resources/$wire.js",
    "tests/87-[php].txt",
    "a;b/$(id)/`id`/a'b",
    "ü.html",
    "Fixtures/⚡component-with-zap.blade.php",
  ])("takes %j", (value) => {
    expect(checkedRelativePath(value)).toBe(value);
  });

  it.each([
    "",
    "..",
    "a/..",
    "/abs",
    "a/../b",
    "./a",
    "a/./b",
    "a//b",
    "a/",
    "a\\b",
    "a\nb",
    "a\tb",
    "a\0b",
    "a\u007fb",
    "a\u0085b",
    "a\rb",
  ])("refuses %j", (value) => {
    expect(() => checkedRelativePath(value)).toThrow(/file name/);
  });

  // A line or paragraph separator splits the checksum line the server prints; a bidirectional
  // or zero-width character makes a log show a name other than the one there.
  it.each([
    "2028",
    "2029",
    "202A",
    "202B",
    "202C",
    "202D",
    "202E",
    "2066",
    "2067",
    "2068",
    "2069",
    "200B",
    "200C",
    "200D",
    "200E",
    "200F",
    "FEFF",
  ])("refuses a name holding U+%s, naming it", (hex) => {
    const value = `docs/a${String.fromCharCode(Number.parseInt(hex, 16))}b.md`;
    expect(() => checkedRelativePath(value)).toThrow(`not a release file name: it holds U+${hex}`);
  });
});

describe("checkedLocalPath", () => {
  it("takes an absolute path of plain names", () => {
    expect(checkedLocalPath("/tmp/run-1/deploy-ssh/key")).toBe("/tmp/run-1/deploy-ssh/key");
  });

  it.each([...HOSTILE, "relative/key", "/a/../b", "/a b/key", "/a/-b"])("refuses %j", (value) => {
    expect(() => checkedLocalPath(value)).toThrow(/path/);
  });
});

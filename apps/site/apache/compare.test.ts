import { describe, expect, it } from "vitest";
import { answerDifferences, comparedPaths, type Answer } from "./compare";

const LOCAL = "http://127.0.0.1:6475";
const APACHE = "http://127.0.0.1:6476";

function answer(status: number, headers: Readonly<Record<string, readonly string[]>>): Answer {
  return { status, headers };
}

const PAGE = answer(200, {
  "content-security-policy": ["default-src 'none'"],
  "content-type": ["text/html; charset=utf-8"],
});

describe("two servers' answers to one path", () => {
  it("are the same when their status and every header but those of the transfer are", () => {
    const apache = answer(200, {
      ...PAGE.headers,
      date: ["Mon, 14 Dec 2026 08:40:44 GMT"],
      server: ["Apache"],
      etag: ['W/"1"'],
      "last-modified": ["Mon, 14 Dec 2026 08:40:44 GMT"],
      "accept-ranges": ["bytes"],
      "content-length": ["10"],
      "keep-alive": ["timeout=5"],
      connection: ["Keep-Alive"],
    });
    const local = answer(200, {
      ...PAGE.headers,
      "content-encoding": ["br"],
      vary: ["Accept-Encoding"],
      "transfer-encoding": ["chunked"],
    });
    expect(
      answerDifferences("/", { origin: LOCAL, answer: local }, { origin: APACHE, answer: apache }),
    ).toEqual([]);
  });

  it("differ by status", () => {
    expect(
      answerDifferences(
        "/x",
        { origin: LOCAL, answer: PAGE },
        { origin: APACHE, answer: answer(404, PAGE.headers) },
      ),
    ).toEqual(["/x: status 200 locally, 404 from Apache"]);
  });

  it("differ by a header one sends and the other does not, or sends otherwise, or twice", () => {
    expect(
      answerDifferences(
        "/x",
        {
          origin: LOCAL,
          answer: answer(200, { ...PAGE.headers, "x-frame-options": ["DENY"], "x-a": ["1"] }),
        },
        {
          origin: APACHE,
          answer: answer(200, {
            ...PAGE.headers,
            "x-a": ["2"],
            "content-security-policy": ["default-src 'none'", "default-src 'none'"],
          }),
        },
      ),
    ).toEqual([
      `/x: content-security-policy is ["default-src 'none'"] locally, ["default-src 'none'","default-src 'none'"] from Apache`,
      '/x: x-a is ["1"] locally, ["2"] from Apache',
      '/x: x-frame-options is ["DENY"] locally, [] from Apache',
    ]);
  });

  it("are the same for a redirect to the same address on each server, whose body's type is not the site's", () => {
    expect(
      answerDifferences(
        "/x",
        { origin: LOCAL, answer: answer(308, { location: ["/x/"] }) },
        {
          origin: APACHE,
          answer: answer(308, {
            location: [`${APACHE}/x/`],
            "content-type": ["text/html; charset=iso-8859-1"],
          }),
        },
      ),
    ).toEqual([]);
  });

  it("differ for a redirect to another address, and by the type of anything but a redirect", () => {
    expect(
      answerDifferences(
        "/x",
        { origin: LOCAL, answer: answer(308, { location: ["/x/"] }) },
        { origin: APACHE, answer: answer(308, { location: [`${APACHE}/y/`] }) },
      ),
    ).toEqual([`/x: location is ["/x/"] locally, ["${APACHE}/y/"] from Apache`]);
    expect(
      answerDifferences(
        "/x",
        { origin: LOCAL, answer: answer(404, { "content-type": ["text/html; charset=utf-8"] }) },
        { origin: APACHE, answer: answer(404, { "content-type": ["text/html"] }) },
      ),
    ).toEqual([
      '/x: content-type is ["text/html; charset=utf-8"] locally, ["text/html"] from Apache',
    ]);
  });
});

describe("the paths compared", () => {
  it("are every file, each folder by its address with and without its slash and with a query, and the paths a site is probed by", () => {
    expect(
      comparedPaths(["index.html", "a/index.html", "a/b/index.html", "build/x.js", ".htaccess"]),
    ).toEqual([
      "/",
      "/.htaccess",
      "/a",
      "/a/",
      "/a/b",
      "/a/b/",
      "/a/b/index.html",
      "/a/b?query=1",
      "/a/index.html",
      "/a?query=1",
      "/build/x.js",
      "/index.html",
      // Probes: a folder without an index, a hidden file, a path that climbs out of a folder, an
      // escaped name, a source map, a file with a query, and a path that is nothing.
      "/build",
      "/build/",
      "/.git/config",
      "/%2ehtaccess",
      "/build/../index.html",
      "/build/x.js.map",
      "/index.html?query=1",
      "/missing",
      "/missing/",
      "/.well-known/",
    ]);
  });
});

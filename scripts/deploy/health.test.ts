import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkHealth } from "./health.ts";
import { listenOnTestPort } from "./test-server.ts";

// What the server answers next: a queue, so a check can be seen to retry.
let answers: { status: number; headers: Record<string, string>; body: string }[] = [];
const asked: string[] = [];
let server: Server;
let origin = "";

beforeAll(async () => {
  server = createServer((request, response) => {
    asked.push(`${request.method ?? ""} ${request.url ?? ""}`);
    const answer = answers.shift() ?? { status: 500, headers: {}, body: "" };
    response.writeHead(answer.status, answer.headers);
    response.end(answer.body);
  });
  origin = `http://127.0.0.1:${String(await listenOnTestPort(server, 0))}`;
});

afterAll(() => {
  server.close();
});

const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
const OPTIONS = { attempts: 3, delayMs: 1, timeoutMs: 2_000, log: () => undefined };

describe("checkHealth", () => {
  it("is healthy when the status, every header and the body are as expected", async () => {
    answers = [{ status: 200, headers: { "X-Content-Type-Options": "nosniff" }, body: "page" }];
    const problems = await checkHealth(
      {
        url: new URL(`${origin}/`),
        status: 200,
        headers: { "x-content-type-options": "nosniff" },
        bodySha256: sha("page"),
      },
      OPTIONS,
    );
    expect(problems).toEqual([]);
  });

  it("asks again until it is healthy, up to the attempts given", async () => {
    asked.length = 0;
    answers = [
      { status: 503, headers: {}, body: "" },
      { status: 204, headers: {}, body: "" },
    ];
    expect(
      await checkHealth(
        { url: new URL(`${origin}/api/_health`), status: 204, headers: {} },
        OPTIONS,
      ),
    ).toEqual([]);
    expect(asked).toEqual(["GET /api/_health", "GET /api/_health"]);
  });

  it("asks as many times as the expectation says, when it says, in place of the attempts given", async () => {
    asked.length = 0;
    answers = Array.from({ length: 4 }, () => ({ status: 503, headers: {}, body: "" }));
    answers.push({ status: 204, headers: {}, body: "" });
    const url = new URL(`${origin}/api/_health`);
    expect(await checkHealth({ url, status: 204, headers: {}, attempts: 5 }, OPTIONS)).toEqual([]);
    expect(asked).toHaveLength(5);
  });

  it("checks a text file names exactly the release", async () => {
    const url = new URL(`${origin}/release-id.txt`);
    answers = [{ status: 200, headers: {}, body: "20261201T000000Z-abcdef0\n" }];
    expect(
      await checkHealth(
        { url, status: 200, headers: {}, release: "20261201T000000Z-abcdef0" },
        { ...OPTIONS, attempts: 1 },
      ),
    ).toEqual([]);
    answers = [{ status: 200, headers: {}, body: "20261202T000000Z-abcdef0\n" }];
    expect(
      await checkHealth(
        { url, status: 200, headers: {}, release: "20261201T000000Z-abcdef0" },
        { ...OPTIONS, attempts: 1 },
      ),
    ).toEqual(["release-id.txt names 20261202T000000Z-abcdef0, not 20261201T000000Z-abcdef0"]);
  });

  it.each([
    "x20261201T000000Z-abcdef0\n",
    "20261201T000000Z-abcdef0\n\n",
    "20261201T000000Z-abcdef0",
    "20261201T000000Z-abcdef0\n20261202T000000Z-abcdef0\n",
  ])("takes no text file but the release's id and one line end: not %j", async (body) => {
    const url = new URL(`${origin}/release-id.txt`);
    answers = [{ status: 200, headers: {}, body }];
    expect(
      await checkHealth(
        { url, status: 200, headers: {}, release: "20261201T000000Z-abcdef0" },
        { ...OPTIONS, attempts: 1 },
      ),
    ).toHaveLength(1);
  });

  it("names every problem of the last answer once the attempts are spent", async () => {
    answers = [0, 1, 2].map(() => ({
      status: 200,
      headers: { "X-Frame-Options": "SAMEORIGIN" },
      body: "old page",
    }));
    const problems = await checkHealth(
      {
        url: new URL(`${origin}/`),
        status: 200,
        headers: { "X-Frame-Options": "DENY", "Strict-Transport-Security": "max-age=63072000" },
        bodySha256: sha("new page"),
      },
      OPTIONS,
    );
    expect(problems).toEqual([
      "X-Frame-Options is SAMEORIGIN, not DENY",
      "Strict-Transport-Security is missing",
      "the page served is not the release's",
    ]);
  });

  it("sees a header sent twice, as a host that adds its own would", async () => {
    answers = [0, 1, 2].map(() => ({
      status: 200,
      headers: { "X-Content-Type-Options": ["nosniff", "nosniff"] } as unknown as Record<
        string,
        string
      >,
      body: "",
    }));
    const problems = await checkHealth(
      { url: new URL(`${origin}/`), status: 200, headers: { "X-Content-Type-Options": "nosniff" } },
      OPTIONS,
    );
    expect(problems).toEqual(["X-Content-Type-Options is nosniff, nosniff, not nosniff"]);
  });

  it("follows no redirect: a redirect is a wrong status", async () => {
    answers = [0, 1, 2].map(() => ({ status: 302, headers: { Location: "/elsewhere" }, body: "" }));
    const problems = await checkHealth(
      { url: new URL(`${origin}/`), status: 200, headers: {} },
      OPTIONS,
    );
    expect(problems).toEqual(["the status is 302, not 200"]);
  });

  it("names a server that does not answer", async () => {
    const problems = await checkHealth(
      { url: new URL("http://127.0.0.1:6999/"), status: 200, headers: {} },
      { ...OPTIONS, attempts: 1 },
    );
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/no answer/);
  });
});

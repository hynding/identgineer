import { createServer } from "node:http";
import { describe, expect, it } from "vitest";
import { listenOnTestPort, testPorts } from "./test-server.ts";

describe("the deploy tests' ports", () => {
  it("are five to a server, from 6975 unless IDG_DEPLOY_TEST_PORT moves them", () => {
    expect(testPorts(0, {})).toEqual([6975, 6979]);
    expect(testPorts(3, {})).toEqual([6990, 6994]);
    expect(testPorts(1, { IDG_DEPLOY_TEST_PORT: "7100" })).toEqual([7105, 7109]);
    expect(() => testPorts(0, { IDG_DEPLOY_TEST_PORT: "80x" })).toThrow(/IDG_DEPLOY_TEST_PORT/);
    expect(() => testPorts(5, {})).toThrow(/block/);
  });

  it("listens on the first free port of its block", async () => {
    const first = createServer();
    const second = createServer();
    const [low] = testPorts(4, process.env);
    expect(await listenOnTestPort(first, 4)).toBe(low);
    expect(await listenOnTestPort(second, 4)).toBe(low + 1);
    first.close();
    second.close();
  });
});

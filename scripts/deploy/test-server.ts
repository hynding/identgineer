import type { Server } from "node:http";

/** How many ports each test server may try, from its block's first. */
const BLOCK = 5;
/** The blocks the deploy's tests use: health, the end-to-end site and backend, run.ts, this file. */
const BLOCKS = 5;

/**
 * The ports of a test server's block: five to a block, from 6975 (this machine's tests use
 * 6975-6999 only) unless IDG_DEPLOY_TEST_PORT names another first port.
 */
export function testPorts(
  block: number,
  environment: Readonly<Record<string, string | undefined>>,
): [number, number] {
  if (!Number.isInteger(block) || block < 0 || block >= BLOCKS) {
    throw new Error(`no test port block ${String(block)}: there are ${String(BLOCKS)}`);
  }
  const text = environment.IDG_DEPLOY_TEST_PORT ?? "6975";
  if (!/^[1-9]\d{0,4}$/.test(text) || Number(text) + BLOCK * BLOCKS > 65_536) {
    throw new Error(`IDG_DEPLOY_TEST_PORT: ${JSON.stringify(text)} is not a port`);
  }
  const first = Number(text) + block * BLOCK;
  return [first, first + BLOCK - 1];
}

/** Starts the server on 127.0.0.1, on the first free port of its block, and gives that port. */
export async function listenOnTestPort(server: Server, block: number): Promise<number> {
  const [first, last] = testPorts(block, process.env);
  for (let port = first; port <= last; port += 1) {
    const listening = await new Promise<boolean>((resolve) => {
      const failed = (): void => {
        server.off("listening", listened);
        resolve(false);
      };
      const listened = (): void => {
        server.off("error", failed);
        resolve(true);
      };
      server.once("error", failed);
      server.once("listening", listened);
      server.listen(port, "127.0.0.1");
    });
    if (listening) return port;
  }
  throw new Error(`no free port from ${String(first)} to ${String(last)}`);
}

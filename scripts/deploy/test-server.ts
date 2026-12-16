import type { Server } from "node:http";

/**
 * Starts the server on the first free port of the range (this machine's tests use 6975-6999 only)
 * on 127.0.0.1, and gives that port.
 */
export async function listenInRange(server: Server, first: number, last: number): Promise<number> {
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

import { existsSync } from "node:fs";
import { join } from "node:path";
import { BUILT_EXAMPLE, EXAMPLE_PORT } from "./paths.ts";
import { createStaticServer } from "./static-server.ts";

/** Serves the built example, with the strict policy, for the whole run. */
export default async function globalSetup(): Promise<() => Promise<void>> {
  if (!existsSync(join(BUILT_EXAMPLE, "index.html"))) {
    throw new Error(
      `${BUILT_EXAMPLE} holds no build: run "node scripts/react-example/example.ts install" and "build" first`,
    );
  }
  const server = createStaticServer(BUILT_EXAMPLE);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(EXAMPLE_PORT, "127.0.0.1", resolve);
  });
  return async () => {
    await new Promise((resolve) => server.close(resolve));
  };
}

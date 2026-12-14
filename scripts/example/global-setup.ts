import { existsSync } from "node:fs";
import { join } from "node:path";
import { FRAMEWORKS, type FrameworkName } from "./frameworks.ts";
import { builtExample, examplePort } from "./paths.ts";
import { createStaticServer } from "./static-server.ts";

/** Serves the built example of a framework, with the strict policy, for the whole run. */
export function globalSetupFor(name: FrameworkName): () => Promise<() => Promise<void>> {
  return async () => {
    const built = builtExample(name, process.env);
    if (!existsSync(join(built, "index.html"))) {
      throw new Error(
        `${built} holds no build: run "node scripts/example/example.ts ${name} install" and "build" first`,
      );
    }
    const server = createStaticServer(built, FRAMEWORKS[name].trustedTypePolicies);
    const port = examplePort(name, process.env);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, "127.0.0.1", resolve);
    });
    return async () => {
      await new Promise((resolve) => server.close(resolve));
    };
  };
}

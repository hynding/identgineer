import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { renderTokenManifest } from "./render-token-manifest.ts";

const TARGET = fileURLToPath(new URL("../src/generated/token-manifest.ts", import.meta.url));

mkdirSync(dirname(TARGET), { recursive: true });
writeFileSync(TARGET, await renderTokenManifest());
console.log(`tokens: wrote ${TARGET}`);

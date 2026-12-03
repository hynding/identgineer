import { startStaticServer } from "./scripts/static-server.ts";
import { measureOnce } from "./lighthouse/measure.ts";
import { chromiumPath } from "./lighthouse/chromium-path.ts";
const server = await startStaticServer(process.argv[2]!, 0);
const url = `http://127.0.0.1:${(server.address() as {port:number}).port}${process.argv[3] ?? "/"}`;
try { const r = await measureOnce(url, chromiumPath()); console.log("OK", JSON.stringify(r.summary.scores), r.summary.url); } catch (e) { console.log("ERR", (e as Error).stack); }
server.close();

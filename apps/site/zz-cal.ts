import { startStaticServer } from "./scripts/static-server.ts";
import { measureOnce } from "./lighthouse/measure.ts";
import { chromiumPath } from "./lighthouse/chromium-path.ts";
const [www, n, path = "/"] = process.argv.slice(2);
const server = await startStaticServer(www!, 0);
const port = (server.address() as { port: number }).port;
for (let i = 0; i < Number(n); i++) {
  const t = Date.now();
  const { summary, json } = await measureOnce(`http://127.0.0.1:${port}${path}`, chromiumPath());
  console.log(JSON.stringify({ tbt: summary.metrics.totalBlockingTimeMs, lcp: summary.metrics.largestContentfulPaintMs, perf: summary.scores.performance, bench: summary.benchmarkIndex, mw: Math.round(JSON.parse(json).audits['mainthread-work-breakdown'].numericValue), boot: Math.round(JSON.parse(json).audits['bootup-time'].numericValue), ms: Date.now() - t }));
}
server.close();

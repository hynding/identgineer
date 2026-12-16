// Whether a release serves as it should once it is switched to: its address answers with the
// expected status, each header the release must be sent with, exactly once and with its value, and,
// for a page, the release's own bytes, or the release's id (so the switch is known to have taken
// effect). No redirect is followed: a redirect where a page or the health route should answer is a
// failure.
import { createHash } from "node:crypto";
import { basename } from "node:path";
import { RELEASE_ID } from "./validate.ts";

export interface HealthExpectation {
  readonly url: URL;
  readonly status: number;
  /** Headers that must be sent with exactly these values. */
  readonly headers: Readonly<Record<string, string>>;
  /** Headers that must be sent, whatever their value. */
  readonly present?: readonly string[];
  /** The SHA-256 the body must have, when the release's own file is known. */
  readonly bodySha256?: string;
  /** The release id the body must name, alone on its line (the site's release-id.txt). */
  readonly release?: string;
  /** How many times to ask, in place of the options' attempts (a backend waits out PHP's caches). */
  readonly attempts?: number;
}

export interface HealthOptions {
  readonly attempts: number;
  readonly delayMs: number;
  readonly timeoutMs: number;
  readonly log: (line: string) => void;
}

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

async function problemsOnce(expectation: HealthExpectation, timeoutMs: number): Promise<string[]> {
  let response: Response;
  try {
    response = await fetch(expectation.url, {
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return [
      `no answer from ${expectation.url.href}: ${error instanceof Error ? error.message : String(error)}`,
    ];
  }
  const body = Buffer.from(await response.arrayBuffer());
  const problems: string[] = [];
  if (response.status !== expectation.status) {
    problems.push(`the status is ${String(response.status)}, not ${String(expectation.status)}`);
  }
  for (const [name, value] of Object.entries(expectation.headers)) {
    const sent = response.headers.get(name);
    if (sent === null) problems.push(`${name} is missing`);
    else if (sent !== value) problems.push(`${name} is ${sent}, not ${value}`);
  }
  for (const name of expectation.present ?? []) {
    if (!response.headers.has(name)) problems.push(`${name} is missing`);
  }
  if (
    expectation.bodySha256 !== undefined &&
    createHash("sha256").update(body).digest("hex") !== expectation.bodySha256
  ) {
    problems.push("the page served is not the release's");
  }
  if (expectation.release !== undefined) {
    const named = body.toString("utf8");
    if (named !== `${expectation.release}\n`) {
      const shown = RELEASE_ID.test(named.trim()) ? named.trim() : "something else";
      problems.push(
        `${basename(expectation.url.pathname)} names ${shown}, not ${expectation.release}`,
      );
    }
  }
  return problems;
}

/** Every problem of the last answer, or none once an answer is as expected. */
export async function checkHealth(
  expectation: HealthExpectation,
  options: HealthOptions,
): Promise<string[]> {
  let problems: string[] = [];
  const attempts = expectation.attempts ?? options.attempts;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    problems = await problemsOnce(expectation, options.timeoutMs);
    if (problems.length === 0) return [];
    options.log(`  ${expectation.url.href}, attempt ${String(attempt)}: ${problems.join("; ")}`);
    if (attempt < attempts) await sleep(options.delayMs);
  }
  return problems;
}

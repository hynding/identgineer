import { checkedReleaseId } from "./validate.ts";

const COMMIT = /^[0-9a-f]{40}$/;

/**
 * A release's id: the UTC time given (the run's start, read once by the caller) to the second, then
 * the first seven hex digits of the commit, as `20261216T101500Z-0123abc`. Sorted as text, the ids
 * are in the order the releases were made.
 */
export function releaseId(commit: string, at: Date): string {
  if (!COMMIT.test(commit)) throw new Error(`${JSON.stringify(commit)} is not a full commit hash`);
  if (Number.isNaN(at.getTime())) throw new Error("the release time is not a valid time");
  const stamp = at.toISOString().slice(0, 19).replaceAll("-", "").replaceAll(":", "");
  return checkedReleaseId(`${stamp}Z-${commit.slice(0, 7)}`);
}

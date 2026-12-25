import type { CountdownClock } from "../../identity/throttle-countdown";

/** The least time between two looks that only a showing of the tab asked for. */
const REST_MS = 5_000;

export interface LookAgainOptions {
  /** Looks up what is shown again, resolving once done with whatever came of it. */
  readonly look: () => Promise<void>;
  /** Whether a request is under way that a look must wait for; `settled` says when it is not. */
  readonly busy: () => boolean;
}

/**
 * When to look up again what another tab, or another device, may have changed: at once when another
 * tab says so, and when this tab is seen again. However often the tab is shown and hidden, that is
 * one look in `REST_MS`, the last showing's included; a hidden tab looks only once it is seen, and
 * there is one look at a time. Between `start` and `stop` only.
 */
export class LookAgain {
  private owed: "nothing" | "in time" | "now" = "nothing";
  private resting: unknown;
  private clock?: CountdownClock;
  private unsubscribe?: () => void;

  constructor(private readonly options: LookAgainOptions) {}

  /** Starts as a first look is made; `subscribe` calls back when another tab says it changed. */
  start(clock: CountdownClock, subscribe?: (told: () => void) => () => void): void {
    this.stop();
    this.clock = clock;
    document.addEventListener("visibilitychange", this.shown);
    this.unsubscribe = subscribe?.(() => {
      this.owed = "now";
      this.settled();
    });
    this.rest();
  }

  stop(): void {
    this.owed = "nothing";
    this.wake();
    document.removeEventListener("visibilitychange", this.shown);
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    this.clock = undefined;
  }

  /** Makes the look that is owed, if it may be made now. */
  settled(): void {
    if (this.clock === undefined || this.owed === "nothing") return;
    if (document.hidden || this.options.busy()) return;
    if (this.owed === "in time" && this.resting !== undefined) return;
    this.owed = "nothing";
    this.rest();
    void this.options.look();
  }

  private shown = (): void => {
    if (document.hidden) return;
    if (this.owed === "nothing") this.owed = "in time";
    this.settled();
  };

  private rest(): void {
    this.wake();
    this.resting = this.clock?.setTimeout(() => {
      this.resting = undefined;
      this.settled();
    }, REST_MS);
  }

  private wake(): void {
    if (this.resting !== undefined) this.clock?.clearTimeout(this.resting);
    this.resting = undefined;
  }
}

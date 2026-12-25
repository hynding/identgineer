import { AsyncLocalStorage } from "node:async_hooks";

// Runs concurrent pieces of work one step at a time, in an order the test chooses, so that every
// order within a bound can be tried. A step is a call to `step()`: a query, or a password's check.

type Resume = () => void;

/** One order of steps: which task runs, for how many of its steps, before the next takes over. */
export type Order = readonly (readonly [task: number, steps: number])[];

// One for every run: each AsyncLocalStorage a process has used slows every promise it makes.
const tasksRunning = new AsyncLocalStorage<number>();

export class Interleaving {
  readonly #waiting = new Map<number, Resume>();

  /** Waits for the task's turn. Work outside `run` goes straight on. */
  step(): Promise<void> {
    const task = tasksRunning.getStore();
    if (task === undefined) return Promise.resolve();
    return new Promise((resume) => {
      this.#waiting.set(task, resume);
    });
  }

  /**
   * Runs the tasks in `order`, then what is left of each in turn. A task that waits for another (a
   * row lock) lets the next go on. Answers the steps each took, and fails when none can go on.
   */
  async run(tasks: readonly (() => Promise<unknown>)[], order: Order): Promise<number[]> {
    const taken = tasks.map(() => 0);
    const done = tasks.map(() => false);
    const running = tasks.map((task, index) =>
      tasksRunning.run(index, async () => {
        try {
          await this.step();
          await task();
        } finally {
          done[index] = true;
        }
      }),
    );
    // Observed below, once every task has gone as far as it can.
    const outcome = Promise.allSettled(running);
    // A tick queued from a promise's callback runs once no promise has a callback left to run.
    const quiet = async () => {
      await Promise.resolve();
      await new Promise<void>((resolve) => {
        process.nextTick(resolve);
      });
    };
    const advance = async (task: number): Promise<boolean> => {
      const resume = this.#waiting.get(task);
      if (resume === undefined) return false;
      this.#waiting.delete(task);
      taken[task] = (taken[task] ?? 0) + 1;
      resume();
      await quiet();
      return true;
    };
    await quiet();
    for (const [task, steps] of order) {
      for (let count = 0; count < steps; count += 1) if (!(await advance(task))) break;
    }
    while (done.includes(false)) {
      let moved = false;
      for (let task = 0; task < tasks.length; task += 1) {
        while (await advance(task)) moved = true;
      }
      if (!moved) throw new Error("deadlock: every task waits for another");
    }
    for (const result of await outcome) {
      if (result.status === "rejected") throw result.reason;
    }
    return taken;
  }
}

/**
 * Every order in which two tasks of `first` and `second` steps change over at most three times,
 * whichever starts.
 */
export const ordersOf = (first: number, second: number): Order[] => {
  const orders: Order[] = [];
  const lengths = [first, second] as const;
  for (const [start, other] of [
    [0, 1],
    [1, 0],
  ] as const) {
    // One after the other.
    orders.push([[start, lengths[start]]]);
    for (let a = 1; a < lengths[start]; a += 1) {
      // The other from there on.
      orders.push([
        [start, a],
        [other, lengths[other]],
      ]);
      for (let b = 1; b < lengths[other]; b += 1) {
        for (let c = 1; c <= lengths[start] - a; c += 1) {
          orders.push([
            [start, a],
            [other, b],
            [start, c],
            [other, lengths[other]],
          ]);
        }
      }
    }
  }
  return orders;
};

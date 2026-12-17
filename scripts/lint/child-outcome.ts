/** What a forked process emits that its outcome is read from. */
export interface OutcomeSource {
  on(event: "message", listener: (message: unknown) => void): unknown;
  on(event: "close", listener: (code: number | null) => void): unknown;
}

/**
 * The outcome a process sends, if it ends well. It is read at `close`, not `exit`: a message the
 * process sent can still be on its way when it exits, and `close` comes after its channels are drained.
 */
export function childOutcome<Outcome>(child: OutcomeSource): Promise<Outcome | undefined> {
  return new Promise((resolve) => {
    let outcome: Outcome | undefined;
    child.on("message", (message) => {
      outcome = message as Outcome;
    });
    child.on("close", (code) => {
      resolve(code === 0 ? outcome : undefined);
    });
  });
}

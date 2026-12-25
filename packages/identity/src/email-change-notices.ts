import type { ClientContext } from "./client-context.ts";

/** Asks to be told when another tab changes the change of address waiting, until `signal` aborts. */
export interface EmailChangeWatch {
  /** Called with nothing: ask `pendingEmailChange()` again for what it is now. */
  readonly onChange: () => void;
  readonly signal: AbortSignal;
}

interface Line {
  readonly channel: BroadcastChannel;
  readonly watches: Set<EmailChangeWatch>;
}

/** The channel each client that is asked to tell listens on, while it is. */
const lines = new WeakMap<ClientContext, Line>();

// A channel of its own, not the one of sign-ins and sign-outs, whose code every page with a client
// loads: this one is loaded with the change of address. Its name holds the CMS's address, so pages
// of one origin on different backends do not hear each other.
const open = (context: ClientContext): BroadcastChannel | undefined =>
  typeof globalThis.BroadcastChannel === "function"
    ? new BroadcastChannel(`identgineer-email-change ${context.base.href}`)
    : undefined;

/**
 * Tells the page's other tabs that the change of address waiting is another now. The notice is
 * empty: a tab that hears it asks the server for itself. A channel does not hear what is posted on
 * it, so a client that listens posts on the one it listens on, and does not tell itself.
 */
export const announceEmailChange = (context: ClientContext): void => {
  const line = lines.get(context);
  const channel = line?.channel ?? open(context);
  channel?.postMessage(null);
  if (line === undefined) channel?.close();
};

/** Calls `watch.onChange` each time another tab announces a change, until its signal aborts. */
export const watchEmailChange = (context: ClientContext, watch: EmailChangeWatch): void => {
  if (watch.signal.aborted) return;
  let line = lines.get(context);
  if (line === undefined) {
    const channel = open(context);
    if (channel === undefined) return;
    const opened: Line = { channel, watches: new Set() };
    channel.onmessage = () => {
      if (context.isActive()) for (const { onChange } of opened.watches) onChange();
    };
    lines.set(context, opened);
    line = opened;
  }
  const { channel, watches } = line;
  watches.add(watch);
  watch.signal.addEventListener("abort", () => {
    watches.delete(watch);
    if (watches.size > 0) return;
    channel.close();
    lines.delete(context);
  });
};

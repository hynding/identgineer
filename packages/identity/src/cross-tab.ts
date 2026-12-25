const NOTICES = ["signed-out", "signed-in", "email-change"] as const;

export type CrossTabNotice = (typeof NOTICES)[number];

export interface CrossTabHandlers {
  readonly onSignedOut: () => void;
  readonly onSignedIn: () => void;
}

export interface CrossTab {
  readonly announce: (notice: CrossTabNotice) => void;
  /** Calls the listener when another tab changed the waiting change of address. */
  readonly subscribeEmailChange: (listener: () => void) => () => void;
  readonly close: () => void;
}

const noticeOf = (data: unknown): CrossTabNotice | undefined => {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
  if (Object.keys(data).length !== 1) return undefined;
  const type = (data as { type?: unknown }).type;
  return NOTICES.find((notice) => notice === type);
};

/**
 * Tells the page's other tabs that the user signed out or in, or changed the waiting change of
 * address, and hears them do the same. A notice carries no token, no user and no address: each tab
 * drops its own tokens, checks the shared refresh cookie or asks the server for itself. Without
 * BroadcastChannel it does nothing.
 */
export const createCrossTab = (name: string, handlers: CrossTabHandlers): CrossTab => {
  const listeners = new Set<() => void>();
  const subscribeEmailChange = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  if (typeof globalThis.BroadcastChannel !== "function") {
    return { announce: () => undefined, subscribeEmailChange, close: () => undefined };
  }
  const channel = new BroadcastChannel(name);
  let closed = false;
  channel.onmessage = (event: MessageEvent) => {
    const notice = noticeOf(event.data);
    if (notice === "signed-out") handlers.onSignedOut();
    if (notice === "signed-in") handlers.onSignedIn();
    if (notice === "email-change") for (const listener of listeners) listener();
  };
  return {
    announce: (notice) => {
      if (!closed) channel.postMessage({ type: notice });
    },
    subscribeEmailChange,
    close: () => {
      closed = true;
      channel.close();
    },
  };
};

import { describe, expect, it } from "vitest";
import { createNotifier } from "./notifier.ts";

describe("createNotifier", () => {
  it("calls every subscriber on each notice, in the order they subscribed", () => {
    const notifier = createNotifier();
    const heard: string[] = [];
    notifier.subscribe(() => heard.push("first"));
    notifier.subscribe(() => heard.push("second"));
    notifier.notify();
    notifier.notify();
    expect(heard).toEqual(["first", "second", "first", "second"]);
  });

  it("stops calling a subscriber that unsubscribed, and only that one", () => {
    const notifier = createNotifier();
    const heard: string[] = [];
    const stop = notifier.subscribe(() => heard.push("gone"));
    notifier.subscribe(() => heard.push("kept"));
    stop();
    notifier.notify();
    expect(heard).toEqual(["kept"]);
  });

  it("goes on to the others when one subscriber throws", () => {
    const notifier = createNotifier();
    const heard: string[] = [];
    notifier.subscribe(() => {
      throw new Error("a listener's own fault");
    });
    notifier.subscribe(() => heard.push("after"));
    expect(() => {
      notifier.notify();
    }).not.toThrow();
    expect(heard).toEqual(["after"]);
  });
});

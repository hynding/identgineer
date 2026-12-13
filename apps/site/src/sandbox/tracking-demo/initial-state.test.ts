import { createCmsDashboardSource } from "@identgineer/tracking/dashboard";
import { describe, expect, it } from "vitest";
import { DEMO_PROPERTY } from "../mock-collector/limits.ts";
import { createDemoSession } from "./demo-session.ts";
import {
  INITIAL_EVENT_PAGE,
  INITIAL_EVENTS_PER_PAGE,
  INITIAL_SUMMARY,
  INITIAL_SUMMARY_RANGE,
  INITIAL_VIEW,
} from "./initial-state.ts";

const freshSession = () =>
  createDemoSession({ signals: () => ({}), hidden: () => () => undefined });

// The page draws these on the server, so that what the browser draws first is what the script then
// finds: a block that is the same before and after the script does not move what follows it.
describe("what the demo shows before anything has been done", () => {
  it("is what a new session shows of itself", () => {
    const session = freshSession();
    expect(session.view()).toEqual(INITIAL_VIEW);
    session.dispose();
  });

  it("is what a new session shows of itself after starting again", () => {
    const session = freshSession();
    session.consent().grant();
    session.restart();
    expect(session.view()).toEqual(INITIAL_VIEW);
    session.dispose();
  });

  it("is what the dashboard's source reads from an endpoint that holds nothing", async () => {
    const session = freshSession();
    const source = createCmsDashboardSource({
      baseUrl: session.dashboard.baseUrl,
      fetch: session.dashboard.fetch,
    });
    expect(await source.summary(DEMO_PROPERTY.documentId, INITIAL_SUMMARY_RANGE)).toEqual(
      INITIAL_SUMMARY,
    );
    expect(
      await source.listEvents(DEMO_PROPERTY.documentId, {
        page: 1,
        pageSize: INITIAL_EVENTS_PER_PAGE,
      }),
    ).toEqual(INITIAL_EVENT_PAGE);
    session.dispose();
  });

  it("holds no queue, no request and no drop, and nothing in storage", () => {
    expect(INITIAL_VIEW).toMatchObject({
      network: "online",
      storage: { local: [], session: [], counts: { writes: 0, removals: 0 } },
      waiting: [],
      inFlight: [],
      delivered: [],
      requests: [],
      drops: [],
    });
  });
});

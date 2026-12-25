import { describe, expect, it, vi } from "vitest";
import purgeTask, { type QueryEngineLike } from "../protected/src/cron/purge-expired-events.ts";
import { purgeExpiredEvents } from "../protected/src/ingest/purge.ts";
import { issueIngestKey, newIngestKey } from "../protected/src/hooks/issue-ingest-key.ts";
import { contentTypeNamed, loadIr } from "./model";

const ingestKeyPattern = new RegExp(
  contentTypeNamed(loadIr(), "Property").fields.find((field) => field.name === "ingestKey")
    ?.pattern ?? "(?!)",
);

describe("IssueIngestKey on Strapi", () => {
  it("issues pk_ and 40 random letters and digits, which Property.ingestKey accepts", () => {
    const key = newIngestKey();
    expect(key).toMatch(/^pk_[A-Za-z0-9]{40}$/);
    expect(ingestKeyPattern.test(key)).toBe(true);
  });

  it("ignores the key the client sent", () => {
    const chosen = "pk_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const { ingestKey } = issueIngestKey.run({ ingestKey: chosen });
    expect(ingestKey).not.toBe(chosen);
    expect(ingestKeyPattern.test(ingestKey)).toBe(true);
  });

  it("issues a different key each time, spread over the whole alphabet", () => {
    const keys = Array.from({ length: 200 }, () => newIngestKey());
    expect(new Set(keys).size).toBe(200);
    const characters = new Set(keys.join("").replace(/pk_/g, ""));
    expect(characters.size).toBe(62);
  });
});

describe("PurgeExpiredEvents on Strapi", () => {
  it("deletes each property's events older than its retentionDays, and the changes of address past their time", async () => {
    const now = Date.parse("2026-03-10T12:00:00.000Z");
    vi.useFakeTimers({ now });
    const deletes: Record<string, unknown>[] = [];
    const changes: Record<string, unknown>[] = [];
    const strapi: QueryEngineLike = {
      db: {
        query: (uid) => ({
          findMany: () => {
            expect(uid).toBe("api::property.property");
            return Promise.resolve([
              { id: 1, retentionDays: 1 },
              { id: 2, retentionDays: 180 },
            ]);
          },
          deleteMany: (params) => {
            if (uid === "api::email-change.email-change") changes.push(params);
            else {
              expect(uid).toBe("api::event.event");
              deletes.push(params);
            }
            return Promise.resolve({ count: 1 });
          },
        }),
      },
    };
    try {
      await purgeTask({ strapi });
    } finally {
      vi.useRealTimers();
    }
    expect(changes).toEqual([{ where: { expiresAt: { $lte: new Date(now).toISOString() } } }]);
    expect(deletes).toHaveLength(2);
    const cutoffs = deletes.map((params) => {
      const where = params.where as { property: { id: number }; occurredAt: { $lt: string } };
      return [where.property.id, now - Date.parse(where.occurredAt.$lt)];
    });
    const day = 86_400_000;
    expect(cutoffs[0]?.[0]).toBe(1);
    expect(cutoffs[0]?.[1]).toBe(day);
    expect(cutoffs[1]?.[0]).toBe(2);
    expect(cutoffs[1]?.[1]).toBe(180 * day);
  });

  it.each([
    { failing: ["api::email-change.email-change"], deleted: ["api::event.event"] },
    { failing: ["api::event.event"], deleted: ["api::email-change.email-change"] },
    { failing: ["api::email-change.email-change", "api::event.event"], deleted: [] },
  ])(
    "reports a part that fails, and lets it stop no other: $failing",
    async ({ failing, deleted }) => {
      const deletes: string[] = [];
      const strapi: QueryEngineLike = {
        db: {
          query: (uid) => ({
            findMany: () => Promise.resolve([{ id: 1, retentionDays: 1 }]),
            deleteMany: () => {
              if (failing.includes(uid)) return Promise.reject(new Error(`no ${uid}`));
              deletes.push(uid);
              return Promise.resolve({ count: 1 });
            },
          }),
        },
      };
      const error: unknown = await purgeTask({ strapi }).catch((thrown: unknown) => thrown);
      expect(error).toBeInstanceOf(Error);
      for (const uid of failing) expect((error as Error).message).toContain(`no ${uid}`);
      expect(deletes).toEqual(deleted);
    },
  );

  it("deletes nothing of a property whose retentionDays is below 1 or not a whole number", async () => {
    const deleted: number[] = [];
    await purgeExpiredEvents({
      properties: () =>
        Promise.resolve([
          { id: 1, retentionDays: 0 },
          { id: 2, retentionDays: -5 },
          { id: 3, retentionDays: 1.5 },
          { id: 4, retentionDays: Number.NaN },
          { id: 5, retentionDays: 30 },
        ]),
      deleteEventsBefore: (propertyId) => {
        deleted.push(propertyId);
        return Promise.resolve(0);
      },
      now: () => Date.parse("2026-03-10T12:00:00.000Z"),
    });
    expect(deleted).toEqual([5]);
  });
});

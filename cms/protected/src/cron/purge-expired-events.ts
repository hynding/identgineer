import { purgeExpiredEvents } from "../ingest/purge";

// Ring 2 scheduled task — hand-written, from the seed camis wrote. Strapi runs it on the cron
// schedule "17 3 * * *" (config/cron-tasks.ts): each property's events older than its
// retentionDays are deleted, and the changes of address past their time, which no link applies any
// more and which hold an address in clear: camis deletes them only as an account asks for one.
// Neither part stops the other, and Strapi logs the one that fails.

/** The part of Strapi's query engine the task uses; restated, as Strapi is not installed here. */
export interface QueryEngineLike {
  db: {
    query(uid: string): {
      findMany(params: Record<string, unknown>): Promise<Record<string, unknown>[]>;
      deleteMany(params: Record<string, unknown>): Promise<{ count: number }>;
    };
  };
}

const purgeEmailChanges = async (strapi: QueryEngineLike): Promise<void> => {
  await strapi.db
    .query("api::email-change.email-change")
    .deleteMany({ where: { expiresAt: { $lte: new Date().toISOString() } } });
};

const purgeEvents = (strapi: QueryEngineLike): Promise<unknown> =>
  purgeExpiredEvents({
    properties: async () =>
      (
        await strapi.db
          .query("api::property.property")
          .findMany({ select: ["id", "retentionDays"] })
      ).flatMap((row) =>
        typeof row.id === "number" && typeof row.retentionDays === "number"
          ? [{ id: row.id, retentionDays: row.retentionDays }]
          : [],
      ),
    deleteEventsBefore: async (propertyId, before) =>
      (
        await strapi.db.query("api::event.event").deleteMany({
          where: { property: { id: propertyId }, occurredAt: { $lt: before.toISOString() } },
        })
      ).count,
    now: () => Date.now(),
  });

export default async ({ strapi }: { strapi: QueryEngineLike }): Promise<void> => {
  const failures: unknown[] = [];
  for (const purge of [purgeEmailChanges, purgeEvents]) {
    await purge(strapi).catch((error: unknown) => failures.push(error));
  }
  if (failures.length > 1) throw new AggregateError(failures, failures.map(String).join("; "));
  if (failures.length === 1) throw failures[0];
};

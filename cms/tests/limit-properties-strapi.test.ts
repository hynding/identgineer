import { describe, expect, it, vi } from "vitest";
import limitPropertiesPerOwner, {
  MAX_PROPERTIES_PER_OWNER,
  type LimitContext,
  type LimitStrapiLike,
} from "../protected/src/middlewares/limit-properties-per-owner.ts";

// Strapi's half of LimitPropertiesPerOwner, around Property's create route: an account holds at
// most MAX_PROPERTIES_PER_OWNER properties. strapi-php's half is tested by
// protected/tests/Feature/Accounts/PropertyManagementTest.php.

interface Store {
  readonly owners: number[];
  readonly asked: unknown[];
  readonly errors: string[];
  failing: boolean;
}

const strapiOver = (store: Store): LimitStrapiLike => ({
  documents: (uid) => {
    expect(uid).toBe("api::property.property");
    return {
      count: async (params) => {
        store.asked.push(params);
        await Promise.resolve();
        if (store.failing) throw new TypeError("select count(*) from properties where owner = 1");
        const owner = (params as { filters: { owner: { id: { $eq: number } } } }).filters.owner.id
          .$eq;
        return store.owners.filter((id) => id === owner).length;
      },
    };
  },
  log: { error: (message) => store.errors.push(message) },
});

type User = { readonly id?: unknown } | null | undefined;

const contextOf = (user: User): LimitContext & { headers: Record<string, string> } => {
  const headers: Record<string, string> = {};
  return {
    state: user === undefined ? {} : { user },
    status: 404,
    body: undefined,
    headers,
    set: (field, value) => {
      headers[field] = value;
    },
  };
};

const newStore = (owners: number[] = []): Store => ({
  owners,
  asked: [],
  errors: [],
  failing: false,
});

/** The middleware, whose next stores a property for the caller as the create route would. */
const around = (store: Store) => {
  const middleware = limitPropertiesPerOwner({}, { strapi: strapiOver(store) });
  return async (user: { readonly id: number }) => {
    const context = contextOf(user);
    const next = vi.fn(async () => {
      await Promise.resolve();
      store.owners.push(user.id);
      context.status = 201;
    });
    await middleware(context, next);
    return { context, next };
  };
};

describe("LimitPropertiesPerOwner (Strapi)", () => {
  it("is twenty-five, the CMS's page size, so one page lists every property", () => {
    expect(MAX_PROPERTIES_PER_OWNER).toBe(25);
  });

  it("lets a create through while the caller holds fewer, counting the caller's alone", async () => {
    const store = newStore([...Array<number>(24).fill(1), ...Array<number>(30).fill(2)]);
    const { context, next } = await around(store)({ id: 1 });
    expect(next).toHaveBeenCalledOnce();
    expect(context.status).toBe(201);
    expect(store.asked).toEqual([{ filters: { owner: { id: { $eq: 1 } } } }]);
  });

  it("refuses a create at the limit with 409, and creates nothing", async () => {
    const store = newStore(Array<number>(25).fill(1));
    const { context, next } = await around(store)({ id: 1 });
    expect(next).not.toHaveBeenCalled();
    expect(context.status).toBe(409);
    expect(context.body).toEqual({
      data: null,
      error: {
        status: 409,
        name: "ConflictError",
        message: "An account holds at most 25 properties",
        details: {},
      },
    });
    expect(store.owners).toHaveLength(25);
  });

  it("takes one owner's creates one at a time, so two at once cannot both pass the count", async () => {
    const store = newStore(Array<number>(24).fill(1));
    const send = around(store);
    const answers = await Promise.all([send({ id: 1 }), send({ id: 1 }), send({ id: 2 })]);
    expect(answers.map(({ context }) => context.status)).toEqual([201, 409, 201]);
    expect(store.owners.filter((id) => id === 1)).toHaveLength(25);
  });

  it("answers 503 when the count fails, logging the error's class and not its message", async () => {
    const store = newStore();
    store.failing = true;
    const { context, next } = await around(store)({ id: 1 });
    expect(next).not.toHaveBeenCalled();
    expect(context.status).toBe(503);
    expect((context.body as { error: { name: string } }).error.name).toBe(
      "ServiceUnavailableError",
    );
    expect(store.errors).toEqual([
      "LimitPropertiesPerOwner: the database failed (TypeError); answered 503",
    ]);
  });

  it("leaves a caller without a user (an API token) to the route's own checks", async () => {
    const store = newStore();
    const middleware = limitPropertiesPerOwner({}, { strapi: strapiOver(store) });
    const users: readonly User[] = [undefined, null, {}, { id: "1" }, { id: 1.5 }];
    for (const user of users) {
      const next = vi.fn(() => Promise.resolve());
      await middleware(contextOf(user), next);
      expect(next).toHaveBeenCalledOnce();
    }
    expect(store.asked).toEqual([]);
  });
});

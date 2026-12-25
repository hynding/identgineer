import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refuseTokensFromBeforeCredentialChanges } from "../protected/src/credential-change/credential-change";
import { Interleaving, ordersOf, type Order } from "./interleaving";
import { strapiAccounts, type Mode, type StrapiAccounts } from "./strapi-accounts";

// A sign-in, or a refresh, beside a change of the account's credentials, in every order in which
// the two change over at most three times (interleaving.ts): whichever comes first, no token from
// before the change works once the change is done. strapi-php's half is
// protected/tests/Feature/Accounts/CredentialChangeTest.php.

const ADDRESS = "user1@example.com";

// Every query takes a second, so that no token is told from another by the second it was issued in.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
});
const aSecond = (): void => {
  vi.setSystemTime(Date.now() + 1000);
};

const setUp = (mode: Mode) => {
  const interleaving = new Interleaving();
  const fake = strapiAccounts(mode, interleaving, aSecond);
  refuseTokensFromBeforeCredentialChanges(fake.strapi);
  fake.account(1);
  return { fake, interleaving };
};

type Tokens = Awaited<ReturnType<StrapiAccounts["signIn"]>>;

/** Runs the two pieces of work of `scenario` in every order, and checks each outcome. */
const inEveryOrder = async (
  mode: Mode,
  scenario: (fake: StrapiAccounts) => Promise<{
    readonly work: readonly [() => Promise<unknown>, () => Promise<unknown>];
    readonly check: () => Promise<void>;
  }>,
): Promise<number> => {
  const tryOrder = async (order: Order): Promise<number[]> => {
    const { fake, interleaving } = setUp(mode);
    const { work, check } = await scenario(fake);
    try {
      const steps = await interleaving.run(work, order);
      await check();
      return steps;
    } catch (error) {
      throw new Error(`in the order ${JSON.stringify(order)}: ${String(error)}`, { cause: error });
    }
  };
  const [first = 0, second = 0] = await tryOrder([]);
  // A task takes more steps than alone where it waits for the other's lock.
  const orders = ordersOf(first + 1, second + 1);
  for (const order of orders) await tryOrder(order);
  return orders.length;
};

/** The ways a change of credentials is written, each done with every write committed. */
const CHANGES: readonly (readonly [string, (fake: StrapiAccounts) => Promise<unknown>])[] = [
  ["a password written by the query engine", (fake) => fake.writePassword(1, "new")],
  [
    "a password written by users-permissions, as a reset writes it",
    (fake) => fake.asRequest(() => fake.edit(1, { resetPasswordToken: null, password: "new" })),
  ],
  [
    "a password written in a transaction, as the document service writes it",
    (fake) => fake.transaction(() => fake.writePassword(1, "new")),
  ],
  [
    "an address written by the query engine",
    (fake) => fake.updateUser(1, { email: "moved@example.com" }),
  ],
  [
    "an address written in a transaction, as its confirmation writes it",
    (fake) => fake.transaction(() => fake.updateUser(1, { email: "moved@example.com" })),
  ],
];

const MODES: readonly Mode[] = ["legacy-support", "refresh"];

describe.each(MODES)("a sign-in beside a change of credentials, on Strapi in %s", (mode) => {
  it.each(CHANGES)("holds no token that outlives %s", async (_name, change) => {
    const tried = await inEveryOrder(mode, (fake) => {
      let tokens: Tokens;
      return Promise.resolve({
        work: [
          async () => {
            tokens = await fake.signIn(ADDRESS, "old");
          },
          () => change(fake),
        ],
        check: async () => {
          if (tokens !== undefined) expect(await fake.works(tokens)).toBe(false);
        },
      });
    });
    expect(tried).toBeGreaterThan(100);
  });

  it("holds no token that outlives a change of address, when a provider vouched for the old one", async () => {
    await inEveryOrder(mode, (fake) => {
      let tokens: Tokens;
      return Promise.resolve({
        work: [
          async () => {
            tokens = await fake.connect(ADDRESS);
          },
          () => fake.updateUser(1, { email: "moved@example.com" }),
        ],
        check: async () => {
          if (tokens !== undefined) expect(await fake.works(tokens)).toBe(false);
        },
      });
    });
  });

  it("leaves the change's own token, and a sign-in with the new password, working", async () => {
    await inEveryOrder(mode, (fake) => {
      let own: Tokens;
      let other: Tokens;
      return Promise.resolve({
        work: [
          async () => {
            other = await fake.signIn(ADDRESS, "old");
          },
          async () => {
            own = await fake.changePassword(1, "old", "new");
          },
        ],
        check: async () => {
          if (other !== undefined) expect(await fake.works(other)).toBe(false);
          expect(own === undefined ? undefined : await fake.works(own)).toBe(true);
          const after = await fake.signIn(ADDRESS, "new");
          expect(after === undefined ? undefined : await fake.works(after)).toBe(true);
        },
      });
    });
  });

  it("lets one of two password changes made with the old password through", async () => {
    await inEveryOrder(mode, (fake) => {
      const answers: Tokens[] = [];
      return Promise.resolve({
        work: [
          async () => {
            answers.push(await fake.changePassword(1, "old", "one"));
          },
          async () => {
            answers.push(await fake.changePassword(1, "old", "two"));
          },
        ],
        check: async () => {
          const [made, ...more] = answers.filter((answer) => answer !== undefined);
          expect(more).toEqual([]);
          expect(made === undefined ? undefined : await fake.works(made)).toBe(true);
        },
      });
    });
  });
});

describe("a refresh beside a change of credentials, on Strapi in refresh mode", () => {
  it.each(CHANGES)("holds no token that outlives %s", async (_name, change) => {
    await inEveryOrder("refresh", async (fake) => {
      const before = await fake.signIn(ADDRESS, "old");
      let tokens: Tokens;
      return {
        work: [
          async () => {
            tokens = await fake.refresh(before?.refreshToken ?? "");
          },
          () => change(fake),
        ],
        check: async () => {
          expect(before === undefined ? undefined : await fake.works(before)).toBe(false);
          if (tokens !== undefined) expect(await fake.works(tokens)).toBe(false);
          expect(fake.sessions()).toEqual([]);
        },
      };
    });
  });
});

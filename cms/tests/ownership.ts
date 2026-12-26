import { randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

// What roles.json promises every account of every other one, asked of a running back end over HTTP:
// strapi-php (live/ownership.live.test.ts) and Strapi (strapi/ownership.strapi.test.ts). A signed-in
// account learns nothing of who another is by filtering or sorting, inside a populate or outside
// one, and takes or plants no brand kit, property or profile.

const SITE = "https://shop.example";

interface Account {
  readonly id: number;
  readonly username: string;
  readonly email: string;
  readonly token: string;
}

interface Answer {
  readonly status: number;
  readonly text: string;
}

interface Entry {
  readonly documentId: string;
  readonly ingestKey?: string;
}

/** The types an account owns entries of, with what it creates one from. */
const OWNED = {
  "brand-kits": {
    brandId: "harbour",
    name: "Harbour",
    primaryColor: "#4f46e5",
    typography: "system",
    corners: "soft",
    tone: "calm",
    isPublic: true,
  },
  properties: { name: "Shop", domain: "shop.example", allowedOrigins: [{ origin: SITE }] },
  profiles: { displayName: "Someone" },
} as const;
type OwnedType = keyof typeof OWNED;
const OWNED_TYPES = Object.keys(OWNED) as OwnedType[];

export const describeOwnership = (target: string, live: boolean, base: () => string): void => {
  describe.skipIf(!live)(`what one account learns and takes of another's on ${target}`, () => {
    const ask = async (
      method: string,
      path: string,
      {
        token,
        body,
        headers = {},
      }: { token?: string; body?: unknown; headers?: Readonly<Record<string, string>> } = {},
    ): Promise<Answer> => {
      const response = await fetch(`${base()}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      return { status: response.status, text: await response.text() };
    };
    const dataOf = (answer: Answer): unknown => {
      expect(answer.status, answer.text).toBeLessThan(300);
      return (JSON.parse(answer.text) as { data: unknown }).data;
    };
    const register = async (label: string): Promise<Account> => {
      const username = `${label}-${randomBytes(5).toString("hex")}`;
      const email = `${username}@example.test`;
      const answer = await ask("POST", "/api/auth/local/register", {
        body: { username, email, password: "correct horse battery staple" },
      });
      expect(answer.status, answer.text).toBe(200);
      const { jwt, user } = JSON.parse(answer.text) as { jwt: string; user: { id: number } };
      return { id: user.id, username, email, token: jwt };
    };
    const create = async ({ token }: Account, type: OwnedType): Promise<Entry> =>
      dataOf(await ask("POST", `/api/${type}`, { token, body: { data: OWNED[type] } })) as Entry;
    /** What an account's list holds; when an entry was last written is not asked. */
    const listOf = async ({ token }: Account, type: OwnedType): Promise<string[]> =>
      (dataOf(await ask("GET", `/api/${type}`, { token })) as Entry[]).map((e) => e.documentId);

    let alice: Account;
    let mallory: Account;
    let kit: Entry;

    beforeAll(async () => {
      [alice, mallory] = [await register("alice"), await register("mallory")];
      kit = await create(alice, "brand-kits");
      await create(mallory, "brand-kits");
      await create(mallory, "profiles");
      const { ingestKey = "" } = await create(mallory, "properties");
      const event = {
        id: randomBytes(16).toString("base64url"),
        name: "page_view",
        at: Date.now() - 1_000,
      };
      const sent = await ask("POST", "/api/ingest/events", {
        headers: { Origin: SITE, "User-Agent": "Mozilla/5.0", "X-Idg-Write-Key": ingestKey },
        body: { v: 1, sentAt: Date.now(), transport: "fetch", events: [event] },
      });
      expect(sent.status, sent.text).toBeLessThan(300);
    });

    // Each account shares its role with every other, so the way from an entry of one's own through
    // its owner's role leads to them all.
    const EVERY_ACCOUNT = "[owner][role][users]";

    describe.each([
      ["address", (account: Account) => account.email],
      ["username", (account: Account) => account.username],
    ])("an account's %s", (name, valueOf) => {
      const field = name === "address" ? "email" : "username";

      it.each([
        `/api/events?populate[property][filters]${EVERY_ACCOUNT}[${field}]`,
        `/api/events?populate[property][populate][owner][filters][role][users][${field}]`,
        `/api/events?filters[property]${EVERY_ACCOUNT}[${field}]`,
        `/api/properties?populate[owner][filters][role][users][${field}]`,
        `/api/properties?filters${EVERY_ACCOUNT}[${field}]`,
        `/api/brand-kits?populate[owner][filters][role][users][${field}]`,
        `/api/profiles?populate[owner][filters][role][users][${field}]`,
        `/api/users/me?populate[role][filters][users][${field}]`,
      ])("is not told by a guess at %s", async (path) => {
        const { token } = mallory;
        // The way is there to go: Mallory reads the event, and whose property it is of.
        expect((await ask("GET", "/api/events?populate=property", { token })).text).toContain(
          '"property":{',
        );
        for (const [operator, right, wrong] of [
          ["$eq", valueOf(alice), "nobody@example.test"],
          ["$startsWith", valueOf(alice).slice(0, 8), "nobody"],
        ] as const) {
          const guess = (value: string) =>
            ask("GET", `${path}[${operator}]=${encodeURIComponent(value)}`, { token });
          const [hit, miss] = [await guess(right), await guess(wrong)];
          expect(hit, operator).toEqual(miss);
          expect(hit.text).not.toContain(valueOf(alice));
        }
      });
    });

    it.each(["a guest", "another account"])(
      "shows %s no account, listed or by its id",
      async (who) => {
        const token = who === "a guest" ? {} : { token: mallory.token };
        for (const path of ["/api/users", `/api/users/${String(alice.id)}`]) {
          const answer = await ask("GET", path, token);
          expect(answer.status, path).toBe(403);
          expect(answer.text).not.toContain(alice.username);
        }
      },
    );

    it.each(["a guest", "another account"])(
      "tells %s nothing of who owns a public kit, their role included",
      async (who) => {
        const token = who === "a guest" ? {} : { token: mallory.token };
        for (const path of ["/api/brand-kits", `/api/brand-kits/${kit.documentId}`]) {
          for (const [field, right, wrong] of [
            ["[role][type]", "authenticated", "public"],
            ["[email]", alice.email, "nobody@example.test"],
            ["[username]", alice.username, "nobody"],
          ]) {
            for (const way of ["populate[owner][filters]", "filters[owner]"]) {
              const guess = (value = "") =>
                ask(
                  "GET",
                  `${path}?${way}${String(field)}[$eq]=${encodeURIComponent(value)}`,
                  token,
                );
              const [hit, miss] = [await guess(right), await guess(wrong)];
              expect(hit, `${path} ${way}${String(field)}`).toEqual(miss);
              expect(hit.text).not.toContain(alice.username);
            }
          }
        }
      },
    );

    describe.each(OWNED_TYPES)("the %s", (type) => {
      it("stay their owner's, whoever another account says owns them", async () => {
        const [owner, taker] = [await register("owner"), await register("taker")];
        const [theirs, own] = [await create(owner, type), await create(taker, type)];
        const before = [[theirs.documentId], [own.documentId]];
        expect([await listOf(owner, type), await listOf(taker, type)]).toEqual(before);
        const { token } = taker;
        const naming = (id: number) => [id, { connect: [id] }, { set: [id] }, [id]];

        for (const named of naming(taker.id)) {
          const answer = await ask("PUT", `/api/${type}/${theirs.documentId}`, {
            token,
            body: { data: { owner: named } },
          });
          expect(answer.status, JSON.stringify(named)).toBeGreaterThanOrEqual(400);
        }
        await ask("DELETE", `/api/${type}/${theirs.documentId}`, { token });
        // Nor is one's own given away, or one made in another's name.
        for (const named of naming(owner.id)) {
          await ask("PUT", `/api/${type}/${own.documentId}`, {
            token,
            body: { data: { owner: named } },
          });
        }
        expect(await Promise.all([listOf(owner, type), listOf(taker, type)])).toEqual(before);

        const maker = await register("maker");
        await ask("POST", `/api/${type}`, {
          token: maker.token,
          body: { data: { ...OWNED[type], owner: owner.id } },
        });
        expect(await listOf(owner, type)).toEqual(before[0]);
      });
    });
  });
};

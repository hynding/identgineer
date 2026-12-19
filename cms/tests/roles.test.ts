import { describe, expect, it } from "vitest";
import { allows } from "./authorize";
import {
  loadIr,
  loadRoles,
  OWNER_CONDITION,
  PROPERTY_OWNER_CONDITION,
  PUBLIC_KIT_CONDITION,
  roleNamed,
  type Action,
} from "./model";

const ir = loadIr();
const roles = loadRoles();
const publicRole = roleNamed(roles, "public");
const authenticated = roleNamed(roles, "authenticated");
const superAdmin = roleNamed(roles, "super-admin");

const ACTIONS: Action[] = ["create", "read", "update", "delete", "publish"];
const WRITES: Action[] = ["create", "update", "delete", "publish"];
/** Site content anyone may read. */
const SITE_CONTENT = ["Page", "NavigationItem"];
/** Types holding one user's data, each row belonging to its `owner`. */
const OWNED_DIRECTLY = ["Profile", "BrandKit", "Property", "EmailChange"];
/** Types holding one user's data through their property: each row belongs to its property's owner. */
const OWNED_THROUGH_PROPERTY = ["Event", "ConsentRecord"];
const OWNED = [...OWNED_DIRECTLY, ...OWNED_THROUGH_PROPERTY];
/** Types written only by the public ingestion endpoints, never through a grant. */
const INGESTED = ["Event", "ConsentRecord"];
const PRIVATE = ["User", "File", ...OWNED];

const ME = 7;
const SOMEONE_ELSE = 8;
const mine = { "user.id": ME, "record.ownerId": ME, "record.property.ownerId": ME };
const theirs = {
  "user.id": ME,
  "record.ownerId": SOMEONE_ELSE,
  "record.property.ownerId": SOMEONE_ELSE,
};
// Brand kits are read under two grants, so every check of one says whether it is public.
const myPrivateKit = { ...mine, "record.isPublic": false };
const myPublicKit = { ...mine, "record.isPublic": true };
const theirPrivateKit = { ...theirs, "record.isPublic": false };
const theirPublicKit = { ...theirs, "record.isPublic": true };
const publicKitForGuest = { "record.ownerId": SOMEONE_ELSE, "record.isPublic": true };
const privateKitForGuest = { "record.ownerId": SOMEONE_ELSE, "record.isPublic": false };

describe("roles.json", () => {
  it("declares exactly the public, authenticated and super-admin roles", () => {
    expect(roles.roles.map((r) => r.name).sort()).toEqual([
      "authenticated",
      "public",
      "super-admin",
    ]);
  });

  it("registers new users as authenticated", () => {
    expect(roles.defaultRole).toBe("authenticated");
  });

  it("names only content types the IR declares", () => {
    const declared = new Set(ir.contentTypes.map((ct) => ct.name));
    const named = roles.roles.flatMap((r) => r.grants.map((g) => g.contentType));
    expect(named.filter((name) => !declared.has(name))).toEqual([]);
  });

  it("grants every content type the IR declares to some role", () => {
    const granted = new Set(roles.roles.flatMap((r) => r.grants.map((g) => g.contentType)));
    expect(ir.contentTypes.map((ct) => ct.name).filter((name) => !granted.has(name))).toEqual([]);
  });

  it("uses no field rules, which the strapi-php target does not enforce", () => {
    expect(roles.roles.flatMap((r) => r.grants).filter((g) => g.fieldRules !== undefined)).toEqual(
      [],
    );
  });
});

describe("the public role", () => {
  it("is not an admin role", () => {
    expect(publicRole.admin).toBeUndefined();
  });

  it.each(PRIVATE)("cannot read or list a private %s", (contentType) => {
    expect(allows(publicRole, contentType, "read")).toBe(false);
    expect(allows(publicRole, contentType, "read", { "record.ownerId": null })).toBe(false);
    expect(allows(publicRole, contentType, "read", privateKitForGuest)).toBe(false);
  });

  it.each(ir.contentTypes.map((ct) => ct.name))("cannot write %s", (contentType) => {
    for (const action of WRITES) expect(allows(publicRole, contentType, action)).toBe(false);
  });

  it("is granted nothing beyond reading site content and public brand kits", () => {
    expect(
      publicRole.grants.filter(
        (g) =>
          (!SITE_CONTENT.includes(g.contentType) && g.contentType !== "BrandKit") ||
          g.actions.some((a) => a !== "read"),
      ),
    ).toEqual([]);
  });

  it.each(SITE_CONTENT)("reads %s", (contentType) => {
    expect(allows(publicRole, contentType, "read")).toBe(true);
  });

  it("holds one conditioned grant: reading brand kits marked public", () => {
    expect(publicRole.grants.filter((g) => g.condition !== undefined)).toEqual([
      { contentType: "BrandKit", actions: ["read"], condition: PUBLIC_KIT_CONDITION },
    ]);
  });

  it("reads a public brand kit, but never a private one", () => {
    expect(allows(publicRole, "BrandKit", "read", publicKitForGuest)).toBe(true);
    expect(allows(publicRole, "BrandKit", "read", privateKitForGuest)).toBe(false);
    expect(allows(publicRole, "BrandKit", "read", { "record.ownerId": SOMEONE_ELSE })).toBe(false);
  });

  it("cannot create, change or delete a public brand kit", () => {
    for (const action of WRITES) {
      expect(allows(publicRole, "BrandKit", action, publicKitForGuest)).toBe(false);
    }
  });

  it("lists no endpoints or services", () => {
    expect(publicRole.endpoints ?? []).toEqual([]);
    expect(publicRole.services ?? []).toEqual([]);
  });
});

describe("the authenticated role", () => {
  it("is not an admin role", () => {
    expect(authenticated.admin).toBeUndefined();
  });

  it("cannot read, list or change user accounts", () => {
    for (const action of ACTIONS) expect(allows(authenticated, "User", action, mine)).toBe(false);
  });

  it.each(OWNED_DIRECTLY)("holds every %s grant under the ownership condition", (contentType) => {
    const grants = authenticated.grants.filter((g) => g.contentType === contentType);
    expect(grants.length).toBeGreaterThan(0);
    for (const grant of grants) expect(grant.condition).toEqual(OWNER_CONDITION);
  });

  it.each(OWNED_THROUGH_PROPERTY)(
    "holds every %s grant under its property's ownership, through the relation",
    (contentType) => {
      const grants = authenticated.grants.filter((g) => g.contentType === contentType);
      expect(grants.length).toBeGreaterThan(0);
      for (const grant of grants) expect(grant.condition).toEqual(PROPERTY_OWNER_CONDITION);
    },
  );

  it.each(OWNED_THROUGH_PROPERTY)(
    "reads a %s by its property's owner alone, not by an owner of its own",
    (contentType) => {
      const misfiled = {
        "user.id": ME,
        "record.ownerId": ME,
        "record.property.ownerId": SOMEONE_ELSE,
      };
      expect(allows(authenticated, contentType, "read", misfiled)).toBe(false);
      expect(
        allows(authenticated, contentType, "read", {
          "user.id": ME,
          "record.property.ownerId": null,
        }),
      ).toBe(false);
    },
  );

  it.each(OWNED)("fills the owner of a %s it creates from the session", (contentType) => {
    for (const grant of authenticated.grants.filter(
      (g) => g.contentType === contentType && g.actions.includes("create"),
    )) {
      expect(grant.assign).toEqual({ owner: "user.id" });
    }
  });

  it.each(OWNED)("cannot touch someone else's %s", (contentType) => {
    for (const action of ACTIONS) {
      expect(allows(authenticated, contentType, action, theirs)).toBe(false);
      expect(allows(authenticated, contentType, action, theirPrivateKit)).toBe(false);
    }
  });

  // A kit's owner cannot be filtered on (the user type is not readable), so a list under a second
  // grant would mix the caller's kits with every public kit, with no way to tell them apart. A
  // signed-in page reads public kits without its credentials, as the public role.
  it("cannot touch someone else's public brand kit, so its list holds its own kits only", () => {
    for (const action of ACTIONS) {
      expect(allows(authenticated, "BrandKit", action, theirPublicKit)).toBe(false);
    }
  });

  it("manages its own brand kit whether it is public or not", () => {
    for (const kit of [myPrivateKit, myPublicKit]) {
      for (const action of ["create", "read", "update", "delete"] as const) {
        expect(allows(authenticated, "BrandKit", action, kit)).toBe(true);
      }
    }
  });

  it.each(OWNED)("cannot touch a private %s whose owner is unknown", (contentType) => {
    for (const action of ACTIONS) {
      expect(allows(authenticated, contentType, action, { "user.id": ME })).toBe(false);
      expect(allows(authenticated, contentType, action, { "record.ownerId": ME })).toBe(false);
      expect(
        allows(authenticated, contentType, action, { "user.id": ME, "record.isPublic": false }),
      ).toBe(false);
    }
  });

  it.each(OWNED)("reads its own %s", (contentType) => {
    expect(allows(authenticated, contentType, "read", mine)).toBe(true);
  });

  it.each(["BrandKit", "Property"])("creates, updates and deletes its own %s", (contentType) => {
    for (const action of ["create", "update", "delete"] as const) {
      expect(allows(authenticated, contentType, action, mine)).toBe(true);
    }
  });

  it("creates and updates its own profile, but cannot delete it", () => {
    expect(allows(authenticated, "Profile", "create", mine)).toBe(true);
    expect(allows(authenticated, "Profile", "update", mine)).toBe(true);
    expect(allows(authenticated, "Profile", "delete", mine)).toBe(false);
  });

  it.each(INGESTED)("cannot write %s, even its own", (contentType) => {
    for (const action of WRITES)
      expect(allows(authenticated, contentType, action, mine)).toBe(false);
  });

  it("may upload files but not list, change or delete them", () => {
    expect(allows(authenticated, "File", "create")).toBe(true);
    for (const action of ["read", "update", "delete"] as const) {
      expect(allows(authenticated, "File", action)).toBe(false);
    }
  });

  it.each(SITE_CONTENT)("reads %s but cannot change it", (contentType) => {
    expect(allows(authenticated, contentType, "read")).toBe(true);
    for (const action of WRITES) expect(allows(authenticated, contentType, action)).toBe(false);
  });

  // An address change is the server's to write: its owner reads it and may cancel it, no more.
  it("reads and cancels its own pending address change, but cannot create or change one", () => {
    expect(allows(authenticated, "EmailChange", "read", mine)).toBe(true);
    expect(allows(authenticated, "EmailChange", "delete", mine)).toBe(true);
    expect(allows(authenticated, "EmailChange", "create", mine)).toBe(false);
    expect(allows(authenticated, "EmailChange", "update", mine)).toBe(false);
  });

  // camis deletes with an account the rows a grant assigns to it (StrapiOwnedRows), so the pending
  // change's grant names its owner although no grant creates one.
  it("names the owner of a pending address change, so deleting the account deletes the change", () => {
    const grants = authenticated.grants.filter((g) => g.contentType === "EmailChange");
    expect(grants.map((g) => g.assign)).toEqual([{ owner: "user.id" }]);
  });

  // The handlers are the ownership check: each answers only for the caller's own property, or
  // the caller's own address change.
  it("calls the property summary, the key's rotation and an address change's request and resend, and lists no services", () => {
    expect(authenticated.endpoints ?? []).toEqual([
      "PropertySummary",
      "RotateIngestKey",
      "RequestEmailChange",
      "ResendEmailChange",
    ]);
    expect(authenticated.services ?? []).toEqual([]);
  });

  it("names only endpoints the IR declares, none of them public", () => {
    const declared = new Map((ir.endpoints ?? []).map((e) => [e.name, e]));
    for (const name of authenticated.endpoints ?? []) {
      expect(declared.get(name)?.public, name).not.toBe(true);
    }
  });
});

describe("brand kit ownership", () => {
  const brandKitGrants = roles.roles
    .filter((r) => r.admin !== true)
    .flatMap((r) => r.grants.filter((g) => g.contentType === "BrandKit"));

  it("fills the owner from the session on every grant that creates, so a client cannot set it", () => {
    const creating = brandKitGrants.filter((g) => g.actions.includes("create"));
    expect(creating.length).toBeGreaterThan(0);
    for (const grant of creating) expect(grant.assign).toEqual({ owner: "user.id" });
  });

  it("lets no grant but the owner's change or delete a kit, so the owner cannot be changed", () => {
    for (const grant of brandKitGrants.filter((g) => g.actions.some((a) => a !== "read"))) {
      expect(grant.condition).toEqual(OWNER_CONDITION);
    }
  });

  it("opens public kits to reading only, and only under the public condition", () => {
    const others = brandKitGrants.filter(
      (g) => JSON.stringify(g.condition) !== JSON.stringify(OWNER_CONDITION),
    );
    expect(others.length).toBeGreaterThan(0);
    for (const grant of others) {
      expect(grant).toEqual({
        contentType: "BrandKit",
        actions: ["read"],
        condition: PUBLIC_KIT_CONDITION,
      });
    }
  });

  // A populate of a kit's owner answers only what the caller may read of users and files.
  it.each(["User", "File"])(
    "lets no role but the admin read %s, so a populated owner shows nothing",
    (contentType) => {
      for (const role of [publicRole, authenticated]) {
        expect(allows(role, contentType, "read", myPublicKit)).toBe(false);
        expect(allows(role, contentType, "read", publicKitForGuest)).toBe(false);
        expect(allows(role, contentType, "read")).toBe(false);
      }
    },
  );
});

describe("the super-admin role", () => {
  it("signs in to the admin", () => {
    expect(superAdmin.admin).toBe(true);
  });

  it("is the only admin role", () => {
    expect(roles.roles.filter((r) => r.admin === true).map((r) => r.name)).toEqual(["super-admin"]);
  });

  it.each(ir.contentTypes.map((ct) => ct.name))("may do everything to %s", (contentType) => {
    const draftPublish = ir.contentTypes.find((ct) => ct.name === contentType)?.options
      ?.draftPublish;
    const expected = ACTIONS.filter((a) => a !== "publish" || draftPublish === true);
    for (const action of expected) {
      expect(allows(superAdmin, contentType, action, theirs)).toBe(true);
    }
  });
});

import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP, databaseOf, live, PASSWORD, startBackend, type Backend, type Row } from "./backend";

// The first start of the generated Strapi project on the database of the version of this project that
// had a change of address of its own: the same content type and table, with a stamp under another
// name (cms/protected/README.md, "Upgrading"). strapi-php's is held by
// protected/tests/Feature/Accounts/EmailChangeUpgradeTest.php.

const NAME = "upgrade";
const EMAIL = "early@example.com";
const WANTED = "early.new@example.com";
const CHANGE = "api::email-change.email-change";
const PERMISSION = "admin::permission";
const EXPLORER = "plugin::content-manager.explorer";
/** The rights Strapi gave its own Editor and Author on every type of that version. */
const SEEDED = {
  "strapi-editor": ["create", "read", "update", "delete", "publish"],
  "strapi-author": ["create", "read", "update", "delete"],
};

/** Gives the table, and what Strapi keeps of its shape, the column that version had. */
const makeOld = (): void => {
  const database = new DatabaseSync(join(APP, databaseOf(NAME)));
  try {
    database.exec("ALTER TABLE email_changes RENAME COLUMN account_stamp TO password_stamp");
    const { changes } = database
      .prepare(
        "UPDATE strapi_database_schema SET hash = 'old', schema = replace(schema, 'account_stamp', 'password_stamp')",
      )
      .run();
    expect(changes).toBe(1);
  } finally {
    database.close();
  }
};
const columns = (): string[] => {
  const database = new DatabaseSync(join(APP, databaseOf(NAME)), { readOnly: true });
  try {
    return database
      .prepare("SELECT name FROM pragma_table_info('email_changes')")
      .all()
      .map(({ name }) => String(name));
  } finally {
    database.close();
  }
};

describe.skipIf(!live)("the generated Strapi project on the earlier version's database", () => {
  let backend: Backend;
  let code = "";

  const codeOf = (): string => {
    const text = backend.mails.filter(({ to }) => to === WANTED).at(-1)?.text ?? "";
    return /\?code=([\w-]{43})/.exec(text)?.[1] ?? "";
  };
  const ask = (token: string) =>
    backend.call("POST", "/api/account/email-change", {
      body: { email: WANTED, password: PASSWORD },
      token,
    });
  /** Gives a role of the admin its right to an action on the changes of address. */
  const grant = async (code: string, action: string): Promise<void> => {
    const role = await backend.strapi.db.query("admin::role").findOne({ where: { code } });
    expect(role, code).not.toBeNull();
    await backend.strapi.db.query(PERMISSION).create({
      data: {
        action: `${EXPLORER}.${action}`,
        subject: CHANGE,
        properties: { fields: ["newEmail", "tokenHash", "accountStamp"] },
        conditions: [],
        role: role?.id,
      },
    });
  };
  const rightsOf = async (code: string): Promise<string[]> => {
    const found = await backend.strapi.db
      .query(PERMISSION)
      .findMany({ where: { subject: CHANGE, role: { code } } });
    return found.map(({ action }) => String(action).slice(EXPLORER.length + 1)).sort();
  };
  const restart = async (): Promise<void> => {
    await backend.stop();
    backend = await startBackend("legacy-support", { name: NAME, kept: true });
  };
  const signIn = async (): Promise<string> => {
    const body = { identifier: EMAIL, password: PASSWORD };
    const answer = await backend.call("POST", "/api/auth/local", { body });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return String(answer.body.jwt);
  };

  beforeAll(async () => {
    backend = await startBackend("legacy-support", { name: NAME });
    const body = { username: "early", email: EMAIL, password: PASSWORD };
    const answer = await backend.call("POST", "/api/auth/local/register", { body });
    expect((await ask(String(answer.body.jwt))).status).toBe(200);
    code = codeOf();
    expect(code).not.toBe("");
    // What a new database has: a right of neither role's, and one more only when an owner gives it.
    for (const role of Object.keys(SEEDED)) expect(await rightsOf(role)).toEqual([]);
    for (const [role, actions] of Object.entries(SEEDED)) {
      for (const action of actions) await grant(role, action);
    }
    await backend.strapi.db
      .query("admin::role")
      .create({ data: { name: "Support", code: "support", description: "Made by the owner" } });
    await grant("support", "read");
    await backend.strapi.db
      .query("strapi::core-store")
      .deleteMany({ where: { key: { $startsWith: "plugin_upgrades_" } } });
    await backend.stop();
    makeOld();
    expect(columns()).toContain("password_stamp");
    backend = await startBackend("legacy-support", { name: NAME, kept: true });
  });
  afterAll(() => backend.stop());

  it("starts, and gives the table its own column in place of the earlier one", () => {
    expect(columns()).toContain("account_stamp");
    expect(columns()).not.toContain("password_stamp");
  });

  it("takes the changes of address from Strapi's Editor and Author, once, and from no role of the owner's", async () => {
    expect(await rightsOf("strapi-editor")).toEqual([]);
    expect(await rightsOf("strapi-author")).toEqual([]);
    expect(await rightsOf("support")).toEqual(["read"]);
    expect((await rightsOf("strapi-super-admin")).length).toBeGreaterThan(0);
    const others = await backend.strapi.db
      .query(PERMISSION)
      .findMany({ where: { subject: "api::property.property", role: { code: "strapi-editor" } } });
    expect(others.length).toBeGreaterThan(0);

    await grant("strapi-editor", "read");
    await restart();
    expect(await rightsOf("strapi-editor")).toEqual(["read"]);
  });

  it("refuses the link of a change that waited, which can be asked for again", async () => {
    const confirm = (token: string) =>
      backend.call("POST", "/api/account/email-change/confirm", { body: { token } });
    const token = await signIn();
    const resent = await backend.call("POST", "/api/account/email-change/resend", { token });
    expect(resent.status).toBe(404);
    expect((await confirm(code)).status).toBe(400);
    expect((await ask(await signIn())).status).toBe(200);
    const listed = await backend.call("GET", "/api/email-changes", { token: await signIn() });
    expect(listed.body.data as Row[]).toHaveLength(1);
    expect((await confirm(codeOf())).body).toEqual({ data: { email: WANTED } });
  });
});

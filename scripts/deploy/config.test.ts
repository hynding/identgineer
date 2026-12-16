import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { PLACEHOLDER_SITE_URL } from "../../apps/site/scripts/site-url.ts";
import { dryRunFrom, liveRefusals, readDeployConfig } from "./config.ts";
import { PLACEHOLDERS, SETTING_NAMES } from "./settings.ts";

// Plain words, not key-shaped: nothing here could pass for a credential.
const FAKE_KEY = "fake-key-for-tests";

const REAL = {
  DEPLOY_ENVIRONMENT: "staging",
  DEPLOY_HOST: "deploy.example.org",
  DEPLOY_PORT: "2222",
  DEPLOY_USER: "deploy",
  DEPLOY_KNOWN_HOSTS: "[deploy.example.org]:2222 ssh-ed25519 AAAAfake",
  DEPLOY_SSH_KEY: FAKE_KEY,
  DEPLOY_SITE_URL: "https://www.example.org/",
  DEPLOY_BACKEND_URL: "https://cms.example.org/",
};

describe("the settings", () => {
  it("has a placeholder for every setting the deploy reads but the port, each plainly a placeholder", () => {
    expect(Object.keys(PLACEHOLDERS).sort()).toEqual(
      SETTING_NAMES.filter((name) => name !== "DEPLOY_PORT").sort(),
    );
    for (const [name, value] of Object.entries(PLACEHOLDERS)) {
      if (name === "DEPLOY_SITE_URL") expect(value).toBe(PLACEHOLDER_SITE_URL);
      else expect(value, name).toMatch(/REPLACE[_-]ME/i);
    }
  });
});

describe("readDeployConfig", () => {
  it("reads every setting from the environment, checked", () => {
    const config = readDeployConfig(REAL);
    expect(config).toMatchObject({
      environment: "staging",
      host: "deploy.example.org",
      port: 2222,
      user: "deploy",
      placeholders: [],
    });
    expect(config.siteUrl.href).toBe("https://www.example.org/");
    expect(config.backendUrl.href).toBe("https://cms.example.org/");
    expect(config.sshKey).toBe(FAKE_KEY);
  });

  it("takes port 22 when none is set", () => {
    const knownHosts = "deploy.example.org ssh-ed25519 AAAAfake";
    expect(
      readDeployConfig({ ...REAL, DEPLOY_PORT: "", DEPLOY_KNOWN_HOSTS: knownHosts }).port,
    ).toBe(22);
  });

  it("puts each placeholder in place of a setting that is missing or empty, and names it", () => {
    const config = readDeployConfig({ DEPLOY_ENVIRONMENT: "production", DEPLOY_USER: "" });
    expect(config.host).toBe(PLACEHOLDERS.DEPLOY_HOST);
    expect(config.user).toBe(PLACEHOLDERS.DEPLOY_USER);
    expect(config.siteUrl.href).toBe(PLACEHOLDER_SITE_URL);
    expect(config.sshKey).toBeUndefined();
    expect([...config.placeholders].sort()).toEqual(Object.keys(PLACEHOLDERS).sort());
  });

  it.each([
    ["DEPLOY_HOST", "REPLACE_ME_DEPLOY_HOST"],
    ["DEPLOY_USER", "replace_me_deploy_user"],
    ["DEPLOY_SITE_URL", "https://identgineer.example/"],
    ["DEPLOY_SITE_URL", "https://www.site.example/"],
    ["DEPLOY_BACKEND_URL", "https://cms.site.invalid/"],
    ["DEPLOY_BACKEND_URL", "https://cms.site.test/"],
    ["DEPLOY_KNOWN_HOSTS", "REPLACE_ME_DEPLOY_KNOWN_HOSTS"],
    ["DEPLOY_SSH_KEY", "REPLACE_ME_DEPLOY_SSH_KEY"],
  ])("counts %s=%j, a placeholder or a reserved name, as still a placeholder", (name, value) => {
    expect(readDeployConfig({ ...REAL, [name]: value }).placeholders).toEqual([name]);
  });

  it.each([
    ["DEPLOY_ENVIRONMENT", "qa"],
    ["DEPLOY_ENVIRONMENT", ""],
    ["DEPLOY_HOST", "host;id"],
    ["DEPLOY_PORT", "0"],
    ["DEPLOY_USER", "Deploy User"],
    ["DEPLOY_SITE_URL", "http://www.example.org/"],
    ["DEPLOY_BACKEND_URL", "https://cms.example.org/api"],
  ])("refuses %s=%j, naming the setting", (name, value) => {
    expect(() => readDeployConfig({ ...REAL, [name]: value })).toThrow(name);
  });

  it("refuses known hosts that do not name the host, so the key could not be checked", () => {
    expect(() =>
      readDeployConfig({ ...REAL, DEPLOY_KNOWN_HOSTS: "other.example.org ssh-ed25519 AAAAfake" }),
    ).toThrow(/DEPLOY_KNOWN_HOSTS/);
    expect(
      readDeployConfig({
        ...REAL,
        DEPLOY_PORT: "22",
        DEPLOY_KNOWN_HOSTS: "a,deploy.example.org x y",
      }).knownHosts,
    ).toBe("a,deploy.example.org x y");
  });

  it("reads a hashed line as ssh does, and takes it only when it hashes the host's name", () => {
    // As `ssh-keygen -H` writes it: HMAC-SHA1 of the name, keyed by a random salt.
    const hashed = (name: string): string => {
      const salt = Buffer.from("0123456789abcdefghij");
      const hash = createHmac("sha1", salt).update(name).digest("base64");
      return `|1|${salt.toString("base64")}|${hash} ssh-ed25519 AAAAfake`;
    };
    expect(() =>
      readDeployConfig({ ...REAL, DEPLOY_KNOWN_HOSTS: hashed("[deploy.example.org]:2222") }),
    ).not.toThrow();
    for (const other of ["deploy.example.org", "[other.example.org]:2222"]) {
      expect(() => readDeployConfig({ ...REAL, DEPLOY_KNOWN_HOSTS: hashed(other) })).toThrow(
        /DEPLOY_KNOWN_HOSTS/,
      );
    }
    expect(() =>
      readDeployConfig({
        ...REAL,
        DEPLOY_KNOWN_HOSTS: "|1|c2FsdA==|aGFzaA== ssh-ed25519 AAAAfake",
      }),
    ).toThrow(/DEPLOY_KNOWN_HOSTS/);
  });

  it("never puts the key in an error", () => {
    let message = "";
    try {
      readDeployConfig({ ...REAL, DEPLOY_HOST: "bad host" });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("DEPLOY_HOST");
    expect(message).not.toContain(FAKE_KEY);
  });
});

describe("liveRefusals", () => {
  it("refuses a live run while any placeholder remains, naming each and never the key's value", () => {
    const refusals = liveRefusals(
      readDeployConfig({ ...REAL, DEPLOY_HOST: "", DEPLOY_SSH_KEY: "" }),
    );
    expect(refusals.join("\n")).toMatch(/DEPLOY_HOST.*placeholder/);
    expect(refusals.join("\n")).toMatch(/DEPLOY_SSH_KEY.*not set/);
    expect(refusals).toHaveLength(2);
  });

  it("refuses nothing once every setting is real", () => {
    expect(liveRefusals(readDeployConfig(REAL))).toEqual([]);
  });
});

describe("dryRunFrom", () => {
  it("is a dry run unless the value is exactly false", () => {
    expect(dryRunFrom("false")).toBe(false);
    for (const value of [undefined, "", "true", "False", "0", "no", " false"]) {
      expect(dryRunFrom(value)).toBe(true);
    }
  });
});

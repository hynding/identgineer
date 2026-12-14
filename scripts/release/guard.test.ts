import { describe, expect, it } from "vitest";
import { publishRefusals, type PublishContext } from "./guard.ts";
import { RELEASE_SETTINGS, type ReleaseSettings } from "./settings.ts";

const LIVE: ReleaseSettings = {
  scope: "@example",
  registry: "https://registry.npmjs.org/",
  defaultBranch: "main",
  placeholders: [],
};

const ready: PublishContext = {
  ref: "refs/heads/main",
  npmVersion: "11.21.3",
  npmRegistries: { registry: "https://registry.npmjs.org/", scoped: "undefined" },
  environment: { PATH: "/usr/bin", ACTIONS_ID_TOKEN_REQUEST_TOKEN: "oidc", CI: "true" },
  manifests: [
    { name: "@example/a", version: "1.0.0" },
    { name: "@example/b", version: "2.0.0", private: false },
  ],
};

describe("the guard before a real publish", () => {
  it("lets a release through only when nothing is a placeholder, nothing is private, and it runs from main", () => {
    expect(publishRefusals(ready, LIVE)).toEqual([]);
  });

  it("refuses while the repository's settings still hold a placeholder, which they do today", () => {
    expect(RELEASE_SETTINGS.placeholders.length).toBeGreaterThan(0);
    const refusals = publishRefusals(
      {
        ...ready,
        manifests: [{ name: `${RELEASE_SETTINGS.scope}/a`, version: "1.0.0" }],
      },
      RELEASE_SETTINGS,
    );
    for (const placeholder of RELEASE_SETTINGS.placeholders) {
      expect(refusals.join("\n")).toContain(`the ${placeholder} is a placeholder`);
    }
  });

  it("refuses a private package, naming it", () => {
    const refusals = publishRefusals(
      {
        ...ready,
        manifests: [...ready.manifests, { name: "@example/c", version: "1.0.0", private: true }],
      },
      LIVE,
    );
    expect(refusals).toEqual(["@example/c is private"]);
  });

  it("refuses a package outside the configured scope", () => {
    const refusals = publishRefusals(
      { ...ready, manifests: [{ name: "@other/a", version: "1.0.0" }] },
      LIVE,
    );
    expect(refusals).toEqual(["@other/a is not in the scope @example"]);
  });

  it.each([
    undefined,
    "refs/heads/feature",
    "refs/tags/v1.0.0",
    "refs/pull/1/merge",
    "refs/heads/main2",
  ])("refuses to publish from %s, which is not the default branch", (ref) => {
    expect(publishRefusals({ ...ready, ref }, LIVE)).toEqual([
      `the ref ${String(ref)} is not refs/heads/main`,
    ]);
  });

  it.each([
    "NODE_AUTH_TOKEN",
    "NPM_TOKEN",
    "npm_config__authToken",
    "NPM_CONFIG_//registry.npmjs.org/:_authToken",
    "npm_config__auth",
    "npm_config_//registry.npmjs.org/:_password",
    "NPM_CONFIG_//registry.npmjs.org/:USERNAME",
    "npm_config_username",
    "npm_config__password",
  ])(
    "refuses when a long-lived npm credential (%s) is in the environment: publishing is by OIDC only",
    (name) => {
      const refusals = publishRefusals(
        { ...ready, environment: { ...ready.environment, [name]: "secret-value" } },
        LIVE,
      );
      expect(refusals).toEqual([`${name} is set: publishing uses trusted publishing, not a token`]);
      expect(refusals.join("\n")).not.toContain("secret-value");
    },
  );

  it.each(["10.9.9", "11.5.0", "9.9.9", "not a version"])(
    "refuses npm %s, older than trusted publishing needs",
    (npmVersion) => {
      expect(publishRefusals({ ...ready, npmVersion }, LIVE)).toEqual([
        `npm ${npmVersion} is older than 11.5.1, which trusted publishing needs`,
      ]);
    },
  );

  it.each(["11.5.1", "11.21.3", "12.0.0"])("accepts npm %s", (npmVersion) => {
    expect(publishRefusals({ ...ready, npmVersion }, LIVE)).toEqual([]);
  });

  it("refuses when there is nothing to publish", () => {
    expect(publishRefusals({ ...ready, manifests: [] }, LIVE)).toEqual([
      "there is nothing to publish",
    ]);
  });

  it("refuses a registry that is not https", () => {
    expect(
      publishRefusals(
        {
          ...ready,
          npmRegistries: { registry: "http://registry.npmjs.org/", scoped: "undefined" },
        },
        { ...LIVE, registry: "http://registry.npmjs.org/" },
      ),
    ).toEqual(["the registry http://registry.npmjs.org/ is not an https URL"]);
  });

  it.each([
    "npm_config_registry",
    "NPM_CONFIG_REGISTRY",
    "npm_config_@example:registry",
    "NPM_CONFIG_@EXAMPLE:REGISTRY",
    "npm_config_@other:registry",
  ])("refuses %s in the environment: it would choose where npm publishes", (name) => {
    expect(
      publishRefusals(
        { ...ready, environment: { ...ready.environment, [name]: "https://elsewhere.invalid/" } },
        LIVE,
      ),
    ).toEqual([`${name} is set: the registry comes only from scripts/release/settings.ts`]);
  });

  it.each([
    "npm_config_globalconfig",
    "NPM_CONFIG_GLOBALCONFIG",
    "npm_config_userconfig",
    "npm_config_cache",
    "npm_config_registry_note",
    "Npm_Config_Tag",
  ])("refuses %s, or any other npm setting, in the environment", (name) => {
    expect(
      publishRefusals({ ...ready, environment: { ...ready.environment, [name]: "/tmp/x" } }, LIVE),
    ).toEqual([`${name} is set: npm's configuration comes only from the release script`]);
  });

  it.each(["MY_npm_config_registry", "REGISTRY", "npm_configuration", "NPM_CONFIG"])(
    "does not mistake %s for npm configuration",
    (name) => {
      expect(
        publishRefusals({ ...ready, environment: { ...ready.environment, [name]: "x" } }, LIVE),
      ).toEqual([]);
    },
  );

  it.each([
    { registry: "https://registry.npmjs.org/" },
    { "@example:registry": "https://elsewhere.invalid/" },
    { tag: "next" },
    { access: "restricted" },
    {},
  ])(
    "refuses a packed manifest with any publishConfig (%j): the release sets how it publishes",
    (publishConfig) => {
      expect(
        publishRefusals(
          { ...ready, manifests: [{ name: "@example/a", version: "1.0.0", publishConfig }] },
          LIVE,
        ),
      ).toEqual([
        "@example/a has a publishConfig in its packed package.json: the release sets how it publishes",
      ]);
    },
  );

  it("accepts the same registry written another way, compared as a parsed URL", () => {
    expect(
      publishRefusals(
        {
          ...ready,
          npmRegistries: { registry: "https://REGISTRY.npmjs.org", scoped: "undefined" },
        },
        LIVE,
      ),
    ).toEqual([]);
    expect(
      publishRefusals(
        {
          ...ready,
          npmRegistries: { registry: LIVE.registry, scoped: "https://registry.npmjs.org:443/" },
        },
        LIVE,
      ),
    ).toEqual([]);
  });

  it.each([
    [
      { registry: "https://registry.npmjs.org.elsewhere.invalid/", scoped: "undefined" },
      "registry",
    ],
    [
      { registry: "https://registry.npmjs.org/", scoped: "https://elsewhere.invalid/" },
      "@example:registry",
    ],
    [{ registry: "https://registry.npmjs.org/x/", scoped: "undefined" }, "registry"],
    [{ registry: "not a url", scoped: "undefined" }, "registry"],
  ])(
    "refuses when npm, as the release runs it, would publish elsewhere (%j)",
    (npmRegistries, key) => {
      expect(publishRefusals({ ...ready, npmRegistries }, LIVE)).toEqual([
        `npm's ${key} is ${key === "registry" ? npmRegistries.registry : npmRegistries.scoped}, not ${LIVE.registry}`,
      ]);
    },
  );

  it.each(["1.0.0-beta.0", "2.0.0-rc.1"])(
    "refuses a pre-release version (%s): the release sets no dist-tag for one",
    (version) => {
      expect(
        publishRefusals({ ...ready, manifests: [{ name: "@example/a", version }] }, LIVE),
      ).toEqual([
        `@example/a@${version} is a pre-release, and the release publishes no pre-release (it sets no dist-tag)`,
      ]);
    },
  );
});

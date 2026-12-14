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
    expect(publishRefusals(ready, { ...LIVE, registry: "http://registry.npmjs.org/" })).toEqual([
      "the registry http://registry.npmjs.org/ is not an https URL",
    ]);
  });
});

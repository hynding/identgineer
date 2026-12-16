import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  PLACEHOLDER_SECURITY_CONTACT,
  SECURITY_TXT_EXPIRES,
} from "../../apps/site/scripts/security-txt.ts";

// The API host's security.txt (protected/app/Security/SecurityTxt.php) tells the contact and expiry
// the site's does: the site's are the source, so renewing or replacing them there fails this test
// until protected/config/security-txt.php says the same (docs/GOING-LIVE.md).

const CONFIG = fileURLToPath(new URL("../protected/config/security-txt.php", import.meta.url));
const php = spawnSync("php", ["-r", "echo PHP_VERSION;"], { encoding: "utf8" });
const hasPhp = php.status === 0;
const required = process.env.CI !== undefined && process.env.CI !== "";

describe("the PHP runtime for the API host's security.txt check", () => {
  it.runIf(required)("is present on CI", () => {
    expect(hasPhp, "CI must have PHP to check the API host's security.txt").toBe(true);
  });
});

describe.skipIf(!hasPhp)(
  `the API host's security.txt${hasPhp ? "" : " (skipped: no php on PATH)"}`,
  () => {
    it("has the site's contact and expiry", () => {
      const result = spawnSync(
        "php",
        ["-r", "echo json_encode(require $argv[1], JSON_THROW_ON_ERROR);", CONFIG],
        { encoding: "utf8" },
      );
      expect(result.status, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        contact: PLACEHOLDER_SECURITY_CONTACT,
        expires: SECURITY_TXT_EXPIRES,
      });
    });
  },
);

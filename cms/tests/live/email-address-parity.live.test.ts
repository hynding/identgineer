import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { normalAddress } from "../../protected/src/email-change/email-changes";
import { addressCorpus } from "../email-address-corpus";

// The address check of a change of address, which cms/protected has for Strapi alone, held to the one
// camis generates for strapi-php (registration, the admin panel and a change of address there), over
// the shared vectors and a generated corpus. tests/strapi holds it to the one camis generates for
// Strapi. Skipped unless IDENTITY_LIVE_BACKEND names the description.

const DESCRIPTION = process.env.IDENTITY_LIVE_BACKEND;
const live = DESCRIPTION !== undefined && DESCRIPTION !== "";
const file = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

describe("the address check, on both targets", () => {
  it.skipIf(!live)("answers alike for every vector and every value of the corpus", () => {
    const { mailLog } = JSON.parse(readFileSync(DESCRIPTION ?? "", "utf8")) as { mailLog: string };
    // <app>/storage/logs/laravel.log
    const app = resolve(mailLog, "../../..");
    const vectors = JSON.parse(
      readFileSync(file("../fixtures/email-address-vectors.json"), "utf8"),
    ) as { addresses: { address: string }[] };
    const values = [...vectors.addresses.map(({ address }) => address), ...addressCorpus()];
    const directory = mkdtempSync(join(tmpdir(), "address-corpus-"));
    try {
      const input = join(directory, "corpus.json");
      writeFileSync(input, JSON.stringify(values));
      const result = spawnSync("php", [file("../email-address-php.php"), app, input], {
        encoding: "utf8",
        maxBuffer: 16 * 1024 * 1024,
      });
      if (result.status !== 0) throw new Error(`php failed: ${result.stderr}${result.stdout}`);
      const answers = JSON.parse(result.stdout) as (string | null)[];
      const differences = values.flatMap((value, index) => {
        const strapi = normalAddress(value) ?? null;
        const strapiPhp = answers[index] ?? null;
        return strapi === strapiPhp ? [] : [{ value, strapi, strapiPhp }];
      });
      expect(differences).toEqual([]);
      expect(answers).toHaveLength(values.length);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

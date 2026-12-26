import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { addressCorpus } from "../email-address-corpus";

// The address check camis generates for each target (registration and a change of address on both),
// held to the other over the shared vectors, which say what this project's packages rely on, and a
// generated corpus. Skipped unless IDENTITY_LIVE_BACKEND names the description.

// The generated project is not installed there: the check itself needs nothing of Strapi's.
vi.mock("@strapi/utils", () => ({ errors: {} }));

const DESCRIPTION = process.env.IDENTITY_LIVE_BACKEND;
const live = DESCRIPTION !== undefined && DESCRIPTION !== "";
const file = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

describe("the address check, on both targets", () => {
  it.skipIf(!live)("answers alike for every vector and every value of the corpus", async () => {
    const { mailLog } = JSON.parse(readFileSync(DESCRIPTION ?? "", "utf8")) as { mailLog: string };
    // <app>/storage/logs/laravel.log
    const app = resolve(mailLog, "../../..");
    // cms/scripts/live-backend.js generates the Strapi project beside it.
    const { storedAddress } = (await import(
      pathToFileURL(resolve(app, "../strapi/src/accounts/addresses.ts")).href
    )) as { storedAddress: (value: unknown) => string | undefined };
    const vectors = JSON.parse(
      readFileSync(file("../fixtures/email-address-vectors.json"), "utf8"),
    ) as { addresses: { address: string; normal: string | null }[] };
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
        const strapi = storedAddress(value) ?? null;
        const strapiPhp = answers[index] ?? null;
        return strapi === strapiPhp ? [] : [{ value, strapi, strapiPhp }];
      });
      expect(differences).toEqual([]);
      expect(answers).toHaveLength(values.length);
      expect(vectors.addresses.map((_, index) => answers[index])).toEqual(
        vectors.addresses.map(({ normal }) => normal),
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

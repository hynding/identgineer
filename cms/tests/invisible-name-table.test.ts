import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { isVisiblePropertyName as clientIsVisible } from "../../packages/tracking/src/cms-property-manager";
import { isVisiblePropertyName } from "../protected/src/middlewares/require-visible-property-name";
import { INVISIBLE_NAME_RANGES } from "../protected/src/middlewares/invisible-name-table";
import {
  HAND_LISTED,
  UNICODE_VERSION,
  invisibleNameRanges,
  renderPhpTable,
  renderTypeScriptTable,
} from "../scripts/invisible-name-table";

// A property's name must hold a visible character. What counts as a mark or a format character
// changes with each Unicode version, and PHP's PCRE (Unicode 15) and Node (Unicode 17) disagreed on
// 142 code points. So both back ends check one table, generated from a pinned Unicode version by
// cms/scripts/invisible-name-table.ts and checked in as TypeScript and as PHP; the client's own
// check, run by whichever browser, is advisory (cms/protected/README.md).

type Range = readonly [number, number];

const file = (path: string) => new URL(path, import.meta.url);

const php = spawnSync("php", ["-r", "echo PHP_VERSION;"], { encoding: "utf8" });
const hasPhp = php.status === 0;

const LAST = 0x10ffff;
const isSurrogate = (point: number) => point >= 0xd800 && point <= 0xdfff;

/** The scalar code points a check finds invisible alone, as inclusive ranges. */
const rangesWhere = (invisible: (point: number) => boolean): Range[] => {
  const ranges: [number, number][] = [];
  for (let point = 0; point <= LAST; point += 1) {
    if (isSurrogate(point) || !invisible(point)) continue;
    const last = ranges.at(-1);
    if (last !== undefined && last[1] === point - 1) last[1] = point;
    else ranges.push([point, point]);
  }
  return ranges;
};

const inTable = (point: number) =>
  INVISIBLE_NAME_RANGES.some(([first, last]) => point >= first && point <= last);

describe("the table of code points a property's name cannot be made of alone", () => {
  it("is the script's output, as TypeScript and as PHP, from a pinned Unicode version", () => {
    expect(UNICODE_VERSION).toBe("17.0.0");
    const ranges = invisibleNameRanges();
    expect(INVISIBLE_NAME_RANGES).toEqual(ranges);
    expect(readFileSync(file("../protected/src/middlewares/invisible-name-table.ts"), "utf8")).toBe(
      renderTypeScriptTable(ranges),
    );
    expect(readFileSync(file("../protected/app/Accounts/InvisibleNameTable.php"), "utf8")).toBe(
      renderPhpTable(ranges),
    );
  });

  it("holds the hand-listed ranges, every mark and format character, and nothing else", () => {
    for (const [first, last] of HAND_LISTED) {
      expect(inTable(first) && inTable(last), first.toString(16)).toBe(true);
    }
    // A combining acute, a zero-width joiner, a tag and a mark of Unicode 15's Kawi; then letters,
    // a digit, an emoji and an unassigned code point.
    for (const point of [0x301, 0x200d, 0xe0020, 0x11f00]) {
      expect(inTable(point), point.toString(16)).toBe(true);
    }
    for (const point of [0x41, 0x5d0, 0x4e00, 0x1f600, 0x10ffff, 0x30]) {
      expect(inTable(point), point.toString(16)).toBe(false);
    }
  });

  it.skipIf(process.versions.unicode !== "17.0")(
    "is what this Node, of the same Unicode version, says of marks and format characters",
    () => {
      const markOrFormat = /^[\p{M}\p{Cf}]$/u;
      const handListed = (point: number) =>
        HAND_LISTED.some(([first, last]) => point >= first && point <= last);
      expect(rangesWhere(inTable)).toEqual(
        rangesWhere((point) => handListed(point) || markOrFormat.test(String.fromCodePoint(point))),
      );
    },
  );

  it("is what Strapi's check refuses, code point by code point", () => {
    expect(rangesWhere((point) => !isVisiblePropertyName(String.fromCodePoint(point)))).toEqual(
      rangesWhere(inTable),
    );
  });

  it.skipIf(!hasPhp)("is what strapi-php's check refuses, code point by code point", () => {
    const result = spawnSync("php", [file("./property-name-php-ranges.php").pathname], {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    });
    if (result.status !== 0) throw new Error(`php failed: ${result.stderr}${result.stdout}`);
    expect(JSON.parse(result.stdout)).toEqual(rangesWhere(inTable));
  });

  it.skipIf(process.versions.unicode !== "17.0")(
    "is what the client's advisory check refuses in a JavaScript engine of the same Unicode version",
    () => {
      expect(rangesWhere((point) => !clientIsVisible(String.fromCodePoint(point)))).toEqual(
        rangesWhere(inTable),
      );
    },
  );
});

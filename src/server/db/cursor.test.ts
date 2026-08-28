import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ObjectId } from "mongodb";
import { describe, expect, it } from "vitest";
import { allOf, cursorFilter } from "@/server/db/cursor";

/**
 * Combining conditions that are each an `$or`.
 *
 * A keyset is one. So is a search across two fields, and so is a rule that
 * reads one set of projects differently from the rest. Written into the same
 * filter object, whichever is assigned last wins — and what disappears quietly
 * is the cursor, because a query without it still returns a page in perfect
 * order. The first page, and then the first page again.
 */

const ID = new ObjectId();

describe("combining filter conditions", () => {
  it("is nothing at all when there is nothing to combine", () => {
    expect(allOf()).toEqual({});
    expect(allOf(null, undefined, {})).toEqual({});
  });

  it("adds no `$and` to a query that needs only one condition", () => {
    expect(allOf({ status: "active" })).toEqual({ status: "active" });
  });

  it("keeps both when both are an `$or`", () => {
    const keyset = cursorFilter({ value: "apple", id: ID }, { field: "title", direction: 1 });
    const search = { $or: [{ title: /cut/ }, { description: /cut/ }] };

    expect(allOf(keyset, search)).toEqual({ $and: [keyset, search] });
  });

  it("drops the empty one rather than wrapping it", () => {
    const search = { $or: [{ title: /cut/ }] };

    // No cursor is an empty filter, and the first page should not be an `$and`
    // of a search and nothing.
    expect(allOf(cursorFilter(null, { field: "title", direction: 1 }), search)).toEqual(search);
  });
});

/**
 * The shape of the bug this file exists for.
 *
 * Two services built a filter, spread the keyset into it, and then assigned
 * `filter.$or` for something else — the activity feed's visibility rule and the
 * board's search. Both silently dropped the cursor, and both looked correct on
 * the page anybody would check first.
 */

const SERVER = "src/server";
const CLOBBERS = /\.\$(?:or|and)\s*=/;
const USES_A_CURSOR = /cursorFilter/;

function filesUnder(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...filesUnder(path));
    else if (/\.ts$/.test(entry) && !/\.test\.ts$/.test(entry)) found.push(path);
  }
  return found;
}

describe("a query that pages", () => {
  it("never assigns over a condition the cursor may have put there", () => {
    const offenders: string[] = [];

    for (const file of filesUnder(SERVER)) {
      const source = readFileSync(file, "utf8");
      if (!USES_A_CURSOR.test(source)) continue;

      source.split(/\r?\n/).forEach((line, index) => {
        if (CLOBBERS.test(line)) offenders.push(`${file}:${index + 1}  ${line.trim()}`);
      });
    }

    expect(offenders, "combine these through `allOf` instead").toEqual([]);
  });
});

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Actions the log declares but nothing ever writes.
 *
 * `ActivityAction` is a list of everything the application is supposed to
 * record. Nineteen of its forty-eight names had no writer at all — including
 * creating a project, changing one, archiving one, sharing an asset by link and
 * deleting a comment. Deleting a project had no *name*, so it could not be
 * recorded even in principle: the most destructive act in the product left the
 * log completely silent.
 *
 * A declared action with nobody writing it is not harmless. It reads as
 * coverage — somebody auditing the union would tick it off — while the event it
 * names goes unrecorded.
 */

const ROOTS = ["src/app", "src/server"];
const DECLARATION = "src/server/activity/activity-service.ts";

function filesUnder(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...filesUnder(path));
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) found.push(path);
  }
  return found;
}

/** The names in the `ActivityAction` union, read from the source itself. */
function declaredActions(): string[] {
  const source = readFileSync(DECLARATION, "utf8");
  const start = source.indexOf("export type ActivityAction =");
  const block = source.slice(start, source.indexOf(";", start));
  return [...block.matchAll(/"([a-z_.]+)"/g)].map((match) => match[1]);
}

describe("the activity log's vocabulary", () => {
  it("has a writer for every action it declares", () => {
    const actions = declaredActions();
    expect(actions.length).toBeGreaterThan(30);

    // Everything outside the declaration, in one pass: the names are also used
    // in ternaries assigned to a variable, so looking only at `action:` would
    // miss the review decisions entirely.
    const haystack = ROOTS.flatMap(filesUnder)
      .filter(
        (file) =>
          file !== DECLARATION.replaceAll("/", "\\") && !file.endsWith("activity-service.ts"),
      )
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");

    const orphans = actions.filter((action) => !haystack.includes(`"${action}"`));

    expect(orphans, "declared in ActivityAction but nothing ever records them").toEqual([]);
  });
});

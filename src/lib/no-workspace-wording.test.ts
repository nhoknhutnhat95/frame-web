import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * A word that stopped meaning anything.
 *
 * Workspaces were removed: a project is the top of the tree. The concept went,
 * the wording did not, and it kept surfacing months later — a "Workspace admin"
 * badge on the members list, a "Workspace overview" heading on the dashboard, a
 * member counter printing a hard-coded 1 because there was nothing left to
 * count, and a top bar named after a tier it no longer sat in.
 *
 * Every one of those was found by somebody using the app, which is the
 * expensive way to find them. This is the cheap way.
 *
 * It reads what people see — visible text, `aria-label`, `placeholder`, `title`
 * — and deliberately not comments, which are allowed to explain what used to be
 * there and why it is gone.
 */

const ROOTS = ["src/components", "src/app"];

/** Everything under a directory that could render text. */
function filesUnder(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...filesUnder(path));
    else if (/\.tsx?$/.test(entry)) found.push(path);
  }
  return found;
}

/** Line endings, whichever way the file happens to be stored. */
const NEWLINE = /\r?\n/;

/** A line that is nothing but a `//` comment, carriage return and all. */
const LINE_COMMENT = /^\s*\/\/.*$/;

/**
 * The file with its comments taken out.
 *
 * Crude on purpose: a comment mentioning a URL with `//` in it would confuse
 * this, and the cost of that is a false pass on one line — never a false
 * failure, which is what would make the test something to switch off.
 */
function withoutComments(source: string): string[] {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(NEWLINE)
    .map((line) => line.replace(LINE_COMMENT, ""));
}

describe("the word workspace", () => {
  it("appears nowhere a person could read it", () => {
    const offenders: string[] = [];

    for (const root of ROOTS) {
      for (const file of filesUnder(root)) {
        withoutComments(readFileSync(file, "utf8")).forEach((line, index) => {
          if (/workspace/i.test(line)) {
            offenders.push(`${file}:${index + 1}  ${line.trim().slice(0, 90)}`);
          }
        });
      }
    }

    expect(offenders, "wording left over from a tier that no longer exists").toEqual([]);
  });
});

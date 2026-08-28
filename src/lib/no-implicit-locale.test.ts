import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Dates formatted in whoever's locale happened to run the code.
 *
 * `new Intl.DateTimeFormat(undefined, …)` and `toLocaleString()` read the
 * locale and the timezone of the process they run in. In a client component
 * that runs twice — once on the server and once in the browser — and the two
 * disagree, so React throws the whole subtree away at hydration and says so in
 * the console. It surfaced as a deadline tooltip that read "Due 21:34 27 thg 8"
 * on one side and "Due Aug 27, 9:34 PM" on the other.
 *
 * In a server component nothing is thrown away and nothing is logged, which is
 * worse: the reader is quietly shown the server's idea of the time.
 *
 * So the rule is one formatter, in `format.ts`, with the locale named. This
 * finds anything that goes around it. Explicit locales are not flagged — the
 * complaint is about leaving the choice to the machine, not about `Intl`.
 */

const ROOTS = ["src/app", "src/components", "src/hooks", "src/lib", "src/server"];

function filesUnder(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...filesUnder(path));
    else if (/\.tsx?$/.test(entry)) found.push(path);
  }
  return found;
}

/**
 * A formatter built without being told which locale to use.
 *
 * Either an `Intl` constructor whose first argument is missing or `undefined`,
 * or one of the `toLocale*String` methods called the same way.
 */
const IMPLICIT_LOCALE =
  /new Intl\.\w+Format\s*\(\s*(?:undefined|\))|\.toLocale(?:Date|Time)?String\s*\(\s*(?:undefined|\))/;

/** Working out how long ago something was. */
const RELATIVE_TIME = /formatRelativeTime\s*\(/;

/**
 * The two files allowed to: the formatter itself, and the component that holds
 * the reader's clock and hands it over.
 */
const OWNS_A_CLOCK = /[\\/]lib[\\/]format\.ts$|[\\/]common[\\/]relative-time\.tsx$/;

/** Line endings, whichever way the file happens to be stored. */
const NEWLINE = /\r?\n/;

describe("date formatting", () => {
  it("never leaves the locale to whoever is running the code", () => {
    const offenders: string[] = [];

    for (const root of ROOTS) {
      for (const file of filesUnder(root)) {
        if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;

        readFileSync(file, "utf8")
          .split(NEWLINE)
          .forEach((line, index) => {
            if (IMPLICIT_LOCALE.test(line)) {
              offenders.push(`${file}:${index + 1}  ${line.trim().slice(0, 90)}`);
            }
          });
      }
    }

    expect(offenders, "format these through `formatAbsoluteDate` instead").toEqual([]);
  });

  /**
   * A distance from now, worked out somewhere that has no reader.
   *
   * The same failure one step along: not the locale this time but the clock.
   * `formatRelativeTime` used to default its `now` to `new Date()`, so every
   * caller silently read whichever process ran it, and a client component runs
   * in two. It showed as a card whose HTML said "16g trước" and whose first
   * frame said "4g trước".
   *
   * The parameter is required now, which stops the accident. This stops the
   * deliberate version — a caller passing `new Date()` itself — by keeping the
   * call in the one component that has a clock belonging to the reader.
   */
  it("works out a distance from now in one place, which has the reader's clock", () => {
    const offenders: string[] = [];

    for (const root of ROOTS) {
      for (const file of filesUnder(root)) {
        if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;
        if (OWNS_A_CLOCK.test(file)) continue;

        readFileSync(file, "utf8")
          .split(NEWLINE)
          .forEach((line, index) => {
            if (RELATIVE_TIME.test(line)) {
              offenders.push(`${file}:${index + 1}  ${line.trim().slice(0, 90)}`);
            }
          });
      }
    }

    expect(offenders, "render these through `<RelativeTime>` instead").toEqual([]);
  });
});

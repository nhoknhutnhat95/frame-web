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
 * A formatter or a comparison built without being told which locale to use.
 *
 * An `Intl` constructor whose first argument is missing or `undefined`, one of
 * the `toLocale*String` methods called the same way, or a `localeCompare` given
 * only the string to compare against.
 *
 * That last one decides an order rather than a spelling, and Vietnamese is not
 * an alphabet to guess at: `đ` follows `d` as a letter of its own here and is a
 * decorated `d` nearly everywhere else. Sorted names go through `compareNames`,
 * which uses the same alphabet the database does.
 */
const IMPLICIT_LOCALE =
  /new Intl\.\w+Format\s*\(\s*(?:undefined|\))|\.toLocale(?:Date|Time)?String\s*\(\s*(?:undefined|\))|\.localeCompare\s*\([^,)]*\)/;

/** Working out how long ago something was. */
const RELATIVE_TIME = /formatRelativeTime\s*\(/;

/**
 * The two files allowed to: the formatter itself, and the component that holds
 * the reader's clock and hands it over.
 */
const OWNS_A_CLOCK = /[\\/]lib[\\/]format\.ts$|[\\/]common[\\/]relative-time\.tsx$/;

/** Building a date formatter, which needs the zone named as well as the locale. */
const DATE_FORMATTER = /new Intl\.DateTimeFormat\s*\(/g;

/**
 * How far past the constructor to look for the zone.
 *
 * Only as far as the options object closes. A `timeZone` further down the file
 * belongs to some other call and says nothing about this one.
 */
const OPTIONS_END = "})";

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
   * The other half of the same choice.
   *
   * Naming the locale fixes the words; the zone decides which day it is. Left
   * out, a date is written wherever the process happens to be — 17:34 on the
   * 27th to a UTC server, 10:34 to an American one, half past midnight on the
   * 28th to the reader it was meant for. The app pins Vietnam time, and this
   * keeps every formatter saying so.
   */
  it("never leaves the timezone to whoever is running the code", () => {
    const offenders: string[] = [];

    for (const root of ROOTS) {
      for (const file of filesUnder(root)) {
        if (file.endsWith(".test.ts") || file.endsWith(".test.tsx")) continue;

        const source = readFileSync(file, "utf8");
        for (const match of source.matchAll(DATE_FORMATTER)) {
          const after = source.slice(match.index, match.index + 400);
          const end = after.indexOf(OPTIONS_END);
          const call = end === -1 ? after : after.slice(0, end);

          if (!call.includes("timeZone")) {
            offenders.push(`${file}  ${call.replace(NEWLINE, " ").slice(0, 90)}`);
          }
        }
      }
    }

    expect(offenders, "name the zone, through `TIME_ZONE`").toEqual([]);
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

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Copy that got left in English.
 *
 * The whole interface is Vietnamese, including what the API says when it
 * refuses something. Nothing enforces that but habit, and habit is exactly what
 * fails on the next feature: a new dialog written in the language the code is
 * commented in reads perfectly to whoever wrote it and is a bug to everybody
 * using the app.
 *
 * The rule is one English function word in a row of text a person reads.
 * Vietnamese carries diacritics and English function words do not appear in
 * it, so a sentence in the wrong language trips this while a product name, a
 * codec or a unit does not.
 *
 * What it will not catch is a label with no function word in it at all —
 * "Download", "Save changes". Those are for a reader to notice; this is for
 * the sentences, which are the ones nobody re-reads.
 *
 * Comments are exempt: they explain the code to whoever maintains it, and this
 * file is written in English itself for the same reason.
 */

const ROOTS = ["src/components", "src/app"];

/** Words that only ever turn up in English prose. */
const FUNCTION_WORDS =
  /\b(?:the|this|that|your|you|and|for|with|from|are|were|will|can|not|has|have|been|when|what|which|they|their|only|into|its|does|nothing|somebody|anybody|nobody|every|each|before|after|until|about|there)\b/gi;

/** Text between two tags: what a reader sees without any markup around it. */
const JSX_TEXT = />([^<>{}]{12,400})</g;

/**
 * A quoted string long enough to be a sentence rather than a token.
 *
 * Kept on one line: a template literal holding a quotation mark would
 * otherwise let a match run from one string into the next, and the offender it
 * then reports is a stretch of source rather than anything anybody reads.
 */
const QUOTED = /["`]([^"`\n]{12,400})["`]/g;

/** Vietnamese is diacritic-heavy; one is enough to say a string is translated. */
const VIETNAMESE = /[àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

function filesUnder(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory)) {
    const path = join(directory, entry);
    if (statSync(path).isDirectory()) found.push(...filesUnder(path));
    else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) found.push(path);
  }
  return found;
}

/** The file with everything that is not read by a person taken out. */
function readableParts(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^[^\n]*?\/\/.*$/gm, (line) => (line.trimStart().startsWith("//") ? "" : line));
}

/**
 * A Tailwind class list rather than a sentence.
 *
 * Utility classes are hyphenated, and a hyphen is a word boundary — so
 * `has-data-[icon]` and `after:absolute` read as the words "has" and "after"
 * to anything counting them. Most of a class list is tokens; none of a
 * sentence is.
 */
function looksLikeClasses(text: string): boolean {
  const words = text.split(/\s+/).filter(Boolean);
  const tokens = words.filter((word) => /^\S*[-:/[]\S*$/.test(word));
  // A single hyphenated run is one identifier — a header name, a mime type, a
  // slug — and never a sentence, whatever words it happens to contain.
  return tokens.length > words.length / 2;
}

function englishIn(text: string): boolean {
  if (VIETNAMESE.test(text) || looksLikeClasses(text)) return false;
  return (text.match(FUNCTION_WORDS) ?? []).length >= 1;
}

describe("the interface", () => {
  it("says nothing to a person in English", () => {
    const offenders: string[] = [];

    for (const root of ROOTS) {
      for (const file of filesUnder(root)) {
        const source = readableParts(readFileSync(file, "utf8"));

        // Prose between tags, joined first: a sentence wrapped by the
        // formatter is still one sentence, and checking it line by line is how
        // three of them survived the sweep that produced this test.
        for (const match of source.matchAll(JSX_TEXT)) {
          const text = match[1].replace(/\s+/g, " ").trim();
          if (englishIn(text)) offenders.push(`${file}  ${text.slice(0, 100)}`);
        }

        for (const match of source.matchAll(QUOTED)) {
          const text = match[1];
          // A className is a long quoted string full of short words; none of
          // them are English function words, so it never reaches here.
          if (englishIn(text)) offenders.push(`${file}  ${text.slice(0, 100)}`);
        }
      }
    }

    expect(offenders, "copy still in English").toEqual([]);
  });
});

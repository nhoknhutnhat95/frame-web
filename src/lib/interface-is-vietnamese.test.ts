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
 * A sentence rule misses a button, though — "New asset" and "Delete folder"
 * carry no function word at all, and all three of those slipped past the first
 * version of this file and cost an E2E run each. So the second test below
 * comes at labels from the other side: a short run of ASCII words between two
 * tags, with no Vietnamese in it, is a label nobody translated.
 *
 * Comments are exempt: they explain the code to whoever maintains it, and this
 * file is written in English itself for the same reason.
 */

/**
 * Everywhere copy can live.
 *
 * `src/lib` and `src/server` were missing from the first version of this list,
 * and `video-deletion.ts` sat there in English through every sweep — the
 * refusal a creator sees when they try to delete somebody else's upload.
 */
const ROOTS = ["src/components", "src/app", "src/lib", "src/server", "src/schemas"];

/**
 * Files that only ever speak to whoever runs the app, not to whoever uses it.
 *
 * `env.ts` refuses to start when the configuration is wrong, which nobody sees
 * unless they are the one deploying it.
 */
const DEVELOPER_FACING = /[\\/]lib[\\/]env\.ts$/;

/** JSX only lives in the first two; the label rules have nothing to say elsewhere. */
const JSX_ROOTS = ["src/components", "src/app"];

/**
 * Words that only ever turn up in English prose.
 *
 * The two-letter ones — "in", "on", "to", "at" — are left out on purpose:
 * each is a syllable of some identifier or class name. "of" is the exception,
 * added the day "1 of 2" shipped in the review header: no identifier has an
 * "of" standing on its own, and that label had no other word in it to catch.
 */
const FUNCTION_WORDS =
  /\b(?:the|this|that|your|you|and|for|with|from|are|were|will|can|not|has|have|been|when|what|which|they|their|only|into|its|does|nothing|somebody|anybody|nobody|every|each|before|after|until|about|there|of)\b/gi;

/** Text between two tags: what a reader sees without any markup around it. */
const JSX_TEXT = />([^<>{}]{12,400})</g;

/**
 * The same, holes and all.
 *
 * `JSX_TEXT` refuses a brace, so one `{count}` anywhere in a node hid the
 * whole node from the sentence rule. This reads the node regardless; the holes
 * are blanked before the words are counted.
 *
 * The `>` has to be a tag's. `JSX_TEXT` never met the `>` of an arrow because
 * what follows one — `setOpen(true)}` and the attributes after it — has a
 * brace in it; this pattern allows braces, and read every `onClick` in the
 * app as a text node until it was told that a `>` after `=` is an arrow and a
 * `>` after a space is a comparison. A tag's follows a name, a quote, a brace
 * or a slash.
 */
const JSX_TEXT_WITH_HOLES = /(?<![=\s])>([^<>]{2,400})</g;

/** One `{…}` hole in a text node, which says nothing about the language. */
const HOLE = /\{[^{}]*\}/g;

/**
 * A quoted string long enough to be a sentence rather than a token.
 *
 * Kept on one line: a template literal holding a quotation mark would
 * otherwise let a match run from one string into the next, and the offender it
 * then reports is a stretch of source rather than anything anybody reads.
 */
const QUOTED = /["`]([^"`\n]{12,400})["`]/g;

/**
 * A short run of text between two tags, allowing an expression on either side.
 *
 * `{icon}\n  New asset\n</Button>` is the shape a button label takes, and the
 * `}` in front of it is why a plain `>text<` pattern never saw one.
 */
const SHORT_LABEL = /[>}]\s*\n?\s*([A-Z][A-Za-z][A-Za-z0-9 ,.'’\-&()/]{1,80}?)\s*\n?\s*[<{]/g;

/** Words that read the same in both languages, or are not words at all. */
const SAME_IN_BOTH =
  /^(?:Video|Email|Timecode|Admin|Worker|Frame Review|Promise|Cho|Tham gia|MP4|WebM|VFR|OK|ID|URL|API)$/;

/** One word of that list on its own, wherever it stands and however it is cased. */
const SAME_WORD = new RegExp(SAME_IN_BOTH.source, "i");

/**
 * Strings that are addressed to a machine rather than to a reader: keyboard
 * keys, HTTP verbs and headers, and PascalCase identifiers.
 */
const TECHNICAL =
  /^(?:Space|Escape|Enter|Backspace|Shift|Control|Alt|Meta|Tab|Home|End|PageUp|PageDown|Arrow(?:Left|Right|Up|Down)|GET|POST|PATCH|PUT|DELETE|OPTIONS|HEAD|Content-Type|Content-Length|Content-Range|Cache-Control|Authorization|[A-Z][a-z]+(?:[A-Z][a-z]+)+)$/;

/** Line endings, whichever way the file happens to be stored. */
const NEWLINE = /\r?\n/;

/** Vietnamese is diacritic-heavy; one is enough to say a string is translated. */
const VIETNAMESE = /[àáâãèéêìíòóôõùúýăđĩũơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;

/** A backtick string, escapes and all. */
const TEMPLATE = /`((?:[^`\\]|\\.)*)`/g;

/** The `${...}` holes in one, which say nothing about the language. */
const INTERPOLATION = /\$\{[^}]*\}/g;

/**
 * A style value rather than a sentence.
 *
 * `translate(${x}px, ${y}px)` and `calc(100% - var(--edge))` read as prose to
 * anything counting words: they have spaces in them and "translate" is nine
 * letters long. A CSS function or a unit is what tells them apart from copy.
 */
const CSS_VALUE =
  /\b(?:calc|clamp|translate|scale|rotate|var|min|max|rgb|hsl|url)\(|--[a-z]|\d\s*(?:px|rem|em|vw|vh|%)/;

/**
 * Whether what is left of a literal is something a person reads.
 *
 * A word here is alphabetic and free of the characters that mark an identifier
 * — a slash, an equals sign, an underscore. So `/videos/?version=` has no
 * words in it, `reminder:` has one, and `Client approved of` has three. Prose
 * is two or more, one of them six letters or longer.
 */
function readsAsProse(text: string): boolean {
  const words = text
    .split(/\s+/)
    .filter((token) => token.length > 0 && !/[/=_${}\\]/.test(token))
    .map((token) => token.replace(/[^A-Za-z]/g, ""))
    .filter((word) => /^[A-Za-z]+$/.test(word));

  return words.length >= 2 && words.some((word) => word.length >= 6);
}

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

/**
 * Source code that a quoted-string pattern picked up by accident.
 *
 * A template literal holding an expression puts arrows, brackets and
 * semicolons inside what looks like a string, and prose never contains those.
 */
const CODE = /=>|\(\)|;|\|\||&&|\.\w+\(|\$\{[^}]*\.[^}]*\}$/;

/**
 * A line whose strings are not addressed to anybody using the app.
 *
 * Matching against somebody else's error text, logging, and the startup check
 * that runs before the app can serve a request at all — `env.ts` talks to
 * whoever is deploying it, in the language the rest of the code is written in.
 */
const NOT_COPY =
  /\.(?:includes|startsWith|endsWith|match|test|replace)\(|console\.|===|!==|logger\./;

function englishIn(text: string): boolean {
  if (VIETNAMESE.test(text) || looksLikeClasses(text) || CODE.test(text)) return false;
  return (text.match(FUNCTION_WORDS) ?? []).length >= 1;
}

describe("the interface", () => {
  it("says nothing to a person in English", () => {
    const offenders: string[] = [];

    for (const root of ROOTS) {
      for (const file of filesUnder(root)) {
        if (DEVELOPER_FACING.test(file)) continue;
        const source = readableParts(readFileSync(file, "utf8"));

        // Prose between tags, joined first: a sentence wrapped by the
        // formatter is still one sentence, and checking it line by line is how
        // three of them survived the sweep that produced this test.
        //
        // Only where there is JSX. In a `.ts` file the same pattern reads a
        // generic — `Pick<TagDocument, …>, after: Pick<` — as a run of text
        // between two tags, which it is not.
        if (file.endsWith(".tsx")) {
          for (const match of source.matchAll(JSX_TEXT)) {
            const text = match[1].replace(/\s+/g, " ").trim();
            if (englishIn(text)) offenders.push(`${file}  ${text.slice(0, 100)}`);
          }
        }

        // Line by line for the quoted strings, so the line itself can say
        // whether what is on it is copy: a string being compared against, or
        // logged, is neither read by anybody nor ours to translate.
        for (const line of source.split(NEWLINE)) {
          if (NOT_COPY.test(line)) continue;
          for (const match of line.matchAll(QUOTED)) {
            const text = match[1];
            // A className is a long quoted string full of short words; none of
            // them are English function words, so it never reaches here.
            if (englishIn(text)) offenders.push(`${file}  ${text.slice(0, 100)}`);
          }
        }
      }
    }

    expect(offenders, "copy still in English").toEqual([]);
  });

  /**
   * The buttons and menu rows the sentence rule cannot see.
   *
   * A label is one or two ASCII words with no function word among them, which
   * is exactly the shape the rule above is blind to. Coming at it from the
   * other side — anything short, ASCII and undiacriticked between two tags —
   * catches those, at the cost of also catching the handful of words that are
   * the same in both languages. Those are named rather than guessed at.
   */
  it("puts no untranslated label on a button either", () => {
    const offenders: string[] = [];

    for (const root of JSX_ROOTS) {
      for (const file of filesUnder(root)) {
        if (!file.endsWith(".tsx")) continue;
        const source = readableParts(readFileSync(file, "utf8"));

        for (const match of source.matchAll(SHORT_LABEL)) {
          const text = match[1].replace(/\s+/g, " ").trim();
          if (VIETNAMESE.test(text) || SAME_IN_BOTH.test(text)) continue;

          const words = text.split(" ");
          if (words.length > 4) continue;
          // Every word alphabetic: a `Promise<T>` or a `1.5×` is not a label.
          if (!words.every((word) => /^[A-Za-z][A-Za-z'’\-&.,()/]*$/.test(word))) continue;

          offenders.push(`${file}  ${text}`);
        }
      }
    }

    expect(offenders, "labels still in English").toEqual([]);
  });

  /**
   * Labels that never become text nodes at all.
   *
   * `{editing ? "Rename" : "Create"}` renders a button's whole label out of a
   * string literal, so neither rule above sees it — and that one shipped.
   *
   * The tell is length. Vietnamese is written one syllable per word, and a
   * syllable that needs six letters almost always needs a diacritic too
   * ("nghiêng", "thường"); English words of that length are ordinary. So an
   * undiacriticked ASCII word of six letters or more, in a component file, is
   * English. Short ones — "Xong", "Tua", "Ngang" — are left to the rules above.
   */
  it("puts no untranslated label inside an expression either", () => {
    const offenders: string[] = [];

    for (const root of JSX_ROOTS) {
      for (const file of filesUnder(root)) {
        if (!file.endsWith(".tsx")) continue;
        const source = readableParts(readFileSync(file, "utf8"));

        for (const line of source.split(/\r?\n/)) {
          // A class list, a `data-` value and a console line are not copy —
          // the last of those goes to whoever is debugging, like the comments.
          if (/className|data-[a-z]|\bfrom\s+"|console\./.test(line)) continue;

          for (const match of line.matchAll(/"([A-Z][A-Za-z][A-Za-z0-9 '’\-&.,()/]{0,60})"/g)) {
            const text = match[1];
            if (VIETNAMESE.test(text) || SAME_IN_BOTH.test(text) || TECHNICAL.test(text)) continue;
            if (!text.split(/[\s\-']/).some((word) => /^[A-Za-z]{6,}$/.test(word))) continue;

            offenders.push(`${file}  ${text}`);
          }
        }
      }
    }

    expect(offenders, "labels in an expression, still in English").toEqual([]);
  });

  /**
   * Copy inside a template literal, anywhere in the codebase.
   *
   * ``Client approved ${versionLabel}`` is a sentence somebody reads in the
   * activity log, and every rule above was blind to it: the sentence rule wants
   * an English function word and there is none, and the label rules only read
   * double-quoted strings in `.tsx`. Six of those survived the sweep, including
   * the title of a notification sent to clients.
   *
   * So: strip the interpolations, and what is left is flagged when it reads as
   * prose — two or more words with a six-letter one among them, on the same
   * length argument as the rule above. A path, a dedupe key or a mongo field is
   * one run of characters with no space in it, and never qualifies.
   */
  it("puts no untranslated sentence in a template literal", () => {
    const offenders: string[] = [];

    for (const root of ROOTS) {
      for (const file of filesUnder(root)) {
        if (DEVELOPER_FACING.test(file)) continue;
        const source = readableParts(readFileSync(file, "utf8"));

        for (const line of source.split(NEWLINE)) {
          if (NOT_COPY.test(line)) continue;

          for (const match of line.matchAll(TEMPLATE)) {
            const text = match[1].replace(INTERPOLATION, " ");
            if (VIETNAMESE.test(text) || SAME_IN_BOTH.test(text.trim())) continue;
            if (CSS_VALUE.test(text) || !readsAsProse(text)) continue;

            offenders.push(`${file}  ${text.trim().slice(0, 100)}`);
          }
        }
      }
    }

    expect(offenders, "sentences in a template literal, still in English").toEqual([]);
  });

  /**
   * Text that shares its node with an expression.
   *
   * `{count} waiting on you` and `{position} of {total}` both shipped, and
   * every rule above had a reason not to see them. The sentence rule refuses a
   * run of text with a brace in it, so one hole hid the whole node; the label
   * rule wants a capital letter right after the `}`, and what follows a count
   * is lowercase; the two string rules read quotes, and a text node has none.
   *
   * So: the node with its holes blanked, read two ways. For a function word,
   * as any sentence is — that is "waiting on you". And, as the expression rule
   * reads a label, for an undiacriticked word six letters long — "items",
   * "waiting" — which is what a count is followed by when there is no function
   * word to find. A node with no hole is the sentence rule's, and left to it.
   */
  it("puts no untranslated text beside an expression either", () => {
    const offenders: string[] = [];

    for (const root of JSX_ROOTS) {
      for (const file of filesUnder(root)) {
        if (!file.endsWith(".tsx")) continue;
        const source = readableParts(readFileSync(file, "utf8"));

        for (const match of source.matchAll(JSX_TEXT_WITH_HOLES)) {
          if (!match[1].includes("{")) continue;
          // With the holes gone, what is left of `{items.map((item) => ` is
          // an arrow, and `englishIn` already tells code from copy.
          const text = match[1].replace(HOLE, " ").replace(/\s+/g, " ").trim();
          if (!text || VIETNAMESE.test(text) || SAME_IN_BOTH.test(text)) continue;
          // A generic's `>` gets in here too — `useRef<HTMLDivElement>(null);`
          // — and what follows it is code, which has a semicolon, an arrow or
          // a call in it; copy has none of those and is not a class list.
          if (CODE.test(text) || looksLikeClasses(text)) continue;
          // A brace left after the blanking means the holes did not balance:
          // the `>` was a generic's, and what follows is a function body. An
          // equals sign or a semicolon says the same; copy has neither.
          if (/[{}=;]/.test(text)) continue;

          const longWord = text
            .split(/[\s\-']/)
            .some(
              (word) =>
                /^[A-Za-z]{6,}$/.test(word) && !TECHNICAL.test(word) && !SAME_WORD.test(word),
            );
          if (englishIn(text) || longWord) offenders.push(`${file}  ${text.slice(0, 100)}`);
        }
      }
    }

    expect(offenders, "text beside an expression, still in English").toEqual([]);
  });

  /**
   * The sentences the server refuses in.
   *
   * Every rule above asks whether a string looks English. This one asks the
   * opposite of a much smaller set, and that is what makes it strong: a string
   * handed to an error constructor, a zod validator, a notification or an
   * activity summary is always a sentence somebody reads, so it must carry a
   * Vietnamese diacritic. Nothing about word lists or sentence shape comes
   * into it.
   *
   * It exists because a whole class went unnoticed for as long as the file
   * did: "Enter a valid email address" on the sign-in form, which renders
   * `issue.message` straight under the field, and "Something went wrong" as
   * the body of every 500. Neither carries a word from FUNCTION_WORDS, and
   * neither is JSX, so five rules looked straight past them.
   */
  it("refuses, warns and notifies in Vietnamese", () => {
    const STRING = String.raw`(["'\x60])((?:[^\\]|\\.)*?)\1`;
    const SITES: Array<[string, string]> = [
      // Both halves of the same sentence: the server's error and the one the
      // client invents when a refusal arrives with no body to read.
      ["an error", String.raw`new (?:AppError|ApiClientError)\(\s*[^,]+,\s*` + STRING],
      [
        "a refusal",
        String.raw`\b(?:badRequest|notFound|conflict|forbidden|unauthorized|validationFailed|payloadTooLarge|rateLimited)\(\s*(?:[A-Za-z_.]+,\s*)?` +
          STRING,
      ],
      ["a validator", String.raw`\.(?:email|url|uuid|guid|ip|base64|jwt|iso)\(\s*` + STRING],
      [
        "a validator",
        String.raw`\.(?:min|max|length|regex|refine|superRefine|nonempty|startsWith|endsWith)\([^)]*?,\s*` +
          STRING,
      ],
    ];
    // A notification's own words. Read line by line rather than as "the string
    // after the colon", because the value is not always one: a decision that
    // can go two ways writes `title: approved ? "..." : "..."`, and the first
    // version of this rule looked straight past both of them.
    //
    // One word can be a key rather than a sentence — a Mongo index is declared
    // with `title: "text"` — so a line here counts once it has two words to
    // read.
    const PROSE_LINE = /^\s*(?:title|body|summary):/;
    const EVERY_STRING = new RegExp(STRING, "g");

    const offenders: string[] = [];

    for (const root of ROOTS) {
      for (const file of filesUnder(root)) {
        if (DEVELOPER_FACING.test(file)) continue;
        const source = readableParts(readFileSync(file, "utf8"));

        /** A sentence read by a person, or something that only looks like one. */
        const readable = (text: string, minimumWords: number) => {
          if (VIETNAMESE.test(text)) return null;
          // A template whose words all live in its holes says nothing here.
          const bare = text.replace(INTERPOLATION, " ").trim();
          if (!/[A-Za-z]{2}/.test(bare)) return null;
          if (bare.split(/\s+/).filter(Boolean).length < minimumWords) return null;
          return bare;
        };

        for (const [what, pattern] of SITES) {
          for (const match of source.matchAll(new RegExp(pattern, "g"))) {
            const bare = readable(match[2] ?? "", 1);
            if (!bare) continue;
            // Logging and comparisons are not addressed to anybody using the app.
            const line = source.slice(0, match.index).split(NEWLINE).pop() ?? "";
            if (NOT_COPY.test(line)) continue;

            offenders.push(`${file}  ${what}: ${bare.slice(0, 80)}`);
          }
        }

        for (const line of source.split(NEWLINE)) {
          if (!PROSE_LINE.test(line) || NOT_COPY.test(line)) continue;
          for (const match of line.matchAll(EVERY_STRING)) {
            const bare = readable(match[2] ?? "", 2);
            if (bare) offenders.push(`${file}  a notification: ${bare.slice(0, 80)}`);
          }
        }
      }
    }

    expect(offenders, "the server still says these in English").toEqual([]);
  });
});

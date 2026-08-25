import "server-only";
import mammoth from "mammoth";
import { AppError, ERROR_CODES } from "@/lib/errors";
import { logger } from "@/lib/logger";

/**
 * Turning a Word document into something that can be read and commented on.
 *
 * The document is extracted once, when it is uploaded, and stored as an ordered
 * list of plain-text blocks. Everything downstream reads that list: the screen
 * renders it, and a comment anchors to a block index and a character range
 * inside it.
 *
 * Extracting once rather than on every view is what makes the anchors mean
 * anything. If the text were re-parsed each time the page loaded, a change in
 * the parser — or in mammoth — could shift every offset in every comment ever
 * left, silently, and there would be nothing to compare against.
 *
 * The blocks are plain text on purpose. Bold and italics survive in the
 * original file, which stays downloadable, but a paragraph rendered as one text
 * node means a browser selection offset *is* the character offset. Anchoring
 * across nested inline elements is where this kind of feature usually starts
 * quietly pointing at the wrong words.
 */

export type ScriptBlockType = "h1" | "h2" | "h3" | "p" | "li";

export interface ScriptBlock {
  type: ScriptBlockType;
  text: string;
}

export interface ExtractedScript {
  blocks: ScriptBlock[];
  /** Characters across every block, for the size guard and for the fields panel. */
  characterCount: number;
}

/**
 * How much text is kept.
 *
 * The blocks live on the asset document, and MongoDB stops at 16 MB. A feature
 * screenplay is well under a megabyte of text; anything past this is not a
 * script, and truncating quietly would be worse than refusing.
 */
const MAX_CHARACTERS = 2_000_000;

const BLOCK_PATTERN = /<(h[1-6]|p|li)\b[^>]*>([\s\S]*?)<\/\1>/gi;

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, entity: string) => {
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[entity.toLowerCase()] ?? whole;
  });
}

function headingLevel(tag: string): ScriptBlockType {
  const level = Number.parseInt(tag.slice(1), 10);
  if (level <= 1) return "h1";
  if (level === 2) return "h2";
  return "h3";
}

/**
 * Splits mammoth's HTML into blocks of plain text.
 *
 * mammoth emits a flat run of block elements, so this does not need to be a
 * general HTML parser and deliberately is not one: it takes the block tags it
 * knows, strips whatever inline markup is inside them, and ignores the rest.
 */
export function blocksFromHtml(html: string): ScriptBlock[] {
  const blocks: ScriptBlock[] = [];

  for (const match of html.matchAll(BLOCK_PATTERN)) {
    const tag = match[1].toLowerCase();
    const text = decodeEntities(
      match[2]
        // A line break inside a paragraph is still that paragraph.
        .replace(/<br\s*\/?>/gi, " ")
        .replace(/<[^>]+>/g, ""),
    )
      .replace(/\s+/g, " ")
      .trim();

    // An empty paragraph is spacing in Word, not content, and would give a
    // comment somewhere to anchor to that the reader cannot see.
    if (text.length === 0) continue;

    blocks.push({ type: tag.startsWith("h") ? headingLevel(tag) : (tag as ScriptBlockType), text });
  }

  return blocks;
}

export async function extractScript(absolutePath: string): Promise<ExtractedScript> {
  let html: string;
  try {
    const result = await mammoth.convertToHtml({ path: absolutePath });
    html = result.value;
    // Style warnings are the normal case for a document written anywhere but
    // Word itself, and cost nothing; they are not worth failing an upload over.
    if (result.messages.length > 0) {
      logger.info({
        action: "script.extract",
        resultCode: "WITH_MESSAGES",
        message: result.messages
          .slice(0, 3)
          .map((entry) => entry.message)
          .join("; "),
      });
    }
  } catch {
    throw new AppError(
      ERROR_CODES.MEDIA_PROBE_FAILED,
      "This file could not be read as a Word document",
      422,
    );
  }

  const blocks = blocksFromHtml(html);
  if (blocks.length === 0) {
    throw new AppError(ERROR_CODES.MEDIA_PROBE_FAILED, "This document has no text in it", 422);
  }

  const characterCount = blocks.reduce((total, block) => total + block.text.length, 0);
  if (characterCount > MAX_CHARACTERS) {
    throw new AppError(
      ERROR_CODES.MEDIA_PROBE_FAILED,
      "This document is too long to review here",
      422,
    );
  }

  return { blocks, characterCount };
}

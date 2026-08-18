/**
 * RFC 7233 single-range parsing for video streaming.
 *
 * Only one range per request is honoured: browsers use a single range for
 * media seeking, and multipart/byteranges responses are not worth the
 * complexity here. A multi-range header is treated as "no range".
 */

export interface ByteRange {
  start: number;
  end: number;
  /** Inclusive length: `end - start + 1`. */
  length: number;
}

export type RangeParseResult =
  | { kind: "none" }
  | { kind: "satisfiable"; range: ByteRange }
  | { kind: "unsatisfiable" };

export function parseRangeHeader(
  header: string | null | undefined,
  totalSize: number,
): RangeParseResult {
  if (!header) return { kind: "none" };
  if (!Number.isFinite(totalSize) || totalSize < 0) return { kind: "unsatisfiable" };

  const match = /^bytes=(.*)$/i.exec(header.trim());
  if (!match) return { kind: "none" };

  const spec = match[1].trim();
  if (!spec || spec.includes(",")) return { kind: "none" };

  const parts = /^(\d*)-(\d*)$/.exec(spec);
  if (!parts) return { kind: "none" };

  const [, rawStart, rawEnd] = parts;
  if (rawStart === "" && rawEnd === "") return { kind: "none" };

  // An empty resource can satisfy no byte range at all.
  if (totalSize === 0) return { kind: "unsatisfiable" };

  let start: number;
  let end: number;

  if (rawStart === "") {
    // Suffix form: `bytes=-500` means the final 500 bytes.
    const suffixLength = Number(rawEnd);
    if (!Number.isFinite(suffixLength)) return { kind: "none" };
    if (suffixLength <= 0) return { kind: "unsatisfiable" };
    start = Math.max(0, totalSize - suffixLength);
    end = totalSize - 1;
  } else {
    start = Number(rawStart);
    if (!Number.isFinite(start)) return { kind: "none" };
    if (start >= totalSize) return { kind: "unsatisfiable" };
    end = rawEnd === "" ? totalSize - 1 : Number(rawEnd);
    if (!Number.isFinite(end)) return { kind: "none" };
    // A range that overshoots the end is clamped, per spec.
    end = Math.min(end, totalSize - 1);
    if (end < start) return { kind: "unsatisfiable" };
  }

  return { kind: "satisfiable", range: { start, end, length: end - start + 1 } };
}

export function contentRangeHeader(range: ByteRange, totalSize: number): string {
  return `bytes ${range.start}-${range.end}/${totalSize}`;
}

export function unsatisfiedContentRangeHeader(totalSize: number): string {
  return `bytes */${totalSize}`;
}

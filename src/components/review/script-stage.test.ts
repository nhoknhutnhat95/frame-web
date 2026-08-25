import { describe, expect, it } from "vitest";
import { segmentsFor } from "@/components/review/script-stage";

/**
 * Splitting a paragraph around the comments anchored inside it.
 *
 * This is the part that decides which words get highlighted, so every case
 * below is one where being wrong shows the reader the wrong text rather than
 * failing: an off-by-one drops a character out of the mark, an unsorted anchor
 * reverses two highlights, and an overlap nests marks nobody can read.
 */

const anchor = (start: number, end: number, id = "c1", isSelected = false) => ({
  commentId: id,
  anchor: { blockIndex: 0, start, end, quote: "" },
  isSelected,
});

describe("segmentsFor", () => {
  it("returns the whole line when nothing is anchored in it", () => {
    expect(segmentsFor("A quiet beach.", [])).toEqual([
      { text: "A quiet beach.", commentId: null, isSelected: false },
    ]);
  });

  it("cuts the highlighted stretch out of the middle", () => {
    const segments = segmentsFor("The logo lands late.", [anchor(4, 8)]);
    expect(segments.map((s) => s.text)).toEqual(["The ", "logo", " lands late."]);
    expect(segments[1].commentId).toBe("c1");
  });

  it("keeps a highlight that starts at the very beginning", () => {
    const segments = segmentsFor("Scene one.", [anchor(0, 5)]);
    expect(segments.map((s) => s.text)).toEqual(["Scene", " one."]);
    expect(segments[0].commentId).toBe("c1");
  });

  it("keeps a highlight that runs to the end", () => {
    const segments = segmentsFor("Cut to black", [anchor(7, 12)]);
    expect(segments.map((s) => s.text)).toEqual(["Cut to ", "black"]);
    expect(segments[1].commentId).toBe("c1");
  });

  it("orders highlights by where they start, not by when they arrived", () => {
    const segments = segmentsFor("one two three", [anchor(8, 13, "late"), anchor(0, 3, "early")]);
    expect(segments.map((s) => s.commentId)).toEqual(["early", null, "late"]);
  });

  it("clips rather than nests when two people highlight the same sentence", () => {
    // The second anchor overlaps the first. It is trimmed to start where the
    // first ends, so both comments stay visible and neither produces a mark
    // inside a mark — which renders as a stack of tints nobody can read.
    // Dropping the second outright would be simpler and would lose somebody's
    // comment from the page it is about.
    const segments = segmentsFor("a shared sentence", [
      anchor(2, 8, "first"),
      anchor(5, 12, "second"),
    ]);

    const marked = segments.filter((s) => s.commentId != null);
    expect(marked.map((s) => s.commentId)).toEqual(["first", "second"]);

    // Adjacent, never overlapping, and the line survives intact.
    expect(marked.map((s) => s.text)).toEqual(["shared", " sen"]);
    expect(segments.map((s) => s.text).join("")).toBe("a shared sentence");
  });

  it("never loses or invents a character", () => {
    const text = "Mặt trời nhô lên khỏi mặt nước.";
    for (const anchors of [[], [anchor(0, 4)], [anchor(5, 9), anchor(13, 16, "b")]]) {
      expect(segmentsFor(text, anchors).map((s) => s.text).join("")).toBe(text);
    }
  });

  it("clamps an anchor that points past the end of a rewritten line", () => {
    // A later version can be shorter than the one a comment was left on. The
    // mark lands on what is there instead of throwing or reading past it.
    const segments = segmentsFor("short", [anchor(2, 99)]);
    expect(segments.map((s) => s.text).join("")).toBe("short");
    expect(segments.some((s) => s.commentId === "c1")).toBe(true);
  });

  it("ignores an anchor with nothing in it", () => {
    expect(segmentsFor("unchanged", [anchor(3, 3)])).toEqual([
      { text: "unchanged", commentId: null, isSelected: false },
    ]);
  });

  it("marks the selected comment apart from the rest", () => {
    const segments = segmentsFor("one two", [anchor(0, 3, "a", true), anchor(4, 7, "b", false)]);
    expect(segments.find((s) => s.commentId === "a")?.isSelected).toBe(true);
    expect(segments.find((s) => s.commentId === "b")?.isSelected).toBe(false);
  });
});

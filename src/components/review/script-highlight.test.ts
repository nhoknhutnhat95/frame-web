// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { highlightForTest } from "@/components/review/script-stage";

/**
 * Marking the commented stretches of a rendered paragraph.
 *
 * The paragraph is not ours: `docx-preview` writes it, complete with the bold
 * and italic runs Word put there. So a highlight cannot be produced by slicing
 * a string — it has to be cut into a DOM that already has structure, which is
 * where this kind of feature usually starts pointing at the wrong words.
 */

function paragraph(html: string): HTMLElement {
  const element = document.createElement("p");
  element.innerHTML = html;
  return element;
}

const anchor = (start: number, end: number, id = "c1", isSelected = false) => ({
  commentId: id,
  start,
  end,
  isSelected,
});

describe("highlighting a rendered paragraph", () => {
  it("marks exactly the characters the anchor names", () => {
    const block = paragraph("The quick brown fox");
    highlightForTest(block, [anchor(4, 9)]);

    expect(block.querySelectorAll("mark")).toHaveLength(1);
    expect(block.querySelector("mark")!.textContent).toBe("quick");
    // Nothing else moved.
    expect(block.textContent).toBe("The quick brown fox");
  });

  it("counts across the formatting Word put in the paragraph", () => {
    // Offsets are character offsets in the visible text, not in the markup —
    // the run boundaries are invisible to a reader making a selection.
    const block = paragraph("Fade in on <strong>a beach</strong> at dawn");
    // "a beach" begins at 11 in the visible text, which is inside the run.
    highlightForTest(block, [anchor(11, 18)]);

    expect(block.textContent).toBe("Fade in on a beach at dawn");
    expect([...block.querySelectorAll("mark")].map((mark) => mark.textContent).join("")).toBe(
      "a beach",
    );
    // And the emphasis it fell inside survives being cut.
    expect(block.querySelector("strong")).not.toBeNull();
  });

  it("splits a stretch that spans two runs into a mark in each", () => {
    const block = paragraph("<em>Wide</em> shot");
    highlightForTest(block, [anchor(2, 8)]);

    const marks = [...block.querySelectorAll("mark")];
    expect(marks.map((mark) => mark.textContent).join("")).toBe("de sho");
    expect(marks.length).toBeGreaterThan(1);
    expect(block.textContent).toBe("Wide shot");
  });

  it("clips an overlap rather than nesting one mark inside another", () => {
    const block = paragraph("The quick brown fox");
    highlightForTest(block, [anchor(0, 9, "a"), anchor(4, 15, "b")]);

    // The second starts inside the first, so it takes what is left of it.
    expect(block.querySelector("mark mark")).toBeNull();
    const byComment = [...block.querySelectorAll("mark")].map((mark) => [
      mark.dataset.commentId,
      mark.textContent,
    ]);
    expect(byComment).toEqual([
      ["a", "The quick"],
      ["b", " brown"],
    ]);
  });

  it("ignores an anchor that reaches past the end of the paragraph", () => {
    const block = paragraph("Short");
    highlightForTest(block, [anchor(2, 500)]);

    // Whatever is there is marked, and nothing is invented past it.
    expect(block.querySelector("mark")!.textContent).toBe("ort");
    expect(block.textContent).toBe("Short");
  });

  it("says which mark is the selected one", () => {
    const block = paragraph("The quick brown fox");
    highlightForTest(block, [anchor(0, 3, "a", false), anchor(4, 9, "b", true)]);

    const marks = [...block.querySelectorAll("mark")];
    expect(marks[0].className).toContain("bg-warning/25");
    expect(marks[1].className).toContain("bg-warning/50");
  });
});

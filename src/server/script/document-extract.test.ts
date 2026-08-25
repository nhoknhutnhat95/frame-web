import { describe, expect, it } from "vitest";
import { blocksFromHtml } from "@/server/script/document-extract";

/**
 * Splitting a document into the blocks a comment can be anchored to.
 *
 * Every one of these is a case where getting it wrong points a saved comment at
 * the wrong words rather than failing loudly: an inline tag left in the text
 * shifts every offset after it, an empty paragraph adds a block the reader
 * cannot see, and a mangled entity changes the length of the line.
 */

describe("blocksFromHtml", () => {
  it("keeps headings and paragraphs in the order they were written", () => {
    const blocks = blocksFromHtml("<h1>Scene one</h1><p>A beach.</p><h2>Scene two</h2>");
    expect(blocks).toEqual([
      { type: "h1", text: "Scene one" },
      { type: "p", text: "A beach." },
      { type: "h2", text: "Scene two" },
    ]);
  });

  it("strips inline markup, because an offset has to be a character offset", () => {
    const blocks = blocksFromHtml("<p>The <strong>logo</strong> lands at <em>0:25</em>.</p>");
    expect(blocks[0].text).toBe("The logo lands at 0:25.");
  });

  it("drops the empty paragraphs Word uses as spacing", () => {
    // A block with nothing in it is somewhere to anchor a comment that the
    // reader cannot see or scroll to.
    const blocks = blocksFromHtml("<p>One</p><p></p><p>   </p><p>Two</p>");
    expect(blocks.map((block) => block.text)).toEqual(["One", "Two"]);
  });

  it("decodes entities, which change the length of the line", () => {
    const blocks = blocksFromHtml("<p>Tom &amp; Jerry &#8212; &quot;go&quot;</p>");
    expect(blocks[0].text).toBe('Tom & Jerry — "go"');
  });

  it("treats a line break inside a paragraph as part of that paragraph", () => {
    const blocks = blocksFromHtml("<p>First line<br />second line</p>");
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe("First line second line");
  });

  it("collapses runs of whitespace so an offset is stable", () => {
    const blocks = blocksFromHtml("<p>  spaced   out  \n  words </p>");
    expect(blocks[0].text).toBe("spaced out words");
  });

  it("keeps list items as their own blocks", () => {
    const blocks = blocksFromHtml("<ul><li>Wide shot</li><li>Close on hands</li></ul>");
    expect(blocks).toEqual([
      { type: "li", text: "Wide shot" },
      { type: "li", text: "Close on hands" },
    ]);
  });

  it("ignores markup it does not recognise rather than inventing a block", () => {
    const blocks = blocksFromHtml("<table><tr><td>x</td></tr></table><p>Real text</p>");
    expect(blocks).toEqual([{ type: "p", text: "Real text" }]);
  });

  it("returns nothing for an empty document", () => {
    expect(blocksFromHtml("")).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import { attachmentDisposition } from "@/server/http/stream";

/**
 * The download filename header.
 *
 * `Content-Disposition` is a Latin-1 header, and almost every title in this
 * product has diacritics in it. Getting this wrong does not fail loudly — the
 * browser saves the file under a mangled name, or the header parses short and
 * the rest of the title is read as syntax.
 */
describe("the attachment filename", () => {
  it("carries a plain name in both forms", () => {
    expect(attachmentDisposition("cut.mp4")).toBe(
      "attachment; filename=\"cut.mp4\"; filename*=UTF-8''cut.mp4",
    );
  });

  it("keeps the real name in the encoded form and folds the fallback to ASCII", () => {
    const header = attachmentDisposition("Bộc Phát.mp4");
    expect(header).toContain('filename="B_c Ph_t.mp4"');
    expect(header).toContain("filename*=UTF-8''B%E1%BB%99c%20Ph%C3%A1t.mp4");
  });

  it("neutralises a quote that would end the header early", () => {
    // Without this the browser reads everything after the quote as parameters.
    const header = attachmentDisposition('a".mp4');
    expect(header).toContain('filename="a_.mp4"');
    expect(header.match(/"/g)).toHaveLength(2);
  });

  it("neutralises a backslash, which escapes the closing quote", () => {
    expect(attachmentDisposition("a\\.mp4")).toContain('filename="a_.mp4"');
  });

  it("does not let a newline split the header", () => {
    const header = attachmentDisposition("a\r\nX-Evil: 1.mp4");
    expect(header).not.toContain("\n");
    expect(header).not.toContain("\r");
  });
});

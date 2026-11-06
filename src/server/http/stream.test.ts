import { createReadStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { ACCEPTED_EXTENSIONS } from "@/lib/media-kind";
import { contentTypeForExtension, webStreamFrom } from "@/server/http/stream";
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

describe("the content type a stored file is served as", () => {
  it("names every accepted extension, not only the video ones", () => {
    // This list held three entries while the app only accepted video. An MP3
    // served as application/octet-stream is one a browser downloads instead of
    // playing, and the player would simply never start.
    for (const extension of ACCEPTED_EXTENSIONS) {
      expect(contentTypeForExtension(extension)).not.toBe("application/octet-stream");
    }
  });

  it("serves audio and images as themselves", () => {
    expect(contentTypeForExtension("mp3")).toBe("audio/mpeg");
    expect(contentTypeForExtension("wav")).toBe("audio/wav");
    expect(contentTypeForExtension("png")).toBe("image/png");
    expect(contentTypeForExtension("jpg")).toBe("image/jpeg");
  });

  it("falls back for anything it does not store", () => {
    expect(contentTypeForExtension("exe")).toBe("application/octet-stream");
  });
});

/**
 * A file handed to a client as a response body (D164).
 *
 * The browser goes away part-way through all the time — a seek, a quality
 * switch, a closed tab — and a chunk of the file can already be on its way
 * when it does. `Readable.toWeb` enqueued that chunk anyway, and the enqueue
 * threw ERR_INVALID_STATE out of a stream event, which production logged as an
 * uncaughtException for every one.
 */
describe("a file streamed to a client", () => {
  async function readAll(stream: ReadableStream<Uint8Array>): Promise<Buffer> {
    const parts: Uint8Array[] = [];
    const reader = stream.getReader();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      parts.push(value);
    }
    return Buffer.concat(parts);
  }

  const turn = () => new Promise((resolve) => setImmediate(resolve));

  it("hands on every byte, in order, and ends", async () => {
    const chunks = ["Bản ", "dựng ", "cuối"].map((text) => Buffer.from(text));
    expect((await readAll(webStreamFrom(Readable.from(chunks)))).toString()).toBe("Bản dựng cuối");
  });

  it("hands on a real file whole", async () => {
    const directory = await mkdtemp(path.join(tmpdir(), "stream-"));
    try {
      const bytes = Buffer.alloc(300 * 1024 + 7, 0);
      for (let index = 0; index < bytes.length; index += 1) bytes[index] = index % 251;
      const file = path.join(directory, "original.mp4");
      await writeFile(file, bytes);

      const received = await readAll(webStreamFrom(createReadStream(file)));
      expect(received.equals(bytes)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("drops a chunk that arrives after the client has gone, rather than throwing", async () => {
    const source = new Readable({ read() {} });
    const reader = webStreamFrom(source).getReader();
    source.push(Buffer.from("đầu"));
    await reader.read();
    await reader.cancel();
    // Nothing more is read for somebody who has gone.
    expect(source.destroyed).toBe(true);

    // A read that was already on its way when the browser went.
    expect(() => source.emit("data", Buffer.from("muộn"))).not.toThrow();
  });

  it("drops a chunk that comes out while the file is being closed", async () => {
    const source = new Readable({ read() {} });
    const reader = webStreamFrom(source).getReader();
    source.push(Buffer.from("đầu"));
    await reader.read();
    // The stream is closed by now, and a flowing file can still emit as it is
    // torn down.
    const destroy = source.destroy.bind(source);
    source.destroy = (error?: Error) => {
      source.emit("data", Buffer.from("muộn"));
      return destroy(error);
    };

    await expect(reader.cancel()).resolves.toBeUndefined();
  });

  it("stops reading the file the moment the client goes away", () => {
    const leaving = new AbortController();
    const source = new Readable({ read() {} });
    webStreamFrom(source, leaving.signal);

    leaving.abort();

    expect(source.destroyed).toBe(true);
  });

  it("reads no further ahead of the client than the chunk it has not taken", async () => {
    const source = new Readable({ read() {} });
    const reader = webStreamFrom(source).getReader();
    source.push(Buffer.from("một"));
    await turn();
    expect(source.isPaused()).toBe(true);

    await reader.read();
    expect(source.isPaused()).toBe(false);
  });

  it("fails the response when the file cannot be read", async () => {
    const source = new Readable({ read() {} });
    const reader = webStreamFrom(source).getReader();
    source.destroy(new Error("Ổ đĩa không đọc được"));

    await expect(reader.read()).rejects.toThrow("Ổ đĩa không đọc được");
  });

  it("fails the response when the file stops before its end, rather than hanging", async () => {
    const source = new Readable({ read() {} });
    const reader = webStreamFrom(source).getReader();
    source.destroy();

    await expect(reader.read()).rejects.toThrow("chưa tới cuối");
  });
});

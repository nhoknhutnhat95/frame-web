// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { READING_SHOWN_AFTER_MS, useFileReading } from "@/hooks/use-file-reading";
import type { CodecNotice } from "@/lib/media-probe";

/**
 * A chosen file is read before its dialog opens (D155), so the dialog opens
 * once, whole, with what the read found — and a slow read says so meanwhile.
 */

const { describeCodec } = vi.hoisted(() => ({ describeCodec: vi.fn() }));
vi.mock("@/lib/media-probe", () => ({ describeCodec }));

afterEach(() => {
  cleanup();
  describeCodec.mockReset();
  vi.useRealTimers();
});

const file = new File(["x"], "cut.mov", { type: "video/quicktime" });
const notice: CodecNotice = { verdict: "transcode", message: "Tệp QuickTime (.mov)…" };

function Reader({
  onRead,
  transcode = true,
}: {
  onRead: (file: File, notice: CodecNotice | null) => void;
  transcode?: boolean;
}) {
  const { readingName, read } = useFileReading(onRead, transcode);
  return (
    <div>
      <button type="button" onClick={() => read(file)}>
        Chọn
      </button>
      <button type="button" onClick={() => read(file, { atOnce: true })}>
        Thả
      </button>
      {readingName ? <p>Đang đọc {readingName}</p> : null}
    </div>
  );
}

/** A read that finishes when the test says. */
function slowRead() {
  let finish: (value: CodecNotice | null) => void = () => {};
  let fail: (error: Error) => void = () => {};
  describeCodec.mockReturnValue(
    new Promise<CodecNotice | null>((resolve, reject) => {
      finish = resolve;
      fail = reject;
    }),
  );
  return {
    finish: (value: CodecNotice | null) => act(async () => finish(value)),
    fail: (error: Error) => act(async () => fail(error)),
  };
}

describe("reading a chosen file", () => {
  it("opens nothing until it has been read, then hands over what was found", async () => {
    const read = slowRead();
    const onRead = vi.fn();
    render(<Reader onRead={onRead} />);

    fireEvent.click(screen.getByRole("button", { name: "Chọn" }));
    expect(onRead).not.toHaveBeenCalled();

    await read.finish(notice);
    expect(onRead).toHaveBeenCalledWith(file, notice);
  });

  it("says nothing of a read too quick to notice", async () => {
    vi.useFakeTimers();
    const read = slowRead();
    render(<Reader onRead={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Chọn" }));
    act(() => vi.advanceTimersByTime(READING_SHOWN_AFTER_MS - 1));
    expect(screen.queryByText(/Đang đọc/)).toBeNull();
    await read.finish(null);
    act(() => vi.advanceTimersByTime(READING_SHOWN_AFTER_MS));

    expect(screen.queryByText(/Đang đọc/)).toBeNull();
  });

  it("names a slow read until it is done", async () => {
    vi.useFakeTimers();
    const read = slowRead();
    const onRead = vi.fn();
    render(<Reader onRead={onRead} />);

    fireEvent.click(screen.getByRole("button", { name: "Chọn" }));
    act(() => vi.advanceTimersByTime(READING_SHOWN_AFTER_MS));
    expect(screen.getByText("Đang đọc cut.mov")).toBeTruthy();
    expect(onRead).not.toHaveBeenCalled();

    await read.finish(notice);
    expect(screen.queryByText(/Đang đọc/)).toBeNull();
    expect(onRead).toHaveBeenCalledWith(file, notice);
  });

  it("names a dropped file at once, in the box that invited it, until it is read", async () => {
    vi.useFakeTimers();
    const read = slowRead();
    const onRead = vi.fn();
    render(<Reader onRead={onRead} />);

    fireEvent.click(screen.getByRole("button", { name: "Thả" }));
    // No wait: the box is on screen already, and a gap would be a blank.
    expect(screen.getByText("Đang đọc cut.mov")).toBeTruthy();

    await read.finish(notice);
    expect(screen.queryByText(/Đang đọc/)).toBeNull();
    expect(onRead).toHaveBeenCalledWith(file, notice);
  });

  it("goes on with a file that could not be read", async () => {
    const read = slowRead();
    const onRead = vi.fn();
    render(<Reader onRead={onRead} />);

    fireEvent.click(screen.getByRole("button", { name: "Chọn" }));
    await read.fail(new Error("unreadable"));

    expect(onRead).toHaveBeenCalledWith(file, null);
  });

  it("reads it in the server's terms, so the notice says what will happen (D162)", async () => {
    const read = slowRead();
    const { rerender } = render(<Reader onRead={vi.fn()} transcode={false} />);

    fireEvent.click(screen.getByRole("button", { name: "Chọn" }));
    expect(describeCodec).toHaveBeenLastCalledWith(file, { transcode: false });
    await read.finish(null);

    rerender(<Reader onRead={vi.fn()} transcode />);
    fireEvent.click(screen.getByRole("button", { name: "Chọn" }));
    expect(describeCodec).toHaveBeenLastCalledWith(file, { transcode: true });
    await read.finish(null);
  });
});

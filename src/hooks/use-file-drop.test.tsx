// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DRAG_GONE_MS, useFileDrop } from "@/hooks/use-file-drop";
import { BOARD_DRAG_MIME } from "@/lib/board-drag";

/**
 * Files dropped from the computer anywhere on the page (D155).
 *
 * What D074 lacked: a drop counts wherever it lands, and the invitation goes
 * however the drag ends. Every drag here is started on one element and ended
 * on another, as a hand does it — never fired at one chosen spot.
 */

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function Page({
  enabled = true,
  withDialog = false,
  onFiles,
}: {
  enabled?: boolean;
  withDialog?: boolean;
  onFiles: (files: File[]) => void;
}) {
  const inviting = useFileDrop({ enabled, onFiles });
  return (
    <div>
      <header data-testid="header">Dự án</header>
      <main data-testid="board">
        <p data-testid="card">Phim quảng cáo</p>
        <input type="file" data-testid="file-input" />
      </main>
      {withDialog ? <div role="dialog">Hộp thoại</div> : null}
      {inviting ? <p>Thả để tải lên</p> : null}
    </div>
  );
}

const file = new File(["x"], "cut.mp4", { type: "video/mp4" });

/** A drag event as the browser sends one, carrying `types` and maybe `files`. */
function drag(
  target: Element,
  type: "dragenter" | "dragover" | "dragleave" | "drop",
  init: { types?: string[]; files?: File[]; clientX?: number; clientY?: number } = {},
) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const dataTransfer = {
    types: init.types ?? ["Files"],
    files: init.files ?? [],
    dropEffect: "none",
  };
  Object.defineProperties(event, {
    dataTransfer: { value: dataTransfer },
    relatedTarget: { value: null },
    clientX: { value: init.clientX ?? 200 },
    clientY: { value: init.clientY ?? 200 },
  });
  act(() => {
    target.dispatchEvent(event);
  });
  return { event, dataTransfer };
}

const invitation = () => screen.queryByText("Thả để tải lên");

describe("files dropped on the page", () => {
  it("invites the drop the moment files are over any part of it", () => {
    render(<Page onFiles={vi.fn()} />);

    const { event, dataTransfer } = drag(screen.getByTestId("header"), "dragenter");

    expect(invitation()).not.toBeNull();
    // Without this the browser refuses the drop, or opens the file itself.
    expect(event.defaultPrevented).toBe(true);
    expect(dataTransfer.dropEffect).toBe("copy");
  });

  it("takes files let go anywhere, wherever the drag was first seen", () => {
    const onFiles = vi.fn();
    render(<Page onFiles={onFiles} />);

    drag(screen.getByTestId("header"), "dragenter");
    drag(screen.getByTestId("board"), "dragover");
    const { event } = drag(screen.getByTestId("card"), "drop", { files: [file] });

    expect(event.defaultPrevented).toBe(true);
    expect(onFiles).toHaveBeenCalledWith([file]);
    expect(invitation()).toBeNull();
  });

  it("lets the invitation go the moment the drag leaves the window", () => {
    render(<Page onFiles={vi.fn()} />);
    drag(screen.getByTestId("board"), "dragover");

    drag(document.body, "dragleave", { clientX: 0, clientY: 0 });

    expect(invitation()).toBeNull();
  });

  it("keeps it while the drag only crosses from one element to another", () => {
    render(<Page onFiles={vi.fn()} />);
    drag(screen.getByTestId("board"), "dragover");

    drag(screen.getByTestId("board"), "dragleave", { clientX: 300, clientY: 300 });

    expect(invitation()).not.toBeNull();
  });

  it("lets it go once the browser stops reporting the drag, however it ended", () => {
    vi.useFakeTimers();
    render(<Page onFiles={vi.fn()} />);
    drag(screen.getByTestId("board"), "dragover");

    act(() => vi.advanceTimersByTime(DRAG_GONE_MS - 1));
    expect(invitation()).not.toBeNull();

    act(() => vi.advanceTimersByTime(2));
    expect(invitation()).toBeNull();
  });

  it("leaves a card on its way to a folder to the board", () => {
    const onFiles = vi.fn();
    render(<Page onFiles={onFiles} />);

    const over = drag(screen.getByTestId("card"), "dragover", { types: [BOARD_DRAG_MIME] });
    const dropped = drag(screen.getByTestId("card"), "drop", { types: [BOARD_DRAG_MIME] });

    expect(invitation()).toBeNull();
    expect(over.event.defaultPrevented).toBe(false);
    expect(dropped.event.defaultPrevented).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("catches a file it will not take, so the browser does not open it", () => {
    const onFiles = vi.fn();
    render(<Page enabled={false} onFiles={onFiles} />);

    const over = drag(screen.getByTestId("board"), "dragover");
    const dropped = drag(screen.getByTestId("board"), "drop", { files: [file] });

    expect(invitation()).toBeNull();
    expect(over.dataTransfer.dropEffect).toBe("none");
    expect(dropped.event.defaultPrevented).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("takes nothing dropped behind an open dialog", () => {
    const onFiles = vi.fn();
    render(<Page withDialog onFiles={onFiles} />);

    drag(screen.getByTestId("board"), "dragover");
    const { event } = drag(screen.getByTestId("board"), "drop", { files: [file] });

    expect(invitation()).toBeNull();
    expect(event.defaultPrevented).toBe(true);
    expect(onFiles).not.toHaveBeenCalled();
  });

  it("leaves a file input to fill itself", () => {
    const onFiles = vi.fn();
    render(<Page onFiles={onFiles} />);

    const { event } = drag(screen.getByTestId("file-input"), "drop", { files: [file] });

    expect(event.defaultPrevented).toBe(false);
    expect(onFiles).not.toHaveBeenCalled();
  });
});

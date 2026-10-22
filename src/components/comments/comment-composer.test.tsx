// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CommentComposer, SEND_SHORTCUT } from "@/components/comments/comment-composer";
import type { AssetDto } from "@/types/dto";

/**
 * How a comment is sent from the keyboard, and where that is said.
 *
 * Enter makes a new line, so a note can run to several; Ctrl + Enter sends it,
 * and Cmd + Enter on a Mac. The field's own placeholder says so, because that
 * is where the eye is when the question comes up.
 */

const asset = { kind: "video", fps: 25, durationMs: 10_000 } as AssetDto;

function composer(overrides: { hasDrawing?: boolean } = {}) {
  const onSubmit = vi.fn();
  render(
    <TooltipProvider>
      <CommentComposer
        asset={asset}
        timeFormat="standard"
        lockedTimeMs={0}
        isDrawing={false}
        hasDrawing={overrides.hasDrawing ?? false}
        isSubmitting={false}
        audience="internal"
        showVisibility={false}
        onAudienceChange={() => undefined}
        onToggleDrawing={() => undefined}
        onSubmit={onSubmit}
        onFocus={() => undefined}
      />
    </TooltipProvider>,
  );
  return { onSubmit, field: screen.getByRole("textbox", { name: "Bình luận" }) };
}

afterEach(cleanup);

describe("sending a comment from the keyboard", () => {
  it("says how, in the field itself", () => {
    expect(SEND_SHORTCUT).toBe("Ctrl + Enter");
    expect(composer().field).toHaveAttribute("placeholder", "Viết bình luận (Ctrl + Enter để gửi)");
  });

  it("says it on a note about a drawing as well", () => {
    expect(composer({ hasDrawing: true }).field.getAttribute("placeholder")).toContain(
      "Ctrl + Enter để gửi",
    );
  });

  it("sends on Ctrl + Enter, and on Cmd + Enter", () => {
    const { onSubmit, field } = composer();

    fireEvent.change(field, { target: { value: "  Cắt bớt đoạn mở  " } });
    fireEvent.keyDown(field, { key: "Enter", ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledWith("Cắt bớt đoạn mở");

    fireEvent.change(field, { target: { value: "Thêm nhạc nền" } });
    fireEvent.keyDown(field, { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenLastCalledWith("Thêm nhạc nền");
  });

  it("leaves Enter alone for a new line", () => {
    const { onSubmit, field } = composer();

    fireEvent.change(field, { target: { value: "Dòng đầu" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onSubmit).not.toHaveBeenCalled();
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommentItem } from "@/components/comments/comment-item";
import type { AssetDto, CommentDto } from "@/types/dto";

/**
 * A comment's menu, on a right-click as on its ⋯ button.
 *
 * One list of actions behind both, so they cannot come to differ — except
 * where a right-click belongs to the browser: over words about to be copied,
 * and inside a comment being edited.
 */

afterEach(() => {
  cleanup();
  window.getSelection()?.removeAllRanges();
});

const asset = { kind: "video", fps: 25, durationMs: 10_000 } as AssetDto;

function comment(overrides: Partial<CommentDto> = {}): CommentDto {
  return {
    id: "c1",
    assetId: "asset-1",
    author: { type: "user", id: "user-1", name: "Adam Admin" },
    body: "Cắt ngắn đoạn mở",
    timeMs: 0,
    textAnchor: null,
    audience: "internal",
    status: "open",
    annotation: null,
    createdAt: "2026-10-23T00:00:00.000Z",
    updatedAt: "2026-10-23T00:00:00.000Z",
    editedAt: null,
    resolvedAt: null,
    canEdit: true,
    canDelete: true,
    canResolve: true,
    ...overrides,
  };
}

function item(overrides: Partial<CommentDto> = {}) {
  const handlers = { onDelete: vi.fn(), onToggleResolve: vi.fn() };
  render(
    <CommentItem
      comment={comment(overrides)}
      asset={asset}
      timeFormat="timecode"
      isSelected={false}
      onSelect={vi.fn()}
      onEdit={vi.fn()}
      onDelete={handlers.onDelete}
      onToggleResolve={handlers.onToggleResolve}
    />,
  );
  return handlers;
}

const article = () => document.querySelector('[data-comment-id="c1"]') as HTMLElement;

async function rightClick() {
  fireEvent.pointerDown(article(), { button: 2 });
  fireEvent.contextMenu(article());
  return screen.findByRole("menu");
}

const labels = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole("menuitem")
    .map((row) => row.textContent);

describe("a comment's menu", () => {
  it("offers on a right-click what its ⋯ button does", async () => {
    item();

    const context = await rightClick();
    expect(labels(context)).toEqual(["Đánh dấu đã xử lý", "Sửa", "Xoá"]);
    expect(context).toHaveTextContent("Bình luận của Adam Admin");
    fireEvent.keyDown(context, { key: "Escape" });

    await userEvent.click(
      screen.getByRole("button", { name: "Thao tác với bình luận của Adam Admin" }),
    );
    expect(labels(await screen.findByRole("menu"))).toEqual(["Đánh dấu đã xử lý", "Sửa", "Xoá"]);
  });

  it("does from a right-click what each row says", async () => {
    const { onDelete, onToggleResolve } = item();

    await userEvent.click(within(await rightClick()).getByText("Đánh dấu đã xử lý"));
    expect(onToggleResolve).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }));

    await userEvent.click(within(await rightClick()).getByText("Xoá"));
    expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: "c1" }));

    await userEvent.click(within(await rightClick()).getByText("Sửa"));
    expect(screen.getByRole("textbox", { name: "Sửa bình luận" })).toBeTruthy();
  });

  it("offers to reopen a comment already dealt with", async () => {
    item({ status: "resolved", resolvedAt: "2026-10-23T01:00:00.000Z" });

    expect(labels(await rightClick())).toContain("Mở lại");
  });

  it("gives nothing of its own to somebody who may not change the comment", () => {
    item({ canEdit: false, canDelete: false, canResolve: false });

    fireEvent.pointerDown(article(), { button: 2 });
    fireEvent.contextMenu(article());

    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("leaves the browser's menu to words selected for copying", () => {
    item();
    const range = document.createRange();
    range.selectNodeContents(screen.getByText("Cắt ngắn đoạn mở"));
    window.getSelection()?.addRange(range);

    fireEvent.pointerDown(article(), { button: 2 });
    fireEvent.contextMenu(article());

    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("leaves a comment being edited to its text field", async () => {
    item();
    await userEvent.click(within(await rightClick()).getByText("Sửa"));

    fireEvent.pointerDown(article(), { button: 2 });
    fireEvent.contextMenu(screen.getByRole("textbox", { name: "Sửa bình luận" }));

    expect(screen.queryByRole("menu")).toBeNull();
  });
});

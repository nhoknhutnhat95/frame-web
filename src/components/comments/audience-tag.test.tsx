// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommentItem } from "@/components/comments/comment-item";
import { CommentsPanel } from "@/components/comments/comments-panel";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AssetDto, CommentDto } from "@/types/dto";

/**
 * Who can read a comment, said on it, for the team (D153).
 *
 * "Nội bộ" and "Công khai" as the composer offers them, and "Với khách" for the
 * client's conversation, which is neither.
 */

afterEach(cleanup);

const asset = { kind: "video", fps: 25, durationMs: 10_000 } as AssetDto;

function comment(id: string, audience: CommentDto["audience"]): CommentDto {
  return {
    id,
    assetId: "asset-1",
    author: { type: "user", id: "user-1", name: "Adam Admin" },
    body: `Bình luận ${id}`,
    timeMs: 0,
    textAnchor: null,
    audience,
    status: "open",
    annotation: null,
    createdAt: "2026-10-23T00:00:00.000Z",
    updatedAt: "2026-10-23T00:00:00.000Z",
    editedAt: null,
    resolvedAt: null,
    canEdit: false,
    canDelete: false,
    canResolve: false,
  };
}

function item(audience: CommentDto["audience"], showAudience: boolean) {
  render(
    <CommentItem
      comment={comment("c1", audience)}
      asset={asset}
      timeFormat="timecode"
      isSelected={false}
      showAudience={showAudience}
      onSelect={vi.fn()}
      onEdit={vi.fn()}
      onDelete={vi.fn()}
      onToggleResolve={vi.fn()}
    />,
  );
}

describe("a comment's audience", () => {
  it.each([
    ["internal", "Nội bộ", "Chỉ đội nội bộ nhìn thấy"],
    ["public", "Công khai", "Hiện cả trên các link chia sẻ công khai"],
    ["client", "Với khách", "Khách duyệt nhìn thấy, không hiện trên link chia sẻ"],
  ] as const)("reads %s as “%s”, and says who sees it", (audience, label, hint) => {
    item(audience, true);

    const tag = screen.getByText(label);
    expect(tag).toHaveAttribute("data-audience", audience);
    expect(tag).toHaveAttribute("title", hint);
  });

  it("is not said to a reader who only ever sees their own", () => {
    item("public", false);

    expect(screen.queryByText("Công khai")).toBeNull();
    expect(document.querySelector("[data-audience]")).toBeNull();
  });

  it("is said on every comment in the list, each its own", () => {
    render(
      <TooltipProvider>
        <CommentsPanel
          asset={asset}
          comments={[comment("a", "internal"), comment("b", "client"), comment("c", "public")]}
          timeFormat="timecode"
          selectedCommentId={null}
          sort="timeline"
          filter="all"
          showAudience
          onSortChange={vi.fn()}
          onFilterChange={vi.fn()}
          onSelect={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onToggleResolve={vi.fn()}
        />
      </TooltipProvider>,
    );

    const tags = ["a", "b", "c"].map((id) =>
      within(document.querySelector(`[data-comment-id="${id}"]`) as HTMLElement)
        .getByText(/^(Nội bộ|Với khách|Công khai)$/)
        .getAttribute("data-audience"),
    );
    expect(tags).toEqual(["internal", "client", "public"]);
  });
});

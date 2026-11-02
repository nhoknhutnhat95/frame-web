// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { projectActions, type ProjectCardActions } from "@/components/projects/project-actions";
import { ProjectCard } from "@/components/projects/project-card";
import { ProjectListRow } from "@/components/projects/project-list-row";
import type { ProjectDto } from "@/types/dto";

/**
 * A project's menu, by the `⋯` button and by right-click.
 *
 * The two open the same list, built once, so what one offers the other offers
 * too — and right-clicking a project nobody may change opens nothing of ours.
 */

function project(overrides: Partial<ProjectDto> = {}): ProjectDto {
  return {
    id: "project-1",
    name: "Phim quảng cáo",
    description: "",
    status: "active",
    accent: "violet",
    assetCount: 3,
    canEdit: true,
    canDelete: true,
    coverPosterUrl: null,
    defaultInternalReviewerIds: [],
    defaultClientReviewerIds: [],
    isClientProject: false,
    createdAt: "2026-08-01T00:00:00.000Z",
    updatedAt: "2026-08-01T00:00:00.000Z",
    archivedAt: null,
    ...overrides,
  };
}

function handlers(overrides: Partial<ProjectCardActions> = {}): ProjectCardActions {
  return {
    onRename: vi.fn(),
    onArchiveToggle: vi.fn(),
    onDelete: vi.fn(),
    canEdit: true,
    canDelete: true,
    ...overrides,
  };
}

const labels = (list: ReturnType<typeof projectActions>) => list.map((action) => action.label);

afterEach(cleanup);

describe("what a project's menu offers", () => {
  it("renames, archives and deletes for somebody allowed all three", () => {
    expect(labels(projectActions(project(), handlers()))).toEqual(["Đổi tên", "Lưu trữ", "Xoá"]);
  });

  it("offers to bring back an archived project rather than archive it again", () => {
    const list = projectActions(project({ status: "archived" }), handlers());
    expect(labels(list)).toEqual(["Đổi tên", "Khôi phục", "Xoá"]);
  });

  it("leaves out what the viewer may not do", () => {
    expect(labels(projectActions(project(), handlers({ canDelete: false })))).toEqual([
      "Đổi tên",
      "Lưu trữ",
    ]);
    expect(labels(projectActions(project(), handlers({ canEdit: false })))).toEqual(["Xoá"]);
    expect(projectActions(project(), handlers({ canEdit: false, canDelete: false }))).toEqual([]);
  });

  it("hands each action the project it was opened on", () => {
    const target = project();
    const own = handlers();
    for (const action of projectActions(target, own)) action.onSelect?.();

    expect(own.onRename).toHaveBeenCalledWith(target);
    expect(own.onArchiveToggle).toHaveBeenCalledWith(target);
    expect(own.onDelete).toHaveBeenCalledWith(target);
  });
});

describe.each([
  ["card", ProjectCard],
  ["list row", ProjectListRow],
] as const)("right-clicking a project's %s", (_, View) => {
  it("opens the menu the ⋯ button opens, named for the project", async () => {
    const own = handlers();
    const { container } = render(<View project={project()} {...own} />);

    fireEvent.contextMenu(container.firstElementChild!);

    const menu = await screen.findByRole("menu");
    expect(within(menu).getByText("Phim quảng cáo")).toBeInTheDocument();
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Đổi tên", "Lưu trữ", "Xoá"]);

    await userEvent.click(within(menu).getByRole("menuitem", { name: "Đổi tên" }));
    expect(own.onRename).toHaveBeenCalledWith(expect.objectContaining({ id: "project-1" }));
  });

  it("offers the same rows from the ⋯ button", async () => {
    render(<View project={project()} {...handlers()} />);

    await userEvent.click(screen.getByRole("button", { name: "Thao tác với Phim quảng cáo" }));

    const menu = await screen.findByRole("menu");
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
    ).toEqual(["Đổi tên", "Lưu trữ", "Xoá"]);
  });

  it("opens nothing of ours for a project the viewer may not change", () => {
    const { container } = render(
      <View project={project()} {...handlers({ canEdit: false, canDelete: false })} />,
    );

    fireEvent.contextMenu(container.firstElementChild!);

    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.queryByRole("button", { name: /^Thao tác với/ })).toBeNull();
  });
});

describe("a project a client's account started (D160)", () => {
  it("says so on its card and on its row, for whoever was never invited", () => {
    const { unmount } = render(
      <ProjectCard project={project({ isClientProject: true })} {...handlers()} />,
    );
    expect(screen.getByText("Khách hàng")).toHaveAttribute(
      "title",
      expect.stringContaining("xem và tải về"),
    );
    unmount();

    render(<ProjectListRow project={project({ isClientProject: true })} {...handlers()} />);
    expect(screen.getByText("Khách hàng")).toBeTruthy();
  });

  it("says nothing of the kind on the team's own", () => {
    render(<ProjectCard project={project()} {...handlers()} />);
    render(<ProjectListRow project={project()} {...handlers()} />);

    expect(screen.queryByText("Khách hàng")).toBeNull();
  });
});

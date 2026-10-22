// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProjectSettingsTab } from "@/components/workflow/project-settings-tab";

/**
 * A project's settings, with the default reviewers hidden (D150).
 *
 * The section is not wanted yet; each card still names its own reviewers in
 * its settings, and the server still applies defaults saved before.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

afterEach(cleanup);

function settings() {
  render(
    <ProjectSettingsTab
      projectId="project-1"
      projectName="Phim quảng cáo"
      isArchived={false}
      assetCount={3}
      tags={[]}
      canArchiveProject
      canDeleteProject
    />,
  );
}

describe("project settings", () => {
  it("leaves the default reviewers out", () => {
    settings();

    expect(screen.queryByRole("heading", { name: "Người duyệt mặc định" })).toBeNull();
    expect(screen.queryByLabelText("Người duyệt nội bộ")).toBeNull();
    expect(screen.queryByLabelText("Khách duyệt")).toBeNull();
    expect(screen.queryByRole("button", { name: "Lưu mặc định" })).toBeNull();
  });

  it("keeps the tags and the project's own section", () => {
    settings();

    expect(screen.getByRole("heading", { name: "Thẻ" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Dự án này" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Lưu trữ dự án" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Xoá dự án" })).toBeTruthy();
  });
});

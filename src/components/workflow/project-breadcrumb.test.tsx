// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ProjectBreadcrumb } from "@/components/workflow/project-breadcrumb";

/**
 * The way back out of a project.
 *
 * Its first step stood empty from the day workspaces went: a link with nothing
 * in it, which named no place and could only be found by clicking the gap.
 */

afterEach(cleanup);

describe("a project's breadcrumb", () => {
  it("leads back to the projects list, by name", () => {
    render(<ProjectBreadcrumb projectName="Test" />);
    const trail = screen.getByRole("navigation", { name: "Đường dẫn" });

    const back = within(trail).getByRole("link", { name: "Dự án" });
    expect(back).toHaveAttribute("href", "/projects");
    // Said in words where there is room, and drawn on a phone.
    expect(back).toHaveTextContent("Dự án");
    expect(back.querySelector("svg.lucide-house, svg.lucide-home")).not.toBeNull();
    // Named on the link itself: on a phone the words are hidden and the
    // picture says nothing to a screen reader. Here there is no CSS, so the
    // hidden words would otherwise pass for a name.
    expect(back).toHaveAttribute("aria-label", "Dự án");
  });

  it("names the project it is in, as the page you are on", () => {
    render(<ProjectBreadcrumb projectName="Phim quảng cáo" />);

    const here = screen.getByText("Phim quảng cáo");
    expect(here).toHaveAttribute("aria-current", "page");
    // The only link is the way out.
    expect(screen.getAllByRole("link")).toHaveLength(1);
  });
});

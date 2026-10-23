// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VersionSelector } from "@/components/workflow/version-selector";
import type { DeletedVersionDto, VersionSummaryDto } from "@/types/workflow-dto";

/**
 * The version history, with a deleted version where it stood (D152).
 *
 * v3 straight after v1 reads as a mistake; v2 marked deleted, and not to be
 * opened, is what happened.
 */

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  push.mockReset();
});

function version(number: number, overrides: Partial<VersionSummaryDto> = {}): VersionSummaryDto {
  return {
    id: `asset-${number}`,
    versionNumber: number,
    workflowStatus: "superseded",
    isBeingRevised: false,
    isCurrent: false,
    isApproved: false,
    internalDueAt: null,
    createdAt: "2026-10-22T00:00:00.000Z",
    ...overrides,
  } as VersionSummaryDto;
}

const deletedV2: DeletedVersionDto = {
  id: "asset-2",
  versionNumber: 2,
  deletedAt: "2026-10-22T06:00:00.000Z",
};

async function openHistory(deletedVersions: DeletedVersionDto[] = [deletedV2]) {
  render(
    <VersionSelector
      versions={[
        version(3, { isCurrent: true, workflowStatus: "pending_client_review" }),
        version(1),
      ]}
      deletedVersions={deletedVersions}
      selectedId="asset-3"
    />,
  );
  await userEvent.click(screen.getByRole("button", { name: /v3/ }));
  return screen.findByRole("menu");
}

describe("the version history", () => {
  it("lists a deleted version where it stood, marked as deleted", async () => {
    const menu = await openHistory();

    const rows = within(menu).getAllByRole("menuitem");
    expect(rows.map((row) => within(row).getByText(/^v\d+$/).textContent)).toEqual([
      "v3",
      "v2",
      "v1",
    ]);
    expect(rows[1]).toHaveTextContent("Đã xoá");
    expect(rows[0]).not.toHaveTextContent("Đã xoá");
    expect(rows[2]).not.toHaveTextContent("Đã xoá");
  });

  it("does not open a deleted version", async () => {
    const menu = await openHistory();

    const deleted = within(menu).getAllByRole("menuitem")[1];
    expect(deleted).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(deleted);
    expect(push).not.toHaveBeenCalled();

    // The others still do.
    await userEvent.click(within(menu).getAllByRole("menuitem")[2]);
    expect(push).toHaveBeenCalledWith("?version=asset-1", { scroll: false });
  });

  it("counts the deleted version in the history's length", () => {
    render(
      <VersionSelector
        versions={[version(3, { isCurrent: true }), version(1)]}
        deletedVersions={[deletedV2]}
        selectedId="asset-3"
      />,
    );

    // v3 of three, not of two.
    expect(screen.getByRole("button", { name: /v3/ })).toHaveTextContent("v3/3");
  });

  it("reads as before on a card nothing was deleted from", async () => {
    const menu = await openHistory([]);

    expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);
    expect(menu).not.toHaveTextContent("Đã xoá");
  });
});

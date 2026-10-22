// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PendingInvitations,
  type PendingInvitation,
} from "@/components/projects/pending-invitations";

/**
 * Invitations on the projects page, without reloading it.
 *
 * An invitation made while somebody sat on this page used to wait for them to
 * press F5, and one revoked meanwhile stayed on offer until they did.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

function invitation(overrides: Partial<PendingInvitation> = {}): PendingInvitation {
  return {
    id: "invitation-1",
    projectId: "project-1",
    projectName: "Phim quảng cáo",
    roles: ["content_creator"],
    invitedByName: "Ada",
    expiresAt: "2026-11-01T00:00:00.000Z",
    ...overrides,
  };
}

/** The server's answer to "what is waiting for me", from now on. */
function serverSays(items: PendingInvitation[]) {
  const fetch = vi.fn(async () => new Response(JSON.stringify({ items }), { status: 200 }));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

beforeEach(() => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("invitations arriving while the page is open", () => {
  it("shows one made after the page was loaded", async () => {
    const fetch = serverSays([invitation()]);
    render(<PendingInvitations invitations={[]} />);

    expect(await screen.findByText("Phim quảng cáo")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tham gia" })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith("/api/invitations/pending", expect.anything());
  });

  it("takes away one revoked meanwhile", async () => {
    serverSays([]);
    render(<PendingInvitations invitations={[invitation()]} />);

    // Offered from what the page arrived with...
    expect(screen.getByText("Phim quảng cáo")).toBeInTheDocument();
    // ...and gone once the server says so.
    await vi.waitFor(() => expect(screen.queryByText("Phim quảng cáo")).toBeNull());
    expect(screen.queryByRole("region", { name: "Lời mời đang chờ" })).toBeNull();
  });

  it("keeps what it has when asking fails", async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError("offline");
    });
    vi.stubGlobal("fetch", fetch);
    render(<PendingInvitations invitations={[invitation()]} />);

    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    // Let the failed ask finish, whatever it does, before looking.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(screen.getByText("Phim quảng cáo")).toBeInTheDocument();
  });
});

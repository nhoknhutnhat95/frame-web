// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NotificationBell } from "@/components/app-shell/notification-bell";

/**
 * The bell asks for what is unread as soon as it is on screen.
 *
 * Its asking moved into `useVisiblePoll`, which the invitations on the projects
 * page share; this holds the bell to still doing it.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

beforeEach(() => {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => false });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the notification bell", () => {
  it("asks at once and shows the unread count", async () => {
    const fetch = vi.fn(
      async () => new Response(JSON.stringify({ items: [], unreadCount: 3 }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetch);

    render(
      <TooltipProvider>
        <NotificationBell />
      </TooltipProvider>,
    );

    expect(await screen.findByRole("button", { name: "Thông báo, 3 chưa đọc" })).toBeVisible();
    expect(fetch).toHaveBeenCalledWith("/api/notifications?limit=12", expect.anything());
  });
});

// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  NOTIFICATION_TOAST_MS,
  NotificationBell,
  TOASTS_ONE_BY_ONE,
} from "@/components/app-shell/notification-bell";
import type { NotificationSummaryDto } from "@/types/workflow-dto";

/**
 * The bell, and the toast for what arrives while the app is open.
 *
 * Its asking lives in `useVisiblePoll`, which the invitations on the projects
 * page share; these hold the bell to still asking, and to saying what is new
 * exactly once — never what was already waiting when the page opened.
 */

const router = { push: vi.fn(), refresh: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("sonner", () => ({ toast: vi.fn() }));

let hidden = false;
let pages: { items: NotificationSummaryDto[]; unreadCount: number }[] = [];
const requests: { url: string; method: string }[] = [];

function notification(id: string, overrides: Partial<NotificationSummaryDto> = {}) {
  return {
    id,
    type: "version.submitted_internal",
    title: `Tiêu đề ${id}`,
    body: `Nội dung ${id}`,
    href: `/videos/${id}`,
    actorName: null,
    projectId: null,
    videoId: null,
    isRead: false,
    createdAt: "2026-10-22T00:00:00.000Z",
    ...overrides,
  } satisfies NotificationSummaryDto;
}

/** What the server answers, one list per time the bell asks. */
function answers(...lists: NotificationSummaryDto[][]) {
  pages = lists.map((items) => ({
    items,
    unreadCount: items.filter((item) => !item.isRead).length,
  }));
}

/** The tab hidden and shown again, which makes the bell ask at once. */
async function askAgain() {
  hidden = true;
  document.dispatchEvent(new Event("visibilitychange"));
  hidden = false;
  await act(async () => {
    document.dispatchEvent(new Event("visibilitychange"));
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

async function bell() {
  render(
    <TooltipProvider>
      <NotificationBell />
    </TooltipProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });
}

beforeEach(() => {
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  requests.length = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      requests.push({ url, method: init?.method ?? "GET" });
      if (url.startsWith("/api/notifications?")) {
        const page = pages.length > 1 ? pages.shift()! : pages[0];
        return new Response(JSON.stringify(page), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.mocked(toast).mockClear();
  router.push.mockClear();
});

describe("the notification bell", () => {
  it("asks at once and shows the unread count", async () => {
    answers([notification("a"), notification("b"), notification("c")]);
    await bell();

    expect(screen.getByRole("button", { name: "Thông báo, 3 chưa đọc" })).toBeVisible();
    expect(requests[0]).toEqual({ url: "/api/notifications?limit=12", method: "GET" });
  });

  it("says nothing about what was already waiting when the page opened", async () => {
    answers([notification("a")]);
    await bell();

    expect(toast).not.toHaveBeenCalled();
  });

  it("says what arrives afterwards, once, and lets it go by itself", async () => {
    answers([notification("a")], [notification("b"), notification("a")]);
    await bell();
    await askAgain();

    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(
      "Tiêu đề b",
      expect.objectContaining({
        description: "Nội dung b",
        duration: NOTIFICATION_TOAST_MS,
        action: expect.objectContaining({ label: "Xem" }),
      }),
    );

    // Asked again with nothing new: not said twice.
    await askAgain();
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("leaves out one already read, elsewhere", async () => {
    answers([notification("a")], [notification("b", { isRead: true }), notification("a")]);
    await bell();
    await askAgain();

    expect(toast).not.toHaveBeenCalled();
  });

  it("says several in the order they came", async () => {
    // The server lists newest first.
    answers([], [notification("c"), notification("b")]);
    await bell();
    await askAgain();

    expect(vi.mocked(toast).mock.calls.map(([title]) => title)).toEqual(["Tiêu đề b", "Tiêu đề c"]);
  });

  it("says a crowd as one toast rather than a stack", async () => {
    const crowd = Array.from({ length: TOASTS_ONE_BY_ONE + 2 }, (_, index) =>
      notification(`n${index}`),
    );
    answers([], crowd);
    await bell();
    await askAgain();

    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith(
      `${crowd.length} thông báo mới`,
      expect.objectContaining({ duration: NOTIFICATION_TOAST_MS }),
    );
  });

  it("opens what the toast is about, and marks it read", async () => {
    answers([], [notification("b")]);
    await bell();
    await askAgain();

    const [, options] = vi.mocked(toast).mock.calls[0];
    await act(async () => {
      (options as unknown as { action: { onClick: () => void } }).action.onClick();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(router.push).toHaveBeenCalledWith("/videos/b");
    expect(requests).toContainEqual({ url: "/api/notifications/b", method: "PATCH" });
  });
});

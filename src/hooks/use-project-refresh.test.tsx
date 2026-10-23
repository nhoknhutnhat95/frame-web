// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useProjectRefresh } from "@/hooks/use-project-refresh";

/**
 * An open project drawn again from the server every so often, so what others
 * change in it arrives without a reload (D159) — but never under somebody's
 * hands.
 */

const { refresh } = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

let hidden = false;

beforeEach(() => {
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  refresh.mockReset();
  document.body.innerHTML = "";
});

/** Something open on the page, as the app marks it. */
function open(markup: string) {
  const holder = document.createElement("div");
  holder.innerHTML = markup;
  document.body.append(holder);
  return () => holder.remove();
}

describe("an open project", () => {
  it("is drawn again once an interval, and not as it opens", () => {
    renderHook(() => useProjectRefresh(1000));

    expect(refresh).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["a dialog", '<div role="dialog">Hộp thoại</div>'],
    ["a confirmation", '<div role="alertdialog">Xác nhận</div>'],
    ["a menu", '<div role="menu">Menu</div>'],
    ["a card being dragged", '<article data-dragging="true">Thẻ</article>'],
  ])("waits while %s is open, and catches up after", (_what, markup) => {
    renderHook(() => useProjectRefresh(1000));
    const close = open(markup);

    vi.advanceTimersByTime(3000);
    expect(refresh).not.toHaveBeenCalled();

    close();
    vi.advanceTimersByTime(1000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("is not held up by a card lying still", () => {
    renderHook(() => useProjectRefresh(1000));
    open('<article data-dragging="false">Thẻ</article>');

    vi.advanceTimersByTime(1000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("stops in a hidden tab, and is drawn at once on coming back", () => {
    renderHook(() => useProjectRefresh(1000));

    hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    vi.advanceTimersByTime(5000);
    expect(refresh).not.toHaveBeenCalled();

    hidden = false;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

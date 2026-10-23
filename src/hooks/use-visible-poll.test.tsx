// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVisiblePoll } from "@/hooks/use-visible-poll";

/**
 * Asking again while somebody can see the answer, and not while they cannot.
 */

let hidden = false;

function setHidden(value: boolean) {
  hidden = value;
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("asking again while the tab is visible", () => {
  it("asks at once, then once an interval", () => {
    const poll = vi.fn();
    renderHook(() => useVisiblePoll(poll, 1000));

    expect(poll).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(poll).toHaveBeenCalledTimes(4);
  });

  it("stops while the tab is hidden, and asks the moment it is back", () => {
    const poll = vi.fn();
    renderHook(() => useVisiblePoll(poll, 1000));

    setHidden(true);
    vi.advanceTimersByTime(5000);
    expect(poll).toHaveBeenCalledTimes(1);

    setHidden(false);
    expect(poll).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    expect(poll).toHaveBeenCalledTimes(3);
  });

  it("does not start at all in a tab opened in the background", () => {
    hidden = true;
    const poll = vi.fn();
    renderHook(() => useVisiblePoll(poll, 1000));

    vi.advanceTimersByTime(5000);
    expect(poll).not.toHaveBeenCalled();
  });

  it("stops asking once the page is gone", () => {
    const poll = vi.fn();
    const { unmount } = renderHook(() => useVisiblePoll(poll, 1000));

    unmount();
    vi.advanceTimersByTime(5000);
    setHidden(false);
    expect(poll).toHaveBeenCalledTimes(1);
  });
});

describe("a page that is fresh as it opens (D159)", () => {
  it("does not ask as it opens, then asks once an interval", () => {
    const poll = vi.fn();
    renderHook(() => useVisiblePoll(poll, 1000, { atStart: false }));

    expect(poll).not.toHaveBeenCalled();
    vi.advanceTimersByTime(3000);
    expect(poll).toHaveBeenCalledTimes(3);
  });

  it("still asks at once on coming back to the tab", () => {
    const poll = vi.fn();
    renderHook(() => useVisiblePoll(poll, 1000, { atStart: false }));

    setHidden(true);
    vi.advanceTimersByTime(5000);
    setHidden(false);

    expect(poll).toHaveBeenCalledTimes(1);
  });
});

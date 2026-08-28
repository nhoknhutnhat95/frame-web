// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RelativeTime } from "@/components/common/relative-time";

/**
 * The two halves of "4g trước".
 *
 * It is a client component, so it renders twice — once into the HTML and once
 * again in the browser — and a distance from now is different in each. The bug
 * this was written for put "16g trước" in the HTML and "4g trước" in the first
 * frame, and React threw the card's whole subtree away.
 *
 * So the server pass has to be a pure function of its props, and the browser
 * pass has to actually say something. A component that rendered a dash for ever
 * would satisfy the first on its own, which is why the second test is here.
 */

const WHEN = "2026-08-27T17:34:00.000Z";

afterEach(() => {
  vi.useRealTimers();
});

describe("the server's pass over a relative time", () => {
  it("renders the same bytes whatever the clock says", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-27T21:34:00.000Z"));
    const early = renderToStaticMarkup(<RelativeTime value={WHEN} />);

    // Twelve hours on — the exact gap between the two halves of the reported
    // mismatch. Nothing in the markup may notice.
    vi.setSystemTime(new Date("2026-08-28T09:34:00.000Z"));
    const late = renderToStaticMarkup(<RelativeTime value={WHEN} />);

    expect(late).toBe(early);
  });

  it("writes no time and no date, either of which would carry a clock", () => {
    const markup = renderToStaticMarkup(<RelativeTime value={WHEN} />);

    expect(markup).not.toContain("trước");
    expect(markup).not.toContain("2026");
  });
});

describe("the browser's pass", () => {
  it("says the distance in the reader's own terms", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-28T05:34:00.000Z"));

    render(<RelativeTime value={WHEN} />);

    expect(screen.getByText("12g trước")).toBeDefined();
  });

  it("still says nothing when there is no date to say it about", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-28T05:34:00.000Z"));

    render(<RelativeTime value={null} />);

    expect(screen.getByText("—")).toBeDefined();
  });
});

"use client";

import { useNow } from "@/hooks/use-now";
import { formatAbsoluteDate, formatRelativeTime } from "@/lib/format";

/**
 * A time written as a distance from now — "4g trước", "sau 2ng".
 *
 * Which is something only the reader's own clock can say. Formatting it during
 * the server render sends one machine's minute to every browser, and React
 * tears the subtree off at hydration when the two disagree. It surfaced as an
 * asset card whose HTML said "16g trước" and whose first frame said "4g trước".
 *
 * D103 fixed the countdown this way and left fifteen of these behind, each one
 * a `formatRelativeTime(x)` taking its `now` from whichever process happened to
 * run it. They are all one component now, so there is one place for the rule to
 * live and a test can say there is only one.
 *
 * The server writes a dash. `useNow` answers `null` on the server and on the
 * first client pass — which is what makes the two identical — and a ticking
 * time after that. The exact date goes in the title for the same reason: it is
 * the reader's timezone that makes it mean anything.
 */
export function RelativeTime({
  value,
  className,
}: {
  value: string | Date | null | undefined;
  className?: string;
}) {
  const now = useNow();

  // Also the shape for a date that does not exist yet — a worker that has
  // never run, a version never submitted — so callers need no second branch.
  if (value == null || now == null) return <span className={className}>—</span>;

  return (
    <span className={className} title={formatAbsoluteDate(value)}>
      {formatRelativeTime(value, new Date(now))}
    </span>
  );
}

/** Display formatting helpers. Safe for both server and client components. */

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

export function formatBytes(bytes: number | null | undefined, fractionDigits = 1): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "Không rõ";
  if (bytes === 0) return "0 B";
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), BYTE_UNITS.length - 1);
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 ? 0 : fractionDigits;
  return `${value.toFixed(digits)} ${BYTE_UNITS[exponent]}`;
}

export function formatResolution(width: number | null, height: number | null): string {
  if (!width || !height) return "Không rõ";
  return `${width} × ${height}`;
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return "--:--";
  const totalSeconds = Math.round(ms / 1000);
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number) => value.toString().padStart(2, "0");
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/**
 * The timezone every date in this app is written in.
 *
 * Pinned rather than read from whoever is looking. `Intl` without a `timeZone`
 * uses the zone of the process that runs it — which for a client component is
 * the server for the HTML and the browser for the hydration, two answers, and
 * neither of them chosen. The deadlines this app enforces are agreed in
 * Vietnam time, so that is what a date means here regardless of where it is
 * read.
 */
export const TIME_ZONE = "Asia/Ho_Chi_Minh";

const RELATIVE_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ["year", 365 * 24 * 60 * 60 * 1000],
  ["month", 30 * 24 * 60 * 60 * 1000],
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
];

/**
 * "Sửa 7g trước"-style label.
 *
 * `now` is required, with no default. A default is how fifteen callers ended up
 * taking the clock of whichever process happened to run them — which in a
 * client component is two processes, and a hydration mismatch. Render one
 * through `RelativeTime`, whose clock belongs to the reader.
 */
export function formatRelativeTime(input: string | Date, now: Date): string {
  const date = typeof input === "string" ? new Date(input) : input;
  const elapsed = date.getTime() - now.getTime();
  if (!Number.isFinite(elapsed)) return "Không rõ";

  const absolute = Math.abs(elapsed);
  if (absolute < 60_000) return "vừa xong";

  for (const [unit, msPerUnit] of RELATIVE_UNITS) {
    if (absolute >= msPerUnit) {
      const value = Math.round(elapsed / msPerUnit);
      const suffix = unit === "hour" ? "g" : unit === "minute" ? "p" : unit === "day" ? "ng" : null;
      if (suffix) {
        return elapsed < 0
          ? `${Math.abs(value)}${suffix} trước`
          : `sau ${Math.abs(value)}${suffix}`;
      }
      return new Intl.RelativeTimeFormat("vi", { numeric: "auto" }).format(value, unit);
    }
  }
  return "vừa xong";
}

/** The day a moment falls on, in Vietnam: "2026-10-23", what a board groups by. */
export function dayKeyOf(input: string | Date): string {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return "";
  return DAY_KEY.format(date);
}

const DAY_KEY = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DAY_HEADING = new Intl.DateTimeFormat("vi", {
  weekday: "long",
  day: "numeric",
  month: "numeric",
  year: "numeric",
  timeZone: TIME_ZONE,
});

/**
 * A day's heading: "Hôm nay", "Hôm qua", or the date in full, "Thứ Sáu,
 * 23/10/2026".
 *
 * `now` is the reader's clock, and null on the server, where only the date in
 * full is safe to print: "today" is a question about whoever is looking.
 */
export function formatDayHeading(dayKey: string, now: number | null): string {
  if (!dayKey) return "Không rõ ngày";
  if (now != null) {
    if (dayKey === dayKeyOf(new Date(now))) return "Hôm nay";
    if (dayKey === dayKeyOf(new Date(now - 24 * 60 * 60 * 1000))) return "Hôm qua";
  }
  // Noon of that day in Vietnam, which has no daylight saving, so the date
  // printed is the day keyed.
  return DAY_HEADING.format(new Date(`${dayKey}T12:00:00+07:00`));
}

export function formatAbsoluteDate(input: string | Date): string {
  const date = typeof input === "string" ? new Date(input) : input;
  if (Number.isNaN(date.getTime())) return "Không rõ";
  return new Intl.DateTimeFormat("vi", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: TIME_ZONE,
  }).format(date);
}

/**
 * How much of a deadline is left, in words.
 *
 * Takes the milliseconds rather than the deadline so the caller decides which
 * clock it was measured against — the reader's, or the server's before the
 * reader has one.
 */
export function formatRemaining(ms: number): string {
  if (ms <= 0) return "Đã quá hạn";
  const totalMinutes = Math.floor(ms / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) return `còn ${days}ng ${hours}g`;
  if (hours > 0) return `còn ${hours}g ${minutes}p`;
  return `còn ${minutes}p`;
}

/**
 * How long a review was given, in the unit a person would say it in.
 *
 * Read from the hours a review recorded when it began rather than from today's
 * rule, so a review started under an older rule is described by the one it is
 * actually running against.
 */
export function formatReviewWindow(hours: number): string {
  return hours % 24 === 0 ? `${hours / 24} ngày` : `${hours} giờ`;
}

export function shortHash(hash: string | null | undefined, length = 12): string {
  if (!hash) return "Chưa tính";
  return hash.length <= length ? hash : `${hash.slice(0, length)}…`;
}

/** Two-letter monogram for avatars. Falls back to "?" for empty input. */
export function initialsOf(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "?";
  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

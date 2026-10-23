/**
 * Cards that are only a web address (D154).
 *
 * A script kept somewhere else — a Google Doc, say — sits on the board as a
 * card of its own and opens in a new tab rather than in the review screen.
 * Shared by the dialog that takes an address and the card that shows one.
 */

/** The longest address a link card takes. */
export const LINK_URL_MAX = 2048;

/**
 * What somebody pasted, as an address the server will take.
 *
 * Trimmed, and given `https://` when it was typed without a scheme, which is
 * how an address is often copied out of a browser bar ("docs.google.com/…").
 * Safe whatever it is given: the server keeps only http and https, so
 * "javascript:…" gains nothing by the prefix but a refusal.
 */
export function normalizeLinkInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/** The site an address points at, as a card names it: its host, without `www.`. */
export function linkHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

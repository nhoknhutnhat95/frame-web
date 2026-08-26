/**
 * The next version number on a card.
 *
 * The highest reached, not how many survive: deleting a version in the middle
 * of the line would otherwise hand out a number already in use. A card holds
 * one kind of asset, so this is a question about the card and nothing else.
 */
export function nextVersionNumber(versions: Array<{ versionNumber: number }>): number {
  return versions.reduce((top, version) => Math.max(top, version.versionNumber), 0) + 1;
}

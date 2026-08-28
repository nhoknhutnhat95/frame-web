/**
 * The alphabet this app puts names in.
 *
 * Named once and read in two places, because the two have to agree: the
 * database sorts most lists, and a few short ones are sorted in memory after
 * the rows are already in hand. Two alphabets would show as a list that is
 * ordered differently depending on which query drew it.
 */
export const NAME_LOCALE = "vi";

/**
 * Comparing two names the way the database compares them.
 *
 * `localeCompare` with no locale uses whichever the process is running in,
 * which is the same failure as an unnamed timezone: it is not the reader's
 * locale, it is the server's. And Vietnamese is not a locale to guess at — `đ`
 * follows `d` as its own letter here and is a decorated `d` almost everywhere
 * else.
 *
 * `sensitivity: "accent"` is the `Intl` spelling of the database's strength 2:
 * diacritics are a difference, case is not.
 */
const collator = new Intl.Collator(NAME_LOCALE, { sensitivity: "accent" });

export function compareNames(left: string, right: string): number {
  return collator.compare(left, right);
}

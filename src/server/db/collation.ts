import "server-only";
import type { CollationOptions } from "mongodb";
import { NAME_LOCALE } from "@/lib/name-order";

/**
 * How this app puts names in order.
 *
 * Mongo compares strings by byte value unless told otherwise, which is not an
 * alphabet. It puts every capital before every lowercase — `IMG_7402` and
 * `Zebra` ahead of `apple` — and every Vietnamese letter after the whole of
 * ASCII, so `Ánh` lands past `Zebra` at the very end of the board. Both were
 * shipped knowingly in D099 and this is the fix.
 *
 * `vi` rather than `en`, because Vietnamese has letters English does not and
 * disagrees about where they go. `đ` is its own letter following `d`, not a
 * decorated `d`; so are `ă`, `â`, `ê`, `ô`, `ơ` and `ư`. Under an English
 * collation they sort as variants of their base letter, which is a different
 * alphabet from the one on the screen.
 *
 * Strength 2 compares base letters and diacritics but not case, which is what
 * "A→Z" means to somebody scanning a list: `apple` beside `Apple`, and tone
 * marks still meaning something.
 *
 * Applied only to queries that sort or compare by name. A collation changes
 * every string comparison in a query, including the equality matches on status
 * fields, so an index built without it stops serving them — asking for this on
 * a query sorted by date would trade a date index for a collection scan.
 */
export const NAME_COLLATION: CollationOptions = { locale: NAME_LOCALE, strength: 2 };

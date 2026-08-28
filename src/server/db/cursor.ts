import "server-only";
import { ObjectId, type Filter, type Sort } from "mongodb";

/**
 * Keyset pagination.
 *
 * Skip/limit drifts when rows are inserted between pages, so the cursor carries
 * the last row's sort key plus its `_id` as a tie-break. The `_id` is always
 * part of the sort, which makes the ordering total and the cursor exact.
 */

export type SortDirection = 1 | -1;

export interface CursorField {
  /** Document field the sort is keyed on, e.g. `updatedAt` or `name`. */
  field: string;
  direction: SortDirection;
  /**
   * Whether the field is a name, and so wants the app's collation.
   *
   * Marked here rather than worked out from the field name, because what it
   * decides is which indexes can answer the query — a collated one is offered
   * only to a query asking for the same collation, and an uncollated one only
   * to a query asking for none.
   */
  byName?: boolean;
}

export interface DecodedCursor {
  value: string;
  id: ObjectId;
}

export function encodeCursor(value: Date | string, id: ObjectId): string {
  const raw = `${value instanceof Date ? value.toISOString() : value}|${id.toHexString()}`;
  return Buffer.from(raw, "utf8").toString("base64url");
}

/** Returns null for anything malformed, so a bad cursor just starts from page one. */
export function decodeCursor(cursor: string | undefined): DecodedCursor | null {
  if (!cursor) return null;
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const separator = raw.lastIndexOf("|");
    if (separator <= 0) return null;

    const value = raw.slice(0, separator);
    const id = raw.slice(separator + 1);
    if (!ObjectId.isValid(id)) return null;

    return { value, id: ObjectId.createFromHexString(id) };
  } catch {
    return null;
  }
}

function coerce(field: string, value: string): Date | string {
  // Date-keyed sorts must compare as dates, not as strings.
  if (field.endsWith("At")) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date;
  }
  return value;
}

/**
 * Builds the "everything after this row" filter for a keyset sort.
 *
 * Descending pages want rows strictly less than the cursor; ascending, greater.
 * The `_id` clause breaks ties between rows sharing a sort value.
 */
export function cursorFilter<T>(
  cursor: DecodedCursor | null,
  { field, direction }: CursorField,
): Filter<T> {
  if (!cursor) return {};

  const operator = direction === -1 ? "$lt" : "$gt";
  const value = coerce(field, cursor.value);

  return {
    $or: [{ [field]: { [operator]: value } }, { [field]: value, _id: { [operator]: cursor.id } }],
  } as Filter<T>;
}

/**
 * Every one of these conditions, where more than one of them is an `$or`.
 *
 * `cursorFilter` returns an `$or`. So does a search across a title and a
 * description, and so does a visibility rule that reads one set of projects
 * differently from the rest. Written into the same filter object, the last one
 * assigned wins and the others simply vanish.
 *
 * What vanishes quietly is the cursor, because a query without it still returns
 * a page in perfect order — the first page, and then the first page again. The
 * feed looks like it is working right up until somebody scrolls.
 *
 * Empty conditions are dropped, and a single one is returned as it is, so this
 * adds no `$and` to a query that does not need one.
 */
export function allOf<T>(...conditions: Array<Filter<T> | null | undefined>): Filter<T> {
  const present = conditions.filter(
    (condition): condition is Filter<T> =>
      condition != null && Object.keys(condition).length > 0,
  );

  if (present.length === 0) return {};
  if (present.length === 1) return present[0];
  return { $and: present } as Filter<T>;
}

export function sortSpec({ field, direction }: CursorField): Sort {
  return { [field]: direction, _id: direction };
}

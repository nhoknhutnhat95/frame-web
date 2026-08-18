import { nanoid } from "nanoid";

/**
 * Client-safe id helpers. MongoDB ObjectIds are created server-side; these are
 * for transient client entities such as in-progress annotation shapes.
 */

export function newShapeId(): string {
  return nanoid(12);
}

export function newClientId(): string {
  return nanoid(16);
}

/** Cheap shape check so the UI can avoid a round trip on obviously bad ids. */
export function looksLikeObjectId(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value);
}

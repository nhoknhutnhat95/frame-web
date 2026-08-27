import "server-only";
import { PROJECT_ROLE_LABELS } from "@/lib/constants";
import type { ProjectRole, TagDocument } from "@/server/db/collections";

/**
 * How the activity log and the audit log say things.
 *
 * Both keep nothing but the sentence they were handed — no old values, no
 * field names, no way to work out afterwards what a vague line was about. So
 * the wording is the record, and it is written in one place rather than
 * improvised at every call site.
 */

/** "a", "a và b", "a, b và c" — a list somebody would read aloud. */
export function listed(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  return `${items.slice(0, -1).join(", ")} và ${items[items.length - 1]}`;
}

/**
 * Roles as the screens name them, not as the database stores them.
 *
 * A log reading `content_creator, internal_reviewer` asks the reader to
 * translate from a vocabulary only the code uses.
 */
export function namedRoles(roles: readonly ProjectRole[]): string {
  const named = roles.map((role) => PROJECT_ROLE_LABELS[role] ?? role);
  return named.length > 0 ? listed(named) : "không vai trò nào";
}

/** What changed about a tag: its name, its colour, or both. */
export function describeTagChange(
  before: Pick<TagDocument, "name" | "color">,
  after: Pick<TagDocument, "name" | "color">,
): string {
  const renamed = before.name !== after.name;
  const recoloured = before.color !== after.color;

  if (renamed && recoloured) {
    return `Đổi tên thẻ "${before.name}" thành "${after.name}" và đổi màu sang ${after.color}`;
  }
  if (renamed) return `Đổi tên thẻ "${before.name}" thành "${after.name}"`;
  if (recoloured) return `Đổi màu thẻ "${after.name}" sang ${after.color}`;

  // A request that sends the same values back changes nothing, and saying so
  // beats a line claiming an edit that did not happen.
  return `Giữ nguyên thẻ "${after.name}"`;
}

/**
 * Reading a configured list of origins.
 *
 * Shared because two places need the same answer and they run at different
 * times: `env.ts` parses it when the app boots, and `next.config.ts` reads it
 * before the app exists at all, from the raw environment. Two copies of this
 * would be two chances for a name to be trusted by one and refused by the
 * other, which reads as an intermittent login failure.
 *
 * A bare hostname is taken as https. That is the only way a second public name
 * is ever served, and writing `https://` in front of it is exactly the kind of
 * detail somebody leaves out.
 */
export function parseOriginList(value: string | undefined | null): string[] {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => (item.includes("://") ? item : `https://${item}`));
}

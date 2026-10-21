/**
 * Text as a search compares it: lowered, and without the marks Vietnamese puts
 * on its letters, so "ngoc" finds "Ngọc" and "duc" finds "Đức". Nobody types
 * the marks when they are looking for somebody.
 */
export function foldForSearch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d");
}

/** Whether every word searched for is somewhere in the text, marks ignored. */
export function matchesSearch(text: string, search: string): boolean {
  const haystack = foldForSearch(text);
  return foldForSearch(search)
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

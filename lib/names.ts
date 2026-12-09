/**
 * Capitalizes the first letter of each word in a person's name, including
 * after a hyphen or apostrophe ("mary-jane o'brien" → "Mary-Jane O'Brien").
 * Letters that are already capitalized are left alone, so "McDonald" and
 * "DeAndre" keep their inner capitals. Also trims and collapses spaces.
 */
export function capitalizeName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(^|[\s\-'’])(\p{Ll})/gu, (_, sep: string, letter: string) => sep + letter.toLocaleUpperCase("en-US"));
}

function normalizeForMatch(name: string): string {
  return name.normalize("NFKC").trim().replace(/\s+/g, " ").toLocaleLowerCase("en-US");
}

/** True when a typed confirmation is the same name, ignoring case and spacing. */
export function namesMatch(typed: string, actual: string): boolean {
  const a = normalizeForMatch(typed);
  return a.length > 0 && a === normalizeForMatch(actual);
}

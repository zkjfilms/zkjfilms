// Supabase types a joined row (e.g. a booking's appointment_types) as either
// one object or an array depending on how the relation is inferred. This
// returns the single row either way, or null.
export function oneRel<T>(rel: T | T[] | null | undefined): T | null {
  if (!rel) return null;
  return Array.isArray(rel) ? (rel[0] ?? null) : rel;
}

// Row ids are UUIDs. Checked before using an id from a URL or request in a
// query, so garbage never reaches the database as a filter.
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);
}

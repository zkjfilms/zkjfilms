import { fetchActiveAppointmentTypes } from "@/lib/availabilityQuery";
import { SESSION_TYPES } from "@/lib/leads";

// Session choices for the contact form and the admin "Add lead" form: your
// live public session types (same list as /book), plus "Other". Falls back
// to the fixed SESSION_TYPES list if the database can't be read.
export async function getSessionTypeOptions(): Promise<string[]> {
  try {
    const names = (await fetchActiveAppointmentTypes()).map((t) => t.name.trim()).filter(Boolean);
    if (names.length === 0) return [...SESSION_TYPES];
    return [...new Set([...names, "Other"])];
  } catch (err) {
    console.error("Session type options failed; using defaults:", err);
    return [...SESSION_TYPES];
  }
}

// Accepts any reasonable label so leads keep working when session types are
// renamed; the form only offers current ones.
export function isValidSessionTypeLabel(value: string): boolean {
  return value.length > 0 && value.length <= 120;
}

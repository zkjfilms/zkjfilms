import {
  fetchActiveAppointmentTypes,
  type AppointmentTypeRow,
} from "@/lib/availabilityQuery";
import { formatPrice, formatSessionLength } from "@/lib/format";
import { getSupabaseClient } from "@/lib/supabase";

export type FaqCategory =
  | "Pricing"
  | "Session Process"
  | "What to Wear"
  | "Privacy & Discretion"
  | "Logistics";

export type FaqItem = {
  id: string;
  category: FaqCategory;
  question: string;
  answer: string;
};

export const FAQ_CATEGORIES: FaqCategory[] = [
  "Pricing",
  "Session Process",
  "What to Wear",
  "Privacy & Discretion",
  "Logistics",
];

export const FAQ_ITEMS: FaqItem[] = [
  {
    // Prices/durations here mirror the live, admin-editable appointment_types
    // table (price_cents/duration_minutes), managed via
    // app/admin/appointment-types/AppointmentTypeForm.tsx. If those settings
    // change, update this answer to match.
    id: "session-cost",
    category: "Pricing",
    question: "How much do sessions cost?",
    answer:
      "Professional Headshots start at $150 (20 minutes); Creative Portraits sessions start at $250 (2 hours); Fine Art Boudoir & Nude sessions start at $500 (3 hours). Full payment is collected at booking to confirm your session. Looking for something longer — a full-day creative shoot or event/video production? Reach out directly for a custom quote.",
  },
  {
    id: "session-length",
    category: "Session Process",
    question: "How long does a session take?",
    answer:
      "It depends on the style — standard sessions run 30 minutes to a few hours, and full-day rates are available for event or creative video production. Exact durations for each session type are shown when you book.",
  },
  {
    id: "session-what-happens",
    category: "Session Process",
    question: "What happens during a session?",
    answer:
      "Arrive on time and we'll spend the first few minutes talking through the goals for the shoot, along with anything I should know going in — disabilities, allergies, or posing challenges — so the session is comfortable and works for you.",
  },
  {
    id: "what-to-wear",
    category: "What to Wear",
    question: "What should I wear or bring?",
    answer:
      "Come in whatever you're comfortable traveling in — you'll change on-site. For the actual session, bring something suited to the style: more formal for professional headshots, or simple pieces and costume looks for creative portraits.",
  },
  {
    id: "privacy-boudoir",
    category: "Privacy & Discretion",
    question: "How is my privacy handled for boudoir/nude images?",
    answer:
      "Images are stored privately on a secure drive in my home — never on a public or shared cloud. Whether any images are ever shown publicly is entirely your choice: fully public, public with your face/features cropped out, or completely private and never shared.",
  },
  {
    id: "sign-anything",
    category: "Privacy & Discretion",
    question: "Will I need to sign anything?",
    answer:
      "Yes — a model release and booking agreement, sent for you to review and sign online before your session.",
  },
  {
    id: "location-parking",
    category: "Logistics",
    question: "Where are sessions held? Is there parking?",
    answer:
      "The studio is at 2101 W Broadway Ave, Suite 208, Columbia, MO — in the Crossroads plaza. Parking is free on-site; the easiest entrance is up the stairs by Planet Fitness, and there's also a ramp for accessible entry.",
  },
  {
    // Static fallback only: getFaqItems() rebuilds this answer from the live
    // scheduling_limits row (buildBookingWindowAnswer), so admin changes to
    // the notice windows show up here automatically.
    id: "booking-window-reschedule",
    category: "Logistics",
    question: "How far ahead do I need to book, and can I reschedule?",
    answer:
      "Sessions can be booked online starting 24 hours out and up to a year in advance. Need to cancel or reschedule? You can do that yourself online up to 24 hours before your session — cancellations are refunded minus the card processing fee. Inside that window, just reach out directly.",
  },
  {
    id: "music-venue-access",
    category: "Logistics",
    question: "Do you need photo pit or backstage access?",
    answer:
      "For ticketed venue shows, photo pit or backstage access is typically arranged through the venue or artist's management ahead of time — let me know your venue and I can coordinate whatever credentials are needed.",
  },
  {
    id: "music-usage-rights",
    category: "Pricing",
    question: "Can I use the photos for press or promotional purposes?",
    answer:
      "Yes — sessions booked for press, promo, or archival use include a usage license for that purpose. Reach out if you need something broader (album art, paid advertising, etc.) and we can work out terms.",
  },
];

// Matches each known service against the live appointment_types rows by a
// stable keyword rather than an exact name — admin can freely rename types
// (see app/admin/appointment-types/AppointmentTypeForm.tsx) without silently
// breaking this answer. Returns null if any of the three can't be matched,
// so callers fall back to the static default above instead of rendering a
// sentence with a service missing.
function buildSessionCostAnswer(types: AppointmentTypeRow[]): string | null {
  const find = (keyword: string) =>
    types.find((t) => t.name.toLowerCase().includes(keyword));

  const headshots = find("headshot");
  const creative = find("creative");
  const boudoir = find("boudoir");
  if (!headshots || !creative || !boudoir) return null;

  const music = find("music");
  const musicClause = music
    ? ` Music & Performance Photography sessions start at ${formatPrice(music.price_cents)} (${formatSessionLength(music.duration_minutes)}).`
    : "";

  return (
    `Professional Headshots start at ${formatPrice(headshots.price_cents)} (${formatSessionLength(headshots.duration_minutes)}); ` +
    `Creative Portraits sessions start at ${formatPrice(creative.price_cents)} (${formatSessionLength(creative.duration_minutes)}); ` +
    `Fine Art Boudoir & Nude sessions start at ${formatPrice(boudoir.price_cents)} (${formatSessionLength(boudoir.duration_minutes)}).` +
    musicClause +
    " Full payment is collected at booking to confirm your session. Looking for something longer — a full-day creative shoot or event/video production? Reach out directly for a custom quote."
  );
}

// Single source of truth for pricing/duration copy: pulls the same live
// appointment_types data that powers /book (via fetchActiveAppointmentTypes)
// instead of relying on the hand-maintained numbers above. Falls back to the
// static FAQ_ITEMS answer — which stays kept up to date as a floor — if the
// query fails or a service can't be matched, so the page never breaks or
// shows a malformed answer.
export async function getFaqItems(): Promise<FaqItem[]> {
  const [costAnswer, windowAnswer] = await Promise.all([
    fetchActiveAppointmentTypes()
      .then(buildSessionCostAnswer)
      .catch((err) => {
        console.error("Failed to load live pricing for FAQ:", err);
        return null;
      }),
    loadBookingWindowAnswer(),
  ]);

  return FAQ_ITEMS.map((item) => {
    if (item.id === "session-cost" && costAnswer) return { ...item, answer: costAnswer };
    if (item.id === "booking-window-reschedule" && windowAnswer) return { ...item, answer: windowAnswer };
    return item;
  });
}

function hoursPhrase(hours: number): string {
  if (hours % 24 === 0 && hours >= 72) return `${hours / 24} days`;
  return hours === 1 ? "1 hour" : `${hours} hours`;
}

function daysPhrase(days: number): string {
  if (days === 365 || days === 366) return "a year";
  if (days % 30 === 0 && days >= 60) return `${days / 30} months`;
  return days === 1 ? "1 day" : `${days} days`;
}

// The booking-window answer from the live scheduling_limits settings
// (Admin → Availability), so the FAQ can't drift from what /book and
// /manage actually enforce.
export function buildBookingWindowAnswer(limits: {
  min_notice_hours: number;
  max_advance_days: number;
  cancel_reschedule_notice_hours: number;
}): string {
  return (
    `Sessions can be booked online starting ${hoursPhrase(limits.min_notice_hours)} out and up to ${daysPhrase(limits.max_advance_days)} in advance. ` +
    `Need to cancel or reschedule? You can do that yourself online up to ${hoursPhrase(limits.cancel_reschedule_notice_hours)} before your session — ` +
    "cancellations are refunded minus the card processing fee. Inside that window, just reach out directly."
  );
}

async function loadBookingWindowAnswer(): Promise<string | null> {
  try {
    const { data, error } = await getSupabaseClient()
      .from("scheduling_limits")
      .select("min_notice_hours, max_advance_days, cancel_reschedule_notice_hours")
      .single();
    if (error || !data) throw error ?? new Error("No scheduling_limits row");
    return buildBookingWindowAnswer(data);
  } catch (err) {
    console.error("Failed to load scheduling limits for FAQ:", err);
    return null;
  }
}

import { DEFAULT_OG_IMAGE, LATE_NIGHT_LISTENING_URL, ogImageFromOriginal, type OgImage } from "@/lib/seo";
import type { FixedSlotKey, GridSlotKey } from "@/lib/siteSlots";
import type { FixedPhoto } from "@/lib/sitePhotoTypes";

export type Service = {
  slug: string;
  name: string;
  appointmentTypeName: string;
  tagline: string;
  description: string;
  bannerSlot: FixedSlotKey;
  gridSlot: GridSlotKey;
  faqIds: string[];
  relatedLink?: { label: string; href: string };
};

export const HEADSHOTS_SERVICE: Service = {
  slug: "headshots",
  name: "Headshots",
  appointmentTypeName: "Professional Headshots",
  tagline: "Polished, professional, and unmistakably you.",
  description:
    "Professional portraits for people who need to show up polished — LinkedIn, business branding, personal websites, and professional profiles. Clean, confident, and ready for wherever you need to make a first impression.",
  bannerSlot: "banner:headshots",
  gridSlot: "grid:headshots",
  faqIds: ["what-to-wear", "session-length"],
};

export const CREATIVE_PORTRAITS_SERVICE: Service = {
  slug: "creative-portraits",
  name: "Creative Portraits",
  appointmentTypeName: "Creative Portraits",
  tagline: "Art-directed portraits, built around a concept.",
  description:
    "More personal, more art-directed. Lighting, styling, and concept-driven sessions for people who want something beyond a standard portrait — a set of images that actually feels like you.",
  bannerSlot: "banner:creative-portraits",
  gridSlot: "grid:creative-portraits",
  faqIds: ["what-to-wear", "session-what-happens"],
};

export const BOUDOIR_SERVICE: Service = {
  slug: "boudoir",
  name: "Boudoir & Fine Art Nude",
  appointmentTypeName: "Fine Art Boudoir & Nude",
  tagline: "Intimate work, entirely on your terms.",
  description:
    "Boudoir and fine art nude photography built around trust. This is some of the most personal work I do — shaped entirely around what you're comfortable with, at whatever pace feels right. Every image stays private unless you decide otherwise: fully public, cropped and anonymous, or never shared at all.",
  bannerSlot: "banner:boudoir",
  gridSlot: "grid:boudoir",
  faqIds: ["privacy-boudoir", "sign-anything"],
};

export const MUSIC_SERVICE: Service = {
  slug: "music",
  name: "Music & Performance",
  appointmentTypeName: "Music & Performance Photography",
  tagline: "Live energy, captured from the pit.",
  description:
    "Concert and live-performance photography — bands, solo artists, and venues, shot in the moment. Booked directly by artists, venues, or labels for promo, press, and archival use.",
  bannerSlot: "banner:music",
  gridSlot: "grid:music",
  faqIds: ["session-length", "music-venue-access", "music-usage-rights"],
  relatedLink: {
    label: "See it in action → Late Night Listening",
    href: LATE_NIGHT_LISTENING_URL,
  },
};

export const SERVICES: Service[] = [
  CREATIVE_PORTRAITS_SERVICE,
  BOUDOIR_SERVICE,
  MUSIC_SERVICE,
  HEADSHOTS_SERVICE,
];

// Banner photo as the page's social-share image, resized via the Next image
// optimizer. Never used for boudoir (nude imagery must not appear in link
// previews — see the SEO spec); falls back to the brand image if empty.
export function bannerOgImage(banner: FixedPhoto | null): OgImage {
  if (!banner) return DEFAULT_OG_IMAGE;
  return ogImageFromOriginal(banner.src, banner.width, banner.height, banner.alt);
}

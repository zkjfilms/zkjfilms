// Today's hardcoded site photos, used once by the "Import current site
// photos" button (lib/sitePhotosMigration.ts). After import the database
// is the source of truth; this file only seeds empty slots.
import {
  BOUDOIR_MASONRY_PHOTOS, CREATIVE_PORTRAITS_MASONRY_PHOTOS, HEADSHOTS_MASONRY_PHOTOS, MUSIC_MASONRY_PHOTOS,
} from "@/lib/masonryPhotos";
import type { MediaCategory } from "@/lib/mediaLibrary";
import type { FixedSlotKey, GridSlotKey } from "@/lib/siteSlots";

export type SeedPhoto = { key: string; width: number; height: number; alt: string };
export type SeedGrid = { slot: GridSlotKey; category: MediaCategory; photos: SeedPhoto[] };
export type SeedFixed = {
  slot: FixedSlotKey;
  category: MediaCategory;
  key: string;
  alt: string;
  width?: number;
  height?: number;
  focalX: number;
  focalY: number;
  mobileKey?: string;
};

const strip = (photos: { key: string; width: number; height: number; alt: string }[]): SeedPhoto[] =>
  photos.map(({ key, width, height, alt }) => ({ key, width, height, alt }));

export const SEED_GRIDS: SeedGrid[] = [
  { slot: "grid:headshots", category: "headshots", photos: strip(HEADSHOTS_MASONRY_PHOTOS) },
  { slot: "grid:creative-portraits", category: "creative_portraits", photos: strip(CREATIVE_PORTRAITS_MASONRY_PHOTOS) },
  { slot: "grid:boudoir", category: "boudoir", photos: strip(BOUDOIR_MASONRY_PHOTOS) },
  { slot: "grid:music", category: "music", photos: strip(MUSIC_MASONRY_PHOTOS) },
];

export const SEED_FIXED: SeedFixed[] = [
  {
    slot: "hero:home", category: "general", key: "hero.jpg", mobileKey: "mobile/hero.jpg", focalX: 50, focalY: 50,
    alt: "Woman with dark wavy hair and a nose ring smiling and looking off to the side, framed through out-of-focus green leaves and branches in warm forest light.",
  },
  {
    slot: "hero:home-second", category: "general", key: "second.jpg", mobileKey: "mobile/second.jpg", focalX: 50, focalY: 15,
    alt: "Woman with long wavy dark hair tilted back, off-shoulder white blouse with puff sleeves, standing between two tree trunks with arms outstretched touching the bark, golden backlight filtering through leaves above.",
  },
  { slot: "card:home-boudoir", category: "boudoir", key: "boudoir/gallery/TRA_2587-Edit.jpg", alt: "", focalX: 58, focalY: 50 },
  {
    slot: "banner:headshots", category: "headshots", key: "headshots/lucas.jpg", mobileKey: "mobile/headshots/lucas.jpg",
    width: 6048, height: 4024, focalX: 50, focalY: 10,
    alt: "Black-and-white portrait of a man with dark tousled hair, faint forehead crease, and light stubble, dramatic side lighting on the left half of his face fading to black on the right, wearing a dark crewneck top against a pure black background.",
  },
  {
    slot: "banner:creative-portraits", category: "creative_portraits", key: "creative-portraits/KwaniHero.jpg",
    mobileKey: "mobile/creative-portraits/KwaniHero.jpg", width: 5708, height: 3211, focalX: 50, focalY: 50,
    alt: "Low-angle silhouette of a woman in a black slip dress, head tilted back and one fist raised above her hair, against a pale hazy sky in this Columbia, Missouri portrait.",
  },
  {
    slot: "banner:boudoir", category: "boudoir", key: "boudoir/AnonBanner.jpg", mobileKey: "mobile/boudoir/AnonBanner.jpg", focalX: 50, focalY: 50,
    alt: "Fine art boudoir portrait of a woman on hands and knees across a red studio floor in black lingerie and stockings, head bowed, in soft warm light.",
  },
  {
    slot: "banner:music", category: "music", key: "music/ZJ7_2203.jpg", mobileKey: "mobile/music/ZJ7_2203.jpg",
    width: 6048, height: 4024, focalX: 50, focalY: 50,
    alt: "Long-haired, bearded man in a fedora hat plays pedal steel guitar with a mallet, blue-lit from below against a dark red wall strung with colorful fairy lights.",
  },
  {
    slot: "about:portrait", category: "general", key: "zach-medium.jpg", width: 2009, height: 3016, focalX: 50, focalY: 50,
    alt: "Black-and-white portrait of Zach K. Johnson in profile, hands clasped in front of him, lit in dramatic low-key shadow against a dark background",
  },
];

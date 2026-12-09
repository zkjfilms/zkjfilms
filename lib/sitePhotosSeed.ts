// Today's hardcoded site photos, used once by the "Import current site
// photos" button (lib/sitePhotosMigration.ts). After import the database
// is the source of truth; this file only seeds empty slots.
import { publicImageUrl } from "@/lib/media";
import type { MediaCategory } from "@/lib/mediaLibrary";
import type { MasonryPhoto } from "@/lib/sitePhotoTypes";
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

// Order below is deliberately randomized (not upload order or filename
// order) per request — re-shuffle by hand if you add/remove entries and
// want a fresh order, there's no automatic randomization at render time.
// You don't need to hand-balance the tail so a column doesn't hang past
// its neighbors, though — MasonryGallery places photos with a greedy
// shortest-column-first algorithm that keeps this order but evens out
// column heights on its own. Just add/remove/shuffle for variety.
export const HEADSHOTS_MASONRY_PHOTOS: MasonryPhoto[] = [
  {
    key: "headshots/grace-09039.jpg",
    width: 3058,
    height: 4587,
    alt: "Woman with long wavy caramel-highlighted hair centered part, green eyes, glossy nude lipstick, smiling directly at camera in black blazer, rust top, and gold sapphire pendant against a blush-pink backdrop.",
    src: publicImageUrl("headshots/grace-09039.jpg"),
  },
  {
    key: "headshots/anon-054601.jpg",
    width: 3235,
    height: 4852,
    alt: "Close-cropped headshot of a mustached man in black-framed glasses and gray suit, dramatic side lighting illuminating his face against a nearly black background.",
    src: publicImageUrl("headshots/anon-054601.jpg"),
  },
  {
    key: "headshots/toriamos-22991.jpg",
    width: 2996,
    height: 4503,
    alt: "Black-and-white portrait of a woman in wire-frame glasses and an oversized sweater, head tilted sharply right, wavy hair cascading past one shoulder, soft window light on her face against a plain backdrop.",
    src: publicImageUrl("headshots/toriamos-22991.jpg"),
  },
  {
    key: "headshots/mackenzie-30.jpg",
    width: 3991,
    height: 5999,
    alt: "Black-and-white side-profile close-up of a woman gazing upward, sharp cat-eye liner with dripping lines under one eye, septum ring, dark lips, and a chunky chain-link choker layered with metal ring pendants against a soft white background.",
    src: publicImageUrl("headshots/mackenzie-30.jpg"),
  },
  {
    key: "headshots/lucas-17201.jpg",
    width: 4024,
    height: 5030,
    alt: "Man with tousled brown hair and light stubble looks off to the right, face lit warmly from below-left, dark t-shirt fading into black background.",
    src: publicImageUrl("headshots/lucas-17201.jpg"),
  },
  {
    key: "headshots/toriamos-80391.jpg",
    width: 2734,
    height: 4109,
    alt: "Black-and-white close-up portrait of a woman with voluminous curly dark hair, chin tilted up, faint smile, wearing an open white collared shirt against a dark background with strong side lighting sculpting her cheekbone.",
    src: publicImageUrl("headshots/toriamos-80391.jpg"),
  },
  {
    key: "headshots/angel-2.jpg",
    width: 3732,
    height: 2460,
    alt: "Close-up of a woman with voluminous curled bronde hair gazing to her left, smoky eyeliner and glossy red lips, wearing a beaded gemstone choker and off-shoulder red floral top against a plain gray backdrop.",
    src: publicImageUrl("headshots/angel-2.jpg"),
  },
  {
    key: "headshots/matt.jpg",
    width: 3509,
    height: 4679,
    alt: "Close-up portrait against a dark teal backdrop of a young man with a two-tone mullet, orange-bleached fringe over dark roots, septum ring, chin and cheek piercings, and a faint scar above his eyebrow, dramatic side lighting casting half his face in shadow, wearing a black graphic tee and a beaded chain necklace.",
    src: publicImageUrl("headshots/matt.jpg"),
  },
  {
    key: "headshots/toriamos-35751.jpg",
    width: 2971,
    height: 3714,
    alt: "Black-and-white close-up of a woman with long wavy dark hair, eyes cast down and slight smirk, sunlight rimming one side of her hair against a black background, wearing a white top.",
    src: publicImageUrl("headshots/toriamos-35751.jpg"),
  },
  {
    key: "headshots/dennis.jpg",
    width: 1252,
    height: 1378,
    alt: "Close-up black-and-white portrait of a heavyset man in a patterned shirt, furrowed brow, eyes cast to the side, deep shadow engulfing half his face.",
    src: publicImageUrl("headshots/dennis.jpg"),
  },
  {
    key: "headshots/toriamos-10251321.jpg",
    width: 1400,
    height: 2100,
    alt: "Close-up of a woman with dark blunt-cut bangs, eyes closed and chin tilted down, nose ring visible, thin dried vines hanging vertically across her face and fern-tattooed shoulder, warm amber lighting.",
    src: publicImageUrl("headshots/toriamos-10251321.jpg"),
  },
  {
    key: "headshots/toriamos-44551.jpg",
    width: 4024,
    height: 6048,
    alt: "Black-and-white close-up of a young woman with wavy hair parted to one side, gazing off-camera with a subtle closed-mouth expression, dramatic side lighting fading into a black background.",
    src: publicImageUrl("headshots/toriamos-44551.jpg"),
  },
  {
    key: "headshots/traci.jpg",
    width: 3041,
    height: 4562,
    alt: "Woman with curly hair swept up, teal-framed cat-eye glasses, and red lipstick gazes upward as amber light warms her face and blue light rims her ear and earring against total black.",
    src: publicImageUrl("headshots/traci.jpg"),
  },
];

export const CREATIVE_PORTRAITS_MASONRY_PHOTOS: MasonryPhoto[] = [
  {
    key: "creative-portraits/anon-056401.jpg",
    width: 3725,
    height: 4656,
    alt: "Woman with tousled dark hair looking down, seated on a stone ledge in a white off-shoulder dress, dangling a black hat from one hand over a wooded creek backdrop.",
    src: publicImageUrl("creative-portraits/anon-056401.jpg"),
  },
  {
    key: "creative-portraits/anon-056041.jpg",
    width: 5642,
    height: 3761,
    alt: "Woman in a cream smocked-bodice blouse lying in grass, head tilted toward camera, one hand raised near her hair, the other resting on a dark hat beside her, warm low-angled light on her face.",
    src: publicImageUrl("creative-portraits/anon-056041.jpg"),
  },
  {
    key: "creative-portraits/anon-058881.jpg",
    width: 3771,
    height: 5657,
    alt: "Black-and-white portrait of a woman with a septum ring and feather earring, one arm raised above her head, dark hair swept across her bare shoulder, wearing a black slip dress with delicate arm bracelets, standing outdoors against a blurred tree line.",
    src: publicImageUrl("creative-portraits/anon-058881.jpg"),
  },
  {
    key: "creative-portraits/dsc-0536-4.jpg",
    width: 6048,
    height: 4024,
    alt: "Black-and-white low-angle portrait of a woman with long striped braids and a spiky feathered collar, chin tilted up, half her face lit and half in shadow beside a stone wall.",
    src: publicImageUrl("creative-portraits/dsc-0536-4.jpg"),
  },
  {
    key: "creative-portraits/traci-157.jpg",
    width: 4024,
    height: 6048,
    alt: "Black-and-white studio portrait of a woman with a loose top-knot and dangling round earrings, eyes closed and smiling as she clutches layers of black tulle ruffles at her chest, the full gown cascading into a long train on the floor.",
    src: publicImageUrl("creative-portraits/traci-157.jpg"),
  },
  {
    key: "creative-portraits/anon-058591.jpg",
    width: 4369,
    height: 2731,
    alt: "Woman with a small nose ring and beauty mark tilts her chin down, gazing through a gap in blurred green foliage, wearing a thin dark strap top.",
    src: publicImageUrl("creative-portraits/anon-058591.jpg"),
  },
  {
    key: "creative-portraits/anon-057561.jpg",
    width: 3594,
    height: 4492,
    alt: "Woman in an off-shoulder white top rests one raised hand on tree bark, head tilted back and eyes glancing sideways in warm golden backlight filtering through leaves.",
    src: publicImageUrl("creative-portraits/anon-057561.jpg"),
  },
  {
    key: "creative-portraits/anon-058691.jpg",
    width: 6240,
    height: 3510,
    alt: "Silhouetted against a pale dusk sky, a long-haired woman in a sleeveless dress and knee-high boots tilts her head back with both arms raised, fingers curled skyward, framed by dark treelines in an open field.",
    src: publicImageUrl("creative-portraits/anon-058691.jpg"),
  },
  {
    key: "creative-portraits/anon-058841.jpg",
    width: 5706,
    height: 3210,
    alt: "Side-profile silhouette of a woman in a black spaghetti-strap dress tilting her head back, one arm stretched skyward with hand curled, dark hair blown sideways across her face, low-angle shot against a hazy monochrome sky.",
    src: publicImageUrl("creative-portraits/anon-058841.jpg"),
  },
  {
    key: "creative-portraits/dsc-0557.jpg",
    width: 5081,
    height: 3381,
    alt: "Female vocalist with black-to-blonde dreadlocks and dark lipstick rests one hand on her waist, wearing a black feathered collar and leather corset belt, four tattooed bandmates in black band tees blurred behind her on a stone building's steps at golden hour.",
    src: publicImageUrl("creative-portraits/dsc-0557.jpg"),
  },
  {
    key: "ocean-of-slumber",
    width: 5077,
    height: 3378,
    alt: "Black-and-white editorial group portrait: a woman with long dreadlocks, dark makeup, and a feathered collar stands in front of four bearded bandmates in a dramatic, gothic-toned session",
    src: "https://pub-a78d2319f08941ff9a3249390ab8f644.r2.dev/ocean-of-slumber.jpg",
  },
];

// Only client-approved, publicly-releasable images belong here — add new
// ones through Admin → Library. Uploaded to the R2 public
// bucket rather than committed to git, since this gallery has grown to
// 300+ MB of full-res exports, which would otherwise bloat the repo
// permanently — see lib/media.ts.
//
// Order is pre-interleaved by session/subject (round-robin across
// filename-derived groups — "Andi-8968138.jpg", "anon-27571.jpg",
// "anon13.jpg" — so consecutive grid images aren't from the same shoot),
// not upload order. Re-shuffle by hand if you add/remove entries.
//
// Alt text is written per photo (light, pose, setting, palette, mood) but
// kept non-explicit and free of identifying detail: no names, tattoos,
// piercings, distinctive jewellery or face + hair combinations. Nudity is
// described only in general art terms ("nude figure study", "bare back").
// tests/galleryAlts.test.ts guards uniqueness and length.
export const BOUDOIR_MASONRY_PHOTOS: MasonryPhoto[] = [
  {
    key: "boudoir/gallery/Andi-8968138.jpg",
    width: 3880,
    height: 5831,
    alt: "Playful close portrait of a woman lying on her stomach, chin propped on both fists, glancing aside against a soft candy-pink backdrop in warm even light.",
  },
  {
    key: "boudoir/gallery/TRA_2561-Edit.jpg",
    width: 5753,
    height: 3828,
    alt: "Overhead crop of hips and crossed legs in black lace lingerie and sheer thigh-high stockings on a deep red floor, low warm light and moody shadow.",
  },
  {
    key: "boudoir/gallery/TRA_2576-Edit.jpg",
    width: 6048,
    height: 4024,
    alt: "Fine art boudoir portrait shot from above: a woman lies upside down on red seamless paper in strappy black lace, one hand at her chest, gazing up.",
  },
  {
    key: "boudoir/gallery/TRA_2579-Edit.jpg",
    width: 4024,
    height: 6048,
    alt: "Vertical frame of a woman reclining on a crimson floor, stockinged legs resting up on a chair, eyes closed and smiling, bathed in soft amber light.",
  },
  {
    key: "boudoir/gallery/TRA_2587-Edit.jpg",
    width: 3450,
    height: 2295,
    alt: "Tight overhead portrait with one arm curled above her head and hair fanned across red paper, black harness lingerie, warm filmic tones and a calm gaze.",
  },
  {
    key: "boudoir/gallery/TRA_2590-Edit.jpg",
    width: 3718,
    height: 2474,
    alt: "Dreamy in-camera multiple exposure of a reclining figure in black lace, layered and blurred into swirls of warm amber and red, like a half-remembered moment.",
  },
  {
    key: "boudoir/gallery/TRA_2602-Edit.jpg",
    width: 4024,
    height: 6048,
    alt: "High-angle shot of a woman on hands and one knee across an expanse of red floor, one stockinged leg lifted behind her, head bowed in warm studio light.",
  },
  {
    key: "boudoir/gallery/anon-27571.jpg",
    width: 5693,
    height: 3788,
    alt: "Painterly scene of a woman asleep on a fur throw in a satin slip, framed by peach dahlias and pale daisies, glowing in golden, candle-warm light.",
  },
  {
    key: "boudoir/gallery/anon1.jpg",
    width: 4024,
    height: 6048,
    alt: "Black-and-white high-key study cropped at the lips: a lace-trimmed corset and sheer frilled apron, one hand lifting the hem against bright window light.",
  },
  {
    key: "boudoir/gallery/anon-28741.jpg",
    width: 4912,
    height: 3268,
    alt: "Reclining nude figure study from behind, face turned away into a fur blanket, a lace-edged blouse gathered at the waist, washed in honey-gold light.",
  },
  {
    key: "boudoir/gallery/anon10.jpg",
    width: 4024,
    height: 6048,
    alt: "Dramatic backlit black-and-white portrait in a sheer black tulle robe, gaze turned to the side, the figure nearly silhouetted against a white window.",
  },
  {
    key: "boudoir/gallery/anon-29111.jpg",
    width: 5309,
    height: 3532,
    alt: "Soft-focus portrait of a woman leaning forward beneath a veil of sheer ivory fabric, looking down and aside, glowing in warm amber bedroom light.",
  },
  {
    key: "boudoir/gallery/anon11.jpg",
    width: 4024,
    height: 6048,
    alt: "Fine art boudoir silhouette from behind: bare shoulders above an off-the-shoulder ruffled tulle gown, backlit by a curtained window in black and white.",
  },
  {
    key: "boudoir/gallery/anon-44911.jpg",
    width: 5186,
    height: 3450,
    alt: "Low-key nude torso study, one hand resting at the collarbone, skin lit by a single warm source and falling off into a black background.",
  },
  {
    key: "boudoir/gallery/anon13.jpg",
    width: 4024,
    height: 6048,
    alt: "Full-length black-and-white silhouette from behind, a voluminous tulle gown trailing across a wood floor toward sheer window curtains flooded with light.",
  },
  {
    key: "boudoir/gallery/anon-45931.jpg",
    width: 3807,
    height: 5722,
    alt: "Warm, intimate nude study cropped below the chin, a crisp white shirt slipping off both shoulders, sculpted by soft side light against deep shadow.",
  },
  {
    key: "boudoir/gallery/anon15.jpg",
    width: 1587,
    height: 2380,
    alt: "Old-master style portrait of a seated woman in a dark sheer wrap, cradling an ornate gilded frame fragment against a deep red backdrop in low light.",
  },
  {
    key: "boudoir/gallery/anon-46001.jpg",
    width: 5762,
    height: 3834,
    alt: "Overhead view of a figure reclining on a tufted leather sofa in an open white shirt and black lace, rendered in warm, dim, chiaroscuro light.",
  },
  {
    key: "boudoir/gallery/anon2.jpg",
    width: 6048,
    height: 4024,
    alt: "High-key black-and-white crop from behind: ribbon-tied black lingerie and thigh-high stockings, one hand at the hip, edges glowing from window light.",
  },
  {
    key: "boudoir/gallery/anon-46661.jpg",
    width: 4024,
    height: 6048,
    alt: "Moody monochrome close study of pleated black tulle crossed over the torso, curls at the edge of frame, deep shadows broken by a thin line of light.",
  },
  {
    key: "boudoir/gallery/anon3.jpg",
    width: 5380,
    height: 3580,
    alt: "Fine art boudoir silhouette of a woman standing before sheer curtains in strappy lingerie, stockings and tall boots, looking back over her shoulder.",
  },
  {
    key: "boudoir/gallery/anon-47071.jpg",
    width: 4024,
    height: 6048,
    alt: "Backlit black-and-white nude figure study framed by an open black tulle robe, cropped at the chin, the body's contours traced by soft window light.",
  },
  {
    key: "boudoir/gallery/anon4.jpg",
    width: 4024,
    height: 6048,
    alt: "Black-and-white portrait glancing back over a bare shoulder toward the camera, the long curve of the back lit against a bright, washed-out window.",
  },
  {
    key: "boudoir/gallery/anon-47161.jpg",
    width: 4024,
    height: 6048,
    alt: "Intimate black-and-white crop at the lips, a ruffled sheer robe slipping from one shoulder, soft window light grazing the skin with gentle grain.",
  },
  {
    key: "boudoir/gallery/anon5.jpg",
    width: 6048,
    height: 4024,
    alt: "High-key monochrome torso study with one arm raised and a hand drawn across the chest, the figure fading into pure white light at the edges.",
  },
  {
    key: "boudoir/gallery/anon-47291.jpg",
    width: 4024,
    height: 6048,
    alt: "Fine art boudoir nude in black and white, standing with a hand over the heart and the other holding a sheer curtain, softly backlit and cropped at the chin.",
  },
  {
    key: "boudoir/gallery/anon6.jpg",
    width: 3884,
    height: 5838,
    alt: "Low-key black-and-white nude figure study with both arms stretched overhead like a dancer, pale skin lit from one side against a black void.",
  },
  {
    key: "boudoir/gallery/anon7.jpg",
    width: 4024,
    height: 6048,
    alt: "Full-length standing nude in tall black boots, hands behind the head, spotlit against black seamless with deep negative space below, black and white.",
  },
  {
    key: "boudoir/gallery/anon9.jpg",
    width: 3092,
    height: 4647,
    alt: "Chiaroscuro nude figure study holding a black tulle robe open behind her, gaze turned aside, a single light carving the form out of darkness.",
  },
].map((photo) => ({ ...photo, src: publicImageUrl(photo.key) }));

export const MUSIC_MASONRY_PHOTOS: MasonryPhoto[] = [
  {
    key: "music/ZJ7_9472.jpg",
    width: 2048,
    height: 1363,
    alt: "Long-exposure concert photo of a guitarist with head tilted back, red and teal light trails swirling around their torso and instrument, dark audience silhouettes framing left and right.",
    src: publicImageUrl("music/ZJ7_9472.jpg"),
  },
  {
    key: "music/P1033772.jpg",
    width: 6000,
    height: 4000,
    alt: "Black-and-white stage shot from behind the crowd: silhouetted hands raised in horns, a guitarist lifting his instrument overhead, long-haired bassist and drummer lit by three hazy backlights.",
    src: publicImageUrl("music/P1033772.jpg"),
  },
  {
    key: "music/ZJ7_8365.jpg",
    width: 3219,
    height: 4024,
    alt: "Bearded saxophonist with shaggy hair bowed over his instrument, silhouetted against a bright backlight beside two stage microphones.",
    src: publicImageUrl("music/ZJ7_8365.jpg"),
  },
  {
    key: "music/ZJ7_1511-2.jpg",
    width: 6048,
    height: 4024,
    alt: "Trumpet player with green-painted face and shaved head plays mid-note beside a spike-crowned, mask-wearing guitarist lit in dim red-orange stage light.",
    src: publicImageUrl("music/ZJ7_1511-2.jpg"),
  },
  {
    key: "music/ZJ7_2204.jpg",
    width: 6048,
    height: 4024,
    alt: "Bearded man with long gray hair bent over a wooden cajon-like instrument on stage, blue lighting casting his profile against a red wall strung with colorful string lights.",
    src: publicImageUrl("music/ZJ7_2204.jpg"),
  },
  {
    key: "music/ZJ7_5662.jpg",
    width: 6048,
    height: 4024,
    alt: "Black-and-white stage shot of a shirtless-armed singer in a white t-shirt and dark jeans, bent backward with one tattooed arm raised and fingers splayed, mic cable trailing down, silhouetted figures faintly visible in the dark foreground.",
    src: publicImageUrl("music/ZJ7_5662.jpg"),
  },
  {
    key: "music/Opeth_4.jpg",
    width: 4940,
    height: 3293,
    alt: "Long-haired musician in a black wide-brimmed hat, mouth open mid-shout, gripping a white PRS guitar neck beside an angled boom microphone in hazy monochrome stage light.",
    src: publicImageUrl("music/Opeth_4.jpg"),
  },
  {
    key: "music/ZJ7_9515-2.jpg",
    width: 1638,
    height: 2048,
    alt: "Blurred silhouette bending forward with arm raised near face, set against teal light with two clusters of orange spark trails streaking diagonally in the foreground.",
    src: publicImageUrl("music/ZJ7_9515-2.jpg"),
  },
  {
    key: "music/P1033695.jpg",
    width: 6000,
    height: 4000,
    alt: "Low-angle black-and-white shot of a shaggy-haired guitarist gripping a dark flying-V guitar, hair blown mid-motion, silhouetted against a bright circular stage light.",
    src: publicImageUrl("music/P1033695.jpg"),
  },
  {
    key: "music/ZJ7_0909.jpg",
    width: 6048,
    height: 4024,
    alt: "Bob-haired guitarist in a black graphic tank top plays a red guitar with an illuminated effects unit clipped to the strap, bathed in blue stage light, eyes cast down toward the fretboard.",
    src: publicImageUrl("music/ZJ7_0909.jpg"),
  },
  {
    key: "music/ZJ7_9269.jpg",
    width: 6048,
    height: 4024,
    alt: "Two hooded, masked guitarists on a smoky stage, front figure with foot propped on a monitor and guitar tilted upward, second musician crouched behind mid-strum, both lit in dim teal-blue haze.",
    src: publicImageUrl("music/ZJ7_9269.jpg"),
  },
  {
    key: "music/RC_D_B-838432.jpg",
    width: 6048,
    height: 4024,
    alt: "Bearded, long-haired bassist mid-scream at a low-angle stage shot, tattooed forearm gripping the fretboard, drum kit and flame-patterned backdrop blurred behind him.",
    src: publicImageUrl("music/RC_D_B-838432.jpg"),
  },
  {
    key: "music/ZJ7_5851.jpg",
    width: 5291,
    height: 3520,
    alt: "Bald male performer clenching a corded microphone to his mouth with a wristband-clad fist, brow furrowed, satin floral jacket open over a tank top, spotlight cutting through darkness behind him.",
    src: publicImageUrl("music/ZJ7_5851.jpg"),
  },
  {
    key: "music/ZJ7_6290.jpg",
    width: 2048,
    height: 1363,
    alt: "Two corpse-painted black metal musicians onstage, one in spiked shoulder armor and tall spiked boots striking a wide-legged pose with a V-shaped guitar, the other in a sleeveless black shirt playing bass with foot propped on a monitor, thick fog and backlit haze behind a partly obscured band logo.",
    src: publicImageUrl("music/ZJ7_6290.jpg"),
  },
  {
    key: "music/ZJ7_9441-2.jpg",
    width: 1638,
    height: 2048,
    alt: "Silhouetted metal vocalist in profile, head tilted back, hair flying upward, one knee raised on stage riser, gripping a mic wrapped in frayed fabric against hazy backlit fog.",
    src: publicImageUrl("music/ZJ7_9441-2.jpg"),
  },
  {
    key: "music/ZJ7_1330-2.jpg",
    width: 6048,
    height: 4024,
    alt: "Long-exposure blur of a musician swinging their head, orange stage light trailing through hair like flames, a hand gripping a guitar neck in the dark foreground, small red light glowing bottom right.",
    src: publicImageUrl("music/ZJ7_1330-2.jpg"),
  },
  {
    key: "music/ZJ7_5642.jpg",
    width: 2968,
    height: 1975,
    alt: "Person in a dark hood and mask painted with white sigil-like symbols across the face, gripping their chest with a soiled hand, backlit by bright white haze with a dark blurred orb in the foreground.",
    src: publicImageUrl("music/ZJ7_5642.jpg"),
  },
  {
    key: "music/Opeth_3.jpg",
    width: 6048,
    height: 4024,
    alt: "Long-exposure black-and-white stage shot of a singer's blurred silhouette leaning into a mic stand, streaked light trails crossing the frame amid dense white haze.",
    src: publicImageUrl("music/Opeth_3.jpg"),
  },
  {
    key: "music/ZJ7_7250.jpg",
    width: 6048,
    height: 4024,
    alt: "Silhouetted singer on stage tilting head back, arm raised high gripping a chain-suspended microphone, blurred with streaks of blue haze light behind.",
    src: publicImageUrl("music/ZJ7_7250.jpg"),
  },
  {
    key: "music/ZJ7_5559.jpg",
    width: 6048,
    height: 4024,
    alt: "Low-angle shot of a bearded singer in a geometric-print jacket, eyes closed, gripping a mic with raised fist as stage lights streak diagonally overhead.",
    src: publicImageUrl("music/ZJ7_5559.jpg"),
  },
  {
    key: "music/P1033799.jpg",
    width: 5686,
    height: 3791,
    alt: "Black-and-white stage shot of four musicians spread across a wide stage flanked by two tall carved obelisk pillars, guitarist and vocalist at center mics, drummer backlit behind cymbals, crisscrossing light beams cutting through haze above a silhouetted crowd of raised phones in the foreground.",
    src: publicImageUrl("music/P1033799.jpg"),
  },
  {
    key: "music/ZJ7_5998.jpg",
    width: 6048,
    height: 4024,
    alt: "Male performer with a bird-and-rattlesnake tattoo on his forearm sings into a microphone, head tilted down, one arm outstretched, under vivid purple stage lighting with a chain necklace visible.",
    src: publicImageUrl("music/ZJ7_5998.jpg"),
  },
  {
    key: "music/RC_D_B-101443615.jpg",
    width: 5580,
    height: 3713,
    alt: "Black-and-white low-angle shot of a bearded, long-haired musician screaming into a mic stand while gripping an angled guitar neck, \"metal\" tattooed on his raised forearm, a single round stage light glowing over his shoulder.",
    src: publicImageUrl("music/RC_D_B-101443615.jpg"),
  },
];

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

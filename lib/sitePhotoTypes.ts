// Photo shapes the public pages render. Client-safe (types only).

export type MasonryPhoto = {
  key: string;
  width: number;
  height: number;
  alt: string;
  src: string;
};

export type FixedPhoto = {
  key: string;
  src: string;
  alt: string;
  width: number;
  height: number;
  focal: { x: number; y: number };
  // CSS object-position built from the focal point, e.g. "58% 20%".
  objectPosition: string;
  // Separate phone image (served on portrait screens), when one is set.
  mobile: { src: string; alt: string; width: number; height: number } | null;
};

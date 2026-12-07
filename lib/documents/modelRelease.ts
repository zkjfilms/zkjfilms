import type { DocumentSchema } from "./schema";

// Field groups for templates.model_release ({{field:<id>}} markers).
// Labels are owner-approved copy (2026-12-07) — snapshotted into each
// contract's form_schema, so changing them never alters a sent document.
export const MODEL_RELEASE_SCHEMA: DocumentSchema = {
  type: "model_release",
  title: "Model Release & Studio Conduct Agreement",
  requireDob: true,
  minAge: 18,
  groups: [
    {
      id: "medium",
      kind: "multi",
      minSelected: 1,
      label: "Medium",
      options: [
        { id: "photo", label: "Photo" },
        { id: "video", label: "Video" },
      ],
    },
    {
      id: "visibility",
      kind: "single",
      label: "Visibility (choose one)",
      options: [
        { id: "public", label: "Public — face and distinguishing features may appear in final media" },
        { id: "anonymous", label: "Anonymous — face won't appear in final media (Photographer is not responsible for editing out tattoos, piercings or other body modifications)" },
        { id: "private", label: "Private — images may not be displayed publicly, including online, by Photographer or the Model" },
      ],
    },
    {
      id: "style",
      kind: "multi",
      minSelected: 0,
      label: "Content",
      options: [
        { id: "lingerie", label: "Lingerie and/or underwear" },
        { id: "topless", label: "Topless" },
        { id: "nude", label: "Fully nude (topless and bottomless)" },
        { id: "kink_gear", label: "Kink-related gear (the studio has some; bring any personal gear you'd like to use)" },
        { id: "impact", label: "Impact / spanking (solo or with a consenting partner)" },
        { id: "rope", label: "Shibari, rope or restraint bondage (self-tie or with a consenting partner)" },
        { id: "simulated_solo", label: "Simulated solo sexual activity (talk with Photographer beforehand about what you're comfortable with)" },
        { id: "unsimulated_solo", label: "Unsimulated solo sexual activity (bring any personal toys or devices; the studio doesn't provide them)" },
        { id: "unsimulated_partner", label: "Unsimulated sexual activity with a consenting partner (consent must be confirmed before shooting; the shoot stops immediately if it's withdrawn)" },
      ],
    },
  ],
};

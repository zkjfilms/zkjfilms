// "Suggest alt text" for library photos: asks Claude to describe the photo,
// returns a draft for the owner to review. Nothing is saved here.
import Anthropic from "@anthropic-ai/sdk";
import type { MediaCategory } from "@/lib/mediaLibrary";

const CATEGORY_CONTEXT: Record<MediaCategory, string> = {
  headshots: "a professional headshot",
  creative_portraits: "a creative portrait",
  boudoir: "a boudoir portrait. Keep the description tasteful and non-explicit: describe pose, styling, setting and light, never body parts in sexual terms",
  music: "a music and live-performance photo",
  general: "a portrait photography portfolio image",
};

export function altTextPrompt(category: MediaCategory): string {
  return `Write alt text for this photo from a Columbia, Missouri photography portfolio. It is ${CATEGORY_CONTEXT[category]}.

Describe only what is literally visible: subject, pose, framing, clothing or styling, setting, and light. Be specific enough that the sentence couldn't just as well describe a different photo from the same shoot.

Bad (too generic): "A woman smiling for a professional headshot."
Good (specific): "Woman in a navy blazer leaning against a brick wall, laughing mid-turn with soft window light across one side of her face."

Rules:
- One sentence, roughly 12-25 words.
- Never use "image of", "photo of", "picture of", "photograph of", "stock photo", "professional headshot", or "posing for the camera".
- No vague superlatives such as "beautiful", "stunning", "amazing", "gorgeous" or "lovely".
- Don't guess names, identities or anything you can't see.
- Before answering, check your draft against these rules and rewrite it if it fails.

Reply with the alt text only, no quotes or preamble.`;
}

// Trim, drop wrapping quotes, collapse whitespace, cap at the field's 400 chars.
export function cleanAltText(raw: string): string {
  const text = raw.trim().replace(/^["'“”‘’]+|["'“”‘’]+$/g, "").replace(/\s+/g, " ").trim();
  return text.slice(0, 400);
}

export class AltTextUnavailable extends Error {}

export async function suggestAltText(imageUrl: string, category: MediaCategory): Promise<string> {
  const client = new Anthropic();
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low" },
    messages: [
      {
        role: "user",
        content: [
          { type: "image", source: { type: "url", url: imageUrl } },
          { type: "text", text: altTextPrompt(category) },
        ],
      },
    ],
  });
  if (response.stop_reason === "refusal") throw new AltTextUnavailable("Claude declined to describe this photo.");
  const text = response.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ");
  const alt = cleanAltText(text);
  if (!alt) throw new AltTextUnavailable("No alt text came back.");
  return alt;
}

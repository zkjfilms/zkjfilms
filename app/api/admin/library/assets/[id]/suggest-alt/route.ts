import Anthropic, { CredentialsError } from "@anthropic-ai/sdk";
import { requireAdmin } from "@/lib/adminAccess";
import { getSupabaseClient } from "@/lib/supabase";
import { serverError } from "@/lib/galleryAdmin";
import { AltTextUnavailable, suggestAltText } from "@/lib/altText";
import { publicImageUrl } from "@/lib/media";
import { isMediaCategory } from "@/lib/mediaLibrary";
import { isUuid } from "@/lib/relations";

type Params = { params: Promise<{ id: string }> };

// Returns { alt } — a draft for the owner to review in the panel. Not saved.
export async function POST(_request: Request, { params }: Params) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const { id } = await params;
  if (!isUuid(id)) return Response.json({ error: "Not found." }, { status: 404 });
  try {
    const { data, error } = await getSupabaseClient()
      .from("media_assets")
      .select("key, category")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return Response.json({ error: "Not found." }, { status: 404 });
    const category = isMediaCategory(data.category) ? data.category : "general";
    const alt = await suggestAltText(publicImageUrl(data.key), category);
    return Response.json({ alt });
  } catch (err) {
    if (err instanceof AltTextUnavailable) return Response.json({ error: err.message }, { status: 422 });
    if (err instanceof CredentialsError) {
      console.error("Alt text suggestion: ANTHROPIC_API_KEY is not set");
      return Response.json({ error: "Alt text suggestions aren't set up (API key missing)." }, { status: 503 });
    }
    if (err instanceof Anthropic.AuthenticationError) {
      console.error("Alt text suggestion: Anthropic credentials rejected", err.status);
      return Response.json({ error: "Alt text suggestions aren't set up (API key missing or invalid)." }, { status: 503 });
    }
    if (err instanceof Anthropic.RateLimitError) {
      return Response.json({ error: "Too many suggestions at once. Try again in a minute." }, { status: 429 });
    }
    if (err instanceof Anthropic.APIError) {
      console.error("Alt text suggestion failed", err.status, err.message);
      return Response.json({ error: "Couldn't get a suggestion right now. Write it by hand or try again." }, { status: 502 });
    }
    return serverError("Alt text suggestion failed", err);
  }
}

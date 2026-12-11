import { requireAdmin } from "@/lib/adminAccess";
import { parsePaymentSettings } from "@/lib/paymentSettings";
import { savePaymentSettings } from "@/lib/paymentSettingsStore";

export async function PUT(request: Request) {
  if (!(await requireAdmin())) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }
  const parsed = parsePaymentSettings(await request.json().catch(() => null));
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  try {
    await savePaymentSettings(parsed);
  } catch (err) {
    console.error("payment settings save failed:", err);
    return Response.json({ error: "Something went wrong." }, { status: 500 });
  }
  return Response.json({ ok: true });
}

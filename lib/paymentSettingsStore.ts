import type { SupabaseClient } from "@supabase/supabase-js";
import { getSupabaseClient } from "@/lib/supabase";
import { rowToSettings, settingsToRow, type PaymentSettings } from "@/lib/paymentSettings";

// Server only (service-role client). Throws on a database error so callers
// never mistake "couldn't read" for "nothing configured".
export async function getPaymentSettings(supabase: SupabaseClient = getSupabaseClient()): Promise<PaymentSettings> {
  const { data, error } = await supabase.from("payment_settings").select("*").eq("id", 1).maybeSingle();
  if (error) throw error;
  return rowToSettings(data);
}

export async function savePaymentSettings(settings: PaymentSettings, supabase: SupabaseClient = getSupabaseClient()): Promise<void> {
  const { error } = await supabase
    .from("payment_settings")
    .upsert({ id: 1, ...settingsToRow(settings), updated_at: new Date().toISOString() });
  if (error) throw error;
}

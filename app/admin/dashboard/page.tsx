import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/adminAccess";

// Old address for Contracts; kept so bookmarks still work.
export default async function OldContractsPage() {
  if (!(await requireAdmin())) return null;
  redirect("/admin/contracts");
}

import { redirect } from "next/navigation";

// Old address for Contracts; kept so bookmarks still work.
export default function OldContractsPage() {
  redirect("/admin/contracts");
}

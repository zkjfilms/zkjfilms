import { redirect } from "next/navigation";

// Land on Bookings (first in the admin nav) — it opens on upcoming sessions.
export default function AdminIndexPage() {
  redirect("/admin/bookings");
}

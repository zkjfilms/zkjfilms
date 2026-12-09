import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import ServiceLandingPage from "@/components/ServiceLandingPage";
import JsonLd from "@/components/JsonLd";
import { breadcrumbJsonLd, serviceJsonLd } from "@/lib/jsonLd";
import { servicePrice } from "@/lib/servicePricing";
import { getGrid } from "@/lib/sitePhotos";
import { ROUTES } from "@/content/pages";
import { HEADSHOTS_SERVICE, serviceOgImage } from "@/lib/services";

export function generateMetadata(): Metadata {
  return pageMetadata("headshots", serviceOgImage(HEADSHOTS_SERVICE));
}

// Live "from" price for the Offer schema — same appointment_types data as
// /book. Revalidate so admin price changes appear without a redeploy.
export const revalidate = 300;

export default async function HeadshotsPage() {
  const s = HEADSHOTS_SERVICE;
  const [price, photos] = await Promise.all([servicePrice(s.appointmentTypeName), getGrid(s.gridSlot)]);
  return (
    <>
      <JsonLd data={[serviceJsonLd({ name: s.appointmentTypeName, description: s.description, path: ROUTES.headshots.path, image: serviceOgImage(s).url, startingPriceCents: price }), breadcrumbJsonLd("headshots")]} />
      <ServiceLandingPage service={s} photos={photos} />
    </>
  );
}

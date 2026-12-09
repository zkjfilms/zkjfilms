import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import ServiceLandingPage from "@/components/ServiceLandingPage";
import JsonLd from "@/components/JsonLd";
import { breadcrumbJsonLd, serviceJsonLd } from "@/lib/jsonLd";
import { servicePrice } from "@/lib/servicePricing";
import { getFixed, getGrid } from "@/lib/sitePhotos";
import { ROUTES } from "@/content/pages";
import { HEADSHOTS_SERVICE, bannerOgImage } from "@/lib/services";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata("headshots", bannerOgImage(await getFixed(HEADSHOTS_SERVICE.bannerSlot)));
}

// Live "from" price for the Offer schema — same appointment_types data as
// /book. Revalidate so admin price changes appear without a redeploy.
export const revalidate = 300;

export default async function HeadshotsPage() {
  const s = HEADSHOTS_SERVICE;
  const [price, photos, banner] = await Promise.all([
    servicePrice(s.appointmentTypeName), getGrid(s.gridSlot), getFixed(s.bannerSlot),
  ]);
  return (
    <>
      <JsonLd data={[serviceJsonLd({ name: s.appointmentTypeName, description: s.description, path: ROUTES.headshots.path, image: bannerOgImage(banner).url, startingPriceCents: price }), breadcrumbJsonLd("headshots")]} />
      <ServiceLandingPage service={s} photos={photos} banner={banner} />
    </>
  );
}

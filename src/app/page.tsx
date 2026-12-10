import { listPublicSpots } from "@/lib/store";
import { StorefrontClient } from "@/components/StorefrontClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const { spots } = await listPublicSpots();
  return <StorefrontClient initialSpots={spots} />;
}

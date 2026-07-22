import { CityMoodExperience } from "@/components/city-mood-experience";

export default function Home() {
  const mapboxToken = process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN ?? "";
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const supabasePublishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  const triggerEnabled = Boolean(
    process.env.TRIGGER_SECRET_KEY &&
      process.env.TRIGGER_PROJECT_REF &&
      process.env.OPENAI_API_KEY,
  );

  return (
    <CityMoodExperience
      mapboxToken={mapboxToken}
      supabaseUrl={supabaseUrl}
      supabasePublishableKey={supabasePublishableKey}
      triggerEnabled={triggerEnabled}
    />
  );
}

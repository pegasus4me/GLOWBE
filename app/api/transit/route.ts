import { NextResponse } from "next/server";
import { z } from "zod";

const transitRequestSchema = z.object({
  from: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).strict(),
  to: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).strict(),
  at: z.iso.datetime({ offset: true }),
}).strict();

type NavitiaSection = {
  type?: string;
  mode?: string;
  duration?: number;
  departure_date_time?: string;
  arrival_date_time?: string;
  from?: { name?: string };
  to?: { name?: string };
  display_informations?: {
    commercial_mode?: string;
    label?: string;
    code?: string;
    color?: string;
    direction?: string;
  };
  stop_date_times?: unknown[];
};

type NavitiaJourney = {
  duration?: number;
  departure_date_time?: string;
  arrival_date_time?: string;
  nb_transfers?: number;
  sections?: NavitiaSection[];
};

function navitiaDate(iso: string) {
  const paris = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const values = Object.fromEntries(paris.map((part) => [part.type, part.value]));
  return `${values.year}${values.month}${values.day}T${values.hour}${values.minute}${values.second}`;
}

function transitMode(section: NavitiaSection) {
  const value = `${section.display_informations?.commercial_mode ?? ""} ${section.mode ?? ""}`.toLowerCase();
  if (value.includes("rer")) return "rer";
  if (value.includes("métro") || value.includes("metro")) return "metro";
  if (value.includes("bus")) return "bus";
  if (value.includes("tram")) return "tram";
  if (section.type === "street_network") return "walking";
  return "train";
}

function normalizeJourney(journey: NavitiaJourney) {
  return {
    durationSeconds: journey.duration ?? 0,
    departureAt: journey.departure_date_time ?? "",
    arrivalAt: journey.arrival_date_time ?? "",
    transfers: journey.nb_transfers ?? 0,
    legs: (journey.sections ?? []).flatMap((section) => {
      const durationSeconds = section.duration ?? 0;
      const from = section.from?.name ?? "Your location";
      const to = section.to?.name ?? "Destination";
      if (!durationSeconds || !section.type) return [];
      const mode = transitMode(section);
      return [{
        mode,
        durationSeconds,
        from,
        to,
        line: section.display_informations?.code || section.display_informations?.label || null,
        direction: section.display_informations?.direction ?? null,
        color: section.display_informations?.color ?? null,
        stopCount: Array.isArray(section.stop_date_times) ? Math.max(0, section.stop_date_times.length - 1) : null,
        departureAt: section.departure_date_time ?? null,
        arrivalAt: section.arrival_date_time ?? null,
      }];
    }),
  };
}

export async function POST(request: Request) {
  const parsed = transitRequestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid transit request" }, { status: 400 });
  }

  const token = process.env.IDFM_API_KEY;
  if (!token) {
    return NextResponse.json({ error: "Transit service is not configured." }, { status: 503 });
  }

  const { from, to, at } = parsed.data;
  const endpoint = new URL("https://prim.iledefrance-mobilites.fr/marketplace/v2/navitia/journeys");
  endpoint.searchParams.set("from", `${from.longitude};${from.latitude}`);
  endpoint.searchParams.set("to", `${to.longitude};${to.latitude}`);
  endpoint.searchParams.set("datetime", navitiaDate(at));
  endpoint.searchParams.set("datetime_represents", "departure");
  endpoint.searchParams.set("data_freshness", "realtime");
  endpoint.searchParams.set("count", "3");

  try {
    const response = await fetch(endpoint, {
      headers: { apikey: token, Accept: "application/json" },
      next: { revalidate: 0 },
    });
    if (!response.ok) {
      console.error("IDFM journey request failed", response.status);
      return NextResponse.json({ error: "Transit journeys are temporarily unavailable." }, { status: 502 });
    }
    const payload = await response.json() as { journeys?: NavitiaJourney[] };
    const journeys = (payload.journeys ?? []).map(normalizeJourney).filter((journey) => journey.legs.length > 0);
    return NextResponse.json({ journeys });
  } catch (error) {
    console.error("IDFM journey request failed", error);
    return NextResponse.json({ error: "Transit journeys are temporarily unavailable." }, { status: 502 });
  }
}

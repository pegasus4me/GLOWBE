import { NextResponse } from "next/server";
import { z } from "zod";
import { buildEventDecision } from "@/lib/city-mood/scoring";

const isoDate = z.iso.datetime({ offset: true });

const eventSchema = z.object({
  id: z.string().trim().min(1).max(240),
  title: z.string().trim().min(1).max(300),
  category: z.string().trim().min(1).max(120),
  startsAt: isoDate,
  endsAt: isoDate.optional(),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  venue: z.string().trim().min(1).max(300).optional(),
  url: z.url().max(2_048).optional(),
  imageUrl: z.url().max(2_048).optional(),
  imageAlt: z.string().trim().min(1).max(400).optional(),
  imageCredit: z.string().trim().min(1).max(160).optional(),
  indoor: z.boolean().optional(),
}).strict();

const weatherSchema = z.object({
  at: isoDate,
  temperatureC: z.number().finite().min(-80).max(80),
  apparentTemperatureC: z.number().finite().min(-100).max(100),
  precipitationMm: z.number().finite().min(0).max(500),
  rainMm: z.number().finite().min(0).max(500),
  precipitationProbability: z.number().finite().min(0).max(100),
  weatherCode: z.number().int().min(0).max(100),
  weatherLabel: z.string().trim().min(1).max(100),
  windSpeedKph: z.number().finite().min(0).max(500),
  windGustKph: z.number().finite().min(0).max(500),
  windDirectionDegrees: z.number().finite().min(0).max(360),
  windDirectionLabel: z.string().trim().min(1).max(20),
  score: z.number().finite().min(0).max(1),
}).strict();

const decisionRequestSchema = z.object({
  event: eventSchema,
  weather: weatherSchema,
  forecast: z.array(weatherSchema).min(1).max(24),
}).strict();

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = decisionRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid event decision request", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const decision = await buildEventDecision(parsed.data);
    return NextResponse.json({ decision });
  } catch (error) {
    console.error("Event decision enrichment failed", error);
    return NextResponse.json(
      { error: "The event decision is temporarily unavailable." },
      { status: 503 },
    );
  }
}

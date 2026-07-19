import { NextResponse } from "next/server";
import { z } from "zod";
import { queryMoodCells } from "@/lib/clickhouse/mood-repository";

const querySchema = z.object({
  at: z.iso.datetime({ offset: true }),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  aliveWeight: z.number().min(0.05).max(1),
  peacefulWeight: z.number().min(0.05).max(1),
  eventKeywords: z.array(z.string().trim().min(1).max(40)).max(8).optional(),
  origin: z
    .object({ latitude: z.number(), longitude: z.number() })
    .optional(),
  limit: z.number().int().min(1).max(10).optional(),
});

export async function POST(request: Request) {
  const parsed = querySchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid mood query", issues: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    return NextResponse.json(await queryMoodCells(parsed.data));
  } catch (error) {
    console.error("Mood query failed", error);
    return NextResponse.json(
      { error: "The city layer is temporarily unavailable." },
      { status: 503 },
    );
  }
}

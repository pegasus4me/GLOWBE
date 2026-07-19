import { NextResponse } from "next/server";
import { clickHouseEnabled } from "@/lib/clickhouse/client";

export async function GET() {
  return NextResponse.json({
    mapbox: Boolean(process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN),
    trigger: Boolean(process.env.TRIGGER_SECRET_KEY),
    agent: Boolean(
      process.env.TRIGGER_SECRET_KEY &&
        process.env.TRIGGER_PROJECT_REF &&
        process.env.OPENAI_API_KEY,
    ),
    openai: Boolean(process.env.OPENAI_API_KEY),
    clickhouse: clickHouseEnabled(),
  });
}

import { logger, task } from "@trigger.dev/sdk";
import { buildDemoMoodResponse } from "@/lib/city-mood/demo-data";
import { PARIS_BBOX } from "@/lib/city-mood/types";
import { getClickHouseClient } from "@/lib/clickhouse/client";

export const rebuildMoodCells = task({
  id: "rebuild-mood-cells",
  queue: { concurrencyLimit: 1 },
  maxDuration: 180,
  retry: { maxAttempts: 3, factor: 2, minTimeoutInMs: 1_000, maxTimeoutInMs: 10_000 },
  run: async ({ at }: { at: string }) => {
    const client = getClickHouseClient();
    if (!client) {
      return { status: "not_configured" as const, inserted: 0 };
    }

    const response = buildDemoMoodResponse({
      at,
      bbox: [...PARIS_BBOX],
      aliveWeight: 0.7,
      peacefulWeight: 0.8,
      limit: 3,
    });
    const calculatedAt = new Date().toISOString();
    await client.insert({
      table: "mood_cells_15m",
      values: response.cells.map((cell) => ({
        bucket_start: at,
        h3: BigInt(`0x${cell.h3}`).toString(),
        neighbourhood: cell.neighbourhood,
        latitude: cell.latitude,
        longitude: cell.longitude,
        alive_score: cell.aliveScore,
        peaceful_score: cell.peacefulScore,
        weather_score: cell.weatherScore,
        confidence_score: cell.confidenceScore,
        scoring_version: response.scoringVersion,
        calculated_at: calculatedAt,
      })),
      format: "JSONEachRow",
    });

    logger.info("Mood cells rebuilt", { at, cells: response.cells.length });
    return { status: "inserted" as const, inserted: response.cells.length };
  },
});

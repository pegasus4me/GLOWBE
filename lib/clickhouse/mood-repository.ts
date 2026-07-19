import { buildDemoMoodResponse } from "@/lib/city-mood/demo-data";
import { buildEventDecision } from "@/lib/city-mood/scoring";
import type { MoodCell, MoodQuery, MoodResponse } from "@/lib/city-mood/types";
import { fetchParisEvents } from "@/lib/providers/paris-open-data";
import { fetchParisWeatherForecast } from "@/lib/providers/open-meteo";
import { getClickHouseClient } from "./client";

type ClickHouseMoodRow = {
  h3: string;
  neighbourhood: string;
  latitude: number;
  longitude: number;
  moodScore: number;
  aliveScore: number;
  peacefulScore: number;
  weatherScore: number;
  confidenceScore: number;
};

export async function queryMoodCells(query: MoodQuery): Promise<MoodResponse> {
  const [eventsResult, weatherResult] = await Promise.allSettled([
    fetchParisEvents(query.at, undefined, query.eventKeywords),
    fetchParisWeatherForecast(query.at),
  ]);
  const events = eventsResult.status === "fulfilled" ? eventsResult.value : [];
  const weather = weatherResult.status === "fulfilled" ? weatherResult.value.weather : undefined;
  const forecast = weatherResult.status === "fulfilled" ? weatherResult.value.forecast : [];
  const openSignals = {
    events,
    weather,
    eventsStatus: eventsResult.status === "fulfilled" ? "ok" as const : "unavailable" as const,
    weatherStatus: weatherResult.status === "fulfilled" ? "ok" as const : "unavailable" as const,
  };
  const decision = eventsResult.status === "fulfilled"
    ? await buildEventDecision({ event: events[0], weather, forecast })
    : undefined;
  const openData: MoodResponse = {
    ...buildDemoMoodResponse(query, openSignals),
    forecast,
    decision,
  };
  const client = getClickHouseClient();
  if (!client) return openData;

  const result = await client.query({
    query: `
      WITH
        greatest(alive_score, 0.05) AS safe_alive,
        greatest(peaceful_score, 0.05) AS safe_peaceful,
        {weather_score:Float64} AS live_weather,
        (
          SELECT max(bucket_start)
          FROM mood_cells_15m
          WHERE bucket_start <= least(
            toStartOfInterval(parseDateTimeBestEffort({at:String}), INTERVAL 15 MINUTE),
            now64(3)
          )
        ) AS selected_bucket,
        {alive_weight:Float64} + {peaceful_weight:Float64} AS total_weight
      SELECT
        h3ToString(h3) AS h3,
        neighbourhood,
        latitude,
        longitude,
        (
          total_weight /
          ({alive_weight:Float64} / safe_alive + {peaceful_weight:Float64} / safe_peaceful)
        ) * (0.72 + live_weather * 0.28) * (0.78 + confidence_score * 0.22) AS moodScore,
        alive_score AS aliveScore,
        peaceful_score AS peacefulScore,
        live_weather AS weatherScore,
        confidence_score AS confidenceScore
      FROM mood_cells_15m
      WHERE bucket_start = selected_bucket
        AND longitude BETWEEN {west:Float64} AND {east:Float64}
        AND latitude BETWEEN {south:Float64} AND {north:Float64}
      ORDER BY moodScore DESC
      LIMIT 500
    `,
    query_params: {
      at: query.at,
      alive_weight: query.aliveWeight,
      peaceful_weight: query.peacefulWeight,
      weather_score: weather?.score ?? 0.68,
      west: query.bbox[0],
      south: query.bbox[1],
      east: query.bbox[2],
      north: query.bbox[3],
    },
    format: "JSONEachRow",
  });

  const rows = await result.json<ClickHouseMoodRow>();
  const cells: MoodCell[] = rows.map((row) => ({
    ...row,
    moodScore: Number(row.moodScore),
    aliveScore: Number(row.aliveScore),
    peacefulScore: Number(row.peacefulScore),
    weatherScore: Number(row.weatherScore),
    confidenceScore: Number(row.confidenceScore),
    evidence: [
      `${Math.round(Number(row.aliveScore) * 100)}% activity fit`,
      `${Math.round(Number(row.peacefulScore) * 100)}% calm fit`,
      `${Math.round(Number(row.weatherScore) * 100)}% weather suitability`,
    ],
  }));

  if (!cells.length) return openData;

  return {
    ...openData,
    mode: "clickhouse",
    generatedAt: new Date().toISOString(),
    confidence: cells.length ? "high" : "low",
    cells,
    recommendations: cells.slice(0, query.limit ?? 3).map((cell, index) => ({
      ...cell,
      rank: index + 1,
    })),
  };
}

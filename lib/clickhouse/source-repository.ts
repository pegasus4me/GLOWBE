import type { IngestResult, SourceKey } from "@/lib/city-mood/types";
import { getClickHouseClient } from "./client";

export async function insertRawSnapshot({
  source,
  sourceId,
  fetchedAt,
  payload,
}: {
  source: SourceKey;
  sourceId: string;
  fetchedAt: string;
  payload: unknown;
}) {
  const client = getClickHouseClient();
  if (!client) return false;

  await client.insert({
    table: "raw_source_snapshots",
    values: [
      {
        source,
        source_id: sourceId,
        fetched_at: fetchedAt,
        payload: JSON.stringify(payload),
      },
    ],
    format: "JSONEachRow",
  });
  return true;
}

export async function insertIngestRun(result: IngestResult, startedAt: string) {
  const client = getClickHouseClient();
  if (!client) return;

  await client.insert({
    table: "ingest_runs",
    values: [
      {
        source: result.source,
        started_at: startedAt,
        finished_at: result.fetchedAt,
        status: result.status,
        record_count: result.recordCount,
        detail: result.detail,
      },
    ],
    format: "JSONEachRow",
  });
}

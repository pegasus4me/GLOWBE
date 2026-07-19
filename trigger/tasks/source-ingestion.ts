import { logger, task } from "@trigger.dev/sdk";
import { estimateRecordCount, fetchRawProviderJson } from "@/lib/providers/raw-json-adapter";
import { insertIngestRun, insertRawSnapshot } from "@/lib/clickhouse/source-repository";
import type { IngestResult, SourceKey } from "@/lib/city-mood/types";

export type SourceIngestPayload = {
  windowStart: string;
  windowEnd: string;
};

function createSourceTask(source: SourceKey) {
  return task({
    id: `ingest-${source}`,
    queue: { concurrencyLimit: 1 },
    maxDuration: 120,
    retry: {
      maxAttempts: 4,
      factor: 2,
      minTimeoutInMs: 1_000,
      maxTimeoutInMs: 20_000,
      randomize: true,
    },
    run: async (payload: SourceIngestPayload): Promise<IngestResult> => {
      const startedAt = new Date().toISOString();
      const raw = await fetchRawProviderJson(source);
      const fetchedAt = new Date().toISOString();

      if (raw === null) {
        const result: IngestResult = {
          source,
          status: "not_configured",
          fetchedAt,
          recordCount: 0,
          detail: `Add ${source.toUpperCase()}_API_URL after the provider docs arrive`,
        };
        logger.warn("Source adapter is not configured", result);
        await insertIngestRun(result, startedAt);
        return result;
      }

      const inserted = await insertRawSnapshot({
        source,
        sourceId: `${payload.windowStart}:${payload.windowEnd}`,
        fetchedAt,
        payload: raw,
      });
      const result: IngestResult = {
        source,
        status: inserted ? "inserted" : "not_configured",
        fetchedAt,
        recordCount: estimateRecordCount(raw),
        detail: inserted
          ? "Raw snapshot inserted; provider-specific normalization is the next adapter step"
          : "Fetched successfully, but ClickHouse mode is disabled",
      };

      await insertIngestRun(result, startedAt);
      logger.info("Source refresh completed", result);
      return result;
    },
  });
}

export const ingestEvents = createSourceTask("events");
export const ingestWeather = createSourceTask("weather");
export const ingestNeighbourhoods = createSourceTask("neighbourhood");

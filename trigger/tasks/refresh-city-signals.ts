import { batch, logger, schedules } from "@trigger.dev/sdk";
import { ingestEvents, ingestNeighbourhoods, ingestWeather } from "./source-ingestion";
import { rebuildMoodCells } from "./rebuild-mood-cells";

export const refreshCitySignals = schedules.task({
  id: "refresh-city-signals",
  cron: {
    pattern: "*/15 * * * *",
    timezone: "Europe/Paris",
    environments: ["STAGING", "PRODUCTION"],
  },
  queue: { concurrencyLimit: 1 },
  ttl: "10m",
  maxDuration: 300,
  run: async ({ timestamp }) => {
    // Scheduled runs receive a Date, while manual/API triggers can send an ISO string.
    const scheduledAt = timestamp instanceof Date ? timestamp : new Date(String(timestamp));
    if (Number.isNaN(scheduledAt.getTime())) {
      throw new Error("refresh-city-signals requires a valid timestamp");
    }

    const windowStart = scheduledAt.toISOString();
    const windowEnd = new Date(scheduledAt.getTime() + 12 * 60 * 60 * 1000).toISOString();

    const ingestion = await batch.triggerByTaskAndWait([
      { task: ingestEvents, payload: { windowStart, windowEnd } },
      { task: ingestWeather, payload: { windowStart, windowEnd } },
      { task: ingestNeighbourhoods, payload: { windowStart, windowEnd } },
    ]);

    const cellBuild = await rebuildMoodCells.triggerAndWait({ at: windowStart });
    logger.info("City refresh graph completed", {
      ingestionBatchId: ingestion.id,
      sourceRuns: ingestion.runs.map((run) => ({ ok: run.ok, task: run.taskIdentifier })),
      cellBuildOk: cellBuild.ok,
    });

    return {
      windowStart,
      windowEnd,
      sourceRuns: ingestion.runs.map((run) => ({ ok: run.ok, task: run.taskIdentifier })),
      cells: cellBuild.ok ? cellBuild.output : { status: "failed", inserted: 0 },
    };
  },
});

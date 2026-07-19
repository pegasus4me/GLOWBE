import { createClient, type ClickHouseClient } from "@clickhouse/client";

let client: ClickHouseClient | undefined;

export function clickHouseEnabled() {
  return process.env.CITY_MOOD_USE_CLICKHOUSE === "1";
}

export function getClickHouseClient() {
  if (!clickHouseEnabled()) return null;
  if (client) return client;

  const url = process.env.CLICKHOUSE_HOST;
  if (!url) throw new Error("CLICKHOUSE_HOST is required when ClickHouse mode is enabled");

  client = createClient({
    url,
    username: process.env.CLICKHOUSE_USER ?? "default",
    password: process.env.CLICKHOUSE_PASSWORD ?? "",
    database: process.env.CLICKHOUSE_DATABASE ?? "city_mood",
    application: "city-mood",
  });

  return client;
}

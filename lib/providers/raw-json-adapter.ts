import type { SourceKey } from "@/lib/city-mood/types";
import { openMeteoRawUrl } from "./open-meteo";
import { parisEventsRawUrl } from "./paris-open-data";

const sourceEnvironment: Record<SourceKey, {
  url: string;
  defaultUrl?: string;
  authHeader: string;
  authValue: string;
}> = {
  events: {
    url: "PARIS_EVENTS_API_URL",
    defaultUrl: parisEventsRawUrl,
    authHeader: "PARIS_EVENTS_API_AUTH_HEADER",
    authValue: "PARIS_EVENTS_API_AUTH_VALUE",
  },
  weather: {
    url: "OPEN_METEO_API_URL",
    defaultUrl: openMeteoRawUrl,
    authHeader: "OPEN_METEO_API_AUTH_HEADER",
    authValue: "OPEN_METEO_API_AUTH_VALUE",
  },
  neighbourhood: {
    url: "NEIGHBOURHOOD_API_URL",
    authHeader: "NEIGHBOURHOOD_API_AUTH_HEADER",
    authValue: "NEIGHBOURHOOD_API_AUTH_VALUE",
  },
};

export async function fetchRawProviderJson(source: SourceKey, signal?: AbortSignal) {
  const config = sourceEnvironment[source];
  const url = process.env[config.url] ?? config.defaultUrl;
  if (!url) return null;

  const headers = new Headers({ Accept: "application/json" });
  const authHeader = process.env[config.authHeader];
  const authValue = process.env[config.authValue];
  if (authHeader && authValue) headers.set(authHeader, authValue);

  const response = await fetch(url, { headers, signal });
  if (!response.ok) {
    throw new Error(`${source} responded with ${response.status}`);
  }

  return response.json() as Promise<unknown>;
}

export function estimateRecordCount(payload: unknown) {
  if (Array.isArray(payload)) return payload.length;
  if (!payload || typeof payload !== "object") return 1;

  const candidate = payload as Record<string, unknown>;
  for (const key of ["records", "results", "events", "data", "features"]) {
    if (Array.isArray(candidate[key])) return candidate[key].length;
  }
  return 1;
}

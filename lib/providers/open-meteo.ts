import type { CityWeather, CityWeatherHour } from "@/lib/city-mood/types";

const OPEN_METEO_ENDPOINT = "https://api.open-meteo.com/v1/forecast";

type OpenMeteoResponse = {
  current?: {
    time?: string;
    temperature_2m?: number;
    apparent_temperature?: number;
    precipitation?: number;
    rain?: number;
    weather_code?: number;
    wind_speed_10m?: number;
    wind_gusts_10m?: number;
    wind_direction_10m?: number;
  };
  hourly?: {
    time?: string[];
    temperature_2m?: number[];
    apparent_temperature?: number[];
    precipitation_probability?: number[];
    precipitation?: number[];
    rain?: number[];
    weather_code?: number[];
    wind_speed_10m?: number[];
    wind_gusts_10m?: number[];
    wind_direction_10m?: number[];
  };
};

function parisHourKey(at: string) {
  const date = new Date(at);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).formatToParts(Number.isNaN(date.getTime()) ? new Date() : date);
  const value = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}T${value.hour}:00`;
}

function clamp(value: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, value));
}

function requiredHourlyValue(value: number | undefined, field: string) {
  if (!Number.isFinite(value)) {
    throw new Error(`Open-Meteo returned no ${field} for the requested hour`);
  }
  return value as number;
}

function closestTimeIndex(times: string[], requested: string) {
  const exact = times.indexOf(requested);
  if (exact >= 0) return exact;
  const target = Date.parse(`${requested}Z`);
  if (!Number.isFinite(target)) return -1;
  let closestIndex = 0;
  let closestDistance = Number.POSITIVE_INFINITY;
  times.forEach((time, index) => {
    const distance = Math.abs(Date.parse(`${time}Z`) - target);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  });
  return closestDistance <= 30 * 60 * 1000 ? closestIndex : -1;
}

function weatherLabel(code: number) {
  if (code === 0) return "Clear";
  if (code <= 3) return "Partly cloudy";
  if (code === 45 || code === 48) return "Foggy";
  if (code >= 51 && code <= 57) return "Drizzle";
  if (code >= 61 && code <= 67) return "Rain";
  if (code >= 71 && code <= 77) return "Snow";
  if (code >= 80 && code <= 82) return "Rain showers";
  if (code === 85 || code === 86) return "Snow showers";
  if (code >= 95) return "Thunderstorms";
  return "Mixed conditions";
}

function windDirectionLabel(degrees: number) {
  const directions = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
  return directions[Math.round(((degrees % 360) + 360) % 360 / 45) % directions.length];
}

function scoreWeather({
  apparentTemperature,
  precipitation,
  precipitationProbability,
  windSpeed,
  windGust,
}: {
  apparentTemperature: number;
  precipitation: number;
  precipitationProbability: number;
  windSpeed: number;
  windGust: number;
}) {
  const windPenalty = Math.max(0, windSpeed - 24) / 90 + Math.max(0, windGust - 45) / 140;
  const coldPenalty = Math.max(0, 8 - apparentTemperature) / 48;
  const heatPenalty = Math.max(0, apparentTemperature - 31) / 36;
  return clamp(
    1
      - precipitationProbability / 180
      - Math.min(0.25, precipitation * 0.08)
      - windPenalty
      - coldPenalty
      - heatPenalty,
  );
}

function weatherAtIndex(
  payload: OpenMeteoResponse,
  index: number,
  at: string,
): CityWeatherHour {
  const temperature = requiredHourlyValue(payload.hourly?.temperature_2m?.[index], "temperature");
  const apparentTemperature = requiredHourlyValue(
    payload.hourly?.apparent_temperature?.[index],
    "apparent temperature",
  );
  const precipitationProbability = requiredHourlyValue(
    payload.hourly?.precipitation_probability?.[index],
    "precipitation probability",
  );
  const precipitation = requiredHourlyValue(payload.hourly?.precipitation?.[index], "precipitation");
  const rain = requiredHourlyValue(payload.hourly?.rain?.[index], "rain");
  const code = requiredHourlyValue(payload.hourly?.weather_code?.[index], "weather code");
  const windSpeed = requiredHourlyValue(payload.hourly?.wind_speed_10m?.[index], "wind speed");
  const windGust = requiredHourlyValue(payload.hourly?.wind_gusts_10m?.[index], "wind gusts");
  const windDirection = requiredHourlyValue(
    payload.hourly?.wind_direction_10m?.[index],
    "wind direction",
  );

  return {
    at,
    temperatureC: temperature,
    apparentTemperatureC: apparentTemperature,
    precipitationMm: precipitation,
    rainMm: rain,
    precipitationProbability,
    weatherCode: code,
    weatherLabel: weatherLabel(code),
    windSpeedKph: windSpeed,
    windGustKph: windGust,
    windDirectionDegrees: windDirection,
    windDirectionLabel: windDirectionLabel(windDirection),
    score: scoreWeather({
      apparentTemperature,
      precipitation,
      precipitationProbability,
      windSpeed,
      windGust,
    }),
  };
}

function forecastWindowIndexes(requestedIndex: number, total: number) {
  const desiredCount = 13;
  let start = Math.max(0, requestedIndex - 6);
  const end = Math.min(total, start + desiredCount);
  start = Math.max(0, end - desiredCount);
  return Array.from({ length: Math.max(0, end - start) }, (_, offset) => start + offset);
}

export async function fetchParisWeatherForecast(
  at: string,
  signal?: AbortSignal,
): Promise<{ weather: CityWeather; forecast: CityWeatherHour[] }> {
  const endpoint = process.env.OPEN_METEO_API_URL ?? OPEN_METEO_ENDPOINT;
  const url = new URL(endpoint);
  url.searchParams.set("latitude", "48.8566");
  url.searchParams.set("longitude", "2.3522");
  url.searchParams.set(
    "current",
    "temperature_2m,apparent_temperature,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m",
  );
  url.searchParams.set(
    "hourly",
    "temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m",
  );
  url.searchParams.set("forecast_days", "8");
  url.searchParams.set("timezone", "Europe/Paris");

  const response = await fetch(url, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`Open-Meteo responded with ${response.status}`);

  const payload = (await response.json()) as OpenMeteoResponse;
  const times = payload.hourly?.time ?? [];
  const index = closestTimeIndex(times, parisHourKey(at));
  if (index < 0) throw new Error("Open-Meteo has no forecast for the requested Paris hour");
  const requestedAt = new Date(at);
  const requestedTimestamp = Number.isNaN(requestedAt.getTime()) ? Date.now() : requestedAt.getTime();
  const isoAtIndex = (forecastIndex: number) =>
    new Date(requestedTimestamp + (forecastIndex - index) * 60 * 60 * 1000).toISOString();
  const forecast = forecastWindowIndexes(index, times.length).map((forecastIndex) =>
    weatherAtIndex(payload, forecastIndex, isoAtIndex(forecastIndex)),
  );
  const weather = weatherAtIndex(payload, index, new Date(requestedTimestamp).toISOString());

  return { weather, forecast };
}

export async function fetchParisWeather(at: string, signal?: AbortSignal): Promise<CityWeather> {
  return (await fetchParisWeatherForecast(at, signal)).weather;
}

export const openMeteoRawUrl =
  `${OPEN_METEO_ENDPOINT}?latitude=48.8566&longitude=2.3522&hourly=temperature_2m,apparent_temperature,precipitation_probability,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m,wind_direction_10m&forecast_days=8&timezone=Europe%2FParis`;

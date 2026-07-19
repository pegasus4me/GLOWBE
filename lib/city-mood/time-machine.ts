import type {
  CityEvent,
  CityWeatherHour,
  MoodCell,
  MoodResponse,
} from "./types";

function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

function weightedMoodScore({
  alive,
  peaceful,
  weather,
  confidence,
  aliveWeight,
  peacefulWeight,
}: {
  alive: number;
  peaceful: number;
  weather: number;
  confidence: number;
  aliveWeight: number;
  peacefulWeight: number;
}) {
  const safeAlive = Math.max(alive, 0.05);
  const safePeaceful = Math.max(peaceful, 0.05);
  const totalWeight = Math.max(aliveWeight + peacefulWeight, 0.01);
  const core = totalWeight / (aliveWeight / safeAlive + peacefulWeight / safePeaceful);
  return clamp01(core * (0.72 + weather * 0.28) * (0.78 + confidence * 0.22));
}

export const TIME_MACHINE_MIN_HOUR = 18;
export const TIME_MACHINE_MAX_HOUR = 23;

export function clampTimeMachineHour(hour: number) {
  return Math.max(TIME_MACHINE_MIN_HOUR, Math.min(TIME_MACHINE_MAX_HOUR, Math.round(hour)));
}

export function parisHour(at: string) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return TIME_MACHINE_MIN_HOUR;
  const hour = Number(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(date));
  return Number.isFinite(hour) ? hour : TIME_MACHINE_MIN_HOUR;
}

export function moveToParisHour(at: string, hour: number) {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return at;
  return new Date(date.getTime() + (clampTimeMachineHour(hour) - parisHour(at)) * 60 * 60 * 1000)
    .toISOString();
}

function hourKey(at: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

function eventsForHour(events: CityEvent[], at: string) {
  const slotStart = Date.parse(at);
  const slotEnd = slotStart + 60 * 60 * 1000;
  if (!Number.isFinite(slotStart)) return events;

  return events.filter((event) => {
    const eventStart = Date.parse(event.startsAt);
    const parsedEnd = event.endsAt ? Date.parse(event.endsAt) : Number.NaN;
    const eventEnd = Number.isFinite(parsedEnd) ? parsedEnd : eventStart + 90 * 60 * 1000;
    return Number.isFinite(eventStart) && eventStart < slotEnd && eventEnd > slotStart;
  });
}

function closestWeather(forecast: CityWeatherHour[], at: string) {
  const target = Date.parse(at);
  return forecast.reduce<CityWeatherHour | undefined>((closest, hour) => {
    if (!closest) return hour;
    return Math.abs(Date.parse(hour.at) - target) < Math.abs(Date.parse(closest.at) - target)
      ? hour
      : closest;
  }, undefined);
}

function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const latitudeKm = (a.latitude - b.latitude) * 111;
  const longitudeKm = (a.longitude - b.longitude) * 73;
  return Math.hypot(latitudeKm, longitudeKm);
}

function activityPulse(hour: number) {
  const pulseByHour: Record<number, number> = {
    18: 0.84,
    19: 0.94,
    20: 1.04,
    21: 1.1,
    22: 1.06,
    23: 0.96,
  };
  return pulseByHour[clampTimeMachineHour(hour)] ?? 1;
}

function projectCell(
  cell: MoodCell,
  events: CityEvent[],
  weatherScore: number,
  hour: number,
  aliveWeight: number,
  peacefulWeight: number,
): MoodCell {
  const nearbyEvents = events.filter((event) => distanceKm(cell, event) <= 1.35);
  const eventBoost = Math.min(0.2, Math.log2(nearbyEvents.length + 1) * 0.055);
  const aliveScore = clamp01(cell.aliveScore * activityPulse(hour) + eventBoost);
  const peacefulScore = clamp01(cell.peacefulScore - Math.min(0.14, nearbyEvents.length * 0.035));
  const moodScore = weightedMoodScore({
    alive: aliveScore,
    peaceful: peacefulScore,
    weather: weatherScore,
    confidence: cell.confidenceScore,
    aliveWeight,
    peacefulWeight,
  });

  return {
    ...cell,
    aliveScore,
    peacefulScore,
    moodScore,
    weatherScore,
    evidence: [
      nearbyEvents.length
        ? `${nearbyEvents.length} active event${nearbyEvents.length === 1 ? "" : "s"} nearby`
        : "No active event nearby this hour",
      ...cell.evidence.slice(1),
    ],
  };
}

export function projectMoodResponse({
  result,
  at,
  aliveWeight,
  peacefulWeight,
}: {
  result: MoodResponse;
  at: string;
  aliveWeight: number;
  peacefulWeight: number;
}): MoodResponse {
  const events = eventsForHour(result.events, at);
  const weather = closestWeather(result.forecast ?? [], at) ?? result.weather;
  const hour = parisHour(at);
  const cells = result.cells
    .map((cell) => projectCell(
      cell,
      events,
      weather?.score ?? cell.weatherScore,
      hour,
      aliveWeight,
      peacefulWeight,
    ))
    .sort((a, b) => b.moodScore - a.moodScore);
  const recommendationCount = Math.max(1, result.recommendations.length || 3);

  return {
    ...result,
    requestedAt: at,
    events,
    weather,
    cells,
    recommendations: cells.slice(0, recommendationCount).map((cell, index) => ({
      ...cell,
      rank: index + 1,
    })),
    decision: hourKey(at) === hourKey(result.requestedAt) ? result.decision : undefined,
  };
}

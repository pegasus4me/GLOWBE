import { latLngToCell } from "h3-js";
import { weightedMoodScore } from "./scoring";
import type { CityEvent, CityWeather, MoodCell, MoodQuery, MoodResponse } from "./types";

type SeedCell = {
  neighbourhood: string;
  latitude: number;
  longitude: number;
  alive: number;
  peaceful: number;
  evidence: string[];
};

const SEED_CELLS: SeedCell[] = [
  { neighbourhood: "Canal Saint-Martin", latitude: 48.8721, longitude: 2.3654, alive: 0.84, peaceful: 0.62, evidence: ["3 evening events nearby", "Waterside atmosphere", "Activity fades after 22:30"] },
  { neighbourhood: "Buttes-Chaumont", latitude: 48.8808, longitude: 2.3827, alive: 0.52, peaceful: 0.91, evidence: ["Strong calm profile", "Park edge", "Light event pressure"] },
  { neighbourhood: "Belleville", latitude: 48.8719, longitude: 2.3854, alive: 0.88, peaceful: 0.48, evidence: ["Dense event mix", "Late activity", "Busier street profile"] },
  { neighbourhood: "Haut-Marais", latitude: 48.8637, longitude: 2.3613, alive: 0.91, peaceful: 0.43, evidence: ["Gallery and bar cluster", "High evening activity", "Indoor options"] },
  { neighbourhood: "Place des Vosges", latitude: 48.8556, longitude: 2.3655, alive: 0.64, peaceful: 0.78, evidence: ["Sheltered square", "Balanced event access", "Calmer after dinner"] },
  { neighbourhood: "Bastille", latitude: 48.853, longitude: 2.369, alive: 0.95, peaceful: 0.31, evidence: ["High venue density", "Late-night energy", "Low calm score"] },
  { neighbourhood: "Jardin des Plantes", latitude: 48.843, longitude: 2.3598, alive: 0.38, peaceful: 0.93, evidence: ["Very calm profile", "Green-space edge", "Few events tonight"] },
  { neighbourhood: "Mouffetard", latitude: 48.8425, longitude: 2.3492, alive: 0.72, peaceful: 0.66, evidence: ["Small venue mix", "Pedestrian street", "Moderate evening activity"] },
  { neighbourhood: "Saint-Germain", latitude: 48.854, longitude: 2.3332, alive: 0.75, peaceful: 0.61, evidence: ["Café activity", "Indoor weather resilience", "Moderate street pressure"] },
  { neighbourhood: "Luxembourg", latitude: 48.8462, longitude: 2.3372, alive: 0.43, peaceful: 0.9, evidence: ["Calm evening profile", "Green-space edge", "Low event density"] },
  { neighbourhood: "Montmartre", latitude: 48.8867, longitude: 2.3431, alive: 0.89, peaceful: 0.4, evidence: ["Dense visitor activity", "Multiple performances", "Busy through sunset"] },
  { neighbourhood: "Lamarck", latitude: 48.89, longitude: 2.3387, alive: 0.61, peaceful: 0.76, evidence: ["Quieter hill streets", "Short walk to events", "Balanced late evening"] },
  { neighbourhood: "Batignolles", latitude: 48.8863, longitude: 2.3165, alive: 0.68, peaceful: 0.78, evidence: ["Neighbourhood cafés", "Calmer street profile", "Good indoor mix"] },
  { neighbourhood: "Pigalle", latitude: 48.8822, longitude: 2.3372, alive: 0.98, peaceful: 0.22, evidence: ["Maximum nightlife activity", "Several late events", "Low peacefulness"] },
  { neighbourhood: "Palais Royal", latitude: 48.8646, longitude: 2.3376, alive: 0.58, peaceful: 0.83, evidence: ["Courtyard calm", "Culture nearby", "Activity drops after 21:30"] },
  { neighbourhood: "Sentier", latitude: 48.8687, longitude: 2.3488, alive: 0.79, peaceful: 0.55, evidence: ["Food and event cluster", "Good weather fallback", "Moderate noise profile"] },
  { neighbourhood: "Aligre", latitude: 48.849, longitude: 2.3774, alive: 0.7, peaceful: 0.71, evidence: ["Local evening energy", "Small venues", "Balanced residential edge"] },
  { neighbourhood: "Nation", latitude: 48.8484, longitude: 2.3958, alive: 0.62, peaceful: 0.64, evidence: ["Accessible meeting point", "Scattered events", "Mixed street profile"] },
  { neighbourhood: "La Villette", latitude: 48.8893, longitude: 2.3933, alive: 0.86, peaceful: 0.58, evidence: ["Large cultural events", "Open waterside space", "Activity varies by programme"] },
  { neighbourhood: "Passy", latitude: 48.8583, longitude: 2.279, alive: 0.39, peaceful: 0.89, evidence: ["Low event pressure", "Calm residential profile", "Longer trip from centre"] },
];

const EVENTS: CityEvent[] = [
  { id: "evt-1", title: "Canal sunset session", category: "Music", startsAt: "20:00", latitude: 48.873, longitude: 2.3642 },
  { id: "evt-2", title: "Open-air cinema", category: "Film", startsAt: "21:30", latitude: 48.8891, longitude: 2.3921 },
  { id: "evt-3", title: "Late gallery walk", category: "Art", startsAt: "19:30", latitude: 48.8644, longitude: 2.36 },
  { id: "evt-4", title: "Courtyard jazz", category: "Music", startsAt: "20:30", latitude: 48.8552, longitude: 2.3639 },
  { id: "evt-5", title: "Neighbourhood supper", category: "Food", startsAt: "19:00", latitude: 48.886, longitude: 2.3178 },
  { id: "evt-6", title: "Rooftop listening room", category: "Music", startsAt: "22:00", latitude: 48.8683, longitude: 2.3501 },
];

function weatherScoreForHour(hour: number) {
  if (hour >= 22) return 0.7;
  if (hour >= 20) return 0.84;
  return 0.91;
}

function distanceKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const latKm = (a.latitude - b.latitude) * 111;
  const lonKm = (a.longitude - b.longitude) * 73;
  return Math.hypot(latKm, lonKm);
}

export function buildDemoMoodResponse(
  query: MoodQuery,
  signals: {
    events?: CityEvent[];
    weather?: CityWeather;
    eventsStatus?: "ok" | "unavailable";
    weatherStatus?: "ok" | "unavailable";
  } = {},
): MoodResponse {
  const at = new Date(query.at);
  const hour = Number.isNaN(at.getTime()) ? 21 : at.getHours();
  const hasEventSignal = Object.prototype.hasOwnProperty.call(signals, "events");
  const hasWeatherSignal = Object.prototype.hasOwnProperty.call(signals, "weather");
  const weather = hasWeatherSignal ? signals.weather?.score ?? 0.68 : weatherScoreForHour(hour);
  const events = hasEventSignal ? signals.events ?? [] : EVENTS;
  const lateEnergyFactor = hour >= 23 ? 0.9 : hour >= 21 ? 1.04 : 1;

  const cells: MoodCell[] = SEED_CELLS.map((seed) => {
    const nearbyEvents = events.filter((event) => distanceKm(seed, event) <= 1.35);
    const eventBoost = Math.min(0.18, Math.log2(nearbyEvents.length + 1) * 0.045);
    const alive = Math.min(1, seed.alive * lateEnergyFactor + eventBoost);
    const confidence = signals.events || signals.weather ? 0.82 : 0.72;
    const moodScore = weightedMoodScore({
      alive,
      peaceful: seed.peaceful,
      weather,
      confidence,
      aliveWeight: query.aliveWeight,
      peacefulWeight: query.peacefulWeight,
    });

    return {
      h3: latLngToCell(seed.latitude, seed.longitude, 9),
      neighbourhood: seed.neighbourhood,
      latitude: seed.latitude,
      longitude: seed.longitude,
      moodScore,
      aliveScore: alive,
      peacefulScore: seed.peaceful,
      weatherScore: weather,
      confidenceScore: confidence,
      evidence: [
        nearbyEvents.length
          ? `${nearbyEvents.length} événements Ville de Paris à proximité`
          : "Peu d’événements officiels à proximité",
        signals.weather
          ? `${Math.round(signals.weather.temperatureC)}°C · ${Math.round(signals.weather.precipitationProbability)}% de pluie`
          : seed.evidence[1],
        seed.evidence[2],
      ],
    };
  }).sort((a, b) => b.moodScore - a.moodScore);

  return {
    mode: hasEventSignal || hasWeatherSignal ? "open-data" : "demo",
    requestedAt: query.at,
    generatedAt: new Date().toISOString(),
    scoringVersion: "mood-v1",
    confidence: "medium",
    freshness: {
      events: signals.eventsStatus === "unavailable"
        ? "Paris Open Data unavailable"
        : hasEventSignal
          ? "Paris Open Data · Que Faire à Paris ?"
          : "Demo fixture",
      weather: signals.weatherStatus === "unavailable"
        ? "Open-Meteo unavailable for this hour"
        : hasWeatherSignal
          ? "Open-Meteo · hourly forecast"
          : "Demo fixture",
      neighbourhood: "Demo fixture — awaiting API docs",
    },
    cells,
    recommendations: cells.slice(0, query.limit ?? 3).map((cell, index) => ({
      ...cell,
      rank: index + 1,
    })),
    events,
    weather: signals.weather,
  };
}

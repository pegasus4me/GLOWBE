import { openai } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";
import type {
  CityEvent,
  CityWeather,
  CityWeatherHour,
  EventDecision,
} from "./types";

export function clamp01(value: number) {
  return Math.min(1, Math.max(0, value));
}

export function weightedMoodScore({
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
  const core =
    totalWeight /
    (aliveWeight / safeAlive + peacefulWeight / safePeaceful);

  return clamp01(core * (0.72 + weather * 0.28) * (0.78 + confidence * 0.22));
}

const aiDecisionSchema = z.object({
  score: z.number().int().min(0).max(100),
  label: z.string().trim().min(1).max(52),
  summary: z.string().trim().min(1).max(180),
  reasons: z.array(z.string().trim().min(1).max(64)).min(1).max(3),
  indoorRecommended: z.boolean(),
});

function parisTimeLabel(at: string | undefined) {
  if (!at) return undefined;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return undefined;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(date);
}

function verdictForScore(score: number): EventDecision["verdict"] {
  if (score >= 84) return "great";
  if (score >= 68) return "good";
  if (score >= 45) return "caution";
  return "skip";
}

function bestForecastHour(event: CityEvent | undefined, forecast: CityWeatherHour[]) {
  const eventStart = event ? Date.parse(event.startsAt) : Number.NaN;
  const eventEnd = event?.endsAt ? Date.parse(event.endsAt) : Number.NaN;
  if (Number.isFinite(eventStart) && !Number.isFinite(eventEnd)) {
    const hourMs = 60 * 60 * 1000;
    const startHour = forecast.find(
      (hour) => Math.floor(Date.parse(hour.at) / hourMs) === Math.floor(eventStart / hourMs),
    );
    if (startHour) return startHour.at;
    return forecast.reduce<CityWeatherHour | undefined>((closest, hour) => {
      if (!closest) return hour;
      return Math.abs(Date.parse(hour.at) - eventStart) < Math.abs(Date.parse(closest.at) - eventStart)
        ? hour
        : closest;
    }, undefined)?.at;
  }
  const duringEvent = Number.isFinite(eventStart) && Number.isFinite(eventEnd)
    ? forecast.filter((hour) => {
        const timestamp = Date.parse(hour.at);
        return timestamp >= eventStart && timestamp <= eventEnd;
      })
    : [];
  const candidates = duringEvent.length ? duringEvent : forecast;
  return candidates.reduce<CityWeatherHour | undefined>(
    (best, hour) => (!best || hour.score > best.score ? hour : best),
    undefined,
  )?.at;
}

type WeatherHazard = {
  maxScore: number;
  reason: string;
};

function severeWeatherHazard(
  weather: CityWeather | undefined,
  forecast: CityWeatherHour[],
): WeatherHazard | undefined {
  if (!weather) return undefined;
  const selectedTime = Date.parse(weather.at);
  const relevant = [
    weather,
    ...forecast.filter((hour) => {
      const delta = Date.parse(hour.at) - selectedTime;
      return delta > 0 && delta <= 2 * 60 * 60 * 1000;
    }),
  ];

  if (relevant.some((hour) => hour.weatherCode >= 95)) {
    return { maxScore: 35, reason: "Thunderstorms are forecast in the event window" };
  }
  if (relevant.some((hour) => hour.windGustKph >= 75)) {
    return { maxScore: 35, reason: "Dangerous wind gusts are forecast in the event window" };
  }
  if (relevant.some((hour) => hour.precipitationMm >= 8)) {
    return { maxScore: 35, reason: "Very heavy precipitation is forecast in the event window" };
  }

  const snowCodes = new Set([71, 73, 75, 77, 85, 86]);
  const heavyPrecipitationCodes = new Set([65, 67, 75, 77, 82, 86]);
  if (relevant.some((hour) => snowCodes.has(hour.weatherCode))) {
    return { maxScore: 60, reason: "Snow may make travel to and from the event difficult" };
  }
  if (relevant.some((hour) => hour.windGustKph >= 55)) {
    return { maxScore: 60, reason: "Strong wind gusts are forecast in the event window" };
  }
  if (
    relevant.some(
      (hour) => hour.precipitationMm >= 3 || heavyPrecipitationCodes.has(hour.weatherCode),
    )
  ) {
    return { maxScore: 60, reason: "Heavy precipitation is forecast in the event window" };
  }
  return undefined;
}

function indoorFallbackNeeded(weather: CityWeather | undefined, forecast: CityWeatherHour[]) {
  const relevant = weather ? [weather, ...forecast] : forecast;
  return relevant.some(
    (hour) =>
      hour.precipitationProbability >= 45
      || hour.precipitationMm >= 0.5
      || hour.windGustKph >= 45
      || hour.apparentTemperatureC <= 5
      || hour.apparentTemperatureC >= 33
      || hour.weatherCode >= 95,
  );
}

export function buildRuleEventDecision({
  event,
  weather,
  forecast,
}: {
  event?: CityEvent;
  weather?: CityWeather;
  forecast: CityWeatherHour[];
}): EventDecision {
  const weatherSuggestsIndoor = indoorFallbackNeeded(weather, forecast);
  const bestHour = bestForecastHour(event, forecast);

  if (!event) {
    return {
      verdict: "skip",
      score: 20,
      label: "No matching event yet",
      summary: "No matching Paris event is available for this exact time, so try another hour or a wider search.",
      reasons: ["No matching event was returned by Paris Open Data"],
      bestHour,
      indoorRecommended: weatherSuggestsIndoor,
      source: "rules",
    };
  }

  if (!weather) {
    const score = event.indoor ? 70 : 48;
    return {
      verdict: verdictForScore(score),
      score,
      label: event.indoor ? "Indoor plan looks viable" : "Check conditions first",
      summary: `Weather is unavailable, but ${event.title} is ${event.indoor ? "indoors and still looks viable" : "outdoors, so check conditions before leaving"}.`,
      reasons: [
        event.indoor ? "The event is listed as indoors" : "The event may be outdoors",
        "The live forecast is temporarily unavailable",
      ],
      eventId: event.id,
      eventTitle: event.title,
      indoorRecommended: !event.indoor,
      source: "rules",
    };
  }

  const nearbyForecast = forecast.filter(
    (hour) => Math.abs(Date.parse(hour.at) - Date.parse(weather.at)) <= 2 * 60 * 60 * 1000,
  );
  const averageForecastScore = nearbyForecast.length
    ? nearbyForecast.reduce((total, hour) => total + hour.score, 0) / nearbyForecast.length
    : weather.score;
  const outdoorWeatherScore = Math.round((weather.score * 0.7 + averageForecastScore * 0.3) * 100);
  const hazard = severeWeatherHazard(weather, forecast);
  const uncappedScore = Math.min(100, event.indoor ? Math.max(72, 76 + outdoorWeatherScore * 0.2) : outdoorWeatherScore);
  const score = hazard ? Math.min(uncappedScore, hazard.maxScore) : uncappedScore;
  const roundedScore = Math.round(score);
  const verdict = verdictForScore(roundedScore);
  const indoorRecommended = event.indoor ? false : weatherSuggestsIndoor;
  const reasons = hazard
    ? [
        hazard.reason,
        `${weather.weatherLabel}, feels like ${Math.round(weather.apparentTemperatureC)}°C`,
        event.indoor ? "The event is indoors, but the journey still carries weather risk" : "Keep a safer indoor alternative available",
      ]
    : [
        `${weather.weatherLabel}, feels like ${Math.round(weather.apparentTemperatureC)}°C`,
        `${Math.round(weather.precipitationProbability)}% rain · gusts ${Math.round(weather.windGustKph)} km/h`,
        event.indoor ? "The event is listed as indoors" : indoorRecommended ? "An indoor backup would be safer" : "Outdoor conditions remain comfortable",
      ];
  const summary = verdict === "great"
    ? `Conditions strongly support going to ${event.title}.`
    : verdict === "good"
      ? `${event.title} looks like a good plan with manageable weather.`
      : verdict === "caution"
        ? `${event.title} is possible, but plan around the forecast and keep an indoor option.`
        : `Conditions make ${event.title} a poor choice at this time.`;

  return {
    verdict,
    score: roundedScore,
    label: verdict === "great" ? "Great time to go" : verdict === "good" ? "Good plan" : verdict === "caution" ? "Go with a backup" : "Better skip this time",
    summary,
    reasons,
    bestHour,
    eventId: event.id,
    eventTitle: event.title,
    indoorRecommended,
    source: "rules",
  };
}

export async function buildEventDecision({
  event,
  weather,
  forecast,
}: {
  event?: CityEvent;
  weather?: CityWeather;
  forecast: CityWeatherHour[];
}): Promise<EventDecision> {
  const fallback = buildRuleEventDecision({ event, weather, forecast });
  if (!process.env.OPENAI_API_KEY || !event || !weather) return fallback;
  if (severeWeatherHazard(weather, forecast)) return fallback;

  try {
    const { output } = await generateText({
      model: openai(process.env.OPENAI_MODEL ?? "gpt-5.4-mini"),
      output: Output.object({ schema: aiDecisionSchema }),
      system: `You are City Mood's event decision engine. Decide whether attending the supplied Paris event is a good idea using only the supplied event and hourly Open-Meteo facts.
Treat the facts as authoritative. Never invent weather, crowds, travel times, venue details, or event details. An indoor event is resilient to rain, but the journey can still justify an indoor recommendation.
All supplied time labels are already in Europe/Paris local time. When mentioning a time, use the selected event hour, not the first forecast-window hour.
Write compact, friendly English for a visual dashboard: one short label, one sentence, and one to three factual reason fragments of two to seven words each. Score 84–100 for great, 68–83 for good, 45–67 for caution, and 0–44 for skip.`,
      prompt: JSON.stringify({
        event: {
          title: event.title,
          category: event.category,
          venue: event.venue,
          indoor: event.indoor,
          startsAtParis: parisTimeLabel(event.startsAt),
          endsAtParis: parisTimeLabel(event.endsAt),
        },
        selectedHour: {
          atParis: parisTimeLabel(weather.at),
          apparentTemperatureC: weather.apparentTemperatureC,
          precipitationProbability: weather.precipitationProbability,
          precipitationMm: weather.precipitationMm,
          weatherLabel: weather.weatherLabel,
          windSpeedKph: weather.windSpeedKph,
          windGustKph: weather.windGustKph,
          suitabilityScore: Math.round(weather.score * 100),
        },
        forecast: forecast.map((hour) => ({
          atParis: parisTimeLabel(hour.at),
          apparentTemperatureC: hour.apparentTemperatureC,
          precipitationProbability: hour.precipitationProbability,
          precipitationMm: hour.precipitationMm,
          weatherLabel: hour.weatherLabel,
          windSpeedKph: hour.windSpeedKph,
          windGustKph: hour.windGustKph,
          suitabilityScore: Math.round(hour.score * 100),
        })),
      }),
      maxOutputTokens: 260,
    });
    const score = Math.round(output.score);

    return {
      ...output,
      verdict: verdictForScore(score),
      score,
      bestHour: fallback.bestHour,
      eventId: event.id,
      eventTitle: event.title,
      indoorRecommended: event.indoor ? false : output.indoorRecommended,
      source: "ai",
    };
  } catch (error) {
    console.warn("AI event decision unavailable; using weather rules", error);
    return fallback;
  }
}

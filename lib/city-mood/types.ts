export const PARIS_BBOX = [2.2241, 48.8156, 2.4699, 48.9022] as const;

export type MoodQuery = {
  at: string;
  bbox: [west: number, south: number, east: number, north: number];
  aliveWeight: number;
  peacefulWeight: number;
  eventKeywords?: string[];
  origin?: { latitude: number; longitude: number };
  limit?: number;
};

export type MoodCell = {
  h3: string;
  neighbourhood: string;
  latitude: number;
  longitude: number;
  moodScore: number;
  aliveScore: number;
  peacefulScore: number;
  weatherScore: number;
  confidenceScore: number;
  evidence: string[];
};

export type MoodRecommendation = MoodCell & {
  rank: number;
};

export type CityEvent = {
  id: string;
  title: string;
  category: string;
  startsAt: string;
  endsAt?: string;
  latitude: number;
  longitude: number;
  venue?: string;
  url?: string;
  imageUrl?: string;
  imageAlt?: string;
  imageCredit?: string;
  indoor?: boolean;
};

export type TravelMode = "walking" | "cycling" | "driving";

export type UserLocation = {
  latitude: number;
  longitude: number;
};

export type CityRoute = {
  mode: TravelMode;
  origin: UserLocation;
  destination: UserLocation;
  geometry: [longitude: number, latitude: number][];
  durationSeconds: number;
  distanceMeters: number;
};

export type CityWeather = {
  at: string;
  temperatureC: number;
  apparentTemperatureC: number;
  precipitationMm: number;
  rainMm: number;
  precipitationProbability: number;
  weatherCode: number;
  weatherLabel: string;
  windSpeedKph: number;
  windGustKph: number;
  windDirectionDegrees: number;
  windDirectionLabel: string;
  score: number;
};

export type CityWeatherHour = CityWeather;

export type EventDecision = {
  verdict: "great" | "good" | "caution" | "skip";
  score: number;
  label: string;
  summary: string;
  reasons: string[];
  bestHour?: string;
  eventId?: string;
  eventTitle?: string;
  indoorRecommended: boolean;
  source: "ai" | "rules";
};

export type MoodResponse = {
  mode: "demo" | "open-data" | "clickhouse";
  requestedAt: string;
  generatedAt: string;
  scoringVersion: "mood-v1";
  confidence: "high" | "medium" | "low";
  freshness: {
    events: string;
    weather: string;
    neighbourhood: string;
  };
  cells: MoodCell[];
  recommendations: MoodRecommendation[];
  events: CityEvent[];
  weather?: CityWeather;
  forecast?: CityWeatherHour[];
  decision?: EventDecision;
};

export type SourceKey = "events" | "weather" | "neighbourhood";

export type IngestResult = {
  source: SourceKey;
  status: "inserted" | "not_configured" | "failed";
  fetchedAt: string;
  recordCount: number;
  detail: string;
};

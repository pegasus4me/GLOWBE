"use client";

import { useEffect, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronDown,
  ExternalLink,
  Navigation,
  LoaderCircle,
  MapPin,
} from "lucide-react";
import type { CityEvent, CityRoute, MoodResponse } from "@/lib/city-mood/types";

type DecisionVerdict = "great" | "good" | "caution" | "skip";

type EventDecision = {
  verdict: DecisionVerdict;
  score: number;
  label: string;
  summary: string;
  reasons: string[];
  bestHour?: string;
  indoorRecommended: boolean;
  eventId?: string;
  eventTitle?: string;
  source: "ai" | "rules";
};

type ForecastHour = {
  at: string;
  temperatureC: number;
  apparentTemperatureC?: number;
  precipitationProbability: number;
  precipitationMm?: number;
  weatherCode: number;
  weatherLabel?: string;
  windSpeedKph: number;
  windGustKph?: number;
  score?: number;
};

type EnrichedMoodResponse = MoodResponse & {
  forecast?: unknown;
  decision?: unknown;
};

const VERDICT_META = {
  great: { kicker: "Excellent match" },
  good: { kicker: "Good plan" },
  caution: { kicker: "Plan around it" },
  skip: { kicker: "Rethink this one" },
} as const;

function finiteNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function readForecast(result: MoodResponse | null): ForecastHour[] {
  const raw = (result as EnrichedMoodResponse | null)?.forecast;
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry) => {
    if (!entry || typeof entry !== "object") return [];
    const value = entry as Record<string, unknown>;
    const at = typeof value.at === "string" ? value.at : null;
    const temperatureC = finiteNumber(value.temperatureC);
    const precipitationProbability = finiteNumber(value.precipitationProbability);
    const weatherCode = finiteNumber(value.weatherCode);
    const windSpeedKph = finiteNumber(value.windSpeedKph);
    if (!at || !Number.isFinite(Date.parse(at))
      || temperatureC === undefined || precipitationProbability === undefined
      || weatherCode === undefined || windSpeedKph === undefined) return [];

    return [{
      at,
      temperatureC,
      apparentTemperatureC: finiteNumber(value.apparentTemperatureC),
      precipitationProbability,
      precipitationMm: finiteNumber(value.precipitationMm),
      weatherCode,
      weatherLabel: typeof value.weatherLabel === "string" ? value.weatherLabel : undefined,
      windSpeedKph,
      windGustKph: finiteNumber(value.windGustKph),
      score: finiteNumber(value.score),
    }];
  }).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

function readDecision(result: MoodResponse | null): EventDecision | null {
  const raw = (result as EnrichedMoodResponse | null)?.decision;
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (!(["great", "good", "caution", "skip"] as unknown[]).includes(value.verdict)) return null;

  return {
    verdict: value.verdict as DecisionVerdict,
    score: finiteNumber(value.score) ?? 0.5,
    label: typeof value.label === "string" ? value.label : "Weather-aware recommendation",
    summary: typeof value.summary === "string" ? value.summary : "Check the conditions before you leave.",
    reasons: Array.isArray(value.reasons)
      ? value.reasons.filter((reason): reason is string => typeof reason === "string")
      : [],
    bestHour: typeof value.bestHour === "string" && Number.isFinite(Date.parse(value.bestHour))
      ? value.bestHour
      : undefined,
    indoorRecommended: value.indoorRecommended === true,
    eventId: typeof value.eventId === "string" ? value.eventId : undefined,
    eventTitle: typeof value.eventTitle === "string" ? value.eventTitle : undefined,
    source: value.source === "ai" ? "ai" : "rules",
  };
}

function closestForecastHour(forecast: ForecastHour[], requestedAt: string) {
  const target = Date.parse(requestedAt);
  return forecast.reduce<ForecastHour | null>((closest, hour) => {
    if (!closest) return hour;
    return Math.abs(Date.parse(hour.at) - target) < Math.abs(Date.parse(closest.at) - target)
      ? hour
      : closest;
  }, null);
}

function deriveDecision(hour: ForecastHour | null, event: CityEvent | null): EventDecision | null {
  if (!hour) return null;
  const rain = Math.max(0, Math.min(100, hour.precipitationProbability));
  const gust = hour.windGustKph ?? hour.windSpeedKph;
  const severe = hour.weatherCode >= 95 || rain >= 80 || gust >= 60;
  const rawScore = hour.score ?? (
    1 - rain / 170 - Math.max(0, hour.windSpeedKph - 22) / 85 - Math.max(0, gust - 42) / 120
  );
  const score = Math.max(0, Math.min(1, rawScore + (event?.indoor ? 0.22 : 0)));
  let verdict: DecisionVerdict;
  if (event?.indoor) verdict = severe ? "caution" : score >= 0.78 ? "great" : "good";
  else if (severe || score < 0.34) verdict = "skip";
  else if (score < 0.58) verdict = "caution";
  else if (score < 0.8) verdict = "good";
  else verdict = "great";

  const labels: Record<DecisionVerdict, string> = {
    great: event?.indoor ? "Great choice — weatherproof" : "Great conditions to go",
    good: event?.indoor ? "A comfortable indoor pick" : "A good time to head out",
    caution: event?.indoor ? "Good inside; mind the journey" : "Go prepared for the weather",
    skip: "Better to choose an indoor event",
  };
  const summaries: Record<DecisionVerdict, string> = {
    great: "Conditions should make the event easy to enjoy.",
    good: "The forecast looks manageable for this plan.",
    caution: "A small adjustment will make this a safer bet.",
    skip: "Rain or strong wind could get in the way.",
  };

  return {
    verdict,
    score: score * 100,
    label: labels[verdict],
    summary: summaries[verdict],
    reasons: event?.indoor
      ? ["Indoor event", `${Math.round(rain)}% rain`, `${Math.round(gust)} km/h gusts`]
      : [`${Math.round(rain)}% rain`, `${Math.round(gust)} km/h gusts`, `${Math.round(hour.temperatureC)}°C outside`],
    indoorRecommended: !event?.indoor && (verdict === "skip" || verdict === "caution"),
    eventId: event?.id,
    eventTitle: event?.title,
    source: "rules",
  };
}

function forecastForSelectedDay(forecast: ForecastHour[], requestedAt: string) {
  const requestedDay = parisHourKey(requestedAt).slice(0, 10);
  const selectedDay = forecast.filter((hour) => parisHourKey(hour.at).slice(0, 10) === requestedDay);
  const daytime = selectedDay.filter((hour) => {
    const value = Number(formatForecastHour(hour.at));
    return value >= 9 && value <= 23;
  });
  return daytime.length > 0 ? daytime : selectedDay.length > 0 ? selectedDay : forecast;
}

function formatForecastDay(at: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(at));
}

function formatForecastHour(at: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

function WeatherTrend({ hours, requestedAt }: { hours: ForecastHour[]; requestedAt: string }) {
  const selectedIndex = Math.max(0, hours.findIndex((hour) => parisHourKey(hour.at) === parisHourKey(requestedAt)));
  const temperatures = hours.map((hour) => hour.temperatureC);
  const minTemperature = Math.floor(Math.min(...temperatures) - 1);
  const maxTemperature = Math.ceil(Math.max(...temperatures) + 1);
  const temperatureRange = Math.max(1, maxTemperature - minTemperature);
  const x = (index: number) => 14 + (index / Math.max(1, hours.length - 1)) * 312;
  const y = (temperature: number) => 72 - ((temperature - minTemperature) / temperatureRange) * 48;
  const points = hours.map((hour, index) => `${x(index)},${y(hour.temperatureC)}`).join(" ");
  const selected = hours[selectedIndex] ?? hours[0];
  const selectedX = x(selectedIndex);

  return (
    <div className="weather-trend">
      <div className="weather-trend-summary">
        <strong>{formatForecastHour(selected.at)} · {Math.round(selected.temperatureC)}°</strong>
        <span>{Math.round(selected.precipitationProbability)}% rain · {Math.round(selected.windSpeedKph)} km/h wind</span>
      </div>
      <svg viewBox="0 0 340 140" role="img" aria-label={`Temperature, rain, and wind forecast from 09:00 to 23:00. Selected time: ${formatForecastHour(selected.at)}.`}>
        <title>Weather evolution for the selected day</title>
        <desc>Temperature is a line. Rain probability is shown as bars. The selected event time is highlighted.</desc>
        {[24, 48, 72].map((line) => <line className="weather-trend-grid" key={line} x1="14" x2="326" y1={line} y2={line} />)}
        <rect className="weather-trend-target-band" x={selectedX - 10} y="12" width="20" height="93" rx="8" />
        {hours.map((hour, index) => {
          const rainHeight = Math.max(2, Math.min(22, hour.precipitationProbability * 0.22));
          return <rect className="weather-trend-rain" key={hour.at} x={x(index) - 3} y={104 - rainHeight} width="6" height={rainHeight} rx="3" />;
        })}
        <polyline className="weather-trend-temperature" points={points} />
        {hours.map((hour, index) => (
          <circle
            className={index === selectedIndex ? "weather-trend-point is-selected" : "weather-trend-point"}
            key={`point-${hour.at}`}
            cx={x(index)}
            cy={y(hour.temperatureC)}
            r={index === selectedIndex ? 4.5 : 2.5}
          />
        ))}
        {hours.map((hour, index) => {
          const showLabel = index === selectedIndex || index === 0 || index === hours.length - 1 || index % 3 === 0;
          return showLabel ? <text className="weather-trend-label" key={`label-${hour.at}`} x={x(index)} y="129" textAnchor="middle">{formatForecastHour(hour.at)}</text> : null;
        })}
      </svg>
      <div className="weather-trend-legend"><span><i className="is-temperature" />temperature</span><span><i className="is-rain" />rain probability</span></div>
    </div>
  );
}

function parisHourKey(at: string) {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

type WeatherArtKind = "clear" | "partly" | "overcast" | "fog" | "rain" | "showers" | "storm" | "snow";

function weatherArtKind(code: number): WeatherArtKind {
  if (code >= 95) return "storm";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code >= 80 && code <= 82) return "showers";
  if (code >= 51 && code <= 67) return "rain";
  if (code === 45 || code === 48) return "fog";
  if (code === 3) return "overcast";
  if (code === 1 || code === 2) return "partly";
  return "clear";
}

function formatRequestedAt(at: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

function formatEventTime(at: string) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(at));
}

function EventCover({ event }: { event: CityEvent }) {
  const [failed, setFailed] = useState(false);
  if (!event.imageUrl || failed) return null;
  const credit = event.imageCredit
    ? /^©/u.test(event.imageCredit) ? event.imageCredit : `© ${event.imageCredit}`
    : null;

  return (
    <figure className="event-cover">
      {/* Remote event artwork comes from the official Paris Open Data record. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={event.imageUrl}
        alt={event.imageAlt || `Artwork for ${event.title}`}
        loading="eager"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
      />
      <figcaption>
        <strong>{event.title}</strong>
        <span>{[event.category, event.venue].filter(Boolean).join(" · ")}</span>
      </figcaption>
      {credit && (
        <span className="event-cover-credit">{credit}</span>
      )}
    </figure>
  );
}

export function MapResultsOverlay({
  result,
  requestedAt,
  queryLabel,
  loading,
  selectedEvent,
  route,
  usingParisDemoLocation,
  locating,
  navigationError,
  onGo,
  onEventSelect,
}: {
  result: MoodResponse | null;
  requestedAt: string;
  queryLabel: string;
  loading: boolean;
  selectedEvent: CityEvent | null;
  route: CityRoute | null;
  usingParisDemoLocation: boolean;
  locating: boolean;
  navigationError: string | null;
  onGo: () => void;
  onEventSelect: (event: CityEvent) => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const goTriggeredRef = useRef(false);
  const [collapsed, setCollapsed] = useState(false);
  const [goProgress, setGoProgress] = useState(0);
  const events = result?.events ?? [];
  const visibleEvents = events.slice(0, 6);
  const eventsSource = result?.freshness.events ?? "Connecting to Paris Open Data";
  const responseForecast = readForecast(result);
  const forecast: ForecastHour[] = responseForecast.length > 0
    ? responseForecast
    : result?.weather ? [result.weather] : [];
  const visibleForecast = forecastForSelectedDay(forecast, requestedAt);
  const responseDecision = readDecision(result);
  const responseDecisionApplies = responseDecision
    && (!responseDecision.eventId || selectedEvent?.id === responseDecision.eventId);
  const decision = responseDecisionApplies
    ? responseDecision
    : deriveDecision(closestForecastHour(forecast, requestedAt), selectedEvent);
  const normalizedDecisionScore = decision
    ? Math.max(0, Math.min(1, decision.score > 1 ? decision.score / 100 : decision.score))
    : 0;
  const decisionFactors = decision
    ? [
        ...decision.reasons.slice(0, decision.indoorRecommended ? 1 : 2),
        ...(decision.indoorRecommended ? ["Indoor option recommended"] : []),
      ].slice(0, 2)
    : [];

  useEffect(() => {
    if (!selectedEvent?.id) return;
    panelRef.current?.scrollTo({
      top: 0,
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [selectedEvent?.id]);

  useEffect(() => {
    if (!locating) {
      const timer = window.setTimeout(() => {
        goTriggeredRef.current = false;
        setGoProgress(0);
      }, 0);
      return () => window.clearTimeout(timer);
    }
  }, [locating]);

  return (
    <div className="map-results-ui">
      <section className="map-results-panel" aria-live="polite" aria-busy={loading}>
        <div ref={panelRef} className="map-results-scroll">
        <header className="map-results-heading">
          <div>
            <span className="map-results-kicker">
              {loading && !result
                ? "Searching the city"
                : `${events.length} matching event${events.length === 1 ? "" : "s"}`}
            </span>
            <h2>{queryLabel}</h2>
          </div>
          <div className="map-results-heading-actions">
            {loading && <LoaderCircle className="spin" size={17} aria-label="Loading events" />}
            <button
              type="button"
              className="map-results-collapse"
              aria-label={collapsed ? "Expand event results" : "Collapse event results"}
              aria-expanded={!collapsed}
              aria-controls="map-results-details"
              onClick={() => setCollapsed((current) => !current)}
            >
              <ChevronDown className={collapsed ? "is-collapsed" : undefined} size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div id="map-results-details" hidden={collapsed}>
        <time className="map-results-date" dateTime={requestedAt}>
          <CalendarDays size={14} aria-hidden="true" />
          {formatRequestedAt(requestedAt)}
        </time>

        {selectedEvent?.imageUrl && (
          <EventCover key={`${selectedEvent.id}:${selectedEvent.imageUrl}`} event={selectedEvent} />
        )}

        {decision && (
          <section
            className={`event-decision is-${decision.verdict}`}
            aria-label={`Recommendation: ${decision.label}`}
          >
            <div className="event-decision-topline">
              <span className="event-decision-copy">
                {decision.source !== "ai" && (
                  <span className="event-decision-kicker">
                    {VERDICT_META[decision.verdict].kicker}
                  </span>
                )}
                <strong>{decision.label}</strong>
              </span>
              <span className="event-decision-score">
                {Math.round(normalizedDecisionScore * 100)}%
                <small>fit</small>
              </span>
            </div>
            <p>{decision.summary}</p>
            {(decisionFactors.length > 0 || decision.bestHour) && (
              <div className="event-decision-reasons" aria-label="Decision factors">
                {decisionFactors.map((reason) => <span key={reason}>{reason}</span>)}
                {decision.bestHour && (
                  <span>Best at {formatForecastHour(decision.bestHour)}</span>
                )}
              </div>
            )}
          </section>
        )}

        {selectedEvent && (
          <section className="event-navigation" aria-label="Directions to selected event">
            <label className={`event-go-slider ${locating ? "is-loading" : ""} ${goProgress > 0 ? "is-engaged" : ""}`}>
              <span className="event-go-slider-copy">
                <strong>{locating ? "Finding your route…" : route ? "Refresh journey" : "Start your journey"}</strong>
                <small>{locating ? "Matching your route" : "Slide to go"}</small>
              </span>
              <span className="event-go-slider-destination" aria-hidden="true"><MapPin size={14} /></span>
              <span
                className="event-go-slider-icon"
                style={{ left: `calc(4px + ${goProgress}% - ${Math.round(goProgress * 0.42)}px)` }}
                aria-hidden="true"
              >
                {locating ? <LoaderCircle className="spin" size={15} /> : <Navigation size={15} />}
              </span>
              <input
                type="range"
                min="0"
                max="100"
                value={goProgress}
                aria-label={route ? "Slide to refresh route" : "Slide to start route"}
                disabled={locating}
                style={{ background: `linear-gradient(90deg, rgba(43, 99, 148, 0.96) 0 ${goProgress}%, rgba(255, 255, 255, 0.22) ${goProgress}% 100%)` }}
                onPointerDown={() => { goTriggeredRef.current = false; }}
                onPointerUp={() => {
                  if (!goTriggeredRef.current) setGoProgress(0);
                }}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setGoProgress(next);
                  if (next >= 94 && !goTriggeredRef.current && !locating) {
                    goTriggeredRef.current = true;
                    onGo();
                  }
                }}
              />
            </label>
            {route && (
              <p className="event-route-summary">
                <strong>{route.mode === "walking" ? "Walk" : route.mode === "cycling" ? "Cycle" : "Drive"}</strong>
                <span>
                  {Math.round(route.durationSeconds / 60)} min · {(route.distanceMeters / 1000).toFixed(1)} km
                  {usingParisDemoLocation ? " · Paris demo start" : ""}
                </span>
              </p>
            )}
            {navigationError && <p className="event-route-error" role="alert">{navigationError}</p>}
          </section>
        )}

        {visibleForecast.length > 0 && (
          <section className="weather-timeline" aria-label="Hourly weather for the selected day">
            <header>
              <strong>{formatForecastDay(requestedAt)}</strong>
              <span>09:00–23:00 · temperature · rain · wind</span>
            </header>
            <WeatherTrend hours={visibleForecast} requestedAt={requestedAt} />
          </section>
        )}

        {!loading && result && events.length === 0 && (
          <div className="map-results-empty">
            No official Paris events matched that category at this hour. Try a broader category or nearby time.
          </div>
        )}

        {visibleEvents.length > 0 && (
          <div className="map-event-list" aria-label="Matching events">
            {visibleEvents.map((event) => {
              const active = selectedEvent?.id === event.id;
              return (
                <button
                  type="button"
                  key={`${event.id}-${event.startsAt}`}
                  className={`map-event-row ${active ? "is-selected" : ""}`}
                  aria-pressed={active}
                  onClick={() => onEventSelect(event)}
                >
                  <span className="map-event-time">{formatEventTime(event.startsAt)}</span>
                  <span className="map-event-copy">
                    <strong>{event.title}</strong>
                    <span>
                      {event.category}
                      {event.venue ? ` · ${event.venue}` : ""}
                    </span>
                  </span>
                  <MapPin size={14} aria-hidden="true" />
                </button>
              );
            })}
          </div>
        )}

        {events.length > visibleEvents.length && (
          <p className="map-results-more">+{events.length - visibleEvents.length} more visible on the map</p>
        )}

        {selectedEvent?.url && (
          <a
            className="map-event-open"
            href={selectedEvent.url}
            target="_blank"
            rel="noreferrer"
          >
            Open selected event <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}

        <div className="map-results-source">{eventsSource}</div>
        </div>
        </div>
      </section>

    </div>
  );
}

export function PromptWeather({ result }: { result: MoodResponse | null }) {
  const weather = result?.weather;
  if (!weather) return null;

  const artKind = weatherArtKind(weather.weatherCode);

  return (
    <aside className="prompt-weather" aria-label={`Weather: ${weather.weatherLabel}`}>
      <span className={`weather-art is-${artKind}`} aria-hidden="true" />
      <strong>{Math.round(weather.temperatureC)}°</strong>
      <span>{weather.weatherLabel}</span>
      <span className="prompt-weather-detail">
        Rain {Math.round(weather.precipitationProbability)}%
      </span>
      <span className="prompt-weather-detail">
        Wind {Math.round(weather.windSpeedKph)} km/h
      </span>
    </aside>
  );
}

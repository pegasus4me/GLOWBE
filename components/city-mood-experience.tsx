"use client";

import Image from "next/image";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MapResultsOverlay, PromptWeather } from "./map-results-overlay";
import { CityTimeMachine } from "./city-time-machine";
import { TransitPanel, type TransitJourney } from "./transit-panel";
import { LiveExplorers } from "./live-explorers";
import { TriggerChatComposer } from "./trigger-chat-composer";
import { CityPromptInput } from "./city-prompt-input";
import {
  PARIS_BBOX,
  type CityRoute,
  type CityEvent,
  type EventDecision,
  type MoodCell,
  type MoodQuery,
  type MoodResponse,
  type TravelMode,
  type UserLocation,
} from "@/lib/city-mood/types";
import {
  clampTimeMachineHour,
  moveToParisHour,
  parisHour,
  projectMoodResponse,
} from "@/lib/city-mood/time-machine";

const loadCityMapModule = () => import("./city-map");
const preloadCityMap = () => { void loadCityMapModule(); };

const CityMap = dynamic(
  () => loadCityMapModule().then((module) => module.CityMap),
  { ssr: false },
);

type ExperiencePhase = "landing" | "unfolding" | "map";

const PARIS_DEMO_ORIGIN: UserLocation = { latitude: 48.8820, longitude: 2.3374 };
const ÎLE_DE_FRANCE_DEMO_BOUNDS = { west: 1.42, south: 48.1, east: 3.56, north: 49.25 };

function isInÎleDeFrance(location: UserLocation) {
  return location.longitude >= ÎLE_DE_FRANCE_DEMO_BOUNDS.west
    && location.longitude <= ÎLE_DE_FRANCE_DEMO_BOUNDS.east
    && location.latitude >= ÎLE_DE_FRANCE_DEMO_BOUNDS.south
    && location.latitude <= ÎLE_DE_FRANCE_DEMO_BOUNDS.north;
}

function responseKey(response: Pick<MoodResponse, "generatedAt" | "requestedAt">) {
  return `${response.requestedAt}:${response.generatedAt}`;
}

function isDecisionForEvent(value: unknown, eventId: string): value is EventDecision {
  if (!value || typeof value !== "object") return false;
  const decision = value as Partial<EventDecision>;
  return decision.eventId === eventId
    && (["great", "good", "caution", "skip"] as unknown[]).includes(decision.verdict)
    && typeof decision.score === "number"
    && Number.isFinite(decision.score)
    && typeof decision.label === "string"
    && typeof decision.summary === "string"
    && Array.isArray(decision.reasons)
    && decision.reasons.every((reason) => typeof reason === "string")
    && typeof decision.indoorRecommended === "boolean"
    && (decision.source === "ai" || decision.source === "rules");
}

function queryDate(value: number, dayOffset: number) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const current = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const calendarDay = new Date(Date.UTC(
    Number(current.year),
    Number(current.month) - 1,
    Number(current.day) + dayOffset,
    12,
  ));
  const targetYear = calendarDay.getUTCFullYear();
  const targetMonth = calendarDay.getUTCMonth();
  const targetDay = calendarDay.getUTCDate();
  const utcGuess = new Date(Date.UTC(targetYear, targetMonth, targetDay, value, 0));
  const offsetPart = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Paris",
    timeZoneName: "longOffset",
  }).formatToParts(utcGuess).find((part) => part.type === "timeZoneName")?.value ?? "GMT+00:00";
  const match = offsetPart.match(/GMT([+-])(\d{2}):(\d{2})/);
  const offsetMinutes = match
    ? (match[1] === "+" ? 1 : -1) * (Number(match[2]) * 60 + Number(match[3]))
    : 0;
  return new Date(Date.UTC(targetYear, targetMonth, targetDay, value, 0) - offsetMinutes * 60_000)
    .toISOString();
}

function suggestedTravelMode(
  routes: CityRoute[],
  weather: MoodResponse["weather"],
): CityRoute | null {
  if (routes.length === 0) return null;
  const walking = routes.find((route) => route.mode === "walking");
  const cycling = routes.find((route) => route.mode === "cycling");
  const driving = routes.find((route) => route.mode === "driving");
  const wetOrWindy = (weather?.precipitationProbability ?? 0) >= 45
    || (weather?.windSpeedKph ?? 0) >= 28;

  if (walking && walking.distanceMeters <= 1_200) return walking;
  if (!wetOrWindy && cycling && cycling.distanceMeters <= 8_000) return cycling;
  return driving ?? cycling ?? walking ?? routes[0];
}

function LocalComposer({ onPrompt }: { onPrompt: (prompt: string) => Promise<void> }) {
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);

  return (
    <CityPromptInput
      value={input}
      onValueChange={setInput}
      busy={busy}
      onSubmit={() => {
        const prompt = input.trim();
        if (!prompt || busy) return;
        setBusy(true);
        void onPrompt(prompt)
          .then(() => setInput(""))
          .finally(() => setBusy(false));
      }}
    />
  );
}

export function CityMoodExperience({
  mapboxToken,
  supabaseUrl,
  supabasePublishableKey,
  triggerEnabled,
}: {
  mapboxToken: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
  triggerEnabled: boolean;
}) {
  const [aliveWeight, setAliveWeight] = useState(0.72);
  const [peacefulWeight, setPeacefulWeight] = useState(0.82);
  const [time, setTime] = useState(21);
  const [timelineHour, setTimelineHour] = useState(21);
  const [dayOffset, setDayOffset] = useState(0);
  const [eventKeywords, setEventKeywords] = useState<string[]>([]);
  const [phase, setPhase] = useState<ExperiencePhase>("landing");
  const [result, setResult] = useState<MoodResponse | null>(null);
  const [selected, setSelected] = useState<MoodCell | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<CityEvent | null>(null);
  const [queryLabel, setQueryLabel] = useState("Paris events at this time");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
  const [route, setRoute] = useState<CityRoute | null>(null);
  const [locating, setLocating] = useState(false);
  const [navigationError, setNavigationError] = useState<string | null>(null);
  const [parisDemoMode, setParisDemoMode] = useState(false);
  const [usingParisDemoLocation, setUsingParisDemoLocation] = useState(false);
  const [transitJourney, setTransitJourney] = useState<TransitJourney | null>(null);
  const [transitLoading, setTransitLoading] = useState(false);
  const [transitError, setTransitError] = useState<string | null>(null);
  const selectedEventIdRef = useRef<string | null>(null);
  const decisionCacheRef = useRef(new Map<string, EventDecision>());
  const decisionCacheResponseRef = useRef<string | null>(null);

  const handleEventSelect = useCallback((event: CityEvent | null) => {
    selectedEventIdRef.current = event?.id ?? null;
    setSelectedEvent(event);
    setRoute(null);
    setNavigationError(null);
    setTransitJourney(null);
    setTransitError(null);
  }, []);

  const query = useMemo<MoodQuery>(
    () => ({
      at: queryDate(time, dayOffset),
      bbox: [...PARIS_BBOX],
      aliveWeight,
      peacefulWeight,
      eventKeywords,
      origin: userLocation ?? PARIS_DEMO_ORIGIN,
      limit: 3,
    }),
    [aliveWeight, dayOffset, eventKeywords, peacefulWeight, time, userLocation],
  );

  useEffect(() => {
    if (phase === "landing" || triggerEnabled) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const response = await fetch("/api/mood", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(query),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Mood query failed");
        const next = (await response.json()) as MoodResponse;
        setResult(next);
        setTimelineHour(clampTimeMachineHour(parisHour(next.requestedAt)));
        handleEventSelect(next.events[0] ?? null);
        setSelected((current) =>
          next.cells.find((cell) => cell.h3 === current?.h3) ?? next.recommendations[0] ?? null,
        );
      } catch (requestError) {
        if ((requestError as Error).name !== "AbortError") {
          setError("The city layer could not refresh.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 160);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [handleEventSelect, phase, query, triggerEnabled]);

  useEffect(() => {
    if (phase !== "unfolding") return;
    const timer = window.setTimeout(() => setPhase("map"), 2200);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const handleAgentResult = useCallback((next: MoodResponse) => {
    setResult(next);
    setTimelineHour(clampTimeMachineHour(parisHour(next.requestedAt)));
    setSelected(next.recommendations[0] ?? null);
    handleEventSelect(next.events[0] ?? null);
    setPhase((current) => current === "landing" ? "unfolding" : current);
  }, [handleEventSelect]);

  const handleAgentPrompt = useCallback((prompt: string) => {
    setError(null);
    setQueryLabel(prompt);
  }, []);

  const handleGo = useCallback(async () => {
    if (!selectedEvent || locating) return;

    setLocating(true);
    setNavigationError(null);
    try {
      const position = navigator.geolocation
        ? await new Promise<GeolocationPosition | null>((resolve) => {
          navigator.geolocation.getCurrentPosition(resolve, () => resolve(null), {
            enableHighAccuracy: true,
            timeout: 12_000,
            maximumAge: 60_000,
          });
        })
        : null;
      const detectedLocation = position ? {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
      } : null;
      if (!parisDemoMode && (!detectedLocation || !isInÎleDeFrance(detectedLocation))) {
        setNavigationError("Paris routes need a Paris location. Enable Paris demo mode to test from anywhere.");
        return;
      }
      const origin: UserLocation = parisDemoMode ? PARIS_DEMO_ORIGIN : detectedLocation!;
      setUsingParisDemoLocation(parisDemoMode);
      setUserLocation(origin);

      const destination = {
        latitude: selectedEvent.latitude,
        longitude: selectedEvent.longitude,
      };
      const profiles: TravelMode[] = ["walking", "cycling", "driving"];
      const routes = await Promise.all(profiles.map(async (mode): Promise<CityRoute | null> => {
        const endpoint = new URL(`https://api.mapbox.com/directions/v5/mapbox/${mode}/${origin.longitude},${origin.latitude};${destination.longitude},${destination.latitude}`);
        endpoint.searchParams.set("access_token", mapboxToken);
        endpoint.searchParams.set("geometries", "geojson");
        endpoint.searchParams.set("overview", "full");
        const response = await fetch(endpoint);
        if (!response.ok) return null;
        const payload = await response.json() as {
          routes?: Array<{
            distance?: number;
            duration?: number;
            geometry?: { coordinates?: unknown };
          }>;
        };
        const match = payload.routes?.[0];
        const coordinates = match?.geometry?.coordinates;
        if (!match || !Array.isArray(coordinates)
          || typeof match.distance !== "number" || typeof match.duration !== "number") return null;
        const geometry = coordinates.filter((point): point is [number, number] =>
          Array.isArray(point) && typeof point[0] === "number" && typeof point[1] === "number",
        );
        return geometry.length > 1 ? {
          mode,
          origin,
          destination,
          geometry,
          distanceMeters: match.distance,
          durationSeconds: match.duration,
        } : null;
      }));
      const recommendation = suggestedTravelMode(
        routes.filter((candidate): candidate is CityRoute => candidate !== null),
        result?.weather,
      );
      if (!recommendation) throw new Error("No route found");
      setRoute(recommendation);
    } catch (routeError) {
      const geolocationError = routeError as GeolocationPositionError;
      setNavigationError(geolocationError.code === geolocationError.PERMISSION_DENIED
        ? "Allow location access to create your route."
        : "Unable to build a route right now. Try again in a moment.");
    } finally {
      setLocating(false);
    }
  }, [locating, mapboxToken, parisDemoMode, result, selectedEvent]);

  const handleLocalPrompt = useCallback(async (prompt: string) => {
    setError(null);

    try {
      const response = await fetch("/api/interpret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          current: { aliveWeight, peacefulWeight, hour: time, dayOffset },
        }),
      });
      if (!response.ok) throw new Error("Prompt interpretation failed");
      const next = (await response.json()) as {
        aliveWeight: number;
        peacefulWeight: number;
        hour: number;
        dayOffset: number;
        eventKeywords: string[];
        label: string;
      };
      setAliveWeight(next.aliveWeight);
      setPeacefulWeight(next.peacefulWeight);
      setTime(next.hour);
      setTimelineHour(clampTimeMachineHour(next.hour));
      setDayOffset(next.dayOffset);
      setEventKeywords(next.eventKeywords);
      setQueryLabel(next.label);
      setPhase((current) => current === "landing" ? "unfolding" : current);
    } catch {
      setError("The AI prompt interpreter is temporarily unavailable.");
    }
  }, [aliveWeight, dayOffset, peacefulWeight, time]);

  const timelineAt = result ? moveToParisHour(result.requestedAt, timelineHour) : query.at;
  const displayResult = useMemo(
    () => result
      ? projectMoodResponse({
          result,
          at: timelineAt,
          aliveWeight,
          peacefulWeight,
        })
      : null,
    [aliveWeight, peacefulWeight, result, timelineAt],
  );
  const currentResponseKey = result ? responseKey(result) : null;

  useEffect(() => {
    if (!userLocation || !selectedEvent || phase !== "map") return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setTransitLoading(true);
      setTransitError(null);
      void fetch("/api/transit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          from: userLocation,
          to: { latitude: selectedEvent.latitude, longitude: selectedEvent.longitude },
          at: timelineAt,
        }),
        signal: controller.signal,
      })
      .then(async (response) => {
        if (!response.ok) throw new Error("Transit request failed");
        return response.json() as Promise<{ journeys?: TransitJourney[] }>;
      })
      .then(({ journeys }) => {
        const publicTransportOption = journeys?.find((journey) =>
          journey.legs.some((leg) => leg.mode !== "walking"),
        ) ?? null;
        if (!publicTransportOption) throw new Error("No public transport route");
        setTransitJourney(publicTransportOption);
      })
      .catch((transitRequestError) => {
        if ((transitRequestError as Error).name !== "AbortError") {
          setTransitError("No live transit route available for this trip.");
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setTransitLoading(false);
      });
    }, 0);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [phase, selectedEvent, timelineAt, userLocation]);

  useEffect(() => {
    if (!displayResult) return;
    const currentEventId = selectedEventIdRef.current;
    if (currentEventId && displayResult.events.some((event) => event.id === currentEventId)) return;
    handleEventSelect(displayResult.events[0] ?? null);
  }, [displayResult, handleEventSelect]);

  useEffect(() => {
    if (!result || !selectedEvent || !currentResponseKey) return;

    if (decisionCacheResponseRef.current !== currentResponseKey) {
      decisionCacheRef.current.clear();
      decisionCacheResponseRef.current = currentResponseKey;
    }

    const suppliedDecision = result.decision;
    const suppliedEventId = suppliedDecision?.eventId ?? result.events[0]?.id;
    if (suppliedDecision && suppliedEventId && !decisionCacheRef.current.has(suppliedEventId)) {
      decisionCacheRef.current.set(suppliedEventId, {
        ...suppliedDecision,
        eventId: suppliedEventId,
        eventTitle: suppliedDecision.eventTitle
          ?? result.events.find((event) => event.id === suppliedEventId)?.title,
      });
    }

    const eventId = selectedEvent.id;
    const cachedDecision = decisionCacheRef.current.get(eventId);
    if (cachedDecision) {
      if (result.decision?.eventId !== eventId) {
        setResult((current) => {
          if (!current
            || responseKey(current) !== currentResponseKey
            || selectedEventIdRef.current !== eventId) return current;
          return { ...current, decision: cachedDecision };
        });
      }
      return;
    }

    if (!result.weather || !result.forecast?.length) return;

    const controller = new AbortController();
    const weather = result.weather;
    const forecast = result.forecast;

    void fetch("/api/decision", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: selectedEvent, weather, forecast }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Event decision enrichment failed");
        return response.json() as Promise<{ decision?: unknown }>;
      })
      .then(({ decision }) => {
        if (!isDecisionForEvent(decision, eventId)) {
          throw new Error("Invalid event decision response");
        }
        decisionCacheRef.current.set(eventId, decision);
        setResult((current) => {
          if (!current
            || responseKey(current) !== currentResponseKey
            || selectedEventIdRef.current !== eventId) return current;
          return { ...current, decision };
        });
      })
      .catch((requestError) => {
        if ((requestError as Error).name !== "AbortError") {
          console.warn("Event decision enrichment unavailable; keeping local rules", requestError);
        }
      });

    return () => controller.abort();
  }, [currentResponseKey, result, selectedEvent]);

  const top = displayResult?.recommendations ?? [];
  const activeCell = top.find((cell) => cell.h3 === selected?.h3) ?? top[0] ?? null;
  const composer = triggerEnabled ? (
    <TriggerChatComposer onPrompt={handleAgentPrompt} onResult={handleAgentResult} />
  ) : (
    <LocalComposer onPrompt={handleLocalPrompt} />
  );

  if (phase === "landing") {
    return (
      <main className="city-shell is-landing">
        <section className="landing-stage" aria-labelledby="explore-title">
          <div className="landing-copy">
            <span className="landing-eyebrow">Paris, in one question</span>
            <h1 id="explore-title">Explore the city like a native.</h1>
            <p>Say what you want. Watch Paris unfold.</p>
          </div>
          <div
            className="landing-prompt"
            onFocusCapture={preloadCityMap}
            onPointerEnter={preloadCityMap}
            onTouchStart={preloadCityMap}
          >
            {composer}
          </div>
          <label className="landing-demo-toggle">
            <input
              type="checkbox"
              checked={parisDemoMode}
              onChange={(event) => {
                setParisDemoMode(event.target.checked);
                setUserLocation(null);
                setRoute(null);
                setUsingParisDemoLocation(false);
                setNavigationError(null);
              }}
            />
            <span aria-hidden="true" />
            <strong>Put me in Paris</strong>
            <em>Demo mode</em>
          </label>
          {error && <div className="landing-error" role="alert">{error}</div>}
          <footer className="landing-built-with" aria-label="Built with ClickHouse and Trigger.dev">
            <span>Built with</span>
            <a href="https://clickhouse.com" target="_blank" rel="noreferrer" title="ClickHouse">
              <Image
                src="/images/clickhouse-yellow-badge.svg"
                alt="ClickHouse"
                width={30}
                height={30}
              />
            </a>
            <span className="built-with-plus" aria-hidden="true">+</span>
            <a href="https://trigger.dev" target="_blank" rel="noreferrer" title="Trigger.dev">
              <svg
                className="trigger-dev-mark"
                width="29"
                height="26"
                viewBox="0 0 109 95"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
                role="img"
                aria-label="Trigger.dev"
              >
                <path
                  fillRule="evenodd"
                  clipRule="evenodd"
                  d="M32.569 38.1914L54.5301 0.158447L108.956 94.4175H0.104248L22.0654 56.3834L37.6003 65.3517L31.1753 76.4795H77.885L54.5301 36.0332L48.1051 47.1609L32.569 38.1914Z"
                  fill="url(#trigger-dev-gradient)"
                />
                <defs>
                  <linearGradient
                    id="trigger-dev-gradient"
                    x1="88.2367"
                    y1="94.4175"
                    x2="87.2207"
                    y2="27.8737"
                    gradientUnits="userSpaceOnUse"
                  >
                    <stop stopColor="#41FF54" />
                    <stop offset="1" stopColor="#E7FF52" />
                  </linearGradient>
                </defs>
              </svg>
            </a>
          </footer>
        </section>
      </main>
    );
  }

  return (
    <main className={`city-shell is-exploring phase-${phase}`}>
      <section className={`map-stage ${phase === "unfolding" ? "is-unfolding" : ""}`} aria-label="City Mood map">
        <CityMap
          token={mapboxToken}
          result={displayResult}
          selected={activeCell}
          selectedEvent={selectedEvent}
          route={route}
          userLocation={userLocation}
          timelineHour={timelineHour}
          onEventSelect={handleEventSelect}
        />

        <LiveExplorers url={supabaseUrl} publishableKey={supabasePublishableKey} />

        {phase === "unfolding" && (
          <div className="map-unfold-cinematic" aria-hidden="true">
            <span className="map-fold map-fold-one" />
            <span className="map-fold map-fold-two" />
            <span className="map-fold map-fold-three" />
            <span className="map-fold map-fold-four" />
            <span className="unfold-caption">Opening Paris · matching events</span>
          </div>
        )}

        {phase === "map" && (
          <MapResultsOverlay
            result={displayResult}
            requestedAt={timelineAt}
            queryLabel={queryLabel}
            loading={loading}
            selectedEvent={selectedEvent}
            route={route}
            usingParisDemoLocation={usingParisDemoLocation}
            locating={locating}
            navigationError={navigationError}
            onGo={handleGo}
            onEventSelect={handleEventSelect}
          />
        )}

        {phase === "map" && (
          <TransitPanel
            journey={transitJourney}
            loading={transitLoading}
            error={transitError}
          />
        )}

        <div className="prompt-dock">
          {phase === "map" && (
            <CityTimeMachine
              hour={timelineHour}
              eventCount={displayResult?.events.length ?? 0}
              weather={displayResult?.weather}
              onChange={setTimelineHour}
            />
          )}
          {composer}
          <PromptWeather result={displayResult} />
        </div>

        {error && <div className="error-toast" role="alert">{error}</div>}
      </section>
    </main>
  );
}

"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Map, {
  Marker,
  NavigationControl,
  useControl,
  type MapRef,
} from "react-map-gl/mapbox";
import { MapboxOverlay, type MapboxOverlayProps } from "@deck.gl/mapbox";
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import {
  PARIS_BBOX,
  type CityRoute,
  type CityEvent,
  type MoodCell,
  type MoodResponse,
  type UserLocation,
} from "@/lib/city-mood/types";

const USER_ORIGIN = { latitude: 48.8820, longitude: 2.3374 };
type MapSlotLayerProps = { slot?: "bottom" | "middle" | "top" };
type EventPlaceBeacon = CityEvent & {
  eventCount: number;
  eventIds: string[];
  events: CityEvent[];
};
const MAP_LIGHT_PRESET = "day" as const;

const PARIS_MAP_PALETTE = {
  theme: "default",
} as const;

const STANDARD_3D_CONFIG = {
  basemap: {
    ...PARIS_MAP_PALETTE,
    lightPreset: MAP_LIGHT_PRESET,
    show3dObjects: true,
    show3dBuildings: true,
    show3dLandmarks: true,
    show3dTrees: true,
    show3dFacades: true,
  },
} as const;

function DeckOverlay(props: MapboxOverlayProps) {
  const overlay = useControl<MapboxOverlay>(() => new MapboxOverlay(props));
  overlay.setProps(props);
  return null;
}

function eventMapTime(startsAt: string) {
  return new Date(startsAt).toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function eventPlaceKey(event: CityEvent) {
  const coordinate = `${event.latitude.toFixed(4)}:${event.longitude.toFixed(4)}`;
  const venue = event.venue?.trim().toLocaleLowerCase("fr-FR").replace(/\s+/g, " ");
  return venue ? `${coordinate}:${venue}` : coordinate;
}

function groupEventPlaces(events: CityEvent[]): EventPlaceBeacon[] {
  const places = new globalThis.Map<string, CityEvent[]>();

  events.forEach((event) => {
    const key = eventPlaceKey(event);
    const group = places.get(key);
    if (group) group.push(event);
    else places.set(key, [event]);
  });

  return Array.from(places, ([key, placeEvents]) => {
    const representative = placeEvents[0];
    return {
      ...representative,
      id: `place:${key}`,
      eventCount: placeEvents.length,
      eventIds: placeEvents.map((event) => event.id),
      events: placeEvents,
    };
  });
}

export function CityMap({
  token,
  result,
  selected,
  selectedEvent,
  route,
  userLocation,
  timelineHour,
  onEventSelect,
}: {
  token: string;
  result: MoodResponse | null;
  selected: MoodCell | null;
  selectedEvent: CityEvent | null;
  route: CityRoute | null;
  userLocation: UserLocation | null;
  timelineHour: number;
  onEventSelect: (event: CityEvent) => void;
}) {
  const mapRef = useRef<MapRef | null>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [enhancedVisuals, setEnhancedVisuals] = useState(false);
  const eventPlaces = useMemo(() => groupEventPlaces(result?.events ?? []), [result?.events]);

  const layers = useMemo(() => {
    const weather = result?.weather;
    const recommendations = result?.recommendations ?? [];
    const selectedTarget = selectedEvent ?? selected ?? recommendations[0];
    const routePath = route?.geometry ?? (selectedTarget
      ? [
          [USER_ORIGIN.longitude, USER_ORIGIN.latitude] as [number, number],
          [
            (USER_ORIGIN.longitude + selectedTarget.longitude) / 2 + 0.003,
            (USER_ORIGIN.latitude + selectedTarget.latitude) / 2,
          ] as [number, number],
          [selectedTarget.longitude, selectedTarget.latitude] as [number, number],
        ]
      : []);
    const timeProgress = Math.max(0, Math.min(1, (timelineHour - 18) / 5));
    const frontLongitude = PARIS_BBOX[0] + (PARIS_BBOX[2] - PARIS_BBOX[0]) * timeProgress;
    const weatherFront = weather ? [{
      longitude: frontLongitude,
      latitude: 48.858 + Math.sin(timeProgress * Math.PI) * 0.018,
      rain: weather.precipitationProbability,
      weatherCode: weather.weatherCode,
    }] : [];
    const weatherFrontColour = (alpha: number): [number, number, number, number] => {
      if ((weather?.precipitationProbability ?? 0) >= 45 || (weather?.weatherCode ?? 0) >= 51) {
        return [75, 150, 218, alpha];
      }
      if ((weather?.weatherCode ?? 0) >= 3) return [145, 164, 177, alpha];
      return [255, 190, 76, alpha];
    };

    const routeLayer = new PathLayer<{ path: [number, number][] }, MapSlotLayerProps>({
      id: "selected-route",
      slot: "top",
      data: routePath.length > 1 ? [{ path: routePath }] : [],
      getPath: (currentRoute) => currentRoute.path,
      getColor: route ? [47, 104, 153, 240] : [255, 245, 220, 235],
      getWidth: route ? 5 : 4,
      widthUnits: "pixels",
      jointRounded: true,
      capRounded: true,
    });

    if (!enhancedVisuals) return [routeLayer];

    return [
      new ScatterplotLayer<(typeof weatherFront)[number], MapSlotLayerProps>({
        id: "city-weather-front",
        slot: "middle",
        data: weatherFront,
        getPosition: (front) => [front.longitude, front.latitude],
        getRadius: (front) => 1450 + front.rain * 12,
        radiusUnits: "meters",
        getFillColor: weatherFrontColour(22),
        getLineColor: weatherFrontColour(105),
        getLineWidth: 2,
        lineWidthUnits: "pixels",
        stroked: true,
        pickable: false,
        transitions: {
          getPosition: 520,
          getRadius: 520,
          getFillColor: 320,
          getLineColor: 320,
        },
      }),
      routeLayer,
    ];
  }, [enhancedVisuals, result, route, selected, selectedEvent, timelineHour]);

  useEffect(() => {
    if (!mapLoaded) return;
    const revealEnhancedVisuals = () => setEnhancedVisuals(true);

    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(revealEnhancedVisuals, { timeout: 900 });
      return () => window.cancelIdleCallback(idleId);
    }

    const timeoutId = window.setTimeout(revealEnhancedVisuals, 450);
    return () => window.clearTimeout(timeoutId);
  }, [mapLoaded]);

  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;
    map.setConfigProperty("basemap", "lightPreset", MAP_LIGHT_PRESET);
    const showEnhanced3d = enhancedVisuals;
    map.setConfigProperty("basemap", "show3dObjects", showEnhanced3d);
    map.setConfigProperty("basemap", "show3dBuildings", showEnhanced3d);
    map.setConfigProperty("basemap", "show3dLandmarks", showEnhanced3d);
  }, [enhancedVisuals]);

  useEffect(() => {
    if (!selectedEvent || !mapRef.current || !enhancedVisuals) return;
    const compact = window.matchMedia("(max-width: 640px)").matches;
    mapRef.current.flyTo({
      center: [selectedEvent.longitude, selectedEvent.latitude],
      zoom: 15.6,
      pitch: 67,
      bearing: -24,
      duration: 1800,
      essential: true,
      padding: compact
        ? { top: 210, right: 24, bottom: 180, left: 24 }
        : { top: 70, right: 80, bottom: 120, left: 410 },
    });
  }, [enhancedVisuals, selectedEvent]);

  if (!token) {
    return (
      <div className="map-token-state" role="status">
        <div className="token-orbit" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <strong>Mapbox is ready for a token</strong>
        <p>Add <code>NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN</code> to <code>.env.local</code>.</p>
      </div>
    );
  }

  return (
    <Map
      ref={mapRef}
      mapboxAccessToken={token}
      initialViewState={{
        longitude: 2.351,
        latitude: 48.864,
        zoom: 12.15,
        pitch: 58,
        bearing: -8,
      }}
      antialias
      config={STANDARD_3D_CONFIG}
      minZoom={10}
      maxZoom={18}
      maxPitch={75}
      mapStyle="mapbox://styles/mapbox/standard"
      onLoad={() => {
        const map = mapRef.current?.getMap();
        if (!map) return;
        setMapLoaded(true);
        Object.entries(PARIS_MAP_PALETTE).forEach(([property, value]) => {
          map.setConfigProperty("basemap", property, value);
        });
        map.setConfigProperty("basemap", "lightPreset", MAP_LIGHT_PRESET);
        map.setConfigProperty("basemap", "show3dObjects", false);
        map.setConfigProperty("basemap", "show3dBuildings", false);
        map.setConfigProperty("basemap", "show3dLandmarks", false);
      }}
    >
      <DeckOverlay interleaved layers={layers} />
      {eventPlaces.map((place) => {
        const event = selectedEvent && place.eventIds.includes(selectedEvent.id)
          ? selectedEvent
          : place.events[0];
        const isSelected = event.id === selectedEvent?.id;
        return (
          <Marker key={place.id} longitude={place.longitude} latitude={place.latitude} anchor="bottom">
            <div className={`event-map-marker ${isSelected ? "is-selected" : ""}`}>
              {isSelected && (
                <article className={`event-map-card ${event.imageUrl ? "" : "is-no-image"}`}>
                  {event.imageUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={event.imageUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  )}
                  <div>
                    <span>{event.category} · {eventMapTime(event.startsAt)}</span>
                    <strong>{event.title}</strong>
                    {event.venue && <small>{event.venue}</small>}
                  </div>
                </article>
              )}
              <button
                type="button"
                className="event-map-marker-button"
                aria-label={`Show ${event.title}`}
                onClick={() => onEventSelect(event)}
              >
                <span className="event-map-marker-dot" />
                {place.eventCount > 1 && <span className="event-map-marker-count">{place.eventCount}</span>}
              </button>
            </div>
          </Marker>
        );
      })}
      <NavigationControl position="bottom-right" showCompass visualizePitch />
      <Marker
        longitude={userLocation?.longitude ?? USER_ORIGIN.longitude}
        latitude={userLocation?.latitude ?? USER_ORIGIN.latitude}
        anchor="center"
      >
        <span className="origin-marker" aria-label="Your approximate starting point" />
      </Marker>
    </Map>
  );
}

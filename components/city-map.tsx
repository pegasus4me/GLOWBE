"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Building2 } from "lucide-react";
import Map, {
  Marker,
  NavigationControl,
  useControl,
  type MapRef,
} from "react-map-gl/mapbox";
import { MapboxOverlay, type MapboxOverlayProps } from "@deck.gl/mapbox";
import { H3HexagonLayer } from "@deck.gl/geo-layers";
import { ArcLayer, ColumnLayer, PathLayer, ScatterplotLayer } from "@deck.gl/layers";
import type { PickingInfo } from "@deck.gl/core";
import {
  PARIS_BBOX,
  type CityEvent,
  type MoodCell,
  type MoodRecommendation,
  type MoodResponse,
} from "@/lib/city-mood/types";

const USER_ORIGIN = { latitude: 48.8572, longitude: 2.3524 };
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

function moodColour(score: number, peaceful: number): [number, number, number, number] {
  const t = Math.max(0, Math.min(1, score));
  const calm = Math.max(0, Math.min(1, peaceful));
  return [
    Math.round(255 - 118 * t),
    Math.round(104 + 104 * calm),
    Math.round(87 + 96 * (1 - t) + 40 * calm),
    205,
  ];
}

function eventTooltip(object: unknown) {
  const beacon = object as Partial<EventPlaceBeacon> | null;
  if (beacon?.eventCount && beacon.events?.length) {
    const firstEvent = beacon.events[0];
    const startsAt = new Date(firstEvent.startsAt).toLocaleString("fr-FR", {
      timeZone: "Europe/Paris",
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
    const eventLabel = beacon.eventCount === 1 ? "événement" : "événements";
    return {
      text: `${firstEvent.venue ?? firstEvent.title}\n${beacon.eventCount} ${eventLabel} ici\n${firstEvent.title} · ${startsAt}`,
    };
  }

  const event = object as Partial<CityEvent> | null;
  if (!event?.title || !event.startsAt) return null;
  const startsAt = new Date(event.startsAt).toLocaleString("fr-FR", {
    timeZone: "Europe/Paris",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  return {
    text: `${event.title}\n${event.category ?? "Sortie"} · ${startsAt}${event.venue ? `\n${event.venue}` : ""}`,
  };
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

function beaconSizeBucket(eventCount: number) {
  return Math.min(3, Math.floor(Math.log2(Math.max(1, eventCount))));
}

export function CityMap({
  token,
  result,
  selected,
  selectedEvent,
  displayMode,
  timelineHour,
  onSelect,
  onEventSelect,
}: {
  token: string;
  result: MoodResponse | null;
  selected: MoodCell | null;
  selectedEvent: CityEvent | null;
  displayMode: "mood" | "3d" | "flow";
  timelineHour: number;
  onSelect: (cell: MoodCell) => void;
  onEventSelect: (event: CityEvent) => void;
}) {
  const mapRef = useRef<MapRef | null>(null);
  const [buildings3d, setBuildings3d] = useState(true);

  const eventMarkers = useMemo(() => {
    const events = result?.events ?? [];
    const candidates = selectedEvent ? [selectedEvent, ...events] : events;
    const seen = new Set<string>();
    return candidates.filter((event) => {
      const coordinateKey = `${event.latitude.toFixed(4)}:${event.longitude.toFixed(4)}`;
      if (seen.has(coordinateKey)) return false;
      seen.add(coordinateKey);
      return true;
    }).slice(0, 18);
  }, [result, selectedEvent]);

  const layers = useMemo(() => {
    const cells = result?.cells ?? [];
    const events = result?.events ?? [];
    const weather = result?.weather;
    const eventPlaces = groupEventPlaces(events);
    const beaconBuckets = Array.from({ length: 4 }, (_, bucket) =>
      eventPlaces.filter((beacon) => beaconSizeBucket(beacon.eventCount) === bucket),
    );
    const recommendations = result?.recommendations ?? [];
    const selectedTarget = selectedEvent ?? selected ?? recommendations[0];
    const isSelectedBeacon = (beacon: EventPlaceBeacon) =>
      selectedEvent ? beacon.eventIds.includes(selectedEvent.id) : false;
    const selectBeacon = (beacon: EventPlaceBeacon) => {
      const selectedInPlace = selectedEvent
        ? beacon.events.find((event) => event.id === selectedEvent.id)
        : undefined;
      onEventSelect(selectedInPlace ?? beacon.events[0]);
    };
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

    const beaconLayers = beaconBuckets.flatMap((bucketEvents, bucket) => {
      if (!bucketEvents.length) return [];
      const glowRadius = 14 + bucket * 3;
      const coreRadius = 5 + bucket;

      return [
        new ColumnLayer<EventPlaceBeacon, MapSlotLayerProps>({
          id: `city-event-light-glow-${bucket}`,
          slot: "top",
          data: bucketEvents,
          diskResolution: 32,
          radius: glowRadius,
          radiusUnits: "meters",
          extruded: true,
          filled: true,
          stroked: false,
          getPosition: (beacon) => [beacon.longitude, beacon.latitude],
          getElevation: (beacon) => {
            const countLift = Math.min(3, Math.log2(Math.max(1, beacon.eventCount))) * 24;
            return 155 + countLift + (isSelectedBeacon(beacon) ? 115 : 0);
          },
          getFillColor: (beacon) =>
            isSelectedBeacon(beacon) ? [255, 205, 89, 150] : [255, 224, 141, 72],
          material: {
            ambient: 1,
            diffuse: 0.15,
            shininess: 96,
            specularColor: [255, 255, 255],
          },
          opacity: 0.48,
          pickable: true,
          transitions: {
            getElevation: { duration: 700, enter: () => [0] },
            getFillColor: 320,
          },
          onClick: ({ object }: PickingInfo<EventPlaceBeacon>) => object && selectBeacon(object),
        }),
        new ColumnLayer<EventPlaceBeacon, MapSlotLayerProps>({
          id: `city-event-light-columns-${bucket}`,
          slot: "top",
          data: bucketEvents,
          diskResolution: 20,
          radius: coreRadius,
          radiusUnits: "meters",
          extruded: true,
          filled: true,
          stroked: true,
          lineWidthUnits: "pixels",
          lineWidthMinPixels: 1,
          getPosition: (beacon) => [beacon.longitude, beacon.latitude],
          getElevation: (beacon) => {
            const countLift = Math.min(3, Math.log2(Math.max(1, beacon.eventCount))) * 25;
            return 175 + countLift + (isSelectedBeacon(beacon) ? 130 : 0);
          },
          getFillColor: (beacon) =>
            isSelectedBeacon(beacon) ? [255, 248, 219, 255] : [255, 202, 91, 245],
          getLineColor: (beacon) =>
            isSelectedBeacon(beacon) ? [255, 255, 255, 255] : [255, 239, 190, 230],
          material: {
            ambient: 1,
            diffuse: 0.18,
            shininess: 120,
            specularColor: [255, 255, 255],
          },
          opacity: 0.94,
          pickable: true,
          transitions: {
            getElevation: { duration: 760, enter: () => [0] },
            getFillColor: 320,
            getLineColor: 320,
          },
          onClick: ({ object }: PickingInfo<EventPlaceBeacon>) => object && selectBeacon(object),
        }),
      ];
    });

    return [
      new ScatterplotLayer<(typeof weatherFront)[number], MapSlotLayerProps>({
        id: "city-weather-front-glow",
        slot: "middle",
        data: weatherFront,
        getPosition: (front) => [front.longitude, front.latitude],
        getRadius: (front) => 2100 + front.rain * 17,
        radiusUnits: "meters",
        getFillColor: weatherFrontColour(30),
        stroked: false,
        pickable: false,
        transitions: {
          getPosition: 720,
          getRadius: 720,
          getFillColor: 420,
        },
      }),
      new ScatterplotLayer<(typeof weatherFront)[number], MapSlotLayerProps>({
        id: "city-weather-front-edge",
        slot: "middle",
        data: weatherFront,
        getPosition: (front) => [front.longitude, front.latitude],
        getRadius: (front) => 1250 + front.rain * 10,
        radiusUnits: "meters",
        getFillColor: weatherFrontColour(18),
        getLineColor: weatherFrontColour(120),
        getLineWidth: 3,
        lineWidthUnits: "pixels",
        stroked: true,
        pickable: false,
        transitions: {
          getPosition: 720,
          getRadius: 720,
          getFillColor: 420,
          getLineColor: 420,
        },
      }),
      new H3HexagonLayer<MoodCell, MapSlotLayerProps>({
        id: "city-mood-cells",
        slot: "bottom",
        data: cells,
        getHexagon: (cell) => cell.h3,
        getFillColor: (cell) => moodColour(cell.moodScore, cell.peacefulScore),
        getElevation: (cell) => 45 + cell.aliveScore * 280,
        elevationScale: displayMode === "3d" ? 1 : 0,
        extruded: displayMode === "3d",
        coverage: 0.9,
        opacity: 0.82,
        pickable: true,
        stroked: true,
        getLineColor: (cell) =>
          cell.h3 === selected?.h3 ? [255, 255, 255, 245] : [255, 255, 255, 45],
        getLineWidth: (cell) => (cell.h3 === selected?.h3 ? 4 : 1),
        lineWidthMinPixels: 1,
        transitions: {
          getElevation: 700,
          getFillColor: 620,
        },
        onClick: ({ object }: PickingInfo<MoodCell>) => object && onSelect(object),
      }),
      ...beaconLayers,
      new ScatterplotLayer<CityEvent, MapSlotLayerProps>({
        id: "city-event-halos",
        slot: "top",
        data: events,
        getPosition: (event) => [event.longitude, event.latitude],
        getRadius: (event) => event.id === selectedEvent?.id ? 17 : 12,
        radiusUnits: "pixels",
        getFillColor: (event) =>
          event.id === selectedEvent?.id ? [255, 205, 89, 105] : [255, 236, 190, 55],
        pickable: false,
      }),
      new ScatterplotLayer<CityEvent, MapSlotLayerProps>({
        id: "city-events",
        slot: "top",
        data: events,
        getPosition: (event) => [event.longitude, event.latitude],
        getRadius: (event) => event.id === selectedEvent?.id ? 9 : 6,
        radiusUnits: "pixels",
        getFillColor: (event) =>
          event.id === selectedEvent?.id ? [255, 190, 62, 255] : [255, 239, 188, 245],
        getLineColor: [71, 37, 28, 220],
        getLineWidth: (event) => event.id === selectedEvent?.id ? 3 : 1,
        lineWidthMinPixels: 1.5,
        stroked: true,
        pickable: true,
        onClick: ({ object }: PickingInfo<CityEvent>) => object && onEventSelect(object),
      }),
      new PathLayer<{ path: [number, number][] }, MapSlotLayerProps>({
        id: "selected-route",
        slot: "top",
        data: selectedTarget
          ? [{
              path: [
                [USER_ORIGIN.longitude, USER_ORIGIN.latitude],
                [
                  (USER_ORIGIN.longitude + selectedTarget.longitude) / 2 + 0.003,
                  (USER_ORIGIN.latitude + selectedTarget.latitude) / 2,
                ],
                [selectedTarget.longitude, selectedTarget.latitude],
              ],
            }]
          : [],
        getPath: (route) => route.path,
        getColor: [255, 245, 220, 235],
        getWidth: 4,
        widthUnits: "pixels",
        jointRounded: true,
        capRounded: true,
      }),
      new ArcLayer<MoodRecommendation, MapSlotLayerProps>({
        id: "recommendation-flow",
        slot: "top",
        data: displayMode === "flow" ? recommendations : [],
        getSourcePosition: () => [USER_ORIGIN.longitude, USER_ORIGIN.latitude],
        getTargetPosition: (item) => [item.longitude, item.latitude],
        getSourceColor: [255, 236, 190, 190],
        getTargetColor: (item) => moodColour(item.moodScore, item.peacefulScore),
        getWidth: (item) => 2 + (4 - item.rank),
        widthMinPixels: 1,
        pickable: true,
      }),
    ];
  }, [displayMode, onEventSelect, onSelect, result, selected, selectedEvent, timelineHour]);

  useEffect(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;
    map.setConfigProperty("basemap", "lightPreset", MAP_LIGHT_PRESET);
  }, []);

  useEffect(() => {
    if (!selectedEvent || !mapRef.current || !buildings3d) return;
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
  }, [buildings3d, selectedEvent]);

  const toggleBuildings = () => {
    const next = !buildings3d;
    setBuildings3d(next);
    const map = mapRef.current?.getMap();
    if (!map) return;
    map.setConfigProperty("basemap", "show3dObjects", next);
    map.setConfigProperty("basemap", "show3dBuildings", next);
    map.setConfigProperty("basemap", "show3dLandmarks", next);
    map.easeTo({
      pitch: next ? 67 : 0,
      bearing: next ? -24 : 0,
      zoom: next ? Math.max(map.getZoom(), 15.2) : Math.min(map.getZoom(), 14.2),
      duration: 900,
      essential: true,
    });
  };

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
        Object.entries(PARIS_MAP_PALETTE).forEach(([property, value]) => {
          map.setConfigProperty("basemap", property, value);
        });
        map.setConfigProperty("basemap", "lightPreset", MAP_LIGHT_PRESET);
        map.setConfigProperty("basemap", "show3dObjects", buildings3d);
        map.setConfigProperty("basemap", "show3dBuildings", buildings3d);
        map.setConfigProperty("basemap", "show3dLandmarks", buildings3d);
      }}
    >
      <DeckOverlay interleaved layers={layers} getTooltip={({ object }) => eventTooltip(object)} />
      {eventMarkers.map((event) => (
        <Marker
          key={`marker-${event.id}`}
          longitude={event.longitude}
          latitude={event.latitude}
          anchor="bottom"
        >
          <button
            type="button"
            className={`event-map-marker ${event.id === selectedEvent?.id ? "is-selected" : ""}`}
            aria-label={`Select ${event.title}`}
            aria-pressed={event.id === selectedEvent?.id}
            onClick={(clickEvent) => {
              clickEvent.stopPropagation();
              onEventSelect(event);
            }}
          >
            <span className="event-map-marker-dot" aria-hidden="true" />
            <span className="event-map-marker-label" aria-hidden="true">{event.title}</span>
          </button>
        </Marker>
      ))}
      <button
        type="button"
        className="map-3d-toggle"
        aria-label={buildings3d ? "Hide 3D buildings" : "Show 3D buildings"}
        aria-pressed={buildings3d}
        onClick={toggleBuildings}
      >
        <Building2 size={15} aria-hidden="true" />
        <span>3D</span>
      </button>
      <NavigationControl position="bottom-right" showCompass visualizePitch />
      <Marker longitude={USER_ORIGIN.longitude} latitude={USER_ORIGIN.latitude} anchor="center">
        <span className="origin-marker" aria-label="Your approximate starting point" />
      </Marker>
    </Map>
  );
}

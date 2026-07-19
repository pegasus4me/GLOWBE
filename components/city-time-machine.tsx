"use client";

import type { CSSProperties } from "react";
import type { CityWeather } from "@/lib/city-mood/types";
import {
  TIME_MACHINE_MAX_HOUR,
  TIME_MACHINE_MIN_HOUR,
} from "@/lib/city-mood/time-machine";

export function CityTimeMachine({
  hour,
  eventCount,
  weather,
  onChange,
}: {
  hour: number;
  eventCount: number;
  weather?: CityWeather;
  onChange: (hour: number) => void;
}) {
  const progress = (
    (hour - TIME_MACHINE_MIN_HOUR)
    / (TIME_MACHINE_MAX_HOUR - TIME_MACHINE_MIN_HOUR)
  ) * 100;
  const rangeStyle = { "--time-progress": `${progress}%` } as CSSProperties;

  return (
    <section className="city-time-machine" aria-label="City Time Machine">
      <header className="time-machine-heading">
        <span>City Time Machine</span>
        <output htmlFor="city-time-range">{String(hour).padStart(2, "0")}:00</output>
        <span className="time-machine-signal">
          {eventCount} live event{eventCount === 1 ? "" : "s"}
          {weather ? ` · ${Math.round(weather.temperatureC)}°` : ""}
        </span>
      </header>
      <div className="time-machine-control">
        <span>18:00</span>
        <input
          id="city-time-range"
          type="range"
          min={TIME_MACHINE_MIN_HOUR}
          max={TIME_MACHINE_MAX_HOUR}
          step={1}
          value={hour}
          style={rangeStyle}
          aria-label="Explore Paris by hour"
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <span>23:00</span>
      </div>
    </section>
  );
}

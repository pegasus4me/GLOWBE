"use client";

import { Bus, ChevronUp, Footprints, LoaderCircle, TrainFront } from "lucide-react";
import { useState } from "react";

export type TransitLeg = {
  mode: "walking" | "metro" | "rer" | "bus" | "tram" | "train";
  durationSeconds: number;
  from: string;
  to: string;
  line: string | null;
  direction: string | null;
  color: string | null;
  stopCount: number | null;
};

export type TransitJourney = {
  durationSeconds: number;
  departureAt: string;
  arrivalAt: string;
  transfers: number;
  legs: TransitLeg[];
};

function minutes(seconds: number) {
  return `${Math.max(1, Math.round(seconds / 60))} min`;
}

function journeyTime(value: string) {
  const match = value.match(/T(\d{2})(\d{2})/);
  return match ? `${match[1]}:${match[2]}` : "—";
}

function LegIcon({ mode }: { mode: TransitLeg["mode"] }) {
  if (mode === "walking") return <Footprints size={15} aria-hidden="true" />;
  if (mode === "bus") return <Bus size={16} aria-hidden="true" />;
  return <TrainFront size={16} aria-hidden="true" />;
}

export function TransitPanel({
  journey,
  loading,
  error,
}: {
  journey: TransitJourney | null;
  loading: boolean;
  error: string | null;
}) {
  const [collapsed, setCollapsed] = useState(false);
  if (!journey && !loading && !error) return null;

  return (
    <aside className={`transit-panel ${collapsed ? "is-collapsed" : ""}`} aria-live="polite" aria-label="Public transport route">
      <header className="transit-panel-heading">
        <span>PUBLIC TRANSPORT</span>
        <span className="transit-panel-actions">
          {loading && <LoaderCircle className="spin" size={15} aria-label="Finding transit" />}
          <button
            type="button"
            className="transit-panel-collapse"
            aria-label={collapsed ? "Show public transport route" : "Hide public transport route"}
            aria-expanded={!collapsed}
            aria-controls="transit-route-details"
            onClick={() => setCollapsed((value) => !value)}
          >
            <ChevronUp className={collapsed ? "is-collapsed" : undefined} size={15} aria-hidden="true" />
          </button>
        </span>
      </header>

      <div id="transit-route-details" hidden={collapsed}>
        {error && <p className="transit-panel-error">{error}</p>}

        {journey && (
          <>
          <div className="transit-hero">
            <strong>{minutes(journey.durationSeconds)}</strong>
            <span>{journey.transfers === 0 ? "direct" : `${journey.transfers} transfer${journey.transfers === 1 ? "" : "s"}`} · arrive {journeyTime(journey.arrivalAt)}</span>
          </div>
          <ol className="transit-legs">
            {journey.legs.map((leg, index) => (
              <li key={`${leg.mode}-${leg.line ?? "walk"}-${index}`} className={`transit-leg is-${leg.mode}`}>
                <span className="transit-leg-icon"><LegIcon mode={leg.mode} /></span>
                <div>
                  <div className="transit-leg-main">
                    {leg.line && (
                      <span
                        className="transit-line-badge"
                        style={leg.color ? { backgroundColor: `#${leg.color.replace("#", "")}` } : undefined}
                      >
                        {leg.mode === "metro" ? "M" : leg.mode === "rer" ? "RER" : leg.mode === "bus" ? "BUS" : leg.mode.toUpperCase()} {leg.line}
                      </span>
                    )}
                    <strong>{leg.mode === "walking" ? `Walk · ${minutes(leg.durationSeconds)}` : leg.direction || leg.to}</strong>
                  </div>
                  <span>{leg.mode === "walking" ? `to ${leg.to}` : `${leg.from} → ${leg.to}${leg.stopCount ? ` · ${leg.stopCount} stops` : ""}`}</span>
                </div>
              </li>
            ))}
          </ol>
          <p className="transit-panel-source">Live routing · Île-de-France Mobilités</p>
          </>
        )}
      </div>
    </aside>
  );
}

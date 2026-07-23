<p align="center">
  <img src="./public/images/paris-pixel-art.png" alt="Pixel-art view of Paris used by Glowbe" width="100%" />
</p>

# Glowbe

> One prompt turns Paris into an explorable decision surface for events, weather, and the route there.

Glowbe is a map-first chat agent built for the **ClickHouse × Trigger.dev “Beyond the Wall of Text” hackathon**. Ask for a plan in natural language—such as a music event in Paris around 3 PM—and Glowbe answers with an interactive 3D map, matching events, a weather-aware recommendation, and a public-transport journey.

The map is the answer. Text is kept to short labels and verdicts.

## Demo flow

1. Describe the event, date, time, and atmosphere you want.
2. Glowbe turns the request into structured filters and opens Paris with a folded-map cinematic.
3. Matching events appear as interactive light beacons on a Mapbox 3D map.
4. Selecting an event reveals its image, venue, and the selected day’s hourly weather evolution.
5. The AI combines event and forecast facts into a compact “go / caution / skip” decision.
6. Slide **Go** to calculate the route and reveal a live metro, RER, tram, bus, or walking journey.

For judges testing outside France, **Put me in Paris** starts the journey from Pigalle without falsifying the browser’s real location.

## Why ClickHouse and Trigger.dev are essential

### Trigger.dev — orchestration and durable agent execution

- `city-mood-agent` runs as a durable Trigger.dev `chat.agent()` session.
- Its typed `findMoodZones` tool converts the conversation into a ClickHouse-backed map query.
- `refresh-city-signals` runs every 15 minutes in staging and production.
- The refresh task fans out `ingest-events`, `ingest-weather`, and `ingest-neighbourhood`, waits for them, then runs `rebuild-mood-cells`.
- Queues, retries, run traces, schedules, and structured logs make the complete pipeline observable in the Trigger.dev dashboard.

### ClickHouse — the analytical city layer

- `raw_source_snapshots` preserves versioned API payloads for replay and inspection.
- `ingest_runs` records source status, counts, and timing for every refresh.
- `mood_cells_15m` stores map-ready H3/time-bucket scores for activity, peacefulness, weather suitability, and confidence.
- The query layer filters by time and viewport, then ranks cells with a weighted harmonic score so a loud hotspot cannot win simply by overpowering a poor calm score.
- Live weather suitability is applied to the ClickHouse ranking before the result reaches the map.

H3 remains part of the analytical model, but Glowbe deliberately does not draw heavy hexagons over Paris. The visible response focuses on events, weather, buildings, and routes.

> **Trigger.dev keeps the city intelligence fresh. ClickHouse makes it explorable.**

## Production pipeline

The production workflow is deployed and the declarative schedule is active:

```text
*/15 * * * * · Europe/Paris
```

The validated pipeline:

```text
refresh-city-signals
├── ingest-events ──────────┐
├── ingest-weather ─────────┼──> rebuild-mood-cells ──> ClickHouse
└── ingest-neighbourhood ───┘
```

Paris events and Open-Meteo snapshots are currently ingested into ClickHouse. The neighbourhood task is intentionally non-blocking until a dedicated external neighbourhood provider is connected.

## Data and services

| Capability | Service |
|---|---|
| Paris events and event images | Ville de Paris Open Data — “Que Faire à Paris ?” |
| Hourly forecast | Open-Meteo |
| Natural-language interpretation and event decision | OpenAI |
| Durable chat and background workflow | Trigger.dev |
| Real-time analytical layer | ClickHouse Cloud |
| 3D city and walking/cycling/driving routes | Mapbox |
| Metro, RER, tram and bus journeys | Île-de-France Mobilités PRIM/Navitia |
| Optional live explorer presence | Supabase Realtime |

## Architecture

```mermaid
flowchart LR
    User["Natural-language request"] --> Agent["Trigger.dev chat.agent()"]
    Agent --> Tool["findMoodZones"]
    Tool --> Query["Glowbe query layer"]
    Query --> CH["ClickHouse"]
    Paris["Paris Open Data"] --> Query
    Weather["Open-Meteo"] --> Query
    Query --> UI["Mapbox + deck.gl response"]
    UI --> Decision["Weather-aware event decision"]
    UI --> Transit["Mapbox + IDFM routing"]

    Schedule["Trigger.dev · every 15 min"] --> EventsJob["ingest-events"]
    Schedule --> WeatherJob["ingest-weather"]
    Schedule --> NeighbourhoodJob["ingest-neighbourhood"]
    EventsJob --> CH
    WeatherJob --> CH
    NeighbourhoodJob --> CH
    EventsJob --> Rebuild["rebuild-mood-cells"]
    WeatherJob --> Rebuild
    NeighbourhoodJob --> Rebuild
    Rebuild --> CH
```

## Local setup

Requirements: Node.js 20+, a Mapbox public token, ClickHouse Cloud credentials, a Trigger.dev project, and an OpenAI API key. An Île-de-France Mobilités key is required for public-transport journeys.

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Environment variables

```bash
# Browser-safe
NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN=

# Trigger.dev + AI
TRIGGER_PROJECT_REF=
TRIGGER_SECRET_KEY=
OPENAI_API_KEY=
OPENAI_MODEL=gpt-5.4-mini

# ClickHouse
CLICKHOUSE_HOST=
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=
CLICKHOUSE_DATABASE=city_mood
CITY_MOOD_USE_CLICKHOUSE=1

# Public transport
IDFM_API_KEY=

# Optional presence indicator
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
```

Never commit `.env.local` or expose server-side credentials in screenshots.

### ClickHouse schema

Apply [`db/migrations/001_initial.sql`](./db/migrations/001_initial.sql) to create the `city_mood` database and its tables.

### Trigger.dev

```bash
npm run trigger:dev
npm run trigger:deploy
```

The production schedule is declared in [`trigger/tasks/refresh-city-signals.ts`](./trigger/tasks/refresh-city-signals.ts).

## Commands

```bash
npm run dev
npm run typecheck
npm run lint
npm run build
npm run trigger:dev
npm run trigger:deploy
```

## Current boundaries

- Paris is the first supported city.
- Event and weather data are live public sources; Glowbe never claims exact live crowd counts.
- The current neighbourhood scores use transparent, hand-tuned Paris priors while the external neighbourhood adapter remains unconfigured.
- Public-transport results depend on Île-de-France Mobilités availability and coverage.
- When ClickHouse is unavailable locally, the application exposes an Open Data fallback so the interface remains testable; production runs with ClickHouse enabled.

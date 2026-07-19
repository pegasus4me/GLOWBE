# City Mood

> Ask “Where in Paris feels alive but peaceful tonight?” and receive a living, explorable map—not a wall of text.

City Mood is a map-first chat agent for choosing where to go in Paris. It combines events from Luma, weather, and neighbourhood context into a time-aware mood surface. The user can move through the evening, rebalance *alive* versus *peaceful*, inspect the evidence behind each recommendation, and refine the answer conversationally.

The response itself is the product: a Waze-like map with coloured cells, event markers, ranked pins, and a very small amount of explanatory text.

## Product promise

Example conversation:

1. User: **“Where in Paris feels alive but peaceful tonight?”**
2. The map animates from “now” to the requested time and highlights the best zones.
3. Three ranked pins appear with evidence such as “2 events nearby · light rain after 22:00 · calmer neighbourhood profile.”
4. User: **“Quieter, after 9 pm, and near me.”**
5. The same map morphs immediately: the weights, cells, and recommendations change instead of producing another paragraph.

The application must call the result **estimated neighbourhood activity**, not “live crowds,” unless a future source provides credible live pedestrian counts.

## MVP scope

Build only what makes the four-minute demo memorable:

- Paris only.
- Tonight and tomorrow evening only.
- One full-screen Mapbox GL JS map with interleaved deck.gl layers.
- Luma events, weather, and one neighbourhood data API.
- H3 cells at approximately neighbourhood-block scale; start with resolution 9 and tune visually.
- Three ranked recommendation pins.
- Time, *alive*, and *peaceful* controls.
- A compact evidence drawer for a selected cell or pin.
- Multi-turn refinements through a durable Trigger.dev chat agent.
- All normalized data, scores, and recommendation history stored in ClickHouse.

Not in the MVP: turn-by-turn navigation, reservations, user accounts, multiple cities, a social feed, or a claim of exact crowd density.

## Where ClickHouse and Trigger.dev are used

This boundary is deliberate and should be visible in both the code and the demo.

| Platform | Owns | Concrete use in City Mood |
|---|---|---|
| **Trigger.dev** | Work and orchestration | Runs the durable `chat.agent()` conversation; schedules ingestion; fans out Luma, weather, and neighbourhood fetches; applies retries, rate limits, idempotency, and freshness checks; rebuilds affected score windows; streams progress and the visual response descriptor to the browser. |
| **ClickHouse** | State and real-time analytics | Is the primary database for raw API snapshots, normalized signals, H3/time-bucket features, calculated mood cells, recommendation runs, and UI interactions; performs spatial/time filtering and ranking for every map state. |

The rule is:

> Trigger.dev decides **when and in what order work happens**. ClickHouse stores and calculates **what the city looks like right now**.

Map interactions must not invoke the LLM every time. A slider move, time scrub, or map pan calls the application backend, which runs a parameterized ClickHouse query and returns new cells. A conversational change such as “make it quieter” goes through the Trigger.dev agent, which converts language into the same structured query parameters.

This makes both platforms essential rather than decorative:

- If Trigger.dev is removed, there is no durable multi-turn agent or reliable background data pipeline.
- If ClickHouse is removed, there is no unified real-time city layer or fast interactive spatial ranking.

## System architecture

```mermaid
flowchart LR
    U["User"] --> UI["Next.js map + chat UI"]
    UI -->|"natural-language turn"| A["Trigger.dev chat.agent()"]
    A -->|"structured mood intent"| Q["findMoodZones tool"]
    Q --> CH["ClickHouse Cloud"]
    CH -->|"ranked H3 cells + evidence"| Q
    Q -->|"data-city-mood part"| A
    A -->|"durable response stream"| UI

    UI -->|"slider / time / viewport"| API["Next.js mood API"]
    API -->|"parameterized query"| CH
    CH -->|"GeoJSON + top pins"| API
    API --> UI

    L["Luma API"] --> TL["Trigger.dev ingest-luma"]
    W["Weather API"] --> TW["Trigger.dev ingest-weather"]
    N["Neighbourhood API"] --> TN["Trigger.dev ingest-neighbourhoods"]
    TL --> CH
    TW --> CH
    TN --> CH
    TL --> R["Trigger.dev rebuild-cell-scores"]
    TW --> R
    TN --> R
    R --> CH
```

Trigger.dev’s agent API is a good fit because a conversation is one durable task and can stream custom UI data parts to the client. Scheduled tasks, task retries, queues, and streams cover the ingestion and live-progress requirements. ClickHouse supports H3 geographic bucketing and materialized/precomputed views for fast selects.

Relevant official references:

- [Trigger.dev AI agents](https://trigger.dev/docs/ai-chat/overview)
- [Trigger.dev task overview](https://trigger.dev/docs/tasks/overview)
- [Trigger.dev scheduled tasks](https://trigger.dev/docs/tasks/scheduled)
- [Trigger.dev task streams](https://trigger.dev/docs/tasks/streams)
- [ClickHouse H3 functions](https://clickhouse.com/docs/sql-reference/functions/geo/h3)
- [ClickHouse materialized views](https://clickhouse.com/docs/materialized-views)
- [ClickHouse time-series guide](https://clickhouse.com/docs/use-cases/time-series)

## Data-source contracts

The API adapters isolate the rest of the system from provider-specific response shapes. The following fields are provisional until the Luma, weather, and neighbourhood API documentation is added.

### Luma adapter

Required normalized output:

```ts
type NormalizedEvent = {
  source: "luma";
  sourceEventId: string;
  title: string;
  startsAt: string;
  endsAt: string | null;
  status: "scheduled" | "cancelled" | "unknown";
  venueName: string | null;
  latitude: number;
  longitude: number;
  categories: string[];
  capacity: number | null;   // only if documented
  attendeeCount: number | null; // only if documented
  sourceUpdatedAt: string;
  fetchedAt: string;
};
```

Do not infer attendance or capacity from undocumented Luma fields. If counts are unavailable, event count, timing, category, and venue density still create a useful *alive* signal.

### Weather adapter

Required normalized output:

```ts
type NormalizedWeather = {
  source: string;
  validAt: string;
  latitude: number;
  longitude: number;
  temperatureC: number | null;
  feelsLikeC: number | null;
  precipitationProbability: number | null;
  precipitationMm: number | null;
  windKph: number | null;
  conditionCode: string | null;
  sourceUpdatedAt: string;
  fetchedAt: string;
};
```

The MVP can apply a city-wide weather factor if the provider offers only one Paris forecast. If it supplies a grid, assign each forecast point to H3 and use the closest cell.

### Neighbourhood adapter

Required normalized output:

```ts
type NormalizedNeighbourhood = {
  source: string;
  sourceNeighbourhoodId: string;
  name: string;
  centroid: { latitude: number; longitude: number };
  boundaryGeoJson: GeoJSON.Geometry | null;
  categories: string[];
  attributes: Record<string, number | string | boolean | null>;
  sourceUpdatedAt: string | null;
  fetchedAt: string;
};
```

Candidate attributes include nightlife, park access, density, noise or atmosphere, but only fields supported by the final API should be used. Preserve the raw payload in ClickHouse so normalization can be changed without refetching.

### Source freshness policy

Initial schedules, to be adjusted after reading each provider’s limits:

| Source | Tentative refresh | Stale after | Behaviour when stale |
|---|---:|---:|---|
| Luma | Every 10 minutes | 30 minutes | Keep last snapshot, lower confidence, trigger an immediate refresh. |
| Weather | Every 15–30 minutes | 60 minutes | Keep last forecast and show its timestamp. |
| Neighbourhood | Daily | 7 days | Keep last snapshot; static context should not block a result. |

Each response exposes `updatedAt`, source freshness, and a confidence level. One failed provider should reduce confidence, not blank the map.

## ClickHouse design

### Tables

| Table | Engine / ordering direction | Purpose |
|---|---|---|
| `ingest_runs` | `MergeTree`, ordered by `(source, started_at)` | Auditable status, counts, duration, and error for each Trigger.dev ingestion run. |
| `raw_luma_events` | `ReplacingMergeTree(source_updated_at)`, ordered by `source_event_id` | Versioned event snapshots plus raw JSON. |
| `raw_weather_forecasts` | `ReplacingMergeTree(source_updated_at)`, ordered by `(provider, valid_at, latitude, longitude)` | Versioned forecast points plus raw JSON. |
| `raw_neighbourhoods` | `ReplacingMergeTree(source_updated_at)`, ordered by `(provider, source_neighbourhood_id)` | Versioned neighbourhood geometry and attributes. |
| `city_signal_facts` | `MergeTree`, ordered by `(bucket_start, h3, source, source_id)` | Normalized event, weather, and neighbourhood contributions in 15-minute windows. |
| `mood_cells_15m` | `ReplacingMergeTree(calculated_at)`, ordered by `(bucket_start, h3, scoring_version)` | Precomputed map-ready features and scores for each H3 cell. |
| `recommendation_runs` | `MergeTree`, ordered by `(created_at, run_id)` | Prompt intent, scoring version, source freshness, latency, and selected cells. |
| `ui_interactions` | `MergeTree`, ordered by `(occurred_at, session_id)` | Slider changes, pin opens, and map selections for the impact demo. |

Do not overwrite raw observations. Insert new versions and use `argMax(..., source_updated_at)` when deriving the current snapshot. This keeps retries idempotent and makes the result explainable.

### Spatial and temporal model

- Convert every coordinate to `h3 UInt64` with `geoToH3(latitude, longitude, 9)` after confirming the ClickHouse Cloud version and argument order.
- Expand each event into the 15-minute buckets that overlap its start/end window.
- Join neighbourhood attributes to all H3 cells whose centroids fall inside the neighbourhood boundary.
- Join each time bucket to the latest valid weather forecast.
- Recalculate only the affected evening/date partition after a source update.
- Return the H3 index directly to deck.gl's `H3HexagonLayer`; ClickHouse remains the spatial source of truth.

### Why precompute cells

The map may request hundreds of cells whenever the viewport or sliders change. `mood_cells_15m` moves normalization and feature computation out of the interaction path. ClickHouse then only filters the viewport/time and calculates the final user-weighted score, keeping interactions fast.

Target performance:

- Cached viewport update: under 300 ms server time.
- Uncached ClickHouse map query: under 750 ms server time.
- Chat turn to first progress event: under 1 second.
- Full ranked visual answer: under 5 seconds when data is fresh.

### Map query shape

The backend accepts structured parameters, never raw SQL:

```ts
type MoodQuery = {
  at: string;
  bbox: [west: number, south: number, east: number, north: number];
  aliveWeight: number;
  peacefulWeight: number;
  origin?: { latitude: number; longitude: number };
  maxDistanceKm?: number;
  limit?: number;
};
```

The ClickHouse query returns a compact response:

```ts
type MoodMapResult = {
  generatedAt: string;
  scoringVersion: string;
  confidence: "high" | "medium" | "low";
  freshness: Record<string, string>;
  cells: Array<{
    h3: string;
    boundary: [number, number][];
    moodScore: number;
    aliveScore: number;
    peacefulScore: number;
    weatherScore: number;
  }>;
  recommendations: Array<{
    h3: string;
    rank: number;
    label: string;
    latitude: number;
    longitude: number;
    moodScore: number;
    evidence: string[];
  }>;
};
```

## Mood scoring

Every component is normalized to `0..1` and visible in the evidence drawer.

### Feature groups

- `alive`: active event density, event diversity, event intensity if Luma documents a valid attendance signal, and neighbourhood activity attributes.
- `peaceful`: calm neighbourhood attributes, lower event overload, suitable venue categories, and any documented quiet/green-space attributes.
- `weather`: rain, wind, temperature comfort, and whether the recommendation is likely to be outdoors.
- `travel`: distance from the user and, later, transit accessibility.
- `confidence`: source completeness and freshness.

For “alive but peaceful,” avoid a simple arithmetic average: a very loud hotspot could otherwise win by overpowering a bad peaceful score. Use a weighted harmonic mean so both qualities must be present.

```ts
const core =
  (aliveWeight + peacefulWeight) /
  (aliveWeight / Math.max(alive, 0.05) +
    peacefulWeight / Math.max(peaceful, 0.05));

const moodScore =
  core * weatherFactor * travelFactor * confidenceFactor;
```

Store `scoring_version` and the component scores with every recommendation. Start with transparent hand-tuned weights; do not spend the hackathon training a model.

## Trigger.dev design

### 1. Durable chat agent

`city-mood-agent` is implemented with `chat.agent()` and owns the conversation. Its job is narrow:

1. Convert the user’s language into a validated `MoodIntent`.
2. Preserve prior preferences across refinements.
3. Call `findMoodZones` with structured arguments.
4. Stream a short status followed by a custom `data-city-mood` UI part.
5. Keep prose to a one-line verdict and two or three evidence labels.

```ts
type MoodIntent = {
  city: "Paris";
  at: string;
  aliveWeight: number;
  peacefulWeight: number;
  origin?: { latitude: number; longitude: number };
  maxDistanceKm?: number;
  constraints: string[];
};
```

The model does not invent places or scores. Its tool output comes from ClickHouse, and the UI renders that typed object as a map state.

### 2. Scheduled ingestion tasks

- `ingest-luma`: paginate events, validate coordinates/timestamps, store raw versions, and create event signal facts.
- `ingest-weather`: fetch forecast windows, store raw points, and create weather signal facts.
- `ingest-neighbourhoods`: fetch geometry/attributes, store raw versions, and assign neighbourhood priors to H3 cells.
- `refresh-all-sources`: batch-trigger the three source tasks and collect partial successes.
- `rebuild-cell-scores`: rebuild only affected time windows in `mood_cells_15m`.

Each task uses:

- a provider-specific queue and concurrency limit;
- retries with exponential backoff for `429` and `5xx` responses;
- an idempotency key such as `source + requested_window + provider_version`;
- structured logs with fetched, accepted, rejected, and inserted counts;
- a maximum duration and explicit partial-failure result.

### 3. On-demand freshness path

When a chat turn arrives:

1. Query ClickHouse for the most recent successful ingest timestamp per source.
2. If all sources are fresh, query the mood cells immediately.
3. If one is stale, trigger that provider refresh and stream “Refreshing tonight’s events…” to the UI.
4. Do not wait indefinitely: use the last good snapshot after a short deadline and reduce confidence.
5. Write the final intent, source timestamps, selected H3 cells, and latency to `recommendation_runs`.

### 4. Visual response contract

The agent returns a small custom UI message part rather than streaming every polygon through the model:

```ts
type CityMoodPart = {
  type: "data-city-mood";
  data: {
    runId: string;
    intent: MoodIntent;
    verdict: string;
    mapQuery: MoodQuery;
    resultId: string;
  };
};
```

The browser uses `resultId` or `mapQuery` to fetch the larger map payload from the backend. This keeps the chat stream small and the map data cacheable.

## Map and interaction design

Use Mapbox GL JS v3 as the camera, basemap, label, geolocation and 3D-building layer. Add deck.gl through an interleaved `MapboxOverlay` so its H3 cells, events, paths and arcs sit correctly within the Mapbox layer stack. The UI should feel like a city instrument, not a dashboard covered in cards.

### Layers

1. **Mood field** — deck.gl `H3HexagonLayer`, coloured by the ClickHouse mood score.
2. **3D mood view** — the same H3 layer with extrusion enabled; this is a toggle, not the default.
3. **Top picks** — three large, numbered Mapbox markers with score rings.
4. **Events** — deck.gl `ScatterplotLayer` or `IconLayer`, visible as evidence rather than the main answer.
5. **Weather** — subtle rain/wind treatment or a compact time strip; avoid covering the map with icons.
6. **Routes and flow** — `PathLayer` for the selected route and `ArcLayer` for optional user-to-pick comparisons.
7. **Buildings** — Mapbox Standard 3D buildings, introduced only at useful zoom levels.
8. **Animated movement** — `TripsLayer` only after a genuine timestamped movement source is available.

### Controls

- One prompt bar over the map.
- A “now → midnight” time scrubber.
- Two linked sliders: *alive* and *peaceful*.
- Lens buttons: **Mood**, **Events**, **Weather**, **Neighbourhood**.
- A bottom drawer with the selected place, component scores, evidence, source freshness, and confidence.

### The memorable interaction

When the user says **“quieter”**, animate the map field, move the top pins, and update the evidence drawer. That physical change is the product’s clearest expression of “beyond the wall of text.”

## API routes

| Route | Method | Responsibility |
|---|---|---|
| `/api/mood` | `POST` | Validate `MoodQuery`, run the parameterized ClickHouse query, return cells and recommendations. |
| `/api/mood/:resultId` | `GET` | Return a cached or persisted visual result referenced by the chat part. |
| `/api/cell/:h3` | `GET` | Return detailed evidence for one cell and time bucket. |
| `/api/trigger/auth` | `POST` | Mint narrowly scoped Trigger.dev access tokens for the current chat session. |
| `/api/health` | `GET` | Report application, ClickHouse, and last-ingestion health without exposing credentials. |

All ClickHouse access stays server-side. API keys and ClickHouse credentials never enter the browser bundle.

## Proposed repository structure

```text
app/
  page.tsx
  api/
    mood/route.ts
    mood/[resultId]/route.ts
    cell/[h3]/route.ts
    trigger/auth/route.ts
components/
  city-map/
    CityMap.tsx
    MoodLayer.tsx
    EventLayer.tsx
    RecommendationPins.tsx
    TimeScrubber.tsx
    MoodControls.tsx
    EvidenceDrawer.tsx
  chat/
    CityMoodChat.tsx
trigger/
  agents/
    city-mood-agent.ts
  tasks/
    ingest-luma.ts
    ingest-weather.ts
    ingest-neighbourhoods.ts
    refresh-all-sources.ts
    rebuild-cell-scores.ts
  streams.ts
lib/
  adapters/
    luma.ts
    weather.ts
    neighbourhood.ts
  clickhouse/
    client.ts
    queries.ts
  scoring/
    mood-score.ts
    versions.ts
  contracts/
    sources.ts
    mood.ts
db/
  migrations/
  seed/
tests/
  fixtures/
  adapters/
  scoring/
```

## Environment variables

```bash
CLICKHOUSE_HOST=
CLICKHOUSE_USER=
CLICKHOUSE_PASSWORD=
CLICKHOUSE_DATABASE=city_mood

TRIGGER_SECRET_KEY=
TRIGGER_PROJECT_REF=

LUMA_API_KEY=
WEATHER_API_KEY=
NEIGHBOURHOOD_API_KEY=

NEXT_PUBLIC_MAP_STYLE_URL=
MAP_TILES_TOKEN=
LLM_API_KEY=
```

Validate environment variables at server startup. Add `.env.example`; never commit real keys.

## Implementation plan

### Phase 0 — lock the contracts (2–3 hours)

- Add the Luma, weather, and neighbourhood API docs to `/docs/providers/`.
- Confirm authentication, pagination, rate limits, timestamps, update semantics, coordinate fields, and attribution requirements.
- Implement one saved fixture per provider before writing scheduled ingestion.
- Decide the weather provider and the exact neighbourhood API product name.

Exit condition: each adapter converts a saved response into a typed normalized object without network access.

### Day 1 — vertical slice

- Scaffold Next.js, Mapbox GL JS, deck.gl, Trigger.dev, and the ClickHouse client.
- Create ClickHouse migrations for raw sources, ingest runs, cells, and recommendations.
- Load Paris boundaries and enough seeded fixture data to render the map.
- Implement `/api/mood` with one real ClickHouse query.
- Render H3 mood cells and three pins.
- Deploy a Trigger.dev hello-world task, then replace it with a minimal `chat.agent()` that emits a `data-city-mood` part.

Exit condition: a hard-coded prompt produces a visual map response backed by ClickHouse.

### Day 2 — real data pipeline

- Implement and test the three provider adapters.
- Build Trigger.dev ingestion tasks with retries, queues, idempotency, and metrics.
- Store both raw payloads and normalized fields in ClickHouse.
- Build the 15-minute signal/cell generation path.
- Attach schedules after checking provider rate limits.
- Show source timestamps and confidence in the UI.

Exit condition: real provider records flow through Trigger.dev into ClickHouse and visibly change a map cell.

### Day 3 — agent and interactivity

- Add structured intent extraction and the `findMoodZones` tool.
- Preserve conversational refinements such as “later,” “closer,” and “quieter.”
- Connect the time scrubber and mood controls directly to `/api/mood`.
- Add cell selection, evidence drawer, lenses, loading transitions, and URL-shareable state.
- Log recommendation runs and UI interactions to ClickHouse.

Exit condition: chat and direct manipulation modify the same structured map state without a page reload.

### Day 4 — reliability, polish, and submission

- Add cached last-good snapshots and partial-source degradation.
- Measure ClickHouse query latency and optimize response size/order keys.
- Add a deterministic demo mode that uses real cached records and is clearly timestamped.
- Rehearse the demo on a clean browser and mobile-sized screen.
- Add architecture screenshots, setup instructions, attribution, licence, and limitations to the public repository.
- Record the submission video only after the live run succeeds twice consecutively.

Exit condition: the entire judge demo completes in under four minutes even if one upstream API is unavailable.

## Testing and reliability

### Automated tests

- Adapter contract tests from saved provider fixtures.
- Timestamp/time-zone tests using `Europe/Paris`, especially events crossing midnight.
- Coordinate validation and Paris bounding-box rejection.
- Mood scoring tests for monotonicity: increasing the peaceful preference must not favour a less peaceful cell when other features are equal.
- ClickHouse integration test from raw insert to ranked cells.
- Trigger.dev idempotency test: replaying the same ingest must not duplicate the current logical record.
- API schema tests for malformed bounding boxes, future dates, and extreme weights.

### Failure behaviour

| Failure | Expected experience |
|---|---|
| Luma unavailable | Use last good events, lower confidence, show timestamp. |
| Weather unavailable | Keep event/neighbourhood ranking, label weather unavailable. |
| Neighbourhood API unavailable | Use stored static snapshot; do not block. |
| ClickHouse unavailable | Show the last client-cached result and a clear retry state; never fabricate an answer. |
| Agent/model unavailable | Direct map controls continue to work against `/api/mood`. |

### Observability

- Trigger.dev dashboard: run duration, retry count, rate-limit failures, accepted/rejected records.
- ClickHouse `ingest_runs`: provider freshness and record counts.
- ClickHouse `recommendation_runs`: query latency, score version, confidence, and selected result.
- Application: frontend render timing and map payload size.

## Demo script

Target: 3 minutes 30 seconds.

1. **0:00–0:20 — Problem.** “Chat gives us paragraphs when the question is spatial. City Mood answers with the city itself.”
2. **0:20–0:50 — Ask.** Enter: “Where in Paris feels alive but peaceful tonight?” Show Trigger.dev streaming source checks, then reveal the mood field and top three pins.
3. **0:50–1:35 — Explore.** Scrub from 19:00 to 23:00. Open one pin and show events, weather, neighbourhood evidence, freshness, and confidence.
4. **1:35–2:05 — Converse.** Say: “Quieter, after 9, within 20 minutes of me.” Show the map morph and the pins move.
5. **2:05–2:40 — Show ClickHouse.** Run or reveal the query behind the current viewport and the rows in `mood_cells_15m`; show latency and H3/time filtering.
6. **2:40–3:10 — Show Trigger.dev.** Open the agent run and ingestion task graph, including the three provider jobs and one retry/freshness path.
7. **3:10–3:30 — Close.** “The text is garnish. The answer is a map you can interrogate.”

Never rely on a live incident or a conveniently perfect API response. Keep a timestamped last-good real dataset for the presentation and disclose when it is being used.

## Judging-rubric alignment

| Criterion | Evidence in the build |
|---|---|
| ClickHouse + Trigger.dev (25%) | `chat.agent()` is the product interaction; Trigger tasks own every ingestion/rebuild; ClickHouse is the only source of map cells and rankings. Both dashboards are shown in the demo. |
| Problem fit (20%) | A spatial decision receives a spatial, time-aware answer instead of prose. |
| Technical implementation (20%) | Typed adapters, versioned raw data, H3/time buckets, transparent scoring, idempotent jobs, partial-failure handling, and low-latency queries. |
| Innovation (20%) | Natural language and direct manipulation operate on one living map state; the response is an interactive component. |
| Scalability and impact (10%) | Append/versioned source data, precomputed cells, viewport filtering, cacheable result IDs, and provider-specific queues support more data and cities later. |
| Presentation (5%) | One visually strong map, a clear before/after conversational refinement, and a rehearsed sub-four-minute story. |

## Decisions still needed when the docs arrive

- Exact Luma endpoint, authentication method, pagination, location fields, and whether attendance/capacity is exposed.
- Exact weather provider, forecast resolution, rate limits, and attribution.
- Exact “explorable neighbourhood API” product, geometry support, field meanings, rate limits, and licence.
- Whether Paris quartier geometry comes from that API or an official Paris open-data fallback.
- Map style/tile provider and public-token restrictions.
- LLM provider and model.

Until those are resolved, provider code must remain behind adapters and tests must use fixtures. No undocumented field should influence the score.

## Definition of done

- [ ] A real Luma record, weather record, and neighbourhood record are fetched by Trigger.dev and stored in ClickHouse.
- [ ] The chat is implemented as a durable Trigger.dev `chat.agent()` session.
- [ ] A chat prompt results in a custom visual message part and a rendered map, not a text-only answer.
- [ ] ClickHouse returns H3 cells, component scores, evidence, and top recommendations for a time and viewport.
- [ ] Time and mood controls re-query ClickHouse and update without calling the LLM.
- [ ] Every recommendation shows source freshness and confidence.
- [ ] Replaying an ingest does not create duplicate logical source records.
- [ ] One unavailable provider produces a degraded but honest result.
- [ ] The demo visibly proves meaningful use of both Trigger.dev and ClickHouse.
- [ ] The complete presentation fits within four minutes.

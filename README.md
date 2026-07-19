# City Mood

City Mood answers “Where in Paris feels alive but peaceful tonight?” with an explorable map. Mapbox provides the city and buildings; deck.gl renders ClickHouse H3 cells, 3D columns, events, paths and arcs. Trigger.dev runs the durable conversation and the source-refresh workflow.

## What is implemented

- Next.js 16 application with a responsive map-first interface.
- Mapbox GL JS + interleaved deck.gl layer architecture.
- Interactive alive, peaceful and time controls.
- Flat mood, 3D column and flow display modes.
- Ranked recommendations on a full-screen map.
- Live “Que Faire à Paris ?” event points and Open-Meteo weather, with no API keys required.
- ClickHouse query and insert repositories.
- Initial ClickHouse schema migration.
- Trigger.dev `chat.agent()` with a typed `findMoodZones` tool.
- Trigger.dev scheduled refresh graph with separate Paris events, weather and neighbourhood tasks.

The detailed product and delivery plan is in [`outputs/README.md`](outputs/README.md).

## Trigger.dev’s role

Trigger.dev is used for work that must be durable, observable or recoverable:

1. **Conversation** — `trigger/city-mood-agent.ts` runs each conversation as one durable `chat.agent()` session. It converts requests such as “quieter, after 10” into structured weights and calls the ClickHouse-backed `findMoodZones` tool.
2. **Parallel ingestion** — `ingest-events`, `ingest-weather` and `ingest-neighbourhood` fetch independent provider snapshots with their own queues and retries.
3. **Scheduling** — `refresh-city-signals` starts the three ingestion tasks every 15 minutes.
4. **Recomputation** — after ingestion, `rebuild-mood-cells` updates the affected ClickHouse time cells.
5. **Observability** — the Trigger.dev dashboard exposes the complete agent turn and refresh graph for the hackathon demo.

Trigger.dev does **not** run every map gesture. Slider changes and time scrubbing call `/api/mood`, which queries ClickHouse directly.

## Local setup

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

The interface loads public Paris events and weather without credentials. Without a Mapbox token it shows the controls and an explicit map setup state.

### Mapbox

Set:

```bash
NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN=your_public_token
```

Restrict the public token to the local and deployed site URLs.

### ClickHouse

Run [`db/migrations/001_initial.sql`](db/migrations/001_initial.sql), then configure:

```bash
CLICKHOUSE_HOST=https://your-service.clickhouse.cloud:8443
CLICKHOUSE_USER=default
CLICKHOUSE_PASSWORD=
CLICKHOUSE_DATABASE=city_mood
CITY_MOOD_USE_CLICKHOUSE=1
```

Keep `CITY_MOOD_USE_CLICKHOUSE=0` until the migration exists in the selected database.

### Trigger.dev agent and tasks

Set the project and model credentials:

```bash
TRIGGER_PROJECT_REF=proj_your_project
TRIGGER_SECRET_KEY=tr_dev_or_prod_key
OPENAI_API_KEY=
OPENAI_MODEL=gpt-5.4-mini
```

Then run:

```bash
npm run trigger:dev
```

The browser automatically uses the Trigger.dev chat transport when `TRIGGER_PROJECT_REF`, `TRIGGER_SECRET_KEY` and `OPENAI_API_KEY` are present. Otherwise it uses the server-side GPT prompt interpreter.

## Public data adapters

Events come from the Ville de Paris “Que Faire à Paris ?” dataset. Weather comes from Open-Meteo. Both typed adapters are enabled by default and can be pointed at compatible proxies if needed:

```bash
PARIS_EVENTS_API_URL=https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/que-faire-a-paris-/records
OPEN_METEO_API_URL=https://api.open-meteo.com/v1/forecast

NEIGHBOURHOOD_API_URL=
NEIGHBOURHOOD_API_AUTH_HEADER=
NEIGHBOURHOOD_API_AUTH_VALUE=
```

## Commands

```bash
npm run dev
npm run typecheck
npm run lint
npm run build
npm run trigger:dev
npm run trigger:deploy
```

## Architecture

```mermaid
flowchart LR
    User --> UI["Mapbox + deck.gl UI"]
    UI -->|"chat turn"| Agent["Trigger.dev chat.agent()"]
    Agent --> Tool["findMoodZones"]
    Tool --> CH["ClickHouse"]
    CH --> Tool
    Tool --> UI

    UI -->|"sliders / time"| API["/api/mood"]
    API --> CH

    ParisData["Paris Open Data"] --> IL["Trigger ingest-events"]
    OpenMeteo["Open-Meteo"] --> IW["Trigger ingest-weather"]
    Neighbourhood --> IN["Trigger ingest-neighbourhood"]
    IL --> CH
    IW --> CH
    IN --> CH
    IL --> Rebuild["Trigger rebuild-mood-cells"]
    IW --> Rebuild
    IN --> Rebuild
    Rebuild --> CH
```

## Current limitation

Neighbourhood calm priors remain presentation fixtures until a dedicated neighbourhood source is connected. Event locations and weather are live public data; the UI still describes activity as estimated rather than claiming live crowds.

CREATE DATABASE IF NOT EXISTS city_mood;

CREATE TABLE IF NOT EXISTS city_mood.raw_source_snapshots
(
    source LowCardinality(String),
    source_id String,
    fetched_at DateTime64(3, 'UTC'),
    payload String
)
ENGINE = ReplacingMergeTree(fetched_at)
ORDER BY (source, source_id);

CREATE TABLE IF NOT EXISTS city_mood.ingest_runs
(
    source LowCardinality(String),
    started_at DateTime64(3, 'UTC'),
    finished_at DateTime64(3, 'UTC'),
    status LowCardinality(String),
    record_count UInt32,
    detail String
)
ENGINE = MergeTree
ORDER BY (source, started_at);

CREATE TABLE IF NOT EXISTS city_mood.mood_cells_15m
(
    bucket_start DateTime64(3, 'UTC'),
    h3 UInt64,
    neighbourhood LowCardinality(String),
    latitude Float64,
    longitude Float64,
    alive_score Float32,
    peaceful_score Float32,
    weather_score Float32,
    confidence_score Float32,
    scoring_version LowCardinality(String),
    calculated_at DateTime64(3, 'UTC')
)
ENGINE = ReplacingMergeTree(calculated_at)
PARTITION BY toDate(bucket_start)
ORDER BY (bucket_start, h3, scoring_version);

CREATE TABLE IF NOT EXISTS city_mood.recommendation_runs
(
    run_id UUID,
    chat_id String,
    created_at DateTime64(3, 'UTC'),
    requested_at DateTime64(3, 'UTC'),
    alive_weight Float32,
    peaceful_weight Float32,
    result_h3 Array(UInt64),
    scoring_version LowCardinality(String),
    latency_ms UInt32,
    confidence LowCardinality(String)
)
ENGINE = MergeTree
ORDER BY (created_at, run_id);

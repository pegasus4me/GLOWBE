import type { CityEvent } from "@/lib/city-mood/types";

const PARIS_EVENTS_ENDPOINT =
  "https://opendata.paris.fr/api/explore/v2.1/catalog/datasets/que-faire-a-paris-/records";

type ParisEventRecord = {
  id?: string;
  event_id?: number;
  title?: string;
  lead_text?: string;
  description?: string;
  date_start?: string;
  date_end?: string;
  occurrences?: string;
  cover_url?: string | null;
  cover_alt?: string | null;
  cover_credit?: string | null;
  address_name?: string;
  address_street?: string;
  address_zipcode?: string;
  qfap_tags?: string;
  univers?: string;
  url?: string;
  event_indoor?: number;
  lat_lon?: { lat?: number; lon?: number };
};

type ParisEventsResponse = {
  total_count?: number;
  results?: ParisEventRecord[];
};

function eventWindow(at: string) {
  const requested = new Date(at);
  const centre = Number.isNaN(requested.getTime()) ? new Date() : requested;
  return { centre, requestedDate: parisDateKey(centre.toISOString()) };
}

function parisDateKey(at: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(at));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isInsideParis(latitude: number, longitude: number) {
  return latitude >= 48.80 && latitude <= 48.93 && longitude >= 2.20 && longitude <= 2.49;
}

function normalizeSearchText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function safeImageUrl(value?: string | null) {
  if (!value) return undefined;
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && url.hostname === "cdn.paris.fr"
      ? url.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function optionalText(value: string | null | undefined, maxLength: number) {
  const normalized = value?.trim();
  return normalized && normalized.toLowerCase() !== "none"
    ? normalized.slice(0, maxLength)
    : undefined;
}

function containsKeyword(haystack: string, keyword: string) {
  if (keyword.length > 4) return haystack.includes(keyword);
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`).test(haystack);
}

const EVENT_FORMAT_KEYWORDS = new Set([
  "atelier",
  "conference",
  "event",
  "evenement",
  "festival",
  "meetup",
  "salon",
  "workshop",
]);

const CULTURE_INTENT_KEYWORDS = new Set([
  "art",
  "arts",
  "culture",
  "cultural",
  "cultural event",
  "cultural events",
  "culturel",
  "culturels",
  "culturelle",
  "culturelles",
  "evenement culturel",
  "evenements culturels",
  "museum",
  "musee",
  "musees",
  "patrimoine",
]);

const CULTURE_CATEGORY_KEYWORDS = [
  "art contemporain",
  "arts visuels",
  "cinema",
  "concert",
  "danse",
  "ecrans",
  "expo",
  "exposition",
  "festival",
  "histoire",
  "litterature",
  "musee",
  "musique",
  "patrimoine",
  "photographie",
  "spectacle",
  "theatre",
];

async function fetchEventsPage(url: URL, offset: number, signal?: AbortSignal) {
  const pageUrl = new URL(url);
  pageUrl.searchParams.set("offset", String(offset));
  const response = await fetch(pageUrl, {
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw new Error(`Paris Open Data responded with ${response.status}`);
  return response.json() as Promise<ParisEventsResponse>;
}

function parisMinutes(at: Date) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return Number(values.hour) * 60 + Number(values.minute);
}

function overlapsParisEvening(start: Date, end: Date, requestedDate: string) {
  const startDate = parisDateKey(start.toISOString());
  const endDate = parisDateKey(end.toISOString());
  if (startDate > requestedDate || endDate < requestedDate) return false;

  const startMinutes = startDate === requestedDate ? parisMinutes(start) : 0;
  const endMinutes = endDate === requestedDate ? parisMinutes(end) : 24 * 60;
  return startMinutes < 24 * 60 && endMinutes > 18 * 60;
}

function relevantOccurrences(
  record: ParisEventRecord,
  window: { centre: Date; requestedDate: string },
) {
  const parsed = (record.occurrences ?? "")
    .split(";")
    .flatMap((occurrence) => {
      const [startsAt, endsAt] = occurrence.split("_");
      const start = new Date(startsAt);
      const end = new Date(endsAt ?? startsAt);
      if (!startsAt || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
      return [{ startsAt: start.toISOString(), endsAt: end.toISOString(), start, end }];
    })
    .filter(({ start, end }) => overlapsParisEvening(start, end, window.requestedDate))
    .sort(
      (a, b) =>
        Math.abs(a.start.getTime() - window.centre.getTime())
        - Math.abs(b.start.getTime() - window.centre.getTime()),
    );

  if (parsed.length) return parsed;
  if (record.occurrences) return [];

  const start = new Date(record.date_start ?? "");
  const end = new Date(record.date_end ?? record.date_start ?? "");
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  if (!overlapsParisEvening(start, end, window.requestedDate)) return [];
  return [{ startsAt: start.toISOString(), endsAt: end.toISOString(), start, end }];
}

export async function fetchParisEvents(
  at: string,
  signal?: AbortSignal,
  eventKeywords: string[] = [],
): Promise<CityEvent[]> {
  const endpoint = process.env.PARIS_EVENTS_API_URL ?? PARIS_EVENTS_ENDPOINT;
  const url = new URL(endpoint);
  const window = eventWindow(at);
  const requestedDate = parisDateKey(at);
  const keywords = eventKeywords
    .map(normalizeSearchText)
    .filter((keyword) => keyword.length > 1);
  const topicalKeywords = keywords.filter((keyword) => !EVENT_FORMAT_KEYWORDS.has(keyword));
  const baseMatchingKeywords = topicalKeywords.length ? topicalKeywords : keywords;
  const cultureIntent = baseMatchingKeywords.some((keyword) => CULTURE_INTENT_KEYWORDS.has(keyword));
  const matchingKeywords = cultureIntent
    ? [...new Set([...baseMatchingKeywords, ...CULTURE_CATEGORY_KEYWORDS])]
    : baseMatchingKeywords;
  const selectedFields = [
    "id",
    "event_id",
    "url",
    "title",
    ...(!cultureIntent ? ["lead_text", "description"] : []),
    "date_start",
    "date_end",
    "occurrences",
    "cover_url",
    "cover_alt",
    "cover_credit",
    "address_name",
    "address_street",
    "qfap_tags",
    "univers",
    "event_indoor",
    "lat_lon",
  ];

  url.searchParams.set("limit", "100");
  url.searchParams.set("select", selectedFields.join(","));
  url.searchParams.set(
    "where",
    `search(occurrences, "${requestedDate}") AND lat_lon is not null`,
  );
  url.searchParams.set("order_by", "date_start ASC");

  const firstPage = await fetchEventsPage(url, 0, signal);
  const pageCount = Math.min(5, Math.ceil((firstPage.total_count ?? 0) / 100));
  const otherPages = await Promise.all(
    Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) =>
      fetchEventsPage(url, (index + 1) * 100, signal),
    ),
  );
  const sourceRecords = [firstPage, ...otherPages].flatMap((page) => page.results ?? []);
  const records = sourceRecords.filter((record) => {
    if (!relevantOccurrences(record, window).length) return false;
    if (!matchingKeywords.length) return true;
    const haystack = normalizeSearchText(
      [
        record.title,
        record.qfap_tags,
        record.univers,
        record.address_name,
        record.lead_text,
        record.description,
      ]
        .filter(Boolean)
        .join(" "),
    );
    return matchingKeywords.some((keyword) => containsKeyword(haystack, keyword));
  });

  return records.flatMap((record): CityEvent[] => {
    const latitude = Number(record.lat_lon?.lat);
    const longitude = Number(record.lat_lon?.lon);
    const occurrences = relevantOccurrences(record, window);
    if (!record.title || !occurrences.length || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
      return [];
    }
    if (!isInsideParis(latitude, longitude)) return [];

    return occurrences.map((occurrence) => ({
        id: `${record.id ?? record.event_id ?? `${latitude}:${longitude}`}:${occurrence.startsAt}`,
        title: record.title as string,
        category: record.qfap_tags?.split(";")[0] || record.univers || "Sortie",
        startsAt: occurrence.startsAt,
        endsAt: occurrence.endsAt,
        latitude,
        longitude,
        venue: record.address_name || record.address_street,
        url: record.url,
        imageUrl: safeImageUrl(record.cover_url),
        imageAlt: optionalText(record.cover_alt, 400),
        imageCredit: optionalText(record.cover_credit, 160),
        indoor: record.event_indoor === 1,
      }));
  }).sort(
    (a, b) =>
      Math.abs(new Date(a.startsAt).getTime() - window.centre.getTime())
      - Math.abs(new Date(b.startsAt).getTime() - window.centre.getTime()),
  );
}

export const parisEventsRawUrl = `${PARIS_EVENTS_ENDPOINT}?limit=100`;

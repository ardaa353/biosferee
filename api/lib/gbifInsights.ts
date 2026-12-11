import {
  emptyInsightFields,
  type InsightSnapshot,
} from "../../contracts/speciesInsights";

type Match = {
  usageKey?: number;
  acceptedUsageKey?: number;
  matchType?: string;
  rank?: string;
  confidence?: number;
  scientificName?: string;
  canonicalName?: string;
  kingdom?: string;
  phylum?: string;
  class?: string;
  order?: string;
  family?: string;
  genus?: string;
};
type Counts = {
  count: number;
  facets?: { field: string; counts: { name: string; count: number }[] }[];
};
export class GbifBackoff extends Error {
  seconds: number;
  constructor(seconds: number) {
    super("GBIF geçici olarak beklemede.");
    this.seconds = seconds;
  }
}
let nextRequestAt = 0;
let queue: Promise<void> = Promise.resolve();
async function query<T>(
  path: string,
  parameters: URLSearchParams,
  base = "https://api.gbif.org/v1/",
): Promise<T> {
  const turn = queue.then(async () => {
    const delay = Math.max(0, nextRequestAt - Date.now());
    if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
    nextRequestAt = Date.now() + 1100;
  });
  queue = turn.catch(() => {});
  await turn;
  const response = await fetch(base + path + "?" + parameters, {
    headers: { Accept: "application/json", "User-Agent": "BioSfere/1.0" },
    signal: AbortSignal.timeout(10000),
    redirect: "error",
  });
  if (response.status === 429 || response.status === 503) {
    const retry = response.headers.get("retry-after") || "";
    const seconds = /^\d+$/.test(retry)
      ? Number(retry)
      : (Date.parse(retry) - Date.now()) / 1000;
    throw new GbifBackoff(Math.min(86400, Math.max(3600, seconds || 0)));
  }
  if (!response.ok) throw new Error("GBIF verisi alınamadı.");
  // Aggregate queries return no occurrence records. Reject an unexpectedly large response.
  const reader = response.body?.getReader();
  if (!reader) throw new Error("GBIF yanıtı boş.");
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    length += part.value.byteLength;
    if (length > 128 * 1024) {
      await reader.cancel();
      throw new Error("GBIF yanıtı çok büyük.");
    }
    chunks.push(part.value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}
export async function loadGbifInsights(
  species: string,
  kingdom: string,
): Promise<InsightSnapshot> {
  const result: InsightSnapshot = {
    state: "unmatched",
    scientificName: species,
    fetchedAt: new Date().toISOString(),
    fields: { ...emptyInsightFields },
  };
  const params = new URLSearchParams({ name: species, strict: "true" });
  if (kingdom) params.set("kingdom", kingdom);
  const match = await query<Match>("species/match", params);
  if (
    !["EXACT"].includes(match.matchType || "") ||
    !["SPECIES", "SUBSPECIES", "VARIETY", "FORM"].includes(match.rank || "") ||
    (match.confidence || 0) < 90 ||
    !match.usageKey ||
    (kingdom && match.kingdom?.toLowerCase() !== kingdom.toLowerCase())
  )
    return result;
  const key = match.acceptedUsageKey || match.usageKey;
  const filters = new URLSearchParams({
    taxonKey: String(key),
    limit: "0",
    facetLimit: "40",
    hasCoordinate: "true",
    hasGeospatialIssue: "false",
    occurrenceStatus: "PRESENT",
  });
  for (const field of ["country", "month", "year"])
    filters.append("facet", field);
  // Keep at most 40 high-count years and display those chronologically.
  const data = await query<Counts>("occurrence/search", filters);
  if (!Number.isSafeInteger(data.count) || data.count < 0)
    throw new Error("GBIF toplamı geçersiz.");
  const counts = (field: string) =>
    (
      data.facets?.find((facet) => facet.field.toUpperCase() === field)
        ?.counts || []
    ).filter((row) => Number.isSafeInteger(row.count) && row.count >= 0);
  const countries = counts("COUNTRY")
    .filter((row) => /^[A-Z]{2}$/.test(row.name))
    .slice(0, 12)
    .map((row) => ({ name: row.name, count: row.count }));
  const months = counts("MONTH")
    .filter((row) => Number(row.name) >= 1 && Number(row.name) <= 12)
    .map((row) => ({ month: Number(row.name), count: row.count }))
    .sort((a, b) => a.month - b.month);
  const years = counts("YEAR")
    .filter(
      (row) =>
        Number(row.name) >= 1600 &&
        Number(row.name) <= new Date().getUTCFullYear(),
    )
    .slice(0, 40)
    .map((row) => ({ year: Number(row.name), count: row.count }))
    .sort((a, b) => a.year - b.year);
  const taxonomy = [
    match.kingdom,
    match.phylum,
    match.class,
    match.order,
    match.family,
    match.genus,
  ]
    .filter((value): value is string => Boolean(value))
    .map((value) => value.slice(0, 150));
  const scientificName = (
    match.canonicalName ||
    match.scientificName ||
    species
  ).slice(0, 200);
  let descriptionSource: InsightSnapshot["descriptionSource"];
  let summary = `${scientificName}, ${match.kingdom || ""} âleminde sınıflandırılan bir taksondur.${match.family ? ` ${match.family} familyasında yer alır.` : ""} GBIF eşleştirmesi bilimsel ad üzerinden yapılmıştır.`;
  try {
    const article = await query<{
      query?: {
        pages?: {
          title: string;
          extract?: string;
          missing?: boolean;
          pageprops?: { disambiguation?: string };
        }[];
      };
    }>(
      "api.php",
      new URLSearchParams({
        action: "query",
        format: "json",
        formatversion: "2",
        prop: "extracts|pageprops",
        exintro: "1",
        explaintext: "1",
        exchars: "1000",
        redirects: "1",
        titles: scientificName,
      }),
      "https://tr.wikipedia.org/w/",
    );
    const page = article.query?.pages?.[0];
    if (
      page &&
      !page.missing &&
      !Object.hasOwn(page.pageprops || {}, "disambiguation") &&
      page.extract?.toLowerCase().includes(scientificName.toLowerCase())
    ) {
      summary = page.extract.trim().slice(0, 1200);
      descriptionSource = {
        title: page.title.slice(0, 200),
        url: "https://tr.wikipedia.org/wiki/" + encodeURIComponent(page.title),
      };
    }
  } catch {
    /* Classification and statistics remain available if an article is absent. */
  }
  return {
    ...result,
    state: "ready",
    scientificName,
    taxonKey: key,
    rank: match.rank,
    taxonomy,
    descriptionSource,
    fields: {
      ...emptyInsightFields,
      total: data.count,
      countries,
      months,
      years,
      summary,
    },
  };
}

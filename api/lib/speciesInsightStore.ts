import { deflateSync, inflateSync } from "node:zlib";
import type { StoredInsights } from "../../contracts/speciesInsights";
import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { getDb } from "../queries/connection";
import { defaultInsightSettings } from "../../contracts/speciesInsights";

let ready: Promise<void> | undefined;
export function prepareSpeciesInsights() {
  if (!ready)
    ready = (async () => {
      const db = getDb();
      await db.execute(
        sql.raw(
          "CREATE TABLE IF NOT EXISTS species_insight_settings (id int PRIMARY KEY, settings JSON NOT NULL, budget_day varchar(10) NOT NULL, requests_used int NOT NULL DEFAULT 0, cooldown_until timestamp NOT NULL) ENGINE=InnoDB",
        ),
      );
      await db.execute(
        sql.raw(
          "CREATE TABLE IF NOT EXISTS post_species_insights (post_id bigint unsigned PRIMARY KEY, cache_key varchar(64) NOT NULL, payload varbinary(8192) NULL, revision varchar(36) NOT NULL, retry_after timestamp NOT NULL, lease_until timestamp NOT NULL, updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX insight_taxon_idx(cache_key), CONSTRAINT insight_post_fk FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE) ENGINE=InnoDB",
        ),
      );
      await db.execute(
        sql`INSERT IGNORE INTO species_insight_settings (id, settings, budget_day, requests_used, cooldown_until) VALUES (1, ${JSON.stringify(defaultInsightSettings)}, '', 0, '2000-01-01 00:00:00')`,
      );
    })().catch((error) => {
      ready = undefined;
      throw error;
    });
  return ready;
}
export function insightTaxonKey(
  species: string | null,
  kingdom: string | null,
) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "gbif-v1",
        (kingdom || "").trim().toLowerCase(),
        (species || "")
          .normalize("NFC")
          .trim()
          .replace(/\s+/g, " ")
          .toLowerCase(),
      ]),
    )
    .digest("hex");
}

export function packInsights(value: StoredInsights): Buffer {
  const json = Buffer.from(JSON.stringify(value));
  if (json.length > 24576)
    throw new Error("Tür verisi içerik sınırını aşıyor.");
  const compressed = deflateSync(json, { level: 9 });
  if (compressed.length > 8192)
    throw new Error(
      "Sıkıştırılmış tür verisi 8 KiB sınırını aşıyor. Metinleri veya tablo satırlarını kısaltın.",
    );
  return compressed;
}
export function unpackInsights(payload: Buffer | null): StoredInsights {
  if (!payload) return { snapshot: null, overrides: {} };
  return JSON.parse(
    inflateSync(payload, { maxOutputLength: 24576 }).toString("utf8"),
  ) as StoredInsights;
}

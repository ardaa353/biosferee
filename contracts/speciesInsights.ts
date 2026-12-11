import { z } from "zod";

const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const insightFieldsSchema = z.object({
  summary: z.string().trim().max(1600),
  habitat: z.string().trim().max(800),
  notes: z.string().trim().max(800),
  total: count,
  countries: z
    .array(z.object({ name: z.string().trim().min(1).max(80), count }))
    .max(12),
  months: z
    .array(z.object({ month: z.number().int().min(1).max(12), count }))
    .max(12),
  years: z
    .array(z.object({ year: z.number().int().min(1600).max(2200), count }))
    .max(40),
});
export const insightOverridesSchema = insightFieldsSchema
  .partial()
  .superRefine((value, ctx) => {
    for (const [field, keys] of [
      [
        "countries",
        value.countries?.map((row) => row.name.toLocaleLowerCase("tr")),
      ],
      ["months", value.months?.map((row) => row.month)],
      ["years", value.years?.map((row) => row.year)],
    ] as const) {
      if (keys && new Set<string | number>(keys).size !== keys.length)
        ctx.addIssue({
          code: "custom",
          path: [field],
          message: "Aynı satır iki kez eklenemez.",
        });
    }
    if (new TextEncoder().encode(JSON.stringify(value)).length > 8192)
      ctx.addIssue({
        code: "custom",
        message: "Düzenlemeler 8 KiB sınırını aşıyor.",
      });
  });
export const insightSettingsSchema = z.object({
  enabled: z.boolean(),
  dailyLimit: z.number().int().min(0).max(1000),
});
export const defaultInsightSettings: z.infer<typeof insightSettingsSchema> = {
  enabled: true,
  dailyLimit: 100,
};
export type InsightFields = z.infer<typeof insightFieldsSchema>;
export type InsightOverrides = z.infer<typeof insightOverridesSchema>;
export type InsightSettings = z.infer<typeof insightSettingsSchema>;
export type InsightSnapshot = {
  state: "ready" | "unmatched" | "unavailable";
  scientificName: string;
  taxonKey?: number;
  rank?: string;
  taxonomy?: string[];
  fetchedAt: string;
  descriptionSource?: { title: string; url: string };
  fields: InsightFields;
};
export const emptyInsightFields: InsightFields = {
  summary: "",
  habitat: "",
  notes: "",
  total: 0,
  countries: [],
  months: [],
  years: [],
};

export type StoredInsights = {
  snapshot: InsightSnapshot | null;
  overrides: InsightOverrides;
};

export const storedInsightsSchema = z.object({
  snapshot: z
    .object({
      state: z.enum(["ready", "unmatched", "unavailable"]),
      scientificName: z.string().max(200),
      taxonKey: z.number().int().positive().optional(),
      rank: z.string().max(40).optional(),
      taxonomy: z.array(z.string().max(150)).max(6).optional(),
      fetchedAt: z.string().datetime(),
      descriptionSource: z
        .object({
          title: z.string().max(200),
          url: z
            .string()
            .url()
            .max(1200)
            .refine((url) => url.startsWith("https://tr.wikipedia.org/wiki/")),
        })
        .optional(),
      fields: insightFieldsSchema,
    })
    .nullable(),
  overrides: insightOverridesSchema,
});

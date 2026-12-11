import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import { and, eq, isNotNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import {
  posts,
  postSpeciesInsights,
  speciesInsightSettings,
} from "../db/schema";
import {
  emptyInsightFields,
  insightOverridesSchema,
  insightSettingsSchema,
  type InsightSnapshot,
} from "../contracts/speciesInsights";
import { authedQuery, createRouter, publicQuery } from "./middleware";
import { getDb } from "./queries/connection";
import {
  insightTaxonKey,
  packInsights,
  prepareSpeciesInsights,
  unpackInsights,
} from "./lib/speciesInsightStore";
import { GbifBackoff, loadGbifInsights } from "./lib/gbifInsights";

const epoch = new Date("2000-01-01T00:00:00Z");
const pending = new Map<string, Promise<InsightSnapshot>>();
const admin = authedQuery.use(({ ctx, next }) => {
  if (ctx.user.role !== "admin")
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Admin yetkisi gerekli.",
    });
  return next({ ctx });
});
async function ensurePostInsights(
  post: typeof posts.$inferSelect,
  key: string,
) {
  const db = getDb();
  const [existing] = await db
    .select()
    .from(postSpeciesInsights)
    .where(eq(postSpeciesInsights.postId, post.id));
  const stored =
    existing?.cacheKey === key
      ? unpackInsights(existing.payload)
      : { snapshot: null, overrides: {} };
  if (stored.snapshot && stored.snapshot.state !== "unavailable")
    return existing;
  if (
    existing?.cacheKey === key &&
    (existing.retryAfter > new Date() || existing.leaseUntil > new Date())
  )
    return existing;
  if (post.status === "unknown" || !post.species?.trim()) return existing;

  // Existing posts of the same species can supply the original source snapshot.
  // Each post keeps its own permanent compressed copy and independent edits.
  const [sibling] = await db
    .select()
    .from(postSpeciesInsights)
    .where(
      and(
        eq(postSpeciesInsights.cacheKey, key),
        isNotNull(postSpeciesInsights.payload),
        ne(postSpeciesInsights.postId, post.id),
      ),
    )
    .limit(1);
  const siblingSnapshot = sibling
    ? unpackInsights(sibling.payload).snapshot
    : null;
  const reusable =
    siblingSnapshot && siblingSnapshot.state !== "unavailable"
      ? siblingSnapshot
      : null;
  const running = pending.get(key);
  if (!reusable && !running && pending.size >= 4) return existing;
  const claim = await db.transaction(async (tx) => {
    // All reservation paths lock settings, post, then its insight record.
    const [control] = await tx
      .select()
      .from(speciesInsightSettings)
      .where(eq(speciesInsightSettings.id, 1))
      .for("update");
    const [currentPost] = await tx
      .select()
      .from(posts)
      .where(eq(posts.id, post.id))
      .for("update");
    if (
      !currentPost ||
      currentPost.status === "removed" ||
      insightTaxonKey(currentPost.species, currentPost.kingdom) !== key
    )
      return null;
    const [current] = await tx
      .select()
      .from(postSpeciesInsights)
      .where(eq(postSpeciesInsights.postId, post.id))
      .for("update");
    const data =
      current?.cacheKey === key
        ? unpackInsights(current.payload)
        : { snapshot: null, overrides: {} };
    const now = new Date();
    if (data.snapshot && data.snapshot.state !== "unavailable") return null;
    if (
      current?.cacheKey === key &&
      (current.retryAfter > now || current.leaseUntil > now)
    )
      return null;
    const day = now.toISOString().slice(0, 10);
    const used = control.budgetDay === day ? control.requestsUsed : 0;
    if (!reusable && !running) {
      if (
        !control.settings.enabled ||
        control.cooldownUntil > now ||
        used + 3 > control.settings.dailyLimit
      )
        return null;
      await tx
        .update(speciesInsightSettings)
        .set({ budgetDay: day, requestsUsed: used + 3 })
        .where(eq(speciesInsightSettings.id, 1));
    }
    const lease = new Date(Math.floor(Date.now() / 1000) * 1000 + 120000);
    const values = {
      cacheKey: key,
      payload: packInsights(data),
      revision: current?.revision || randomUUID(),
      retryAfter: epoch,
      leaseUntil: lease,
      updatedAt: now,
    };
    await tx
      .insert(postSpeciesInsights)
      .values({ postId: post.id, ...values })
      .onDuplicateKeyUpdate({ set: values });
    return { lease };
  });
  if (claim) {
    let task = reusable ? Promise.resolve(reusable) : pending.get(key);
    if (!task) {
      task = loadGbifInsights(
        post.species!.trim(),
        post.kingdom?.trim() || "",
      ).finally(() => pending.delete(key));
      pending.set(key, task);
    }
    let snapshot: InsightSnapshot;
    try {
      snapshot = await task;
    } catch (error) {
      snapshot = {
        state: "unavailable",
        scientificName: post.species!,
        fetchedAt: new Date().toISOString(),
        fields: { ...emptyInsightFields },
      };
      if (error instanceof GbifBackoff)
        await db
          .update(speciesInsightSettings)
          .set({ cooldownUntil: new Date(Date.now() + error.seconds * 1000) })
          .where(eq(speciesInsightSettings.id, 1));
    }
    // Preserve manual changes made while the external requests were in flight.
    await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(postSpeciesInsights)
        .where(eq(postSpeciesInsights.postId, post.id))
        .for("update");
      if (
        !row ||
        row.cacheKey !== key ||
        row.leaseUntil.getTime() !== claim.lease.getTime()
      )
        return;
      const data = unpackInsights(row.payload);
      await tx
        .update(postSpeciesInsights)
        .set({
          payload: packInsights({ snapshot, overrides: data.overrides }),
          retryAfter:
            snapshot.state === "unavailable"
              ? new Date(Date.now() + 6 * 3600000)
              : epoch,
          leaseUntil: epoch,
          updatedAt: new Date(),
        })
        .where(eq(postSpeciesInsights.postId, post.id));
    });
  }
  const [row] = await db
    .select()
    .from(postSpeciesInsights)
    .where(eq(postSpeciesInsights.postId, post.id));
  return row;
}
const postId = z.number().int().positive();
export const speciesInsightsRouter = createRouter({
  get: publicQuery.input(z.object({ postId })).query(async ({ input }) => {
    const db = getDb();
    const [post] = await db
      .select()
      .from(posts)
      .where(and(eq(posts.id, input.postId), ne(posts.status, "removed")))
      .limit(1);
    if (!post)
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Gönderi bulunamadı.",
      });
    await prepareSpeciesInsights();
    const key = insightTaxonKey(post.species, post.kingdom);
    const row = await ensurePostInsights(post, key);
    const stored =
      row?.cacheKey === key
        ? unpackInsights(row.payload)
        : { snapshot: null, overrides: {} };
    return {
      cacheKey: key,
      snapshot: stored.snapshot,
      overrides: stored.overrides,
      fields: {
        ...(stored.snapshot?.fields || emptyInsightFields),
        ...stored.overrides,
      },
      revision: row?.revision || null,
      overridesForOtherTaxon: Boolean(row && row.cacheKey !== key),
      status:
        post.status === "unknown" || !post.species?.trim()
          ? ("unknown" as const)
          : stored.snapshot?.state || ("waiting" as const),
      pending: Boolean(row?.cacheKey === key && row.leaseUntil > new Date()),
    };
  }),
  save: authedQuery
    .input(
      z.object({
        postId,
        cacheKey: z.string().length(64),
        revision: z.string().uuid().nullable(),
        overrides: insightOverridesSchema,
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await prepareSpeciesInsights();
      return getDb().transaction(async (tx) => {
        const [post] = await tx
          .select()
          .from(posts)
          .where(eq(posts.id, input.postId))
          .limit(1)
          .for("update");
        if (!post || post.status === "removed")
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Gönderi bulunamadı.",
          });
        if (post.authorId !== ctx.user.id && ctx.user.role !== "admin")
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "Yalnızca gönderi sahibi ve admin düzenleyebilir.",
          });
        if (insightTaxonKey(post.species, post.kingdom) !== input.cacheKey)
          throw new TRPCError({
            code: "CONFLICT",
            message: "Gönderinin türü değişmiş. Sayfayı yenileyin.",
          });
        const [previous] = await tx
          .select()
          .from(postSpeciesInsights)
          .where(eq(postSpeciesInsights.postId, post.id))
          .for("update");
        if ((previous?.revision || null) !== input.revision)
          throw new TRPCError({
            code: "CONFLICT",
            message:
              "Bilgiler başka bir oturumda değiştirildi. Sayfayı yenileyin.",
          });
        const stored =
          previous?.cacheKey === input.cacheKey
            ? unpackInsights(previous.payload)
            : { snapshot: null, overrides: {} };
        let payload: Buffer;
        try {
          payload = packInsights({ ...stored, overrides: input.overrides });
        } catch (error) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              error instanceof Error ? error.message : "Tür verisi çok büyük.",
          });
        }
        const values = {
          cacheKey: input.cacheKey,
          payload,
          revision: randomUUID(),
          updatedAt: new Date(),
        };
        await tx
          .insert(postSpeciesInsights)
          .values({
            postId: post.id,
            retryAfter: epoch,
            leaseUntil: epoch,
            ...values,
          })
          .onDuplicateKeyUpdate({ set: values });
        return { ok: true };
      });
    }),
  settings: admin.query(async () => {
    await prepareSpeciesInsights();
    const db = getDb();
    const [row] = await db
      .select()
      .from(speciesInsightSettings)
      .where(eq(speciesInsightSettings.id, 1));
    const [size] = await db
      .select({
        count: sql<number>`count(*)`,
        bytes: sql<number>`coalesce(sum(octet_length(payload)), 0)`,
      })
      .from(postSpeciesInsights);
    return {
      settings: row.settings,
      used:
        row.budgetDay === new Date().toISOString().slice(0, 10)
          ? row.requestsUsed
          : 0,
      storedPosts: Number(size.count),
      storedBytes: Number(size.bytes),
      cooldownUntil: row.cooldownUntil,
    };
  }),
  saveSettings: admin
    .input(insightSettingsSchema)
    .mutation(async ({ input }) => {
      await prepareSpeciesInsights();
      await getDb().transaction(async (tx) => {
        await tx
          .select()
          .from(speciesInsightSettings)
          .where(eq(speciesInsightSettings.id, 1))
          .for("update");
        await tx
          .update(speciesInsightSettings)
          .set({ settings: input })
          .where(eq(speciesInsightSettings.id, 1));
      });
      return { ok: true };
    }),
});

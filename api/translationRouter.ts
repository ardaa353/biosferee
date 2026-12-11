import {
  insightTaxonKey,
  prepareSpeciesInsights,
  unpackInsights,
} from "./lib/speciesInsightStore";
import { z } from "zod";
import { and, eq, ne } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  posts,
  suggestions,
  users,
  reports,
  postSpeciesInsights,
} from "../db/schema";
import { getDb } from "./queries/connection";
import { publicQuery, createRouter } from "./middleware";
import { translateContent } from "./lib/translation";
export const translationRouter = createRouter({
  get: publicQuery
    .input(
      z.object({
        kind: z.enum([
          "post",
          "suggestion",
          "bio",
          "report",
          "insight-summary",
          "insight-habitat",
          "insight-notes",
        ]),
        id: z.number().int().positive(),
        revision: z.string().max(32).optional(),
        target: z.enum(["tr", "en"]),
        preferClient: z.boolean().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      let text: string | undefined;
      if (input.kind === "post") {
        const [row] = await getDb()
          .select({ text: posts.description })
          .from(posts)
          .where(and(eq(posts.id, input.id), ne(posts.status, "removed")))
          .limit(1);
        text = row?.text;
      } else if (input.kind === "suggestion") {
        const [row] = await getDb()
          .select({ text: suggestions.note })
          .from(suggestions)
          .innerJoin(posts, eq(posts.id, suggestions.postId))
          .where(and(eq(suggestions.id, input.id), ne(posts.status, "removed")))
          .limit(1);
        text = row?.text ?? undefined;
      } else if (input.kind === "report") {
        if (!ctx.user || ctx.user.role === "user")
          throw new TRPCError({ code: "FORBIDDEN" });
        const [row] = await getDb()
          .select({ text: reports.details })
          .from(reports)
          .where(eq(reports.id, input.id))
          .limit(1);
        text = row?.text;
      } else if (input.kind.startsWith("insight-")) {
        await prepareSpeciesInsights();
        const [row] = await getDb()
          .select({
            payload: postSpeciesInsights.payload,
            cacheKey: postSpeciesInsights.cacheKey,
            species: posts.species,
            kingdom: posts.kingdom,
          })
          .from(posts)
          .innerJoin(
            postSpeciesInsights,
            eq(postSpeciesInsights.postId, posts.id),
          )
          .where(and(eq(posts.id, input.id), ne(posts.status, "removed")))
          .limit(1);
        if (row && row.cacheKey === insightTaxonKey(row.species, row.kingdom)) {
          const saved = unpackInsights(row.payload);
          const field =
            input.kind === "insight-summary"
              ? "summary"
              : input.kind === "insight-habitat"
                ? "habitat"
                : "notes";
          text = saved.overrides[field] ?? saved.snapshot?.fields[field] ?? "";
        }
      } else {
        if (!ctx.user) throw new TRPCError({ code: "UNAUTHORIZED" });
        const [row] = await getDb()
          .select({ text: users.bio })
          .from(users)
          .where(eq(users.id, input.id))
          .limit(1);
        text = row?.text;
      }
      if (text === undefined) throw new TRPCError({ code: "NOT_FOUND" });
      // Only saved, visible records can be translated; this is not an arbitrary-text proxy.
      return {
        original: text,
        ...(await translateContent(
          text,
          input.target,
          input.kind.startsWith("insight-") ? false : input.preferClient,
        )),
      };
    }),
});

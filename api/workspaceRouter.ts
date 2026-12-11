import { randomUUID } from "node:crypto";
import { z } from "zod";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { createRouter, publicQuery, authedQuery } from "./middleware";
import { getDb } from "./queries/connection";
import { workspaces, users, posts } from "../db/schema";

let ready: Promise<void> | undefined;
export function prepareWorkspaces() {
  return ready ??= getDb().execute(sql.raw("CREATE TABLE IF NOT EXISTS workspaces (id varchar(36) PRIMARY KEY, owner_id bigint unsigned NOT NULL, title varchar(160) NOT NULL, description text NOT NULL, items JSON NOT NULL, created_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP, INDEX workspace_owner_idx(owner_id)) ENGINE=InnoDB")).then(() => {}).catch(error => { ready = undefined; throw error; });
}
const id = z.object({ id: z.string().uuid() });
const content = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().max(5000),
  items: z.array(z.object({ postId: z.number().int().positive(), group: z.string().trim().max(160), note: z.string().trim().max(1000) })).max(1000),
}).refine(value => new Set(value.items.map(item => item.postId)).size === value.items.length, "Aynı gönderi iki kez eklenemez.");
export const workspaceRouter = createRouter({
  list: publicQuery.input(z.object({ ownerId: z.number().int().positive() })).query(async ({ input }) => {
    await prepareWorkspaces();
    return getDb().select({ id: workspaces.id, title: workspaces.title, description: workspaces.description, updatedAt: workspaces.updatedAt }).from(workspaces).innerJoin(users, eq(users.id, workspaces.ownerId)).where(eq(workspaces.ownerId, input.ownerId)).orderBy(desc(workspaces.updatedAt));
  }),
  get: publicQuery.input(id).query(async ({ input }) => {
    await prepareWorkspaces();
    const [result] = await getDb().select({ workspace: workspaces, owner: { id: users.id, username: users.username, firstName: users.firstName, lastName: users.lastName } }).from(workspaces).innerJoin(users, eq(users.id, workspaces.ownerId)).where(eq(workspaces.id, input.id));
    if (!result) throw new TRPCError({ code: "NOT_FOUND", message: "Çalışma alanı bulunamadı." });
    const ids = result.workspace.items.map(item => item.postId);
    const visible = ids.length ? await getDb().select({ id: posts.id }).from(posts).where(and(inArray(posts.id, ids), ne(posts.status, "removed"))) : [];
    const allowed = new Set(visible.map(post => post.id));
    return { ...result.workspace, items: result.workspace.items.filter(item => allowed.has(item.postId)), owner: result.owner };
  }),
  save: authedQuery.input(z.object({ id: z.string().uuid().optional(), content })).mutation(async ({ ctx, input }) => {
    await prepareWorkspaces();
    return getDb().transaction(async tx => {
      if (input.id) {
        const [existing] = await tx.select().from(workspaces).where(eq(workspaces.id, input.id)).for("update");
        if (!existing || existing.ownerId !== ctx.user.id) throw new TRPCError({ code: "FORBIDDEN", message: "Bu çalışma alanını düzenleyemezsiniz." });
      }
      const ids = input.content.items.map(item => item.postId);
      const visible = ids.length ? await tx.select({ id: posts.id }).from(posts).where(and(inArray(posts.id, ids), ne(posts.status, "removed"))).for("update") : [];
      if (visible.length !== ids.length) throw new TRPCError({ code: "BAD_REQUEST", message: "Seçilen gönderilerden biri kaldırılmış. Listeyi yenileyin." });
      const workspaceId = input.id ?? randomUUID();
      if (input.id) await tx.update(workspaces).set({ ...input.content, updatedAt: new Date() }).where(eq(workspaces.id, workspaceId));
      else await tx.insert(workspaces).values({ id: workspaceId, ownerId: ctx.user.id, ...input.content });
      return { id: workspaceId };
    });
  }),
  delete: authedQuery.input(id).mutation(async ({ ctx, input }) => {
    await prepareWorkspaces();
    await getDb().delete(workspaces).where(and(eq(workspaces.id, input.id), eq(workspaces.ownerId, ctx.user.id)));
    return { ok: true };
  }),
});

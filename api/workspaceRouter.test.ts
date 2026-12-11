import { beforeEach, describe, expect, it, vi } from 'vitest';
import { workspaceRouter } from './workspaceRouter';
const state = vi.hoisted(() => ({rows: [] as unknown[][], insert: vi.fn(), update: vi.fn(), execute: vi.fn(async () => {})}));
vi.mock('./queries/connection', () => {
 const query = () => {
   const rows = state.rows.shift() ?? [];
   const q = {from: () => q, innerJoin: () => q, where: () => q, orderBy: () => q, for: () => Promise.resolve(rows), then: (resolve: (value: unknown[]) => unknown) => Promise.resolve(rows).then(resolve)};
   return q;
 };
 const db = {execute: state.execute, select: query, transaction: async (fn: (db: unknown) => unknown) => fn(db), insert: () => ({values: state.insert}), update: () => ({set: state.update}), delete: () => ({where: vi.fn()})};
 return {getDb: () => db};
});
const id = '00000000-0000-4000-8000-000000000001';
const content = {title: 'Ders', description: '', items: [{postId: 7, group: 'Bitkiler', note: 'Yaprak'}]};
const caller = (user?: {id: number; role: string}) => workspaceRouter.createCaller({req: new Request('https://example.com'), resHeaders: new Headers(), user} as never);
beforeEach(() => {state.rows = []; state.insert.mockReset();});
describe('workspaces', () => {
 it('requires authentication to save', async () => {await expect(caller().save({content})).rejects.toMatchObject({code: 'UNAUTHORIZED'}); expect(state.insert).not.toHaveBeenCalled();});
 it('rejects edits by a different owner', async () => {state.rows = [[{ownerId: 2}]]; await expect(caller({id: 1, role: 'user'}).save({id, content})).rejects.toMatchObject({code: 'FORBIDDEN'});});
 it('rejects a removed or missing selected post', async () => {state.rows = [[]]; await expect(caller({id: 1, role: 'user'}).save({content})).rejects.toMatchObject({code: 'BAD_REQUEST'}); expect(state.insert).not.toHaveBeenCalled();});
 it('persists order, group and note with the current owner', async () => {state.rows = [[{id: 7}]]; const result = await caller({id: 1, role: 'user'}).save({content}); expect(result.id).toMatch(/^[0-9a-f-]{36}$/); expect(state.insert).toHaveBeenCalledWith(expect.objectContaining({...content, ownerId: 1}));});
 it('rejects duplicate selections', async () => {await expect(caller({id: 1, role: 'user'}).save({content: {...content, items: [...content.items, ...content.items]}})).rejects.toMatchObject({code: 'BAD_REQUEST'});});
 it('lets anonymous visitors read a workspace and filters removed posts', async () => {state.rows = [[{workspace: {...content, id, ownerId: 1}, owner: {id: 1}}], []]; const result = await caller().get({id}); expect(result.title).toBe('Ders'); expect(result.items).toEqual([]);});
});

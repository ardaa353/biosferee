import { prepareAccountSecurity } from "./lib/accountSecurity";
import { prepareSpeciesInsights } from "./lib/speciesInsightStore";
import { defaultInsightSettings } from "../contracts/speciesInsights";
import type { Hono } from 'hono';
import type { HttpBindings } from '@hono/node-server';
import { bodyLimit } from 'hono/body-limit';
import { createPool, type RowDataPacket, type PoolConnection } from 'mysql2/promise';
import { createHash, randomUUID } from 'node:crypto';
import { BlobReader, BlobWriter, TextReader, TextWriter, ZipReader, ZipWriter } from '@zip.js/zip.js';
import { z } from 'zod';
import { and, eq, gt } from 'drizzle-orm';
import { sessions, users } from '../db/schema';
import { getDb } from './queries/connection';
import { mysqlOptions } from './queries/mysqlOptions';
import { prepareWorkspaces } from './workspaceRouter';
import { cloudResourceType, isCloudinaryMediaUrl, signedImageUpload } from './lib/cloudImages';
import { beginRestore, endRestore, waitForOtherActivity } from './lib/maintenance';
const MAX_BYTES = 256 * 1024 * 1024;
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const ident = (value: string) => { if (!/^[A-Za-z0-9_]+$/.test(value)) throw new Error('Geçersiz tablo veya sütun adı.'); return '`' + value + '`'; };
const scalar = z.union([z.string(), z.number().finite(), z.boolean(), z.null(), z.record(z.string(), z.unknown()), z.array(z.unknown())]);
const manifestSchema = z.object({
  format: z.literal('biosfere-full-backup'), version: z.literal(1), exportedAt: z.string(), binaryEncoding: z.literal('base64').optional(),
  tables: z.array(z.object({name: z.string(), columns: z.array(z.object({name: z.string(), type: z.string()})), rows: z.array(z.record(z.string(), scalar))})).max(100),
  media: z.array(z.object({url: z.string().url(), path: z.string().regex(/^media\/[0-9]+$/), sha256: z.string().length(64), type: z.enum(['image', 'video'])})),
});
type Manifest = z.infer<typeof manifestSchema>;
async function schema(connection: PoolConnection) {
  const [tables] = await connection.query<RowDataPacket[]>('SHOW FULL TABLES WHERE Table_type = "BASE TABLE"');
  const result: {name: string; columns: {name: string; type: string}[]}[] = [];
  for (const row of tables) {
    const name = String(Object.values(row)[0]);
    const [columns] = await connection.query<RowDataPacket[]>('SHOW COLUMNS FROM ' + ident(name));
    result.push({name, columns: columns.map(column => ({name: String(column.Field), type: String(column.Type)}))});
  }
  return result.sort((a, b) => a.name.localeCompare(b.name));
}
function compareSchema(actual: Awaited<ReturnType<typeof schema>>, expected: Manifest['tables']) {
  const normalized = expected.map(({name, columns}) => ({name, columns})).sort((a, b) => a.name.localeCompare(b.name));
  if (JSON.stringify(actual) !== JSON.stringify(normalized)) throw new Error('Yedek ile bu kurulumun tablo/sütun yapıları farklı. Aynı uygulama sürümünü kullanın.');
}
async function limitedFetch(url: string) {
  const response = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(60000)});
  if (!response.ok || !response.body) throw new Error('Yedekteki bir medya dosyası indirilemedi: HTTP ' + response.status);
  const reader = response.body.getReader(); const parts: Uint8Array[] = []; let size = 0;
  while (true) { const {done, value} = await reader.read(); if (done) break; size += value.byteLength; if (size > MAX_BYTES) { await reader.cancel(); throw new Error('Medya dosyası 256 MiB sınırını aşıyor.'); } parts.push(value); }
  return new Blob(parts.map(part => new Uint8Array(part)));
}
function replaceUrls(value: unknown, map: Map<string, string>): unknown {
  if (typeof value === 'string') return map.get(value) ?? value;
  if (Array.isArray(value)) return value.map(item => replaceUrls(item, map));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, replaceUrls(item, map)]));
  return value;
}
export function registerFullBackup(app: Hono<{Bindings: HttpBindings}>) {
  app.use('/api/full-backup/*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    const token = c.req.header('authorization')?.replace(/^Bearer\s+/i, '');
    if (!token) return c.json({error: 'Giriş yapmalısınız.'}, 401);
    const [row] = await getDb().select({role: users.role}).from(sessions).innerJoin(users, eq(sessions.userId, users.id)).where(and(eq(sessions.token, token), gt(sessions.expiresAt, new Date()))).limit(1);
    if (row?.role !== 'admin') return c.json({error: 'Yalnızca admin tam yedek alabilir veya geri yükleyebilir.'}, 403);
    await next();
  });
  app.get('/api/full-backup/export', async c => {
    await prepareWorkspaces();
    await prepareSpeciesInsights();
    await prepareAccountSecurity();
    const pool = createPool({...mysqlOptions(process.env.DATABASE_URL!, process.env.DATABASE_CA_CERT), dateStrings: true, supportBigNumbers: true, bigNumberStrings: true});
    const connection = await pool.getConnection();
    try {
      const tables = await schema(connection);
      await connection.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
      await connection.beginTransaction();
      const manifest: Manifest = {format: 'biosfere-full-backup', version: 1, exportedAt: new Date().toISOString(), binaryEncoding: 'base64', tables: [], media: []};
      for (const table of tables) {
        const [rows] = await connection.query<RowDataPacket[]>('SELECT * FROM ' + ident(table.name));
        manifest.tables.push({...table, rows: (['account_security_challenges', 'account_security_limits'].includes(table.name) ? [] : rows).map(row => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, Buffer.isBuffer(value) ? value.toString('base64') : value])))});
      }
      await connection.commit();
      const urls = new Set<string>();
      for (const table of manifest.tables) for (const row of table.rows) {
        const url = table.name === 'post_images' ? row.file_key : table.name === 'users' ? row.avatar_key : null;
        if (typeof url === 'string' && url) { if (!isCloudinaryMediaUrl(url)) throw new Error('Desteklenmeyen medya adresi var; eksik yedek oluşturulmadı.'); urls.add(url); }
      }
      const writer = new ZipWriter(new BlobWriter('application/zip'), {useWebWorkers: false}); let size = 0;
      for (const url of urls) {
        const blob = await limitedFetch(url); size += blob.size;
        if (size > MAX_BYTES) throw new Error('Tam yedek bu sürümün 256 MiB sınırını aşıyor.');
        const path = 'media/' + manifest.media.length;
        manifest.media.push({url, path, type: cloudResourceType(url)!, sha256: hash(new Uint8Array(await blob.arrayBuffer()))});
        await writer.add(path, new BlobReader(blob), {level: 0});
      }
      const json = JSON.stringify(manifest); size += Buffer.byteLength(json);
      if (size > MAX_BYTES) throw new Error('Tam yedek 256 MiB sınırını aşıyor.');
      await writer.add('full-backup.json', new TextReader(json));
      const archive = await writer.close();
      c.header('Content-Disposition', 'attachment; filename="biosfere-full-' + Date.now() + '.zip"');
      c.header('Content-Type', 'application/zip');
      return c.body(new Uint8Array(await archive.arrayBuffer()));
    } catch (error) { await connection.rollback(); return c.json({error: error instanceof Error ? error.message : 'Yedek alınamadı.'}, 400); }
    finally { connection.release(); await pool.end(); }
  });
  app.post('/api/full-backup/restore', bodyLimit({maxSize: MAX_BYTES + 1024 * 1024}), async c => {
    if (c.req.header('x-confirm-restore') !== 'RESTORE') return c.json({error: 'Geri yükleme onayı gerekli.'}, 400);
    let started = false;
    const reader = new ZipReader(new BlobReader(new Blob([await c.req.arrayBuffer()])), {useWebWorkers: false});
    try {
      beginRestore(); started = true;
      await waitForOtherActivity();
      const entries = await reader.getEntries();
      const names = entries.map(entry => entry.filename);
      if (new Set(names).size !== names.length || entries.reduce((sum, entry) => sum + entry.uncompressedSize, 0) > MAX_BYTES) throw new Error('Arşiv boyutu veya dosya listesi geçersiz.');
      const data = entries.find(entry => entry.filename === 'full-backup.json');
      if (!data || !('getData' in data) || data.uncompressedSize > 64 * 1024 * 1024) throw new Error('Tam yedek manifesti bulunamadı veya çok büyük.');
      const manifest = manifestSchema.parse(JSON.parse(await data.getData(new TextWriter())));
      if (new Set(manifest.tables.map(table => table.name)).size !== manifest.tables.length) throw new Error('Yinelenen tablolar var.');
      if (!manifest.tables.find(table => table.name === 'users')?.rows.some(row => row.role === 'admin')) throw new Error('Yedekte admin hesabı yok.');
      if (new Set(manifest.media.map(item => item.url)).size !== manifest.media.length || new Set(manifest.media.map(item => item.path)).size !== manifest.media.length) throw new Error('Yinelenen medya kayıtları var.');
      for (const table of manifest.tables) for (const row of table.rows) {
        if (Object.keys(row).some(key => !table.columns.some(column => column.name === key))) throw new Error('Yedekte bilinmeyen sütun var.');
        const url = table.name === 'post_images' ? row.file_key : table.name === 'users' ? row.avatar_key : null;
        if (typeof url === 'string' && url && !manifest.media.some(item => item.url === url)) throw new Error('Yedekte eksik medya kaydı var.');
      }
      const blobs = new Map<string, Blob>();
      for (const media of manifest.media) {
        const entry = entries.find(entry => entry.filename === media.path);
        if (!entry || !('getData' in entry)) throw new Error('Yedekte eksik medya dosyası var.');
        const blob = await entry.getData(new BlobWriter());
        if (hash(new Uint8Array(await blob.arrayBuffer())) !== media.sha256) throw new Error('Medya doğrulaması başarısız.');
        blobs.set(media.path, blob);
      }
      await prepareWorkspaces();
    await prepareSpeciesInsights();
    await prepareAccountSecurity();
      const pool = createPool({...mysqlOptions(process.env.DATABASE_URL!, process.env.DATABASE_CA_CERT), dateStrings: true});
      const connection = await pool.getConnection();
      try {
        const actual = await schema(connection);
        // Older backups predate these optional tables. Restore them empty,
        // with default settings, instead of carrying over data from this site.
        for (const table of actual.filter(table => ['species_insight_settings', 'post_species_insights', 'account_security_challenges', 'account_security_limits'].includes(table.name))) {
          if (!manifest.tables.some(saved => saved.name === table.name)) manifest.tables.push({...table, rows: table.name === 'species_insight_settings' ? [{id: 1, settings: defaultInsightSettings, budget_day: '', requests_used: 0, cooldown_until: '2000-01-01 00:00:00'}] : []});
        }
        // Verification codes and counters never survive a backup restore.
        for (const table of manifest.tables) if (["account_security_challenges", "account_security_limits"].includes(table.name)) table.rows = [];
        compareSchema(actual, manifest.tables);
        const replacements = new Map<string, string>();
        const restoreId = randomUUID();
        for (const [index, media] of manifest.media.entries()) {
          const upload = signedImageUpload('biosfere/restored/' + restoreId + '/' + index, media.type);
          const form = new FormData(); for (const [key, value] of Object.entries(upload.fields)) form.set(key, value);
          form.set('file', blobs.get(media.path)!, 'asset');
          const response = await fetch(upload.url, {method: 'POST', body: form, signal: AbortSignal.timeout(media.type === 'video' ? 600000 : 120000)});
          const result = await response.json() as {secure_url?: string};
          if (!response.ok || !result.secure_url || !isCloudinaryMediaUrl(result.secure_url)) throw new Error('Medya geri yüklenemedi; veritabanı değiştirilmedi.');
          replacements.set(media.url, result.secure_url);
        }
        await connection.query('SET FOREIGN_KEY_CHECKS = 0');
        await connection.beginTransaction();
        try {
          for (const table of manifest.tables) await connection.query('DELETE FROM ' + ident(table.name));
          for (const table of manifest.tables) for (const source of table.rows) {
            const row = replaceUrls(source, replacements) as Record<string, unknown>;
            const columns = table.columns.filter(column => Object.hasOwn(row, column.name));
            const values = columns.map(column => { const value = row[column.name]; if (/^(varbinary|binary|tinyblob|blob|mediumblob|longblob)/i.test(column.type) && manifest.binaryEncoding === 'base64' && typeof value === 'string') { const bytes = Buffer.from(value, 'base64'); if (bytes.toString('base64') !== value) throw new Error('Geçersiz ikili veri.'); return bytes; } if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value; if (typeof value === 'object') return JSON.stringify(value); throw new Error('Geçersiz sütun değeri.'); });
            await connection.execute('INSERT INTO ' + ident(table.name) + ' (' + columns.map(column => ident(column.name)).join(',') + ') VALUES (' + columns.map(() => '?').join(',') + ')', values);
          }
          await connection.commit();
        } catch (error) { await connection.rollback(); throw error; }
        finally { await connection.query('SET FOREIGN_KEY_CHECKS = 1'); }
        return c.json({ok: true, tables: manifest.tables.length, media: manifest.media.length});
      } finally { connection.release(); await pool.end(); }
    } catch (error) { return c.json({error: error instanceof Error ? error.message : 'Geri yükleme başarısız.'}, 400); }
    finally { try { await reader.close(); } finally { if (started) endRestore(); } }
  });
}

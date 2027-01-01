import { Elysia } from 'elysia';

import { HttpError, isUuid, requireTree, requireUser, str } from '../lib/access';
import { auditFor, lockTree, resolveActor } from '../lib/audit';
import { auth } from '../lib/auth';
import { isCombinedTree } from '../lib/combined';
import { pool, transaction } from '../lib/db';
import { deleteStoredMedia } from '../lib/files';
import { getObject, mediaObjectKey, putObject, storageEnabled } from '../lib/storage';
import { createTree } from './trees';

const FORMAT = 'belong-backup';

// Tables in dependency order. `refs` are columns holding ids that must be remapped on restore.
const TABLES: { name: string; where: string; columns: string; refs: string[] }[] = [
  {
    name: 'persons',
    where: 'organization_id = $1 AND deleted_at IS NULL',
    columns:
      'id uuid, first_name text, last_name text, gender text, birth_date text, death_date text, bio text, avatar_url text, is_deceased boolean, metadata jsonb, created_at timestamptz',
    refs: [],
  },
  {
    name: 'relationships',
    where: `organization_id = $1 AND deleted_at IS NULL
      AND person_a_id IN (SELECT id FROM persons WHERE organization_id = $1 AND deleted_at IS NULL)
      AND person_b_id IN (SELECT id FROM persons WHERE organization_id = $1 AND deleted_at IS NULL)`,
    columns: 'id uuid, person_a_id uuid, person_b_id uuid, type text, metadata jsonb',
    refs: ['person_a_id', 'person_b_id'],
  },
  {
    name: 'tree_fields',
    where: 'organization_id = $1',
    columns: 'id uuid, key text, label text, hint text, position integer, created_at timestamptz',
    refs: [],
  },
  {
    name: 'sources',
    where: `organization_id = $1 AND person_id IN
      (SELECT id FROM persons WHERE organization_id = $1 AND deleted_at IS NULL)`,
    columns: 'id uuid, person_id uuid, title text, url text, note text, created_at timestamptz',
    refs: ['person_id'],
  },
  {
    name: 'memories',
    where: 'organization_id = $1',
    columns:
      'id uuid, type text, title text, date text, body text, pinned boolean, created_at timestamptz',
    refs: [],
  },
  {
    name: 'memory_people',
    where:
      'person_id IN (SELECT id FROM persons WHERE organization_id = $1 AND deleted_at IS NULL)',
    columns: 'memory_id uuid, person_id uuid',
    refs: ['memory_id', 'person_id'],
  },
  {
    name: 'places',
    where: 'organization_id = $1',
    columns: 'id uuid, name text, address text, notes text, created_at timestamptz',
    refs: [],
  },
  {
    name: 'residences',
    where:
      'person_id IN (SELECT id FROM persons WHERE organization_id = $1 AND deleted_at IS NULL)',
    columns: 'id uuid, place_id uuid, person_id uuid, from_date text, to_date text',
    refs: ['place_id', 'person_id'],
  },
  {
    name: 'media',
    where: `organization_id = $1 AND deleted_at IS NULL AND (person_id IS NULL
      OR person_id IN (SELECT id FROM persons WHERE organization_id = $1 AND deleted_at IS NULL))`,
    columns:
      'id uuid, person_id uuid, memory_id uuid, name text, mime text, size integer, data text, storage_key text',
    refs: ['person_id', 'memory_id'],
  },
  {
    name: 'tree_layouts',
    where: 'organization_id = $1',
    columns: 'layout_mode text, node_positions jsonb',
    refs: [],
  },
];

const names = (columns: string) => columns.split(', ').map((c) => c.split(' ')[0]);
const hasTree = (table: string) => !['memory_people', 'residences'].includes(table);

export const backupRoutes = new Elysia({ prefix: '/api/trees' })
  .get('/:id/backup', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'member');
    if (await isCombinedTree(treeId)) {
      throw new HttpError(400, 'Combined trees are live views. Back up the source trees instead.');
    }
    const { rows } = await pool.query(`SELECT name, description FROM organization WHERE id = $1`, [
      treeId,
    ]);
    const backup: Record<string, unknown> = { format: FORMAT, version: 1, tree: rows[0] };
    for (const t of TABLES) {
      const columns = names(t.columns)
        .filter((c) => c !== 'storage_key')
        .map((c) => (c === 'data' ? `encode(data, 'base64') AS data` : c));
      const select = t.name === 'media' ? [...columns, 'storage_key'] : columns;
      const result = await pool.query(
        `SELECT ${select.join(', ')} FROM ${t.name} WHERE ${t.where}`,
        [treeId],
      );
      if (t.name === 'media') {
        for (const row of result.rows) {
          if (row.storage_key) {
            const bytes = await getObject(row.storage_key);
            if (!bytes) throw new HttpError(500, `Media file ${row.id} is missing from storage`);
            row.data = Buffer.from(bytes).toString('base64');
          }
          delete row.storage_key;
        }
      }
      backup[t.name] = result.rows;
    }
    return backup;
  })
  .post('/restore', async (context) => {
    await requireUser(context);
    const actor = await resolveActor(context.request);
    const backup = (context.body ?? {}) as Record<string, any>;
    if (backup.format !== FORMAT || backup.version !== 1) {
      throw new HttpError(400, 'This is not a Belong backup file');
    }
    const tables = TABLES.map((t) => ({ ...t, rows: (backup[t.name] ?? []) as any[] }));
    if (tables.some((t) => !Array.isArray(t.rows))) throw new HttpError(400, 'Backup is damaged');

    // Fresh ids, so a backup can be restored next to the tree it came from.
    const ids = new Map<string, string>();
    for (const t of tables) {
      for (const row of t.rows) if (isUuid(row.id)) ids.set(row.id, crypto.randomUUID());
    }
    const remap = (table: (typeof tables)[number], row: any) => {
      const next = { ...row };
      if (row.id) next.id = ids.get(row.id);
      for (const ref of table.refs) {
        if (row[ref] == null) continue;
        next[ref] = ids.get(row[ref]);
        if (!next[ref]) throw new HttpError(400, 'Backup is damaged');
      }
      if (typeof row.avatar_url === 'string') {
        next.avatar_url = row.avatar_url.replace(
          /^\/api\/media\/(.+)$/,
          (_: string, id: string) => `/api/media/${ids.get(id) ?? id}`,
        );
      }
      if (row.node_positions) {
        next.node_positions = Object.fromEntries(
          Object.entries(row.node_positions).flatMap(([id, pos]) =>
            ids.has(id) ? [[ids.get(id), pos]] : [],
          ),
        );
      }
      if (table.name === 'media') next.storage_key = null;
      return next;
    };
    const rowsByTable = tables.map((t) => t.rows.map((row) => remap(t, row)));

    const name = str(backup.tree?.name, 200) || 'Restored tree';
    const org = await createTree(context.request.headers, name, str(backup.tree?.description));
    const uploadedKeys: string[] = [];
    try {
      if (storageEnabled()) {
        const mediaIndex = tables.findIndex((t) => t.name === 'media');
        for (const row of rowsByTable[mediaIndex] ?? []) {
          if (typeof row.data === 'string' && row.data.length > 0) {
            const bytes = new Uint8Array(Buffer.from(row.data, 'base64'));
            const key = mediaObjectKey(org.id, row.id);
            await putObject(key, bytes, row.mime);
            uploadedKeys.push(key);
            row.storage_key = key;
            row.data = null;
          }
        }
      }
      await transaction(async (db) => {
        await lockTree(db, org.id);
        for (const [i, t] of tables.entries()) {
          const columns = names(t.columns);
          const select = columns.map((c) =>
            c === 'data' ? `CASE WHEN data IS NULL THEN NULL ELSE decode(data, 'base64') END` : c,
          );
          await db.query(
            `INSERT INTO ${t.name} (${hasTree(t.name) ? 'organization_id, ' : ''}${columns.join(', ')})
             SELECT ${hasTree(t.name) ? '$2, ' : ''}${select.join(', ')} FROM jsonb_to_recordset($1::jsonb) AS t(${t.columns})`,
            hasTree(t.name)
              ? [JSON.stringify(rowsByTable[i]), org.id]
              : [JSON.stringify(rowsByTable[i])],
          );
        }
        await auditFor(context, org.id, 'backup.restore', {
          db,
          actor,
          entityType: 'tree',
          entityId: org.id,
          summary: `restored a backup as “${org.name}”`,
          metadata: { source_format: FORMAT, source_version: backup.version },
        });
      });
    } catch (err) {
      await deleteStoredMedia(uploadedKeys);
      await auth.api
        .deleteOrganization({
          body: { organizationId: org.id },
          headers: context.request.headers,
        })
        .catch(() => {});
      if (err instanceof HttpError) throw err;
      throw new HttpError(400, 'Backup is damaged');
    }
    return { id: org.id, name: org.name };
  });

import { Elysia } from 'elysia';

import { HttpError, requireTree, requireUser, str } from '../lib/access';
import { auditFor, lockTree, resolveActor } from '../lib/audit';
import { auth } from '../lib/auth';
import {
  aggregateCombined,
  assertCombinedCanPublish,
  isCombinedTree,
  markCombinedTree,
  privatizeDependentCombinedTrees,
  treeSourceDetails,
  validateCombinedSourceIds,
  withVisibilityLock,
} from '../lib/combined';
import { pool, transaction } from '../lib/db';
import { deleteImagesForOwner, deleteStoredMedia, treeMediaKeys } from '../lib/files';
import { listTreeFields, listTreeSources } from './extras';
import { listTreeMedia, listTreeMemories, listTreePlaces } from './family';
import { listTreePersons, listTreeRelationships } from './persons';

export const toTree = (o: any) => ({
  id: o.id,
  name: o.name,
  slug: o.slug,
  description: o.description ?? '',
  cover_image: o.coverImage ?? '',
  is_public: o.isPublic ?? false,
  created_at: o.createdAt,
  updated_at: o.updated_at ?? o.createdAt,
  person_count: o.person_count ?? 0,
  member_count: o.member_count ?? 1,
  kind: o.is_combined ? ('combined' as const) : ('standard' as const),
  source_count: o.source_count ?? 0,
});

export const TREE_QUERY = `
  SELECT o.*,
    (SELECT count(*)::int FROM persons p WHERE p.organization_id = o.id AND p.deleted_at IS NULL) AS person_count,
    (SELECT count(*)::int FROM member x WHERE x."organizationId" = o.id) AS member_count,
    EXISTS (SELECT 1 FROM combined_trees c WHERE c.organization_id = o.id) AS is_combined,
    (SELECT count(*)::int FROM combined_tree_sources s WHERE s.organization_id = o.id) AS source_count,
    greatest(o."createdAt",
      (SELECT max(p.updated_at) FROM persons p WHERE p.organization_id = o.id),
      (SELECT max(e.updated_at) FROM memories e WHERE e.organization_id = o.id)) AS updated_at
  FROM organization o`;

function latest(...stamps: (string | null | undefined)[]) {
  return stamps
    .filter((s): s is string => !!s)
    .reduce((best, stamp) => (new Date(stamp) > new Date(best) ? stamp : best));
}

/** Fills a combined tree's people count and freshness from its live merged view. */
export function withCombinedStats(tree: any, data: { persons: any[]; memories: any[] }) {
  tree.person_count = data.persons.length;
  tree.updated_at = latest(
    tree.updated_at,
    ...data.persons.map((p) => p.updated_at),
    ...data.memories.map((m) => m.updated_at),
  );
  return tree;
}

export async function treeLayout(treeId: string) {
  const { rows } = await pool.query(
    `SELECT layout_mode, node_positions FROM tree_layouts WHERE organization_id = $1 ORDER BY updated_at DESC`,
    [treeId],
  );
  return {
    layout_mode: rows[0]?.layout_mode ?? 'TB',
    node_positions: rows[0]?.node_positions ?? {},
    layouts: Object.fromEntries(rows.map((r) => [r.layout_mode, r.node_positions])),
  };
}

export async function treeDetail(
  context: { request: Request },
  treeId: string,
  role?: string | null,
  withStats = true,
) {
  const { rows } = await pool.query(`${TREE_QUERY} WHERE o.id = $1`, [treeId]);
  if (rows.length === 0) throw new HttpError(404, 'Tree not found');
  const tree: Record<string, any> = { ...toTree(rows[0]), user_role: role ?? 'public' };
  if (tree.kind === 'combined') {
    tree.sources = await treeSourceDetails(context, treeId, role);
    if (withStats) withCombinedStats(tree, await aggregateCombined(context, treeId));
  }
  return tree;
}

export async function createTree(headers: Headers, name: string, description: string) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return auth.api.createOrganization({
    body: {
      name,
      slug: `${base}-${crypto.randomUUID().slice(0, 8)}`,
      description,
      coverImage: '',
      isPublic: false,
    },
    headers,
  });
}

export const treeRoutes = new Elysia({ prefix: '/api/trees' })
  .get('/', async (context) => {
    const user = await requireUser(context);
    const { rows } = await pool.query(
      `SELECT t.*, m.role FROM (${TREE_QUERY}) t JOIN member m ON m."organizationId" = t.id
       WHERE m."userId" = $1 ORDER BY t.updated_at DESC`,
      [user.id],
    );
    const stats = new URL(context.request.url).searchParams.get('stats') !== '0';
    const trees = await Promise.all(
      rows.map(async (r) => {
        const tree: Record<string, any> = { ...toTree(r), user_role: r.role };
        if (stats && tree.kind === 'combined') {
          withCombinedStats(tree, await aggregateCombined(context, tree.id));
        }
        return tree;
      }),
    );
    trees.sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
    return {
      owned: trees.filter((t) => t.user_role === 'owner'),
      shared: trees.filter((t) => t.user_role !== 'owner'),
    };
  })
  .post('/', async (context) => {
    await requireUser(context);
    const actor = await resolveActor(context.request);
    const body = (context.body ?? {}) as {
      name?: string;
      description?: string;
      source_tree_ids?: unknown;
    };
    const name = str(body.name, 200);
    if (!name) throw new HttpError(400, 'Tree name is required');
    const description = str(body.description);
    if (body.source_tree_ids !== undefined) {
      const sourceIds = await validateCombinedSourceIds(context, body.source_tree_ids);
      const org = await createTree(context.request.headers, name, description);
      try {
        await transaction(async (db) => markCombinedTree(org.id, sourceIds, db));
      } catch (err) {
        await auth.api
          .deleteOrganization({
            body: { organizationId: org.id },
            headers: context.request.headers,
          })
          .catch(() => {});
        throw err;
      }
      await auditFor(context, org.id, 'tree.create', {
        actor,
        entityType: 'tree',
        entityId: org.id,
        summary: `created combined tree “${name}”`,
        changes: { name: ['', name], description: ['', description], is_public: [false, false] },
        metadata: { kind: 'combined', source_tree_ids: sourceIds },
      });
      return treeDetail(context, org.id, 'owner');
    }
    const org = await createTree(context.request.headers, name, description);
    await auditFor(context, org.id, 'tree.create', {
      actor,
      entityType: 'tree',
      entityId: org.id,
      summary: `created tree “${name}”`,
      changes: { name: ['', name], description: ['', description], is_public: [false, false] },
      metadata: { kind: 'standard' },
    });
    return toTree(org);
  })
  .get('/:id/bootstrap', async (context) => {
    const treeId = context.params.id;
    const { role } = await requireTree(context, treeId, 'read');
    if (await isCombinedTree(treeId)) {
      const [tree, data] = await Promise.all([
        treeDetail(context, treeId, role, false),
        aggregateCombined(context, treeId),
      ]);
      return { tree: withCombinedStats(tree, data), ...data };
    }
    const [tree, persons, relationships, memories, places, media, fields, sources, layout] =
      await Promise.all([
        treeDetail(context, treeId, role, false),
        listTreePersons(treeId),
        listTreeRelationships(treeId),
        listTreeMemories(treeId),
        listTreePlaces(treeId),
        listTreeMedia(treeId),
        listTreeFields(treeId),
        listTreeSources(treeId),
        treeLayout(treeId),
      ]);
    return { tree, persons, relationships, memories, places, media, fields, sources, layout };
  })
  .get('/:id', async (context) => {
    const { role } = await requireTree(context, context.params.id, 'read');
    const stats = new URL(context.request.url).searchParams.get('stats') !== '0';
    return treeDetail(context, context.params.id, role, stats);
  })
  .put('/:id', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'owner');
    const actor = await resolveActor(context.request);
    const body = context.body as {
      name?: string;
      description?: string;
      cover_image?: string;
      is_public?: boolean;
    };

    const before = (
      await pool.query(
        `SELECT name, description, "coverImage" AS "coverImage", "isPublic" AS "isPublic"
         FROM organization WHERE id = $1`,
        [treeId],
      )
    ).rows[0];

    const updateData: Record<string, unknown> = {};
    if (body.name !== undefined) updateData.name = body.name.trim();
    if (body.description !== undefined) updateData.description = body.description.trim();
    if (body.cover_image !== undefined) updateData.coverImage = body.cover_image;
    if (body.is_public !== undefined) updateData.isPublic = body.is_public;

    const apply = async () => {
      if (body.is_public === true) await assertCombinedCanPublish(treeId, true);
      const org = await auth.api.updateOrganization({
        body: {
          organizationId: treeId,
          data: updateData,
        },
        headers: context.request.headers,
      });
      if (!org) throw new HttpError(404, 'Tree not found');
      if (body.is_public === false) await privatizeDependentCombinedTrees(treeId);
    };
    if (body.is_public !== undefined) await withVisibilityLock(apply);
    else await apply();

    const changes: Record<string, unknown> = {};
    if (updateData.name !== undefined && updateData.name !== before?.name)
      changes.name = [before?.name ?? '', updateData.name];
    if (updateData.description !== undefined && updateData.description !== before?.description)
      changes.description = [before?.description ?? '', updateData.description];
    if (updateData.coverImage !== undefined && updateData.coverImage !== before?.coverImage)
      changes.cover_image = [before?.coverImage ?? '', updateData.coverImage];
    if (updateData.isPublic !== undefined && updateData.isPublic !== before?.isPublic)
      changes.is_public = [!!before?.isPublic, !!updateData.isPublic];
    if (Object.keys(changes).length > 0) {
      await auditFor(context, treeId, 'tree.update', {
        actor,
        entityType: 'tree',
        entityId: treeId,
        summary: 'updated tree settings',
        changes,
      });
    }

    return treeDetail(context, treeId, 'owner');
  })
  .delete('/:id', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'owner');
    const actor = await resolveActor(context.request);
    const mediaKeys = await treeMediaKeys(treeId);
    const { rows } = await pool.query(`SELECT name, "coverImage" FROM organization WHERE id = $1`, [
      treeId,
    ]);
    const treeName = rows[0]?.name ?? 'a tree';
    await auth.api.deleteOrganization({
      body: { organizationId: treeId },
      headers: context.request.headers,
    });
    await deleteStoredMedia(mediaKeys);
    await deleteImagesForOwner({ type: 'tree', id: treeId }).catch(() => {});
    await auditFor(context, treeId, 'tree.delete', {
      actor,
      entityType: 'tree',
      entityId: treeId,
      summary: `deleted tree “${treeName}”`,
      version: false,
      metadata: { name: treeName },
    });
    return { success: true };
  })
  .get('/:id/layout', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'read');
    if (await isCombinedTree(treeId)) {
      return { layout_mode: 'TB', node_positions: {}, layouts: {} };
    }
    return treeLayout(treeId);
  })
  .put('/:id/layout', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'write');
    const actor = await resolveActor(context.request);

    const body = context.body as {
      layout_mode?: string;
      node_positions?: Record<string, { x: number; y: number }>;
    };

    const mode = body.layout_mode ?? 'TB';
    const positions = body.node_positions ?? {};

    if (!['TB', 'LR', 'FREE'].includes(mode)) {
      throw new HttpError(400, 'Invalid layout_mode');
    }

    await transaction(async (db) => {
      await lockTree(db, treeId);
      const previous = await db.query(
        `SELECT layout_mode, node_positions, updated_at FROM tree_layouts
         WHERE organization_id = $1 ORDER BY updated_at DESC`,
        [treeId],
      );
      const activeMode = previous.rows[0]?.layout_mode ?? null;
      const target = previous.rows.find((row) => row.layout_mode === mode);
      await db.query(
        `INSERT INTO tree_layouts (organization_id, layout_mode, node_positions, updated_at)
         VALUES ($1, $2, $3, now())
         ON CONFLICT (organization_id, layout_mode)
         DO UPDATE SET node_positions = $3, updated_at = now()`,
        [treeId, mode, JSON.stringify(positions)],
      );
      const before = target?.node_positions ?? {};
      const changed = activeMode !== mode || JSON.stringify(before) !== JSON.stringify(positions);
      if (changed) {
        await auditFor(context, treeId, 'layout.update', {
          db,
          actor,
          entityType: 'tree',
          entityId: treeId,
          summary: `saved the ${mode} layout`,
          changes: {
            layout_mode: [activeMode ?? '', mode],
            nodes_moved: [Object.keys(before).length, Object.keys(positions).length],
          },
          metadata: { layout_mode: mode },
        });
      }
    });

    return { layout_mode: mode, node_positions: positions };
  });

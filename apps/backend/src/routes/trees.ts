import { Elysia } from 'elysia';

import { HttpError, requireTree, requireUser, str } from '../lib/access';
import { auth } from '../lib/auth';
import { pool } from '../lib/db';

const toTree = (o: any) => ({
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
});

const TREE_QUERY = `
  SELECT o.*,
    (SELECT count(*)::int FROM persons p WHERE p.organization_id = o.id AND p.deleted_at IS NULL) AS person_count,
    (SELECT count(*)::int FROM member x WHERE x."organizationId" = o.id) AS member_count,
    greatest(o."createdAt",
      (SELECT max(p.updated_at) FROM persons p WHERE p.organization_id = o.id),
      (SELECT max(e.updated_at) FROM memories e WHERE e.organization_id = o.id)) AS updated_at
  FROM organization o`;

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
    const trees = rows.map((r) => ({ ...toTree(r), user_role: r.role }));
    return {
      owned: trees.filter((t) => t.user_role === 'owner'),
      shared: trees.filter((t) => t.user_role !== 'owner'),
    };
  })
  .post('/', async (context) => {
    await requireUser(context);
    const body = (context.body ?? {}) as { name?: string; description?: string };
    const name = str(body.name, 200);
    if (!name) throw new HttpError(400, 'Tree name is required');
    return toTree(await createTree(context.request.headers, name, str(body.description)));
  })
  .get('/:id', async (context) => {
    const { role } = await requireTree(context, context.params.id, 'read');
    const { rows } = await pool.query(`${TREE_QUERY} WHERE o.id = $1`, [context.params.id]);
    return { ...toTree(rows[0]), user_role: role ?? 'public' };
  })
  .put('/:id', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'owner');
    const body = context.body as {
      name?: string;
      description?: string;
      cover_image?: string;
      is_public?: boolean;
    };

    const updateData: Record<string, unknown> = {};
    if (body.name !== undefined) updateData.name = body.name.trim();
    if (body.description !== undefined) updateData.description = body.description.trim();
    if (body.cover_image !== undefined) updateData.coverImage = body.cover_image;
    if (body.is_public !== undefined) updateData.isPublic = body.is_public;

    const org = await auth.api.updateOrganization({
      body: {
        organizationId: treeId,
        data: updateData,
      },
      headers: context.request.headers,
    });

    if (!org) throw new HttpError(404, 'Tree not found');
    return toTree(org);
  })
  .delete('/:id', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'owner');
    await auth.api.deleteOrganization({
      body: { organizationId: treeId },
      headers: context.request.headers,
    });
    return { success: true };
  })
  .get('/:id/layout', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'read');
    const { rows } = await pool.query(
      `SELECT layout_mode, node_positions FROM tree_layouts WHERE organization_id = $1 ORDER BY updated_at DESC`,
      [treeId],
    );
    return {
      layout_mode: rows[0]?.layout_mode ?? 'TB',
      node_positions: rows[0]?.node_positions ?? {},
      layouts: Object.fromEntries(rows.map((r) => [r.layout_mode, r.node_positions])),
    };
  })
  .put('/:id/layout', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'write');

    const body = context.body as {
      layout_mode?: string;
      node_positions?: Record<string, { x: number; y: number }>;
    };

    const mode = body.layout_mode ?? 'TB';
    const positions = body.node_positions ?? {};

    if (!['TB', 'LR', 'FREE'].includes(mode)) {
      throw new HttpError(400, 'Invalid layout_mode');
    }

    await pool.query(
      `INSERT INTO tree_layouts (organization_id, layout_mode, node_positions, updated_at)
       VALUES ($1, $2, $3, now())
       ON CONFLICT (organization_id, layout_mode)
       DO UPDATE SET node_positions = $3, updated_at = now()`,
      [treeId, mode, JSON.stringify(positions)],
    );

    return { layout_mode: mode, node_positions: positions };
  });

import { Elysia } from 'elysia';

import { HttpError, isUuid, requireTree } from '../lib/access';
import {
  aggregateCombined,
  combinedSourceIds,
  isCombinedTree,
  replaceCombinedSources,
  treeSourceDetails,
  validateCombinedSourceIds,
} from '../lib/combined';
import { pool, transaction } from '../lib/db';
import { treeDetail, withCombinedStats } from './trees';

export const combinedRoutes = new Elysia({ prefix: '/api/trees/:id' })
  .get('/combined', async (context) => {
    const treeId = context.params.id;
    const { role } = await requireTree(context, treeId, 'read');
    if (!(await isCombinedTree(treeId))) {
      throw new HttpError(400, 'This tree is not a combined tree');
    }
    const [tree, data] = await Promise.all([
      treeDetail(context, treeId, role, false),
      aggregateCombined(context, treeId),
    ]);
    return { tree: withCombinedStats(tree, data), ...data };
  })
  .put('/sources', async (context) => {
    const treeId = context.params.id;
    await requireTree(context, treeId, 'owner');
    if (!(await isCombinedTree(treeId))) {
      throw new HttpError(400, 'Only combined trees have source trees');
    }
    const ids = await validateCombinedSourceIds(
      context,
      (context.body as { source_tree_ids?: unknown } | undefined)?.source_tree_ids,
      treeId,
    );
    await transaction(async (db) => replaceCombinedSources(treeId, ids, db));
    return { success: true, sources: await treeSourceDetails(context, treeId) };
  })
  .post('/matches', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'owner');
    if (!(await isCombinedTree(treeId))) {
      throw new HttpError(400, 'This tree is not a combined tree');
    }
    const body = (context.body ?? {}) as {
      person_a_id?: unknown;
      person_b_id?: unknown;
      relation?: unknown;
    };
    const a = String(body.person_a_id ?? '');
    const b = String(body.person_b_id ?? '');
    if (!isUuid(a) || !isUuid(b)) throw new HttpError(400, 'Invalid person id');
    if (a === b) throw new HttpError(400, 'Choose two different people');
    if (!['same', 'different', 'auto'].includes(String(body.relation))) {
      throw new HttpError(400, 'Invalid match');
    }
    const relation = String(body.relation) as 'same' | 'different' | 'auto';
    const [pa, pb] = a < b ? [a, b] : [b, a];

    const sourceIds = await combinedSourceIds(treeId);
    const { rows } = await pool.query(
      `SELECT id, organization_id FROM persons
       WHERE id = ANY($1) AND organization_id = ANY($2) AND deleted_at IS NULL`,
      [[pa, pb], sourceIds],
    );
    if (rows.length !== 2) throw new HttpError(400, 'Those people are not in this combined tree');
    const treeOf = (id: string) =>
      rows.find((r: { id: string; organization_id: string }) => r.id === id)?.organization_id;
    if (treeOf(pa) === treeOf(pb)) {
      throw new HttpError(400, 'Choose people from two different source trees');
    }

    if (relation === 'auto') {
      await pool.query(
        `DELETE FROM combined_person_matches
         WHERE organization_id = $1 AND person_a_id = $2 AND person_b_id = $3`,
        [treeId, pa, pb],
      );
    } else {
      await pool.query(
        `INSERT INTO combined_person_matches (organization_id, person_a_id, person_b_id, relation, created_by)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (organization_id, person_a_id, person_b_id)
         DO UPDATE SET relation = EXCLUDED.relation, created_by = EXCLUDED.created_by, created_at = now()`,
        [treeId, pa, pb, relation, user!.id],
      );
    }

    const data = await aggregateCombined(context, treeId);
    const person = (data.persons as any[]).find((p) =>
      p.origins?.some((o: any) => o.person_id === pa || o.person_id === pb),
    );
    return { success: true, person_id: person?.id ?? null };
  });

import { Elysia } from 'elysia';

import { HttpError, isUuid, requireTree } from '../lib/access';
import { auditFor, lockTree, resolveActor } from '../lib/audit';
import {
  aggregateCombined,
  assertSourcesPublic,
  combinedSourceIds,
  isCombinedTree,
  replaceCombinedSources,
  treeSourceDetails,
  validateCombinedSourceIds,
  withVisibilityLock,
} from '../lib/combined';
import { resolveMatches, type MatchPerson, type MatchRule } from '../lib/combined-match';
import { transaction } from '../lib/db';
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
    const actor = await resolveActor(context.request);
    if (!(await isCombinedTree(treeId))) {
      throw new HttpError(400, 'Only combined trees have source trees');
    }
    const rawIds = (context.body as { source_tree_ids?: unknown } | undefined)?.source_tree_ids;
    await withVisibilityLock(() =>
      transaction(async (db) => {
        await lockTree(db, treeId);
        const ids = await validateCombinedSourceIds(context, rawIds, treeId);
        await db.query(`SELECT 1 FROM combined_trees WHERE organization_id = $1 FOR UPDATE`, [
          treeId,
        ]);
        const before = await db.query(
          `SELECT source_tree_id FROM combined_tree_sources
           WHERE organization_id = $1 ORDER BY position`,
          [treeId],
        );
        const { rows } = await db.query(
          `SELECT "isPublic" AS is_public FROM organization WHERE id = $1`,
          [treeId],
        );
        if (rows[0]?.is_public) await assertSourcesPublic(ids, db);
        await replaceCombinedSources(treeId, ids, db);
        const previous = before.rows.map((r) => r.source_tree_id as string);
        if (JSON.stringify(previous) !== JSON.stringify(ids)) {
          await auditFor(context, treeId, 'combined.sources', {
            db,
            actor,
            entityType: 'tree',
            entityId: treeId,
            summary: `updated the combined tree sources (${ids.length})`,
            changes: { source_tree_ids: [previous, ids] },
          });
        }
      }),
    );
    return { success: true, sources: await treeSourceDetails(context, treeId, 'owner') };
  })
  .post('/matches', async (context) => {
    const treeId = context.params.id;
    const { user } = await requireTree(context, treeId, 'owner');
    const actor = await resolveActor(context.request);
    if (!(await isCombinedTree(treeId))) {
      throw new HttpError(400, 'This tree is not a combined tree');
    }
    const body = (context.body ?? {}) as {
      person_a_id?: unknown;
      person_b_id?: unknown;
      relation?: unknown;
    };
    const a = String(body.person_a_id ?? '').toLowerCase();
    const b = String(body.person_b_id ?? '').toLowerCase();
    if (!isUuid(a) || !isUuid(b)) throw new HttpError(400, 'Invalid person id');
    if (a === b) throw new HttpError(400, 'Choose two different people');
    if (!['same', 'different', 'auto'].includes(String(body.relation))) {
      throw new HttpError(400, 'Invalid match');
    }
    const relation = String(body.relation) as 'same' | 'different' | 'auto';
    const [pa, pb] = a < b ? [a, b] : [b, a];

    let cleared = 0;
    await transaction(async (db) => {
      await lockTree(db, treeId);
      await db.query(`SELECT 1 FROM combined_trees WHERE organization_id = $1 FOR UPDATE`, [
        treeId,
      ]);
      const existingRule = await db.query(
        `SELECT relation FROM combined_person_matches
         WHERE organization_id = $1 AND person_a_id = $2 AND person_b_id = $3`,
        [treeId, pa, pb],
      );
      const previousRelation = (existingRule.rows[0]?.relation as string | undefined) ?? '';
      const sourceIds = await combinedSourceIds(treeId, db);
      const { rows } = await db.query(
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

      const samePairs: [string, string][] = [];
      if (relation === 'same') {
        const [{ rows: people }, { rows: rules }] = await Promise.all([
          db.query(
            `SELECT id, organization_id AS tree_id, first_name, last_name, gender,
                    birth_date AS date_of_birth, metadata
             FROM persons WHERE organization_id = ANY($1) AND deleted_at IS NULL
             ORDER BY array_position($1::text[], organization_id), created_at, id`,
            [sourceIds],
          ),
          db.query(
            `SELECT person_a_id, person_b_id, relation FROM combined_person_matches
             WHERE organization_id = $1`,
            [treeId],
          ),
        ]);
        const canonical = resolveMatches(people as MatchPerson[], rules as MatchRule[]);
        const groupOf = (id: string) => {
          const root = canonical.get(id);
          if (!root) return new Set<string>();
          return new Set([...canonical].filter(([, c]) => c === root).map(([pid]) => pid));
        };
        const groupA = groupOf(pa);
        const groupB = groupOf(pb);
        if (canonical.get(pa) === canonical.get(pb)) {
          samePairs.push([pa, pb]);
        } else {
          const treeById = new Map((people as any[]).map((p) => [p.id, p.tree_id]));
          const treesB = new Set([...groupB].map((id) => treeById.get(id)));
          if ([...groupA].some((id) => treesB.has(treeById.get(id)))) {
            throw new HttpError(
              409,
              'Those people are already linked to different people in the same source tree',
            );
          }
          for (const x of groupA) {
            for (const y of groupB) {
              const [left, right] = x < y ? [x, y] : [y, x];
              samePairs.push([left, right]);
            }
          }
        }
        const conflicts = (rules as MatchRule[]).filter(
          (r) =>
            r.relation === 'different' &&
            ((groupA.has(r.person_a_id) && groupB.has(r.person_b_id)) ||
              (groupA.has(r.person_b_id) && groupB.has(r.person_a_id))),
        );
        for (const conflict of conflicts) {
          await db.query(
            `DELETE FROM combined_person_matches
             WHERE organization_id = $1 AND person_a_id = $2 AND person_b_id = $3
               AND relation = 'different'`,
            [treeId, conflict.person_a_id, conflict.person_b_id],
          );
        }
        cleared = conflicts.length;
      }

      if (relation === 'auto') {
        await db.query(
          `DELETE FROM combined_person_matches
           WHERE organization_id = $1 AND person_a_id = $2 AND person_b_id = $3`,
          [treeId, pa, pb],
        );
      } else if (relation === 'different') {
        await db.query(
          `INSERT INTO combined_person_matches (organization_id, person_a_id, person_b_id, relation, created_by)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (organization_id, person_a_id, person_b_id)
           DO UPDATE SET relation = EXCLUDED.relation, created_by = EXCLUDED.created_by, created_at = now()`,
          [treeId, pa, pb, relation, user!.id],
        );
      } else {
        for (const [left, right] of samePairs) {
          await db.query(
            `INSERT INTO combined_person_matches (organization_id, person_a_id, person_b_id, relation, created_by)
             VALUES ($1, $2, $3, 'same', $4)
             ON CONFLICT (organization_id, person_a_id, person_b_id)
             DO UPDATE SET relation = 'same', created_by = EXCLUDED.created_by, created_at = now()`,
            [treeId, left, right, user!.id],
          );
        }
      }
      await auditFor(context, treeId, 'combined.match', {
        db,
        actor,
        entityType: 'tree',
        entityId: treeId,
        summary:
          relation === 'auto'
            ? 'cleared a manual match between two people'
            : relation === 'same'
              ? 'marked two people as the same person'
              : 'marked two people as different people',
        changes: { relation: [previousRelation, relation], cleared_rules: [0, cleared] },
        metadata: { relation, cleared_rules: cleared },
      });
    });

    const data = await aggregateCombined(context, treeId);
    const person = (data.persons as any[]).find((p) =>
      p.origins?.some((o: any) => o.person_id === pa || o.person_id === pb),
    );
    return { success: true, person_id: person?.id ?? null, cleared_rules: cleared };
  });

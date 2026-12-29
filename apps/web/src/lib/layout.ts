import { graphlib, layout as dagre } from '@dagrejs/dagre';

import { isPet, lineageOf, type Family } from './family';

export type Positions = Record<string, { x: number; y: number }>;
export type LayoutMode = 'TB' | 'LR' | 'FREE';

export const CARD_W = 168;
export const CARD_H = 184;
const GAP = 40;
const RANK_GAP = 90;

/**
 * Couples are laid out as one wide block, so partners always sit side by side on the same
 * generation and their children hang from the middle.
 */
export function autoLayout(family: Family, mode: 'TB' | 'LR'): Positions {
  const block = new Map<string, string[]>();
  const people = family.persons.filter((p) => !isPet(p));
  for (const p of people) {
    if (block.has(p.id)) continue;
    // Walk the chain of partners so A–B–C keeps B, who is married to both, in the middle.
    const chain = [p.id];
    const seen = new Set(chain);
    const grow = (from: string, side: 'push' | 'unshift') => {
      let first = true;
      for (const s of family.spouses(from)) {
        if (seen.has(s.id)) continue;
        seen.add(s.id);
        const end = first ? side : side === 'push' ? 'unshift' : 'push';
        chain[end](s.id);
        first = false;
        grow(s.id, end);
      }
    };
    grow(p.id, 'push');
    for (const id of chain) block.set(id, chain);
  }

  const horizontal = mode === 'LR';
  const [along, across] = horizontal ? [CARD_H, CARD_W] : [CARD_W, CARD_H];
  const graph = new graphlib.Graph({ multigraph: false }).setDefaultEdgeLabel(() => ({}));
  graph.setGraph({ rankdir: mode, nodesep: GAP, ranksep: RANK_GAP });
  for (const chain of new Set(block.values())) {
    const length = chain.length * along + (chain.length - 1) * GAP;
    graph.setNode(
      chain[0],
      horizontal ? { width: across, height: length } : { width: length, height: across },
    );
  }
  for (const r of family.relationships) {
    const a = block.get(r.person_a_id)?.[0];
    const b = block.get(r.person_b_id)?.[0];
    if (lineageOf(r.type) && a && b && a !== b) graph.setEdge(a, b);
  }
  dagre(graph);

  const positions: Positions = {};
  for (const chain of new Set(block.values())) {
    const { x, y, width, height } = graph.node(chain[0]);
    chain.forEach((id, i) => {
      const offset = i * (along + GAP);
      positions[id] = horizontal
        ? { x: x - width / 2, y: y - height / 2 + offset }
        : { x: x - width / 2 + offset, y: y - height / 2 };
    });
  }
  placeMissing(family, positions);
  return positions;
}

const overlaps = (a: { x: number; y: number }, b: { x: number; y: number }) =>
  Math.abs(a.x - b.x) < CARD_W + 10 && Math.abs(a.y - b.y) < CARD_H + 10;

/** Finds a free spot, near a relative where there is one, for anyone without a position. */
export function placeMissing(family: Family, positions: Positions): Positions {
  const ownerOf = (id: string) => family.byId.get(id)?.metadata?.owner_id as string | undefined;
  for (const p of family.persons) {
    if (positions[p.id]) continue;
    const near = (id: string | undefined, dx: number, dy: number) =>
      id && positions[id] && { x: positions[id].x + dx, y: positions[id].y + dy };
    const step = { x: CARD_W + GAP, y: CARD_H + RANK_GAP };
    const spot = near(ownerOf(p.id), 0, step.y) ||
      near(family.spouses(p.id).find((l) => positions[l.id])?.id, step.x, 0) ||
      near(family.children(p.id).find((l) => positions[l.id])?.id, 0, -step.y) ||
      near(family.parents(p.id).find((l) => positions[l.id])?.id, 0, step.y) ||
      near(family.siblings(p.id).find((l) => positions[l.id])?.id, step.x, 0) || {
        x: 0,
        y: Math.max(-step.y, ...Object.values(positions).map((q) => q.y)) + step.y,
      };
    const taken = Object.values(positions).filter((q) => Math.abs(q.y - spot.y) < CARD_H + 10);
    while (taken.some((q) => overlaps(q, spot))) spot.x += step.x / 2;
    positions[p.id] = spot;
  }
  return positions;
}

const FAMILY_COLORS = ['#7D6B3D', '#4F7A6B', '#A65F46', '#5B6F9A', '#8A5A83', '#6E8B3D'];

export type EdgeShape = {
  path: string;
  color: string;
  dash?: string;
  heart?: { x: number; y: number };
};

/** The line for one relationship. Shared by the canvas and everything that is exported. */
export function edgeShape(
  family: Family,
  positions: Positions,
  relationshipId: string,
  horizontal: boolean,
): EdgeShape | null {
  const rel = family.relationshipById.get(relationshipId);
  const a = rel && positions[rel.person_a_id];
  const b = rel && positions[rel.person_b_id];
  if (!rel || !a || !b) return null;
  const center = (p: { x: number; y: number }) => ({ x: p.x + CARD_W / 2, y: p.y + CARD_H / 2 });
  const [ca, cb] = [center(a), center(b)];

  const kind = lineageOf(rel.type);
  if (!kind) {
    const spouse = rel.type === 'spouse';
    const status = rel.metadata?.status;
    return {
      path: `M ${ca.x} ${ca.y} L ${cb.x} ${cb.y}`,
      color: spouse ? '#B4553F' : '#4F7A6B',
      dash: !spouse ? '3 5' : status === 'divorced' ? '6 5' : undefined,
      heart: spouse ? { x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 } : undefined,
    };
  }

  const parents = family
    .parents(rel.person_b_id)
    .filter((l) => lineageOf(l.rel.type) === kind)
    .map((l) => l.id)
    .toSorted();
  let hash = 0;
  for (const c of parents.join()) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  const color =
    kind === 'adopted' ? '#2563EB' : kind === 'step' ? '#9333EA' : FAMILY_COLORS[hash % 6];
  const dash = kind === 'adopted' ? '7 4' : kind === 'step' ? '3 4' : undefined;

  // Partners standing next to each other share one line from the middle of the couple.
  const other = parents.find((id) => id !== rel.person_a_id);
  const partner =
    other && family.spouses(rel.person_a_id).some((s) => s.id === other) ? positions[other] : null;
  const adjacent =
    partner &&
    (horizontal
      ? Math.abs(partner.x - a.x) < 20 && Math.abs(partner.y - a.y) < CARD_H + GAP * 2
      : Math.abs(partner.y - a.y) < 20 && Math.abs(partner.x - a.x) < CARD_W + GAP * 2);

  // Everything below is worked out along the direction the tree grows in: down, or across.
  const size = horizontal ? CARD_W : CARD_H;
  const along = (p: { x: number; y: number }) => (horizontal ? p.x : p.y);
  const parentStarts = parents.flatMap((id) => (positions[id] ? [along(positions[id])] : []));
  const nearestParent = (forward: boolean) =>
    forward ? Math.max(...parentStarts) + size : Math.min(...parentStarts);
  const isForward = (child: number) =>
    child >= parentStarts.reduce((sum, n) => sum + n, 0) / parentStarts.length;
  const forward = isForward(along(b));

  // All children of the same parents hang from one bar, set by whichever child is nearest.
  const key = parents.join();
  const edge = (child: number) => (forward ? child : child + size);
  const childEdges = family.children(rel.person_a_id).flatMap((l) => {
    const at = positions[l.id];
    if (!at || lineageOf(l.rel.type) !== kind || isForward(along(at)) !== forward) return [];
    const same = family.parents(l.id).filter((o) => lineageOf(o.rel.type) === kind);
    return same
      .map((o) => o.id)
      .toSorted()
      .join() === key
      ? [edge(along(at))]
      : [];
  });
  const nearestChild = forward ? Math.min(...childEdges) : Math.max(...childEdges);
  // Families on the same row bend at slightly different heights so their lines stay apart.
  const bend = RANK_GAP / 2 + ((hash % 5) - 2) * 6;
  const room = Math.abs(nearestChild - nearestParent(forward));
  const offset = Math.min(bend, room / 2);
  const bar = forward ? nearestChild - offset : nearestChild + offset;

  const leave = forward ? along(a) + size : along(a);
  const end = edge(along(b));
  if (horizontal) {
    const start = adjacent ? { x: ca.x, y: (ca.y + center(partner).y) / 2 } : { x: leave, y: ca.y };
    return { path: `M ${start.x} ${start.y} H ${bar} V ${cb.y} H ${end}`, color, dash };
  }
  const start = adjacent ? { x: (ca.x + center(partner).x) / 2, y: ca.y } : { x: ca.x, y: leave };
  return { path: `M ${start.x} ${start.y} V ${bar} H ${cb.x} V ${end}`, color, dash };
}

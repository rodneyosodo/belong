import { graphlib, layout as dagre } from '@dagrejs/dagre';

import type { Person } from './api';
import { isYounger, isPet, lineageOf, type Family } from './family';

export type Positions = Record<string, { x: number; y: number }>;
export type LayoutMode = 'TB' | 'LR' | 'FREE';

export const CARD_W = 160;
export const CARD_H = 168;
/** The tinted strip along the top of a card. The portrait is centered on its lower edge. */
export const BAND_H = 42;
/** Long names are set smaller, so that two lines hold them. */
export const nameSize = (name: string) =>
  name.length > 24 || name.split(' ').some((word) => word.length > 15) ? 13 : 15;
const GAP = 40;
const RANK_GAP = 104;

/**
 * Couples are laid out as one wide block, so partners always sit side by side on the same
 * generation. Someone with several partners stands in the middle of them, in the order they
 * joined, and each partner's children are kept together, eldest first.
 */
export function autoLayout(family: Family, mode: 'TB' | 'LR'): Positions {
  const block = new Map<string, string[]>();
  const people = family.persons.filter((p) => !isPet(p));
  // Whoever has the most partners goes first, so they end up in the middle.
  const hubs = people.toSorted((a, b) => family.spouses(b.id).length - family.spouses(a.id).length);
  for (const p of hubs) {
    if (block.has(p.id)) continue;
    const chain = [p.id];
    const seen = new Set(chain);
    const outward = (from: string, side: 'push' | 'unshift') => {
      for (const s of family.spouses(from)) {
        if (seen.has(s.id)) continue;
        seen.add(s.id);
        chain[side](s.id);
        outward(s.id, side);
      }
    };
    const partners = [...new Set(family.spouses(p.id).map((s) => s.id))];
    for (const id of partners) seen.add(id);
    const half = Math.floor(partners.length / 2);
    for (const id of partners.slice(0, half).toReversed()) {
      chain.unshift(id);
      outward(id, 'unshift');
    }
    for (const id of partners.slice(half)) {
      chain.push(id);
      outward(id, 'push');
    }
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
  // The order edges are added in is also the order the search for few crossings starts from.
  const rows = childOrder(family, block);
  for (const { home, children } of rows) for (const c of children) graph.setEdge(home, c);
  for (const r of family.relationships) {
    const a = block.get(r.person_a_id)?.[0];
    const b = block.get(r.person_b_id)?.[0];
    if (lineageOf(r.type) && a && b && a !== b) graph.setEdge(a, b);
  }
  // Every pair, not just neighbors: dagre only looks at direct constraints when it merges.
  const constraints = rows.flatMap(({ children }) =>
    children.flatMap((left, i) => children.slice(i + 1).map((right) => ({ left, right }))),
  );
  dagre(graph, { constraints });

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

/** The blocks below each block, from left to right: mother by mother, then by age. */
function childOrder(family: Family, block: Map<string, string[]>) {
  const under = new Map<string, Map<string, { at: number; person: Person }>>();
  const placed = new Set<string>();
  for (const [id, chain] of block) {
    const parents = family.parents(id).filter((l) => block.get(l.id)![0] !== chain[0]);
    // A couple hangs below one family only, or two families could ask for opposite orders.
    if (parents.length === 0 || placed.has(chain[0])) continue;
    placed.add(chain[0]);
    const home = block.get(parents[0].id)!;
    const spots = parents.filter((l) => home.includes(l.id)).map((l) => home.indexOf(l.id));
    const at = spots.reduce((sum, n) => sum + n, 0) / spots.length;
    const group = under.get(home[0]) ?? new Map();
    group.set(chain[0], { at, person: family.byId.get(id)! });
    under.set(home[0], group);
  }
  return [...under].map(([home, group]) => ({
    home,
    children: [...group]
      .toSorted(([, a], [, b]) => a.at - b.at || (isYounger(a.person, b.person) ? 1 : -1))
      .map(([id]) => id),
  }));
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

const FAMILY_COLORS = ['#5E86B5', '#C98746', '#B96A84', '#4F9472', '#8370BA', '#A58D33', '#3F909B'];
const NO_FAMILY = '#A38C68';

type Household = {
  parents: string[];
  /** The parent with the most families: a husband of several wives, for example. */
  hub: string;
  color: string;
  /** Children of the same parents, and one entry per family of the same hub. */
  children: string[];
  families: Household[];
};

const households = new WeakMap<Family, Map<string, Household>>();

/** Every distinct set of parents. Families that share a parent never share a color. */
function householdsOf(family: Family): Map<string, Household> {
  const known = households.get(family);
  if (known) return known;
  const all = new Map<string, Household>();
  for (const p of family.persons) {
    for (const kind of ['birth', 'adopted', 'step']) {
      const parents = parentsOf(family, p.id, kind);
      if (parents.length === 0) continue;
      const key = `${kind}:${parents.join()}`;
      const found = all.get(key);
      if (found) found.children.push(p.id);
      else all.set(key, { parents, hub: '', color: '', children: [p.id], families: [] });
    }
  }
  const byParent = new Map<string, Household[]>();
  for (const h of all.values()) {
    for (const id of h.parents) byParent.set(id, [...(byParent.get(id) ?? []), h]);
  }
  const weight = (id: string) => byParent.get(id)!.length + family.spouses(id).length;
  for (const h of all.values()) {
    h.hub = h.parents.reduce((best, id) => (weight(id) > weight(best) ? id : best));
    h.families = byParent.get(h.hub)!;
  }
  const paint = (h: Household, above: Set<Household>): string => {
    if (h.color || above.has(h)) return h.color;
    // A family doesn't get the color its own parent was born into.
    const born = all.get(`birth:${parentsOf(family, h.hub, 'birth').join()}`);
    const taken = born && paint(born, new Set([...above, h]));
    const colors = FAMILY_COLORS.filter((c) => c !== taken);
    let hash = 0;
    for (const c of h.hub) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
    h.color = colors[(hash + h.families.indexOf(h)) % colors.length];
    return h.color;
  };
  for (const h of all.values()) paint(h, new Set());
  households.set(family, all);
  return all;
}

const parentsOf = (family: Family, id: string, kind: string) =>
  family
    .parents(id)
    .filter((l) => lineageOf(l.rel.type) === kind)
    .map((l) => l.id)
    .toSorted();

/** The color a person shares with their brothers and sisters, and with the line above them. */
export function familyColor(family: Family, id: string): string {
  const all = householdsOf(family);
  for (const kind of ['birth', 'adopted', 'step']) {
    const h = all.get(`${kind}:${parentsOf(family, id, kind).join()}`);
    if (h) return h.color;
  }
  return NO_FAMILY;
}

export type EdgeShape = {
  path: string;
  color: string;
  dash?: string;
  heart?: { x: number; y: number };
  /** Where the line that brothers and sisters share runs. */
  bar?: number;
};

type Point = [number, number];

/** A line through the points, with its corners rounded off. */
function rounded(points: Point[]): string {
  const [start, ...rest] = points.filter(
    (p, i) => i === 0 || p[0] !== points[i - 1][0] || p[1] !== points[i - 1][1],
  );
  let from = start;
  let path = `M ${start.join(' ')}`;
  rest.forEach((corner, i) => {
    const to = rest[i + 1];
    if (!to) {
      path += ` L ${corner.join(' ')}`;
      return;
    }
    const before = Math.hypot(corner[0] - from[0], corner[1] - from[1]);
    const after = Math.hypot(to[0] - corner[0], to[1] - corner[1]);
    const r = Math.min(16, before / 2, after / 2);
    const toward = (p: Point, distance: number): Point => [
      corner[0] + ((p[0] - corner[0]) * r) / distance,
      corner[1] + ((p[1] - corner[1]) * r) / distance,
    ];
    path += ` L ${toward(from, before).join(' ')} Q ${corner.join(' ')} ${toward(to, after).join(' ')}`;
    from = corner;
  });
  return path;
}

/** The line for one relationship. Shared by the canvas and everything that is exported. */
export function edgeShape(
  family: Family,
  positions: Positions,
  relationshipId: string,
  horizontal: boolean,
): EdgeShape | null {
  const rel = family.relationshipById.get(relationshipId);
  if (!rel || !positions[rel.person_a_id] || !positions[rel.person_b_id]) return null;

  // Everything is worked out along the direction the tree grows in ("deep"), and across it.
  const [deepSize, wideSize] = horizontal ? [CARD_W, CARD_H] : [CARD_H, CARD_W];
  const spot = (id: string) => {
    const p = positions[id];
    const [wide, deep] = horizontal ? [p.y, p.x] : [p.x, p.y];
    return { wide: wide + wideSize / 2, deep };
  };
  const point = (wide: number, deep: number): Point => (horizontal ? [deep, wide] : [wide, deep]);
  const a = spot(rel.person_a_id);
  const b = spot(rel.person_b_id);

  const kind = lineageOf(rel.type);
  if (!kind) {
    const spouse = rel.type === 'spouse';
    const color = spouse ? '#C4748A' : '#8FA79B';
    const dash = !spouse ? '3 5' : rel.metadata?.status === 'divorced' ? '6 5' : undefined;
    const at = (wide: number, deep: number) => {
      const [x, y] = point(wide, deep);
      return spouse ? { x, y } : undefined;
    };
    const [left, right] = a.wide <= b.wide ? [a, b] : [b, a];
    const level = Math.abs(a.deep - b.deep) < 20;
    // Other partners standing in between: go over their heads instead of behind them.
    const between = [...family.spouses(rel.person_a_id), ...family.spouses(rel.person_b_id)].filter(
      ({ id }) => {
        if (!positions[id]) return false;
        const p = spot(id);
        return p.wide > left.wide + 1 && p.wide < right.wide - 1 && Math.abs(p.deep - a.deep) < 20;
      },
    );
    if (level && between.length > 0) {
      const steps = new Set(between.map((l) => l.id)).size;
      const top = Math.min(a.deep, b.deep) - Math.min(12 + steps * 7, 28);
      const hub =
        family.spouses(rel.person_a_id).length >= family.spouses(rel.person_b_id).length ? a : b;
      const far = hub === a ? b : a;
      const way = far.wide > hub.wide ? 1 : -1;
      const from = hub.wide + way * Math.max(20, 56 - steps * 10);
      const to = far.wide - way * 40;
      return {
        path: rounded([
          point(from, hub.deep),
          point(from, top),
          point(to, top),
          point(to, far.deep),
        ]),
        color,
        dash,
        heart: at(far.wide - (way * (wideSize + GAP)) / 2, top),
      };
    }
    const middle = deepSize / 2;
    const gap = right.wide - left.wide - wideSize;
    const [high, low] = a.deep <= b.deep ? [a, b] : [b, a];
    const lowId = low === a ? rel.person_a_id : rel.person_b_id;
    const drop = low.deep - high.deep - middle;
    // Well below their partner: hang from the side of one card onto the top of the other.
    if (gap > 0 && drop > deepSize * 0.75) {
      const way = low.wide > high.wide ? 1 : -1;
      const side = high.wide + (way * wideSize) / 2;
      // The line from their parents comes in at the middle, so this one keeps to its own side.
      const end = family.parents(lowId).some((l) => positions[l.id])
        ? low.wide - way * 56
        : low.wide;
      const across = end - side;
      const start = high.deep + middle;
      return {
        path: `M ${point(side, start).join(' ')} C ${point(side + across * 0.7, start).join(' ')} ${point(end, low.deep - drop * 0.7).join(' ')} ${point(end, low.deep).join(' ')}`,
        color,
        dash,
        // The middle of the curve.
        heart: at(side + across * 0.7625, start + drop * 0.2375),
      };
    }
    if (gap > 0) {
      // From the side of one card to the side of the other.
      const [w1, d1] = [left.wide + wideSize / 2, left.deep + middle];
      const [w2, d2] = [right.wide - wideSize / 2, right.deep + middle];
      const bend = Math.min(gap / 2, 120);
      return {
        path: `M ${point(w1, d1).join(' ')} C ${point(w1 + bend, d1).join(' ')} ${point(w2 - bend, d2).join(' ')} ${point(w2, d2).join(' ')}`,
        color,
        dash,
        heart: at((w1 + w2) / 2, (d1 + d2) / 2),
      };
    }
    const start = Math.min(high.deep + deepSize, low.deep);
    const mid = (start + low.deep) / 2;
    return {
      path: `M ${point(high.wide, start).join(' ')} C ${point(high.wide, mid).join(' ')} ${point(low.wide, mid).join(' ')} ${point(low.wide, low.deep).join(' ')}`,
      color,
      dash,
      heart: at((high.wide + low.wide) / 2, mid),
    };
  }

  const parents = parentsOf(family, rel.person_b_id, kind).filter((id) => positions[id]);
  const home = householdsOf(family).get(
    `${kind}:${parentsOf(family, rel.person_b_id, kind).join()}`,
  )!;
  const { color } = home;
  const dash = kind === 'adopted' ? '7 4' : kind === 'step' ? '3 4' : undefined;

  const other = parents.find((id) => id !== rel.person_a_id);
  const partner =
    other && family.spouses(rel.person_a_id).some((s) => s.id === other) ? spot(other) : null;
  const beside =
    partner &&
    Math.abs(partner.deep - a.deep) < 20 &&
    Math.abs(partner.wide - a.wide) < wideSize + GAP * 2;
  const crowded = family.spouses(home.hub).length > 2;

  const starts = parents.map((id) => spot(id).deep);
  const average = starts.reduce((sum, n) => sum + n, 0) / starts.length;
  const isForward = (child: number) => child >= average;
  const forward = isForward(b.deep);
  const edge = (child: number) => (forward ? child : child + deepSize);
  const nearestParent = forward ? Math.max(...starts) + deepSize : Math.min(...starts);

  // All children of the same parents hang from one bar, set by whichever child is nearest.
  const childEdges = home.children.flatMap((id) => {
    if (!positions[id]) return [];
    const { deep } = spot(id);
    return isForward(deep) === forward ? [edge(deep)] : [];
  });
  const nearestChild = forward ? Math.min(...childEdges) : Math.max(...childEdges);

  // Each family of the same person gets its own height. Of the bars that lead the same way, the
  // one that starts furthest along runs highest, so none crosses the line the next drops from.
  // Bars that lead both ways run lowest.
  const families = home.families.filter((h) => h.parents.some((id) => positions[id]));
  const reach = (h: Household) => {
    const start = h.parents.find((id) => id !== h.hub && positions[id]) ?? h.hub;
    if (!positions[start]) return 0;
    const { wide } = spot(start);
    const children = h.children.filter((id) => positions[id]).map((id) => spot(id).wide);
    if (children.every((c) => c <= wide)) return positions[h.hub] ? spot(h.hub).wide - wide : 0;
    if (children.every((c) => c >= wide)) return positions[h.hub] ? wide - spot(h.hub).wide : 0;
    return -1e9;
  };
  const lane = families.toSorted((x, y) => reach(x) - reach(y)).indexOf(home);
  const step = Math.min(14, 42 / Math.max(1, families.length - 1));
  const bend = families.length > 1 ? 38 + lane * step : RANK_GAP / 2;
  const room = Math.abs(nearestChild - nearestParent);
  const offset = Math.min(bend, families.length > 1 && room > 40 ? room - 16 : room / 2);
  const bar = forward ? nearestChild - offset : nearestChild + offset;

  let from: Point = [a.wide, forward ? a.deep + deepSize : a.deep];
  if (partner && beside && !crowded) {
    // Partners standing next to each other share one line from the middle of the couple.
    from = [(a.wide + partner.wide) / 2, (a.deep + partner.deep + deepSize) / 2];
  } else if (partner && (crowded || !beside)) {
    // With several partners, children hang below the one who is not shared.
    const mate = home.hub === rel.person_a_id ? partner : a;
    from = [mate.wide, forward ? mate.deep + deepSize : mate.deep];
  }
  return {
    path: rounded([
      point(...from),
      point(from[0], bar),
      // A child placed a hair off the line above gets a slight slant instead of a kink.
      ...(Math.abs(b.wide - from[0]) < 8 ? [] : [point(b.wide, bar)]),
      point(b.wide, edge(b.deep)),
    ]),
    color,
    dash,
    bar,
  };
}

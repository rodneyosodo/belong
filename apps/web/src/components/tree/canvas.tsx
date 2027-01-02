import { cn } from '@workspace/ui/lib/utils';
import {
  Background,
  getViewportForBounds,
  BackgroundVariant,
  MiniMap,
  Panel,
  ReactFlow,
  useNodesState,
  useReactFlow,
  useReactFlowStoreApi,
  type Connection,
  type ReactFlowInstance,
  type Edge,
  type EdgeProps,
} from '@xyflow/react';

import '@xyflow/react/dist/style.css';

import {
  FocusIcon,
  LayersIcon,
  MapIcon,
  MaximizeIcon,
  MinusIcon,
  PlusIcon,
  RedoIcon,
  SearchIcon,
  UndoIcon,
} from 'lucide-react';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useTree } from '@/hooks/use-tree';
import type { Person } from '@/lib/api';
import { lifespan } from '@/lib/dates';
import { isPhone, isTouch } from '@/lib/device';
import { completeness, isPet, nameOf, type Family } from '@/lib/family';
import {
  autoLayout,
  CARD_H,
  CARD_W,
  edgeShape,
  familyColor,
  type EdgeShape,
  type LayoutMode,
} from '@/lib/layout';
import { birthParents } from '@/lib/relate';

import PersonCard, {
  CardActionsContext,
  type CardActions,
  type PersonNode,
  type Point,
} from './person-card';
import { SaveBadge } from './save-badge';
import { BAR, IconButton, inputClass, PANEL_WIDTH, Portrait } from './ui';

type ShapeEdge = Edge<{ shape: EdgeShape; faded: boolean; lit: boolean; name: string }, 'shape'>;

const ShapeLine = memo(function ShapeLine({ data }: EdgeProps<ShapeEdge>) {
  if (!data) return null;
  const { path, color, dash, heart } = data.shape;
  return (
    <g opacity={data.faded ? 0.12 : 1}>
      {data.name && <title>{data.name}</title>}
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={data.lit ? 4.5 : 2.25}
        strokeDasharray={dash}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {/* A line is thin, so a wider unseen one takes the pointer. */}
      <path d={path} fill="none" stroke="transparent" strokeWidth={18} pointerEvents="stroke" />
      {heart && (
        <g transform={`translate(${heart.x} ${heart.y})`} pointerEvents="all">
          <circle r={10} fill="var(--surface)" stroke={color} strokeWidth={data.lit ? 2.5 : 1.5} />
          <path
            transform="translate(-5.4 -5) scale(.45)"
            fill={color}
            d="M12 21 3.5 12.6a5.6 5.6 0 0 1 8-7.8l.5.5.5-.5a5.6 5.6 0 0 1 8 7.8z"
          />
        </g>
      )}
    </g>
  );
});

/** Brings a card to the middle of what can be seen of the tree, beside or above the details. */
export function centerCard(flow: ReactFlowInstance, at: { x: number; y: number }, zoom = 1) {
  const phone = isPhone();
  const scale = phone ? Math.min(zoom, 0.8) : zoom;
  // On a phone the details cover the lower 60%, so the middle is higher up.
  const down = phone ? (0.3 * (window.innerHeight - 112)) / scale : 0;
  const right = phone ? 0 : PANEL_WIDTH / 2 / scale;
  flow.setCenter(at.x + CARD_W / 2 + right, at.y + CARD_H / 2 + down, {
    zoom: scale,
    duration: 400,
  });
}

const MIN_ZOOM = 0.03;
const nodeTypes = { person: PersonCard };
const edgeTypes = { shape: ShapeLine };

/** The surname someone new most likely has: their father's, then any relative's by blood. */
function familySurname(family: Family, id: string): string {
  const parents = birthParents(family, id).map((l) => l.person);
  const kin = [
    ...parents.filter((p) => p.gender === 'male'),
    ...family.siblings(id).map((s) => s.person),
    ...parents,
  ];
  return kin.find((p) => p.last_name)?.last_name ?? '';
}

const LAYOUTS: { mode: LayoutMode; label: string }[] = [
  { mode: 'TB', label: 'Down' },
  { mode: 'LR', label: 'Across' },
  { mode: 'FREE', label: 'Free' },
];

export function Canvas({
  selected,
  naming,
  actions,
  onSelect,
  onContextMenu,
  onLine,
}: {
  selected: string | null;
  /** Whose name is being typed on their card. */
  naming: string | null;
  actions: CardActions;
  onSelect: (id: string | null) => void;
  onContextMenu: (person: Person, at: Point) => void;
  onLine: (relationshipId: string, at: Point) => void;
}) {
  const tree = useTree();
  const { family, positions, memories, canEdit, mode, setLayout, connect } = tree;
  const flow = useReactFlow();
  const { viewportStore } = useReactFlowStoreApi();
  const [focus, setFocus] = useState(false);
  // Only a big family needs the map, and it covers a corner of every other.
  const [map, setMap] = useState(family.persons.length > 40);
  const [layers, setLayers] = useState(false);
  const [show, setShow] = useState({
    photos: true,
    dates: true,
    ages: true,
    clans: true,
    pets: true,
  });

  const memoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const id of memories.flatMap((m) => m.person_ids))
      counts.set(id, (counts.get(id) ?? 0) + 1);
    return counts;
  }, [memories]);
  const branch = useMemo(
    () => (focus && selected ? family.branch(selected) : null),
    [focus, selected, family],
  );

  const derived = useMemo<PersonNode[]>(
    () =>
      family.persons
        .filter((p) => show.pets || !isPet(p))
        .map((p) => {
          const count = memoryCounts.get(p.id) ?? 0;
          return {
            id: p.id,
            type: 'person',
            position: positions[p.id],
            width: CARD_W,
            height: CARD_H,
            // Without this, every refresh would discard the measured handles and the lines with them.
            measured: { width: CARD_W, height: CARD_H },
            selected: p.id === selected,
            ariaLabel: `${nameOf(p)} ${lifespan(p)}`.trim(),
            data: {
              person: p,
              color: familyColor(family, p.id),
              memories: count,
              percent: completeness(p, family, count).percent,
              faded: !!branch && !branch.has(p.id) && !branch.has(p.metadata.owner_id as string),
              canEdit,
              needsParent: canEdit && !isPet(p) && birthParents(family, p.id).length === 1,
              naming: p.id === naming,
              surname: p.id === naming ? familySurname(family, p.id) : '',
              show,
            },
          };
        }),
    [family, positions, memoryCounts, selected, naming, branch, canEdit, show],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<PersonNode>(derived);
  useLayoutEffect(() => setNodes(derived), [derived, setNodes]);

  // Lines follow the cards while they are being dragged.
  const edges = useMemo<ShapeEdge[]>(() => {
    const live = Object.fromEntries(nodes.map((n) => [n.id, n.position]));
    const lines: ShapeEdge[] = [];
    for (const r of family.relationships) {
      const shape = edgeShape(family, live, r.id, mode === 'LR');
      if (!shape) continue;
      const faded = !!branch && !(branch.has(r.person_a_id) && branch.has(r.person_b_id));
      lines.push({
        id: r.id,
        type: 'shape',
        source: r.person_a_id,
        target: r.person_b_id,
        sourceHandle: 'line',
        targetHandle: 'card',
        data: {
          shape,
          faded,
          lit: r.person_a_id === selected || r.person_b_id === selected,
          name: canEdit ? 'Click to change this connection' : '',
        },
      });
    }
    for (const p of family.persons) {
      const owner = isPet(p) && live[p.metadata.owner_id as string];
      const at = live[p.id];
      if (!owner || !at) continue;
      const [cx, cy] = [CARD_W / 2, CARD_H / 2];
      lines.push({
        id: `pet-${p.id}`,
        type: 'shape',
        source: p.metadata.owner_id as string,
        target: p.id,
        sourceHandle: 'line',
        targetHandle: 'card',
        data: {
          shape: {
            path: `M ${owner.x + cx} ${owner.y + cy} L ${at.x + cx} ${at.y + cy}`,
            color: '#B5AF9F',
            dash: '2 5',
          },
          lit: false,
          name: '',
          faded: !!branch && !branch.has(p.metadata.owner_id as string),
        },
      });
    }
    // The lines of whoever is selected are drawn over the ones they share, and hearts over
    // everything, or the line down to the children would cover them.
    const depth = ({ data }: ShapeEdge) => (data!.shape.heart ? 2 : 0) + +data!.lit;
    return lines.toSorted((x, y) => depth(x) - depth(y));
  }, [nodes, family, mode, branch, selected, canEdit]);

  const onConnect = useCallback(
    (c: Connection) => {
      if (c.source === c.target) return;
      if (isPet(family.byId.get(c.target)!))
        return void toast.error('Pets are linked to their owner');
      const relation =
        c.sourceHandle === 'parent'
          ? { person_a_id: c.target, person_b_id: c.source, type: 'child' }
          : c.sourceHandle === 'child'
            ? { person_a_id: c.source, person_b_id: c.target, type: 'child' }
            : { person_a_id: c.source, person_b_id: c.target, type: 'spouse' };
      connect([relation]);
    },
    [connect, family],
  );

  const center = useCallback(
    (id: string) => {
      const p = positions[id];
      if (p) centerCard(flow, p);
    },
    [flow, positions],
  );

  // React Flow's own fitView waits for its next node update and can be lost to an edit made
  // at the same moment, so the view is worked out from the positions.
  const latest = useRef(positions);
  latest.current = positions;
  const chosen = useRef(selected);
  chosen.current = selected;
  const fit = useCallback(() => {
    const { width, height } = viewportStore.getState();
    const all = Object.values(latest.current);
    if (all.length === 0 || !width || !height) return;
    const x = Math.min(...all.map((p) => p.x));
    const y = Math.min(...all.map((p) => p.y));
    const bounds = {
      x,
      y,
      width: Math.max(...all.map((p) => p.x)) + CARD_W - x,
      height: Math.max(...all.map((p) => p.y)) + CARD_H - y,
    };
    // Leave out what the floating bars and the details cover.
    const padding = isPhone()
      ? ({ top: '68px', bottom: '76px', x: '16px' } as const)
      : ({
          top: '88px',
          bottom: '80px',
          left: '32px',
          right: chosen.current ? `${PANEL_WIDTH + 24}px` : '32px',
        } as const);
    flow.setViewport(getViewportForBounds(bounds, width, height, MIN_ZOOM, 1.1, padding), {
      duration: 400,
    });
  }, [flow, viewportStore]);

  // Adding or removing someone rearranges the tree. The card being worked on stays put.
  const before = useRef({ positions, family, mode });
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { positions, family, mode };
    if (was.family === family || was.mode !== mode || !chosen.current) return;
    const [from, to] = [was.positions[chosen.current], positions[chosen.current]];
    if (!from || !to || (from.x === to.x && from.y === to.y)) return;
    const { x, y, zoom } = flow.getViewport();
    flow.setViewport({ x: x - (to.x - from.x) * zoom, y: y - (to.y - from.y) * zoom, zoom });
  }, [positions, family, mode, flow]);

  // Whoever is selected moves out from under the details; whoever is being named, close enough to read.
  const placed = !!(selected && positions[selected]);
  useEffect(() => {
    const at = selected && latest.current[selected];
    if (!placed || !at) return;
    const { zoom, x, y } = flow.getViewport();
    if (isPhone()) return centerCard(flow, at, zoom);
    if (naming === selected && zoom < 0.8) return centerCard(flow, at, 0.9);
    const { width, height } = viewportStore.getState();
    const nudge = (start: number, size: number, low: number, high: number) =>
      start < low
        ? low - start
        : start + size > high
          ? Math.max(low - start, high - start - size)
          : 0;
    const dx = nudge(at.x * zoom + x, CARD_W * zoom, 28, width - PANEL_WIDTH - 28);
    const dy = nudge(at.y * zoom + y, CARD_H * zoom, 88, height - 84);
    if (dx || dy) flow.setViewport({ x: x + dx, y: y + dy, zoom }, { duration: 250 });
  }, [selected, naming, placed, flow, viewportStore]);

  // Refit when the arrangement changes, but not on every edit.
  useEffect(() => {
    const timer = setTimeout(fit, 60);
    return () => clearTimeout(timer);
  }, [mode, fit]);

  return (
    <CardActionsContext value={actions}>
      <ReactFlow
        style={{ backgroundColor: 'var(--paper)' }}
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => onSelect(n.id)}
        onPaneClick={() => onSelect(null)}
        onNodeContextMenu={(e, n) => {
          e.preventDefault();
          if (canEdit) onContextMenu(n.data.person, { x: e.clientX, y: e.clientY });
        }}
        onEdgeClick={(e, line) => {
          if (canEdit && family.relationshipById.has(line.id)) {
            onLine(line.id, { x: e.clientX, y: e.clientY });
          }
        }}
        zoomOnDoubleClick={false}
        onNodeDragStop={(_, __, dragged) => {
          if (!canEdit || dragged.length === 0) return;
          // Moving a card by hand switches to the free layout, starting from what's on screen.
          const next = { ...positions };
          for (const n of dragged) next[n.id] = n.position;
          setLayout('FREE', next);
        }}
        onConnect={onConnect}
        connectionRadius={10}
        // A finger that lands on a card usually means to move the view, not the card.
        nodesDraggable={canEdit && (mode === 'FREE' || !isTouch())}
        nodesConnectable={canEdit}
        edgesFocusable={false}
        nodeDragThreshold={4}
        deleteKeyCode={null}
        minZoom={MIN_ZOOM}
        maxZoom={2}
        onlyRenderVisibleElements={nodes.length > 300}
        fitView
        fitViewOptions={{ padding: 0.15, maxZoom: 1.1 }}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={26} size={1.5} color="var(--line-4)" />
        <Panel position="bottom-left" className="!m-3 flex flex-col items-start gap-2">
          {layers && (
            <fieldset className="border-line bg-surface flex flex-col gap-1.5 rounded-xl border p-3 text-sm shadow-md">
              <legend className="sr-only">Show on cards</legend>
              {(['photos', 'dates', 'ages', 'clans', 'pets'] as const).map((key) => (
                <label key={key} className="flex items-center gap-2 capitalize">
                  <input
                    type="checkbox"
                    checked={show[key]}
                    onChange={(e) => setShow({ ...show, [key]: e.target.checked })}
                    className="accent-brand size-4"
                  />
                  {key}
                </label>
              ))}
            </fieldset>
          )}
          <div className={cn(BAR, 'relative gap-0.5 max-md:gap-0')}>
            <Search
              onPick={(id) => {
                onSelect(id);
                center(id);
              }}
            />
            <IconButton label="Zoom out" className="max-md:hidden" onClick={() => flow.zoomOut()}>
              <MinusIcon className="size-4" />
            </IconButton>
            <IconButton label="Zoom in" className="max-md:hidden" onClick={() => flow.zoomIn()}>
              <PlusIcon className="size-4" />
            </IconButton>
            <IconButton label="Fit to screen" onClick={fit}>
              <MaximizeIcon className="size-4" />
            </IconButton>
            <span className="bg-line mx-1 h-5 w-px max-md:hidden" />
            <IconButton
              label={selected ? 'Focus on this branch' : 'Select someone to focus on their branch'}
              className="max-md:hidden"
              aria-pressed={focus && !!selected}
              disabled={!selected}
              onClick={() => setFocus(!focus)}
            >
              <FocusIcon className="size-4" />
            </IconButton>
            <IconButton
              label="Overview map"
              className="max-md:hidden"
              aria-pressed={map}
              onClick={() => setMap(!map)}
            >
              <MapIcon className="size-4" />
            </IconButton>
            <IconButton
              label="What cards show"
              aria-pressed={layers}
              onClick={() => setLayers(!layers)}
            >
              <LayersIcon className="size-4" />
            </IconButton>
            {canEdit && (
              <div
                role="radiogroup"
                aria-label="Arrangement"
                className="bg-paper-2 ml-1 flex rounded-lg p-0.5"
              >
                {LAYOUTS.map((l) => (
                  <button
                    key={l.mode}
                    type="button"
                    role="radio"
                    aria-checked={mode === l.mode}
                    onClick={() => {
                      // The first time, arranging by hand starts from the downward tree.
                      const fresh = l.mode === 'FREE' && Object.keys(tree.saved ?? {}).length === 0;
                      setLayout(l.mode, fresh ? autoLayout(family, 'TB') : undefined);
                    }}
                    className="text-ink-2 aria-checked:bg-surface aria-checked:text-ink rounded-md px-2 py-1 text-xs font-medium aria-checked:shadow-sm pointer-coarse:py-2.5"
                  >
                    {l.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </Panel>
        {canEdit && (
          <Panel
            position="bottom-right"
            className={cn(
              '!m-3',
              BAR,
              'gap-0.5',
              selected ? 'max-md:hidden md:!mr-[384px]' : 'max-md:!mb-[76px]',
            )}
          >
            <SaveBadge />
            <IconButton label="Undo (Ctrl+Z)" disabled={!tree.history.canUndo} onClick={tree.undo}>
              <UndoIcon className="size-4" />
            </IconButton>
            <IconButton
              label="Redo (Ctrl+Shift+Z)"
              disabled={!tree.history.canRedo}
              onClick={tree.redo}
            >
              <RedoIcon className="size-4" />
            </IconButton>
          </Panel>
        )}
        {map && !selected && family.persons.length > 8 && (
          <MiniMap
            pannable
            zoomable
            className="border-line-3 !mb-[72px] !hidden overflow-hidden rounded-2xl border shadow-md md:!block"
            nodeColor={(n) => (n as PersonNode).data.color}
            bgColor="var(--surface)"
            maskColor="color-mix(in srgb, var(--surface-3) 60%, transparent)"
          />
        )}
      </ReactFlow>
    </CardActionsContext>
  );
}

function Search({ onPick }: { onPick: (id: string) => void }) {
  const { family } = useTree();
  const [query, setQuery] = useState('');
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    return family.persons
      .filter((p) => {
        const text = [
          nameOf(p),
          lifespan(p),
          p.metadata.maiden_name,
          p.metadata.nickname,
          p.metadata.aliases,
          p.metadata.clan,
          p.metadata.birth_place,
          ...Object.values(p.metadata),
        ]
          .join(' ')
          .toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .slice(0, 8);
  }, [query, family]);
  const pick = (id: string) => {
    onPick(id);
    setQuery('');
  };
  return (
    <div className="relative max-md:w-11 max-md:has-[input:focus]:static">
      <div className="relative w-9 transition-[width] focus-within:w-52 motion-reduce:transition-none max-md:focus-within:absolute max-md:focus-within:inset-1 max-md:focus-within:z-10 max-md:focus-within:!h-auto max-md:focus-within:!w-auto md:has-[input:not(:placeholder-shown)]:w-52 pointer-coarse:w-11">
        <SearchIcon className="text-ink-3 pointer-events-none absolute inset-y-0 left-2.5 my-auto size-4" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches[0]) pick(matches[0].id);
            if (e.key === 'Escape') setQuery('');
          }}
          placeholder="Find someone"
          aria-label="Find someone"
          title="Find someone"
          className={`${inputClass} hover:bg-surface-2 focus:hover:bg-surface cursor-pointer border-transparent pl-8 not-focus:placeholder:text-transparent focus:cursor-text max-md:focus:h-full`}
        />
      </div>
      {query.trim() && (
        <ul className="border-line-2 bg-surface absolute bottom-full left-0 mb-3 w-64 overflow-hidden rounded-xl border shadow-lg">
          {matches.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => pick(p.id)}
                className="hover:bg-paper-2 flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm"
              >
                <Portrait person={p} className="size-7 text-[10px]" />
                <span className="min-w-0">
                  <span title={nameOf(p)} className="text-ink block truncate font-medium">
                    {nameOf(p)}
                  </span>
                  <span className="text-ink-3 block text-xs">{lifespan(p)}</span>
                </span>
              </button>
            </li>
          ))}
          {matches.length === 0 && <li className="text-ink-3 px-3 py-2 text-sm">No one found</li>}
        </ul>
      )}
    </div>
  );
}

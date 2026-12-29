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
  useStoreApi,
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
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { useTree } from '@/hooks/use-tree';
import type { Person } from '@/lib/api';
import { lifespan } from '@/lib/dates';
import { isPhone, isTouch } from '@/lib/device';
import { completeness, isPet, nameOf } from '@/lib/family';
import { CARD_H, CARD_W, edgeShape, type EdgeShape, type LayoutMode } from '@/lib/layout';
import { accentOf } from '@/lib/scene';

import PersonCard, { type PersonNode, type Side } from './person-card';
import { IconButton, inputClass, Portrait } from './ui';

type ShapeEdge = Edge<{ shape: EdgeShape; faded: boolean }, 'shape'>;

const ShapeLine = memo(function ShapeLine({ data }: EdgeProps<ShapeEdge>) {
  if (!data) return null;
  const { path, color, dash, heart } = data.shape;
  return (
    <g opacity={data.faded ? 0.12 : 1}>
      <path
        d={path}
        fill="none"
        stroke={color}
        strokeWidth={2.5}
        strokeDasharray={dash}
        strokeLinejoin="round"
      />
      {heart && (
        <g transform={`translate(${heart.x} ${heart.y})`}>
          <circle r={12} fill="#fff" stroke={color} strokeWidth={1.5} />
          <path
            transform="translate(-6.5 -6) scale(.54)"
            fill={color}
            d="M12 21 3.5 12.6a5.6 5.6 0 0 1 8-7.8l.5.5.5-.5a5.6 5.6 0 0 1 8 7.8z"
          />
        </g>
      )}
    </g>
  );
});

/** Brings a card to the middle of what can be seen of the tree. */
export function centerCard(flow: ReactFlowInstance, at: { x: number; y: number }, zoom = 1) {
  const phone = isPhone();
  const scale = phone ? Math.min(zoom, 0.8) : zoom;
  // On a phone the details cover the lower 60%, so the middle is higher up.
  const shift = phone ? (0.3 * (window.innerHeight - 112)) / scale : 0;
  flow.setCenter(at.x + CARD_W / 2, at.y + CARD_H / 2 + shift, { zoom: scale, duration: 500 });
}

const MIN_ZOOM = 0.03;
const nodeTypes = { person: PersonCard };
const edgeTypes = { shape: ShapeLine };

const LAYOUTS: { mode: LayoutMode; label: string }[] = [
  { mode: 'TB', label: 'Down' },
  { mode: 'LR', label: 'Across' },
  { mode: 'FREE', label: 'Free' },
];

export function Canvas({
  selected,
  onSelect,
  onAdd,
  onContextMenu,
}: {
  selected: string | null;
  onSelect: (id: string | null) => void;
  onAdd: (person: Person, side: Side) => void;
  onContextMenu: (person: Person, x: number, y: number) => void;
}) {
  const tree = useTree();
  const { family, positions, memories, canEdit, mode, setLayout, connect } = tree;
  const flow = useReactFlow();
  const store = useStoreApi();
  const [focus, setFocus] = useState(false);
  const [map, setMap] = useState(true);
  const [layers, setLayers] = useState(false);
  const [show, setShow] = useState({ photos: true, dates: true, ages: true, pets: true });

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
              memories: count,
              percent: completeness(p, family, count).percent,
              faded: !!branch && !branch.has(p.id) && !branch.has(p.metadata.owner_id as string),
              canEdit,
              show,
              onAdd,
            },
          };
        }),
    [family, positions, memoryCounts, selected, branch, canEdit, show, onAdd],
  );
  const [nodes, setNodes, onNodesChange] = useNodesState<PersonNode>(derived);
  useEffect(() => setNodes(derived), [derived, setNodes]);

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
        data: { shape, faded },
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
            color: '#8C8782',
            dash: '2 5',
          },
          faded: !!branch && !branch.has(p.metadata.owner_id as string),
        },
      });
    }
    return lines;
  }, [nodes, family, mode, branch]);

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
  const fit = useCallback(() => {
    const { width, height } = store.getState();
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
    // On a phone the search box and toolbar take a real share of the height.
    const padding = isPhone() ? ({ top: '68px', bottom: '76px', x: '16px' } as const) : 0.15;
    flow.setViewport(getViewportForBounds(bounds, width, height, MIN_ZOOM, 1.1, padding), {
      duration: 400,
    });
  }, [flow, store]);

  useEffect(() => {
    const at = selected && latest.current[selected];
    if (at && isPhone()) centerCard(flow, at, flow.getZoom());
  }, [selected, flow]);

  // Refit when the arrangement changes, but not on every edit.
  useEffect(() => {
    const timer = setTimeout(fit, 60);
    return () => clearTimeout(timer);
  }, [mode, fit]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      onNodesChange={onNodesChange}
      onNodeClick={(_, n) => onSelect(n.id)}
      onPaneClick={() => onSelect(null)}
      onNodeContextMenu={(e, n) => {
        e.preventDefault();
        if (canEdit) onContextMenu(n.data.person, e.clientX, e.clientY);
      }}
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
      <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="#D6D0BE" />
      <Panel position="top-left" className={cn('!m-3', selected && 'max-md:hidden')}>
        <Search
          onPick={(id) => {
            onSelect(id);
            center(id);
          }}
        />
      </Panel>
      <Panel position="bottom-left" className="!m-3 flex flex-col items-start gap-2">
        {layers && (
          <fieldset className="flex flex-col gap-1.5 rounded-xl border border-[#D6D0BE] bg-white p-3 text-sm shadow-md">
            <legend className="sr-only">Show on cards</legend>
            {(['photos', 'dates', 'ages', 'pets'] as const).map((key) => (
              <label key={key} className="flex items-center gap-2 capitalize">
                <input
                  type="checkbox"
                  checked={show[key]}
                  onChange={(e) => setShow({ ...show, [key]: e.target.checked })}
                  className="size-4 accent-[#7D6B3D]"
                />
                {key}
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center gap-0.5 rounded-xl border border-[#D6D0BE] bg-white p-1 shadow-sm max-md:gap-0">
          {canEdit && (
            <>
              <IconButton
                label="Undo (Ctrl+Z)"
                disabled={!tree.history.canUndo}
                onClick={tree.undo}
              >
                <UndoIcon className="size-4" />
              </IconButton>
              <IconButton
                label="Redo (Ctrl+Shift+Z)"
                disabled={!tree.history.canRedo}
                onClick={tree.redo}
              >
                <RedoIcon className="size-4" />
              </IconButton>
              <span className="mx-1 h-5 w-px bg-[#D6D0BE] max-md:hidden" />
            </>
          )}
          <IconButton label="Zoom out" className="max-md:hidden" onClick={() => flow.zoomOut()}>
            <MinusIcon className="size-4" />
          </IconButton>
          <IconButton label="Zoom in" className="max-md:hidden" onClick={() => flow.zoomIn()}>
            <PlusIcon className="size-4" />
          </IconButton>
          <IconButton label="Fit to screen" onClick={fit}>
            <MaximizeIcon className="size-4" />
          </IconButton>
          <span className="mx-1 h-5 w-px bg-[#D6D0BE] max-md:hidden" />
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
              className="ml-1 flex rounded-lg bg-[#F5F2E9] p-0.5"
            >
              {LAYOUTS.map((l) => (
                <button
                  key={l.mode}
                  type="button"
                  role="radio"
                  aria-checked={mode === l.mode}
                  onClick={() => setLayout(l.mode)}
                  className="rounded-md px-2 py-1 text-xs font-medium text-[#5E5954] aria-checked:bg-white aria-checked:text-[#2D2926] aria-checked:shadow-sm pointer-coarse:py-2.5"
                >
                  {l.label}
                </button>
              ))}
            </div>
          )}
        </div>
      </Panel>
      {map && family.persons.length > 8 && (
        <MiniMap
          pannable
          zoomable
          className="!hidden overflow-hidden rounded-xl border border-[#D6D0BE] md:!block"
          nodeColor={(n) => accentOf((n as PersonNode).data.person.gender)}
          maskColor="rgba(237,234,216,.6)"
        />
      )}
    </ReactFlow>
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
        const text = [nameOf(p), lifespan(p), p.metadata.maiden_name, p.metadata.birth_place]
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
    <div className="w-56">
      <div className="relative">
        <SearchIcon className="pointer-events-none absolute inset-y-0 left-2.5 my-auto size-4 text-[#8C8782]" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && matches[0]) pick(matches[0].id);
            if (e.key === 'Escape') setQuery('');
          }}
          placeholder="Find someone"
          aria-label="Find someone"
          className={`${inputClass} pl-8 shadow-sm`}
        />
      </div>
      {query.trim() && (
        <ul className="mt-1 overflow-hidden rounded-xl border border-[#D6D0BE] bg-white shadow-lg">
          {matches.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                onClick={() => pick(p.id)}
                className="flex w-full items-center gap-2 px-2 py-1.5 text-left text-sm hover:bg-[#F5F2E9]"
              >
                <Portrait person={p} className="size-7 text-[10px]" />
                <span className="min-w-0">
                  <span className="block truncate font-medium text-[#2D2926]">{nameOf(p)}</span>
                  <span className="block text-xs text-[#8C8782]">{lifespan(p)}</span>
                </span>
              </button>
            </li>
          ))}
          {matches.length === 0 && (
            <li className="px-3 py-2 text-sm text-[#8C8782]">No one found</li>
          )}
        </ul>
      )}
    </div>
  );
}

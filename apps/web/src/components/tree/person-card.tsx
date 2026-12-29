import { cn } from '@workspace/ui/lib/utils';
import { Handle, Position, useConnection, type Node, type NodeProps } from '@xyflow/react';
import { PlusIcon } from 'lucide-react';
import { memo } from 'react';

import type { Person } from '@/lib/api';
import { ageOf, isDeceased, lifespan } from '@/lib/dates';
import { isPet, nameOf } from '@/lib/family';
import { CARD_H, CARD_W } from '@/lib/layout';
import { accentOf } from '@/lib/scene';

import { Portrait } from './ui';

export type Side = 'parent' | 'partner' | 'child';

export type PersonNode = Node<
  {
    person: Person;
    memories: number;
    percent: number;
    faded: boolean;
    canEdit: boolean;
    show: { photos: boolean; dates: boolean; ages: boolean };
    onAdd: (person: Person, side: Side) => void;
  },
  'person'
>;

const SIDES: { side: Side; id: string; position: Position; label: string }[] = [
  { side: 'parent', id: 'parent', position: Position.Top, label: 'Add a parent' },
  { side: 'child', id: 'child', position: Position.Bottom, label: 'Add a child' },
  { side: 'partner', id: 'partner-l', position: Position.Left, label: 'Add a partner or sibling' },
  { side: 'partner', id: 'partner-r', position: Position.Right, label: 'Add a partner or sibling' },
];

function PersonCard({ data, selected }: NodeProps<PersonNode>) {
  const { person, memories, percent, faded, canEdit, show, onAdd } = data;
  const connecting = useConnection((c) => c.inProgress);
  const accent = accentOf(person.gender);
  const age = ageOf(person);
  const dead = isDeceased(person);
  const pet = isPet(person);

  return (
    <div
      className={cn(
        'group relative flex flex-col items-center rounded-2xl border-2 bg-white px-2 pt-4 pb-2 text-center shadow-sm transition-[opacity,box-shadow] hover:shadow-md',
        faded && 'opacity-20',
        selected && 'shadow-lg ring-4 ring-[#7D6B3D]/25',
      )}
      style={{ width: CARD_W, height: CARD_H, borderColor: dead ? `${accent}99` : accent }}
    >
      {show.ages && age && (
        <span className="absolute top-2 left-2 rounded-full bg-[#F5F2E9] px-1.5 py-0.5 text-[10px] font-medium text-[#5E5954]">
          {dead ? `lived ${age.years}` : age.years}
        </span>
      )}
      {canEdit && percent < 100 && (
        <svg viewBox="0 0 20 20" className="absolute top-2 right-2 size-5 -rotate-90">
          <title>{`Profile ${percent}% complete`}</title>
          <circle cx="10" cy="10" r="8" fill="none" stroke="#EDEAD8" strokeWidth="3" />
          <circle
            cx="10"
            cy="10"
            r="8"
            fill="none"
            stroke={accent}
            strokeWidth="3"
            pathLength="100"
            strokeDasharray={`${percent} 100`}
          />
        </svg>
      )}
      {show.photos && (
        <Portrait
          person={person}
          className={cn('mb-2 size-[72px] text-xl', dead && 'grayscale-[.4]')}
        />
      )}
      <p className="line-clamp-2 text-sm leading-tight font-semibold text-[#2D2926]">
        {nameOf(person)}
      </p>
      {show.dates && lifespan(person) && (
        <p className="mt-0.5 text-[11px] text-[#5E5954]">{lifespan(person)}</p>
      )}
      {memories > 0 && (
        <p className="mt-auto rounded-full bg-[#F5F2E9] px-2 py-0.5 text-[10px] font-medium text-[#7D6B3D]">
          {memories} {memories === 1 ? 'memory' : 'memories'}
        </p>
      )}

      {/* While a connection is dragged, the whole card is the drop target. */}
      <Handle
        type="target"
        id="card"
        position={Position.Top}
        isConnectableStart={false}
        className={cn(
          '!inset-0 !size-full !transform-none !rounded-2xl !border-0 !bg-transparent',
          !connecting && '!pointer-events-none',
        )}
      />
      {/* Lines need a handle to start from, for people who can't edit too. */}
      <Handle
        type="source"
        id="line"
        position={Position.Bottom}
        isConnectable={false}
        className="!pointer-events-none !opacity-0"
      />
      {canEdit &&
        !pet &&
        SIDES.map(({ side, id, position, label }) => (
          <Handle
            key={id}
            type="source"
            id={id}
            position={position}
            title={`${label}, or drag to someone already on the tree`}
            onClick={(e) => {
              e.stopPropagation();
              onAdd(person, side);
            }}
            className={cn(
              '!flex !size-7 !cursor-pointer !items-center !justify-center !rounded-full !border-2 !border-white !bg-[#7D6B3D] !text-white !shadow-md hover:!bg-[#6A5A32]',
              !selected &&
                'pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100',
            )}
          >
            <PlusIcon className="pointer-events-none size-4" />
          </Handle>
        ))}
    </div>
  );
}

export default memo(PersonCard);

import { cn } from '@workspace/ui/lib/utils';
import { Handle, Position, useConnection, type Node, type NodeProps } from '@xyflow/react';
import { BookHeartIcon, CameraIcon, PlusIcon } from 'lucide-react';
import { createContext, memo, useContext, useState } from 'react';

import type { Person } from '@/lib/api';
import { ageOf, isDeceased, lifespan } from '@/lib/dates';
import { fullName, isPet, isUnnamed, nameOf } from '@/lib/family';
import { BAND_H, CARD_H, CARD_W, nameSize } from '@/lib/layout';

import { Portrait, tint } from './ui';

export type Side = 'parent' | 'partner' | 'child';
export type Point = { x: number; y: number };

export type CardShow = { photos: boolean; dates: boolean; ages: boolean; clans: boolean };

export type PersonNode = Node<
  {
    person: Person;
    color: string;
    memories: number;
    percent: number;
    faded: boolean;
    canEdit: boolean;
    needsParent: boolean;
    naming: boolean;
    /** Filled in when someone new gets a name, because it runs in the family. */
    surname: string;
    show: CardShow;
  },
  'person'
>;

export type CardActions = {
  add: (person: Person, side: Side, at: Point) => void;
  rename: (id: string | null) => void;
  saveName: (person: Person, name: Partial<Person>) => void;
  pickPhoto: (person: Person, file: File) => void;
};

/** Actions reach the cards directly, so giving one card a name doesn't redraw the others. */
export const CardActionsContext = createContext<CardActions | null>(null);

const SIDES: { side: Side; id: string; position: Position; label: string }[] = [
  { side: 'parent', id: 'parent', position: Position.Top, label: 'Add a parent' },
  { side: 'child', id: 'child', position: Position.Bottom, label: 'Add a child' },
  { side: 'partner', id: 'partner-l', position: Position.Left, label: 'Add a partner or sibling' },
  { side: 'partner', id: 'partner-r', position: Position.Right, label: 'Add a partner or sibling' },
];

function PersonCard({ data, selected }: NodeProps<PersonNode>) {
  const { person, color, memories, percent, faded, canEdit, needsParent, naming, show } = data;
  const actions = useContext(CardActionsContext)!;
  const connecting = useConnection((c) => c.inProgress);
  const [dropping, setDropping] = useState(false);
  const age = ageOf(person);
  const dead = isDeceased(person);
  const pet = isPet(person);
  const unnamed = isUnnamed(person);
  const clan = show.clans && String(person.metadata.clan ?? '').trim();
  const acceptsPhoto = (e: React.DragEvent) =>
    canEdit && [...e.dataTransfer.items].some((i) => i.type.startsWith('image/'));

  return (
    <div
      className={cn(
        'group relative flex flex-col items-center rounded-[18px] border-[1.5px] bg-white px-2 pt-2.5 pb-2 text-center shadow-[0_1px_2px_rgba(45,41,38,.07),0_8px_22px_-6px_rgba(45,41,38,.14)] transition-[opacity,box-shadow] duration-200 hover:shadow-[0_2px_4px_rgba(45,41,38,.08),0_16px_32px_-8px_rgba(45,41,38,.22)]',
        faded && 'opacity-20',
        selected && 'ring-4 ring-[#D99A2B]/25',
        dropping && 'ring-4 ring-[#4F7A6B]/40',
      )}
      style={{ width: CARD_W, height: CARD_H, borderColor: selected ? '#D99A2B' : color }}
      onDoubleClick={() => canEdit && actions.rename(person.id)}
      onDragOver={(e) => {
        if (!acceptsPhoto(e)) return;
        e.preventDefault();
        setDropping(true);
      }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => {
        setDropping(false);
        const file = e.dataTransfer.files[0];
        if (!canEdit || !file?.type.startsWith('image/')) return;
        e.preventDefault();
        actions.pickPhoto(person, file);
      }}
    >
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 rounded-t-[16px]"
        style={{ height: !show.photos ? 10 : naming ? 30 : BAND_H, background: tint(color, 24) }}
      />
      {show.ages && age && (
        <span
          title={dead ? `Lived ${age.years} years` : `${age.years} years old`}
          className="absolute top-2 left-2.5 text-[11px] font-medium text-[#5E5954] tabular-nums"
        >
          {age.years}
        </span>
      )}
      {canEdit && percent < 100 && (
        <svg
          viewBox="0 0 20 20"
          className={cn(
            'absolute top-2 right-2 size-[18px] -rotate-90 transition-opacity',
            !selected && 'opacity-0 group-hover:opacity-100',
          )}
        >
          <title>{`Profile ${percent}% complete`}</title>
          <circle cx="10" cy="10" r="8" fill="none" stroke="#fff" strokeWidth="3" />
          <circle
            cx="10"
            cy="10"
            r="8"
            fill="none"
            stroke={color}
            strokeWidth="3"
            pathLength="100"
            strokeDasharray={`${percent} 100`}
          />
        </svg>
      )}
      {show.photos && (
        <div className={cn('relative shrink-0', naming ? 'mb-1.5' : 'mb-1')}>
          <Portrait
            person={person}
            color={color}
            className={cn(
              'border-0 ring-[3px] ring-white',
              naming ? 'size-10' : 'size-16',
              dead && 'grayscale-[.35]',
            )}
          />
          {canEdit && !naming && (
            <label
              title="Add a photo, or drop one on the card"
              className={cn(
                'absolute -right-1 -bottom-1 flex size-6 cursor-pointer items-center justify-center rounded-full border border-[#DDD8CA] bg-white text-[#6B665E] shadow-sm focus-within:ring-2 focus-within:ring-[#D99A2B] hover:text-[#2D2926]',
                !selected && 'opacity-0 group-hover:opacity-100 focus-within:opacity-100',
              )}
            >
              <CameraIcon className="size-3.5" />
              <input
                type="file"
                accept="image/*"
                aria-label={`Photo of ${nameOf(person)}`}
                tabIndex={selected ? 0 : -1}
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) actions.pickPhoto(person, file);
                  e.target.value = '';
                }}
              />
            </label>
          )}
        </div>
      )}
      {naming ? (
        <NameForm person={person} surname={data.surname} />
      ) : (
        <div className="flex min-h-0 w-full flex-1 flex-col items-center justify-center">
          <p
            title={nameOf(person)}
            style={{ fontSize: nameSize(nameOf(person)) }}
            className={cn(
              'line-clamp-2 w-full leading-[1.2] font-semibold tracking-[-0.01em] text-balance text-[#2D2926]',
              unnamed && 'font-medium text-[#8C8782]',
            )}
          >
            {unnamed ? (canEdit ? 'Add a name' : 'Unnamed') : fullName(person)}
          </p>
          {show.dates && lifespan(person) && (
            <p className="mt-0.5 text-xs leading-4 text-[#5E5954] tabular-nums">
              {lifespan(person)}
            </p>
          )}
          {(clan || memories > 0) && (
            <p className="mt-1 flex max-w-full items-center gap-1 text-[10px] font-medium text-[#6B665E]">
              {clan && (
                <span
                  title={`Clan: ${clan}`}
                  className="truncate rounded-full bg-[#F1EEE5] px-2 py-0.5"
                >
                  {clan}
                </span>
              )}
              {memories > 0 && (
                <span
                  title={`${memories} ${memories === 1 ? 'memory' : 'memories'}`}
                  className="flex shrink-0 items-center gap-0.5 rounded-full bg-[#F1EEE5] px-1.5 py-0.5"
                >
                  <BookHeartIcon className="size-3" /> {memories}
                </span>
              )}
            </p>
          )}
        </div>
      )}

      {/* While a connection is dragged, the whole card is the drop target. */}
      <Handle
        type="target"
        id="card"
        position={Position.Top}
        isConnectableStart={false}
        className={cn(
          '!inset-0 !size-full !transform-none !rounded-[18px] !border-0 !bg-transparent',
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
      {needsParent && !naming && (
        <button
          type="button"
          title="Add the other parent"
          aria-label={`Add the other parent of ${nameOf(person)}`}
          onClick={(e) => {
            e.stopPropagation();
            actions.add(person, 'parent', { x: e.clientX, y: e.clientY });
          }}
          className="nodrag absolute -top-3 left-[68%] z-10 flex size-6 items-center justify-center rounded-full border-2 border-dashed border-[#8FA79B] bg-white text-xs font-bold text-[#2F5D4A] hover:border-solid hover:bg-[#EAF0EC] focus-visible:ring-2 focus-visible:ring-[#2F5D4A] focus-visible:outline-none"
        >
          ?
        </button>
      )}
      {canEdit &&
        !pet &&
        !naming &&
        SIDES.map(({ side, id, position, label }) => (
          <Handle
            key={id}
            type="source"
            id={id}
            position={position}
            title={`${label}, or drag to someone already on the tree`}
            onClick={(e) => {
              e.stopPropagation();
              actions.add(person, side, { x: e.clientX, y: e.clientY });
            }}
            className={cn(
              '!flex !size-7 !cursor-pointer !items-center !justify-center !rounded-full !border-2 !border-[#D99A2B] !bg-white !text-[#A86F0E] !shadow-md hover:!bg-[#D99A2B] hover:!text-white',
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

/** The name, typed straight onto the card. Enter or clicking away saves, Escape leaves it. */
function NameForm({ person, surname }: { person: Person; surname: string }) {
  const { rename, saveName } = useContext(CardActionsContext)!;
  const blank = isUnnamed(person);
  const start = {
    first_name: blank ? '' : person.first_name,
    middle_name: String(person.metadata.middle_name ?? ''),
    last_name: person.last_name || (blank ? surname : ''),
  };
  const [name, setName] = useState(start);
  const save = () => {
    rename(null);
    const typed = Object.fromEntries(
      Object.entries(name).map(([k, v]) => [k, v.trim()]),
    ) as typeof name;
    // A surname that was only suggested is not worth keeping on its own.
    if (blank && !typed.first_name && !typed.middle_name && typed.last_name === surname) return;
    const { middle_name, ...rest } = typed;
    const changed =
      middle_name !== start.middle_name ||
      rest.first_name !== person.first_name ||
      rest.last_name !== person.last_name;
    if (changed) saveName(person, { ...rest, metadata: { middle_name } });
  };
  const field = (key: keyof typeof name, label: string) => (
    <input
      aria-label={label}
      placeholder={label}
      autoFocus={key === 'first_name'}
      maxLength={200}
      value={name[key]}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setName({ ...name, [key]: e.target.value })}
      className="h-[26px] w-full rounded-md border border-[#DDD8CA] bg-white px-1.5 text-center text-xs text-[#2D2926] outline-none placeholder:text-[#8C8782] focus:border-[#D99A2B] focus:ring-2 focus:ring-[#D99A2B]/25"
    />
  );
  return (
    <form
      aria-label={`Name of ${nameOf(person)}`}
      className="nodrag nopan flex w-full flex-col gap-1"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        // The canvas moves cards with the arrow keys and must not see them here.
        e.stopPropagation();
        if (e.key === 'Escape') rename(null);
      }}
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && save()}
    >
      {field('first_name', 'First name')}
      {field('middle_name', 'Other names')}
      {field('last_name', 'Last name')}
      <button type="submit" hidden />
    </form>
  );
}

export default memo(PersonCard);

import { cn } from '@workspace/ui/lib/utils';
import {
  CameraIcon,
  ChevronDownIcon,
  CombineIcon,
  LocateIcon,
  PlusIcon,
  Trash2Icon,
  UnlinkIcon,
  XIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import { mediaApi, type Memory, type Person, type Relationship } from '@/lib/api';
import { ageOf, formatDate, isDeceased, lifespan } from '@/lib/dates';
import { completeness, isPet, lineageOf, nameOf, type Link } from '@/lib/family';
import { MAIN_DETAILS, MORE_DETAILS } from '@/lib/fields';

import { CombinedPersonSection } from './combined-person';
import { PARENT_KINDS, parentKind } from './context-menu';
import { History } from './history';
import { AttachButton, MediaTile, MemoryDialog, timeline, TimelineEntry } from './memories';
import type { Side } from './person-card';
import { SourcesSection } from './sources';
import {
  CLANS_LIST,
  CommitInput,
  DateInput,
  Field,
  IconButton,
  inputClass,
  panelClass,
  PersonChip,
  Portrait,
  Segments,
  SoftButton,
} from './ui';

export function Inspector({
  person,
  onClose,
  onSelect,
  onLocate,
  onAdd,
  onMerge,
  onPhoto,
  floating,
  focusName,
  onNameFocused,
}: {
  person: Person;
  onClose: () => void;
  onSelect: (id: string) => void;
  onLocate: () => void;
  onAdd: (person: Person, side: Side) => void;
  onMerge: () => void;
  onPhoto: (file: File) => void;
  floating: boolean;
  /** Someone just added on a phone, where the card is too small to type on. */
  focusName: boolean;
  onNameFocused: () => void;
}) {
  const tree = useTree();
  const {
    family,
    canEdit,
    isMember,
    treeId,
    updatePerson,
    memories,
    places,
    media,
    fields,
    combined,
  } = tree;
  const [tab, setTab] = useState<'about' | 'family' | 'timeline' | 'history'>('about');
  const [editing, setEditing] = useState<Memory | 'new' | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!focusName) return;
    // The name is on the first tab, which may have to appear before it can take the focus.
    if (tab !== 'about') return setTab('about');
    panel.current?.querySelector<HTMLInputElement>('input:not([type=file])')?.focus();
    onNameFocused();
  }, [focusName, tab, onNameFocused]);

  const entries = useMemo(
    () => timeline({ family, memories, places }, person.id),
    [family, memories, places, person.id],
  );
  const mine = memories.filter((m) => m.person_ids.includes(person.id));
  const files = media.filter((m) => m.person_id === person.id);
  const { percent, next } = completeness(person, family, mine.length);
  const age = ageOf(person);
  const pet = isPet(person);
  const text = (key: string) => String(person.metadata[key] ?? '');
  const setMeta = (key: string) => (value: string) =>
    updatePerson(person.id, { metadata: { [key]: value } });

  return (
    <aside
      ref={panel}
      aria-label={nameOf(person)}
      className={cn(
        'absolute inset-x-0 bottom-0 z-20 flex h-[60%] flex-col overflow-hidden rounded-t-2xl border-t border-[#DAD6C9] shadow-2xl',
        panelClass(floating),
      )}
    >
      <header className="flex items-center gap-3 p-4 pb-3">
        <button
          type="button"
          disabled={!canEdit}
          aria-label="Change photo"
          onClick={() => photoInput.current?.click()}
          className="group relative rounded-full focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/50 focus-visible:outline-none"
        >
          <Portrait person={person} className="size-14 text-lg" />
          {canEdit && (
            <span className="absolute -right-1 -bottom-1 rounded-full border border-[#DAD6C9] bg-white p-1 text-[#5E5954] group-hover:text-[#2F5D4A]">
              <CameraIcon className="size-3.5" />
            </span>
          )}
        </button>
        <input
          ref={photoInput}
          type="file"
          accept="image/*"
          hidden
          aria-label="Choose a portrait"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) onPhoto(file);
            e.target.value = '';
          }}
        />
        <div className="min-w-0 flex-1">
          <h2
            title={nameOf(person)}
            className="line-clamp-2 font-['Playfair_Display_Variable'] text-xl leading-tight font-semibold text-[#2D2926]"
          >
            {nameOf(person)}
          </h2>
          <p className="truncate text-sm text-[#5E5954]">
            {[lifespan(person), age && `${isDeceased(person) ? 'lived ' : ''}${age.years} years`]
              .filter(Boolean)
              .join(' · ') || (pet ? text('species') : 'No dates yet')}
          </p>
        </div>
        <div className="flex self-start">
          <IconButton label="Center on the tree" onClick={onLocate}>
            <LocateIcon className="size-4" />
          </IconButton>
          <IconButton label="Close" onClick={onClose}>
            <XIcon className="size-4" />
          </IconButton>
        </div>
      </header>
      <div className="px-4 pb-3">
        <Segments
          label="Section"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'about', label: 'About' },
            { value: 'family', label: 'Family' },
            { value: 'timeline', label: `Timeline (${entries.length})` },
            ...(isMember ? [{ value: 'history' as const, label: 'History' }] : []),
          ]}
        />
      </div>

      <div className="flex-1 overflow-y-auto border-t border-[#ECEAE1] p-4">
        {tab === 'about' && (
          <div key={person.id} className="flex flex-col gap-4">
            {canEdit && next && (
              <p className="text-sm text-[#5E5954]">
                <span className="font-semibold text-[#2F5D4A]">{percent}% complete.</span> Add{' '}
                {next} next.
              </p>
            )}
            {combined && <CombinedPersonSection person={person} onSelect={onSelect} />}
            <div className="grid grid-cols-2 gap-3">
              <Field label={pet ? 'Name' : 'First name'}>
                {(id) => (
                  <CommitInput
                    id={id}
                    disabled={!canEdit}
                    value={person.first_name}
                    onCommit={(first_name) => updatePerson(person.id, { first_name })}
                  />
                )}
              </Field>
              {pet ? (
                <Field label="Kind of animal">
                  {(id) => (
                    <CommitInput
                      id={id}
                      disabled={!canEdit}
                      value={text('species')}
                      onCommit={(v) => v && setMeta('species')(v)}
                    />
                  )}
                </Field>
              ) : (
                <Field label="Last name">
                  {(id) => (
                    <CommitInput
                      id={id}
                      disabled={!canEdit}
                      value={person.last_name}
                      onCommit={(last_name) => updatePerson(person.id, { last_name })}
                    />
                  )}
                </Field>
              )}
              {!pet &&
                MAIN_DETAILS.filter(([key]) => canEdit || text(key)).map(([key, label]) => (
                  <Field key={key} label={label}>
                    {(id) => (
                      <CommitInput
                        id={id}
                        disabled={!canEdit}
                        list={key === 'clan' ? CLANS_LIST : undefined}
                        value={text(key)}
                        onCommit={setMeta(key)}
                      />
                    )}
                  </Field>
                ))}
            </div>
            {!pet && (
              <Segments
                label="Gender"
                disabled={!canEdit}
                value={person.gender}
                options={[
                  { value: 'female', label: 'Female' },
                  { value: 'male', label: 'Male' },
                  { value: 'other', label: 'Other' },
                ]}
                onChange={(gender) =>
                  gender !== person.gender && updatePerson(person.id, { gender })
                }
              />
            )}
            <Segments
              label="Living or deceased"
              disabled={!canEdit}
              value={isDeceased(person) ? 'deceased' : 'living'}
              options={[
                { value: 'living', label: 'Living' },
                { value: 'deceased', label: 'Deceased' },
              ]}
              onChange={(v) =>
                updatePerson(
                  person.id,
                  v === 'living'
                    ? { is_deceased: false, date_of_death: '' }
                    : { is_deceased: true },
                )
              }
            />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Born">
                {(id) => (
                  <DateInput
                    id={id}
                    disabled={!canEdit}
                    value={person.date_of_birth}
                    onChange={(date_of_birth) => updatePerson(person.id, { date_of_birth })}
                  />
                )}
              </Field>
              {isDeceased(person) && (
                <Field label="Died">
                  {(id) => (
                    <DateInput
                      id={id}
                      disabled={!canEdit}
                      value={person.date_of_death}
                      onChange={(date_of_death) =>
                        updatePerson(person.id, { date_of_death, is_deceased: true })
                      }
                    />
                  )}
                </Field>
              )}
            </div>
            <Field label="Notes">
              {(id) => (
                <CommitInput
                  id={id}
                  multiline
                  disabled={!canEdit}
                  placeholder="Habits, passions, the way they told a joke…"
                  value={text('notes') || person.bio}
                  onCommit={(notes) =>
                    updatePerson(person.id, { metadata: { notes }, ...(person.bio && { bio: '' }) })
                  }
                />
              )}
            </Field>
            {!pet && (
              <details
                className="group/details"
                open={
                  !canEdit ||
                  MORE_DETAILS.some(([k]) => person.metadata[k]) ||
                  fields.some((f) => person.metadata[f.key])
                }
              >
                <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg py-1 text-sm font-medium text-[#2D2926]">
                  More details
                  <ChevronDownIcon className="size-4 transition-transform group-open/details:rotate-180" />
                </summary>
                <div className="mt-2 grid grid-cols-2 gap-3">
                  {MORE_DETAILS.filter(
                    ([key]) =>
                      (canEdit || text(key)) && (key !== 'death_place' || isDeceased(person)),
                  ).map(([key, label]) => (
                    <div key={key} className={key === 'aliases' ? 'col-span-2' : undefined}>
                      <Field
                        label={label}
                        hint={key === 'aliases' ? 'One name per line' : undefined}
                      >
                        {(id) => (
                          <CommitInput
                            id={id}
                            multiline={key === 'aliases'}
                            disabled={!canEdit}
                            placeholder={
                              key === 'aliases' ? 'Birth, married, nick or other names' : undefined
                            }
                            value={text(key)}
                            onCommit={setMeta(key)}
                          />
                        )}
                      </Field>
                    </div>
                  ))}
                  {fields
                    .filter((f) => canEdit || person.metadata[f.key])
                    .map((f) => (
                      <Field key={f.id} label={f.label} hint={f.hint || undefined}>
                        {(id) => (
                          <CommitInput
                            id={id}
                            disabled={!canEdit}
                            value={text(f.key)}
                            onCommit={setMeta(f.key)}
                          />
                        )}
                      </Field>
                    ))}
                </div>
              </details>
            )}
            {!pet && <SourcesSection person={person} />}
            {files.length > 0 && (
              <div className="grid grid-cols-3 gap-2">
                {files.map((m) => (
                  <MediaTile
                    key={m.id}
                    media={m}
                    onDelete={
                      canEdit
                        ? async () => {
                            try {
                              await mediaApi.delete(treeId, m.id);
                              await tree.refreshMemories();
                            } catch (err) {
                              toast.error(errorText(err));
                            }
                          }
                        : undefined
                    }
                  />
                ))}
              </div>
            )}
            {canEdit && (
              <>
                <AttachButton owner={{ person_id: person.id }} />
                <button
                  type="button"
                  onClick={onMerge}
                  className="mt-2 inline-flex items-center gap-1.5 self-start text-sm text-[#5E5954] hover:text-[#2D2926] pointer-coarse:py-2"
                >
                  <CombineIcon className="size-4" /> Merge with a duplicate
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    const name = nameOf(person);
                    if (await tree.deletePerson(person)) {
                      onClose();
                      toast.success(`${name} removed`, {
                        action: { label: 'Undo', onClick: () => tree.undo() },
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 self-start text-sm text-[#5E5954] hover:text-red-700 pointer-coarse:py-2"
                >
                  <Trash2Icon className="size-4" /> Remove from tree
                </button>
              </>
            )}
          </div>
        )}
        {tab === 'family' && (
          <FamilyTab key={person.id} person={person} onSelect={onSelect} onAdd={onAdd} />
        )}
        {tab === 'history' && isMember && <History key={person.id} person={person} />}
        {tab === 'timeline' && (
          <div className="flex flex-col gap-3">
            {canEdit && (
              <SoftButton onClick={() => setEditing('new')}>
                <PlusIcon className="size-4" /> Add a memory
              </SoftButton>
            )}
            {entries.length === 0 && (
              <p className="py-6 text-center text-sm text-[#5E5954]">
                School, first job, the trip everyone still talks about. Start anywhere.
              </p>
            )}
            <ul className="flex flex-col gap-2">
              {entries.map((e) => (
                <TimelineEntry key={e.key} entry={e} onEdit={setEditing} />
              ))}
            </ul>
          </div>
        )}
      </div>

      {editing && (
        <MemoryDialog
          memory={editing === 'new' ? undefined : editing}
          personId={person.id}
          onClose={() => setEditing(null)}
        />
      )}
    </aside>
  );
}

function FamilyTab({
  person,
  onSelect,
  onAdd,
}: {
  person: Person;
  onSelect: (id: string) => void;
  onAdd: (person: Person, side: Side) => void;
}) {
  const { family, people, canEdit, disconnect, setKind } = useTree();
  const [other, setOther] = useState('');
  const pets = family.persons.filter((p) => p.metadata.owner_id === person.id);
  const owner = isPet(person) && family.byId.get(String(person.metadata.owner_id));

  if (owner) {
    return (
      <div className="flex items-center gap-2 text-sm text-[#5E5954]">
        Belongs with <PersonChip person={owner} onClick={() => onSelect(owner.id)} />
      </div>
    );
  }

  const row = (l: Link) => (
    <li key={l.id} className="flex items-center gap-2">
      <PersonChip person={l.person} onClick={() => onSelect(l.id)} />
      {canEdit && lineageOf(l.rel.type) ? (
        <select
          aria-label={`Connection to ${nameOf(l.person)}`}
          value={parentKind(l.rel.type)}
          onChange={(e) => setKind(l.rel, e.target.value)}
          className={cn(inputClass, 'h-8 w-auto shrink-0 px-1.5 text-xs')}
        >
          {PARENT_KINDS.map((k) => (
            <option key={k.value} value={k.value}>
              {k.label}
            </option>
          ))}
        </select>
      ) : (
        ['adopted', 'step'].includes(lineageOf(l.rel.type)) && (
          <span className="text-xs text-[#8C8782]">{lineageOf(l.rel.type)}</span>
        )
      )}
      {canEdit && (
        <IconButton
          label={`Disconnect ${nameOf(l.person)}`}
          className="ml-auto"
          onClick={() => disconnect(l.rel.id)}
        >
          <UnlinkIcon className="size-4" />
        </IconButton>
      )}
    </li>
  );
  const group = (title: string, items: React.ReactNode[], side?: Side) =>
    (items.length > 0 || (canEdit && side)) && (
      <section>
        <div className="mb-1.5 flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[#5E5954]">{title}</h3>
          {canEdit && side && (
            <button
              type="button"
              onClick={() => onAdd(person, side)}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#2F5D4A] hover:underline pointer-coarse:px-3 pointer-coarse:py-2.5"
            >
              <PlusIcon className="size-3" /> Add
            </button>
          )}
        </div>
        <ul className="flex flex-col gap-1.5">{items}</ul>
      </section>
    );

  const kinship = other && family.kinship(person.id, other);
  const target = family.byId.get(other);
  return (
    <div className="flex flex-col gap-5">
      {group('Parents', family.parents(person.id).map(row), 'parent')}
      {group(
        'Partners',
        family.spouses(person.id).map((l) => (
          <li key={l.id}>
            <ul>{row(l)}</ul>
            <Marriage rel={l.rel} />
          </li>
        )),
        'partner',
      )}
      {group('Children', family.children(person.id).map(row), 'child')}
      {group(
        'Siblings',
        family.siblings(person.id).map((s) => (
          <li key={s.id} className="flex items-center gap-2">
            <PersonChip person={s.person} onClick={() => onSelect(s.id)} />
            {s.half && <span className="text-xs text-[#8C8782]">half</span>}
          </li>
        )),
      )}
      {group(
        'Pets',
        pets.map((p) => (
          <li key={p.id}>
            <PersonChip person={p} onClick={() => onSelect(p.id)} />
          </li>
        )),
      )}
      {people.length > 1 && (
        <section className="rounded-xl bg-[#ECEAE1]/60 p-3">
          <Field label={`How is someone related to ${person.first_name || nameOf(person)}?`}>
            {(id) => (
              <select
                id={id}
                value={other}
                onChange={(e) => setOther(e.target.value)}
                className={inputClass}
              >
                <option value="">Choose a person</option>
                {people
                  .filter((p) => p.id !== person.id)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {nameOf(p)}
                    </option>
                  ))}
              </select>
            )}
          </Field>
          {target && (
            <p role="status" className="mt-2 text-sm text-[#2D2926]">
              {kinship ? (
                <>
                  {nameOf(target)} is {nameOf(person)}’s <strong>{kinship}</strong>.
                </>
              ) : (
                'No connection found between them on this tree.'
              )}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

function Marriage({ rel }: { rel: Relationship }) {
  const { canEdit, updateRelationship } = useTree();
  const value = (key: string) => String(rel.metadata[key] ?? '');
  if (!canEdit) {
    const line = [value('status'), formatDate(value('date')), value('place')].filter(Boolean);
    return line.length > 0 && <p className="mt-1 text-xs text-[#5E5954]">{line.join(' · ')}</p>;
  }
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
      <select
        aria-label="Status"
        value={value('status')}
        onChange={(e) => updateRelationship(rel, { status: e.target.value })}
        className={`${inputClass} col-span-2 px-1.5 sm:col-span-1`}
      >
        <option value="">Married</option>
        <option value="partner">Partners</option>
        <option value="divorced">Divorced</option>
      </select>
      <DateInput
        aria-label="Since"
        placeholder="Since"
        value={value('date')}
        onChange={(date) => updateRelationship(rel, { date })}
      />
      <CommitInput
        aria-label="Where"
        placeholder="Where"
        value={value('place')}
        onCommit={(place) => updateRelationship(rel, { place })}
      />
    </div>
  );
}

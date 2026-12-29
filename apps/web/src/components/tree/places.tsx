import { ExternalLinkIcon, HomeIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import { placeApi, type Place, type Residence } from '@/lib/api';
import { formatDate, yearOf } from '@/lib/dates';
import { nameOf } from '@/lib/family';
import { accentOf } from '@/lib/scene';

import {
  DateInput,
  Empty,
  Field,
  IconButton,
  inputClass,
  Modal,
  PersonChip,
  PrimaryButton,
  SoftButton,
} from './ui';

export function Places({ onPerson }: { onPerson: (id: string) => void }) {
  const { places, canEdit, treeId, refreshPlaces } = useTree();
  const [editing, setEditing] = useState<Place | 'new' | null>(null);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 p-4 md:p-8">
      <div className="flex items-center justify-between gap-2">
        <h2 className="min-w-0 font-['Playfair_Display_Variable'] text-2xl font-semibold">
          Family homes
        </h2>
        {canEdit && (
          <PrimaryButton className="shrink-0 whitespace-nowrap" onClick={() => setEditing('new')}>
            <PlusIcon className="size-4" /> Add home
          </PrimaryButton>
        )}
      </div>
      {places.length === 0 && (
        <Empty icon={HomeIcon} title="No homes yet">
          Add a house, farm or flat and who lived there, and see whose years under that roof
          overlapped.
        </Empty>
      )}
      {places.map((place) => (
        <article key={place.id} className="rounded-xl border border-[#DAD6C9] bg-white p-4 md:p-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <h3 className="font-semibold text-[#2D2926]">{place.name}</h3>
              {place.address && (
                <a
                  href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(place.address)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex max-w-full items-center gap-1 text-sm text-[#5E5954] hover:underline"
                >
                  <span className="min-w-0">{place.address}</span>
                  <ExternalLinkIcon className="size-3 shrink-0" />
                </a>
              )}
            </div>
            {canEdit && (
              <div className="flex">
                <IconButton label="Edit" onClick={() => setEditing(place)}>
                  <PencilIcon className="size-4" />
                </IconButton>
                <IconButton
                  label="Delete"
                  onClick={async () => {
                    if (!confirm(`Delete ${place.name}? This can't be undone.`)) return;
                    try {
                      await placeApi.delete(treeId, place.id);
                      await refreshPlaces();
                    } catch (err) {
                      toast.error(errorText(err));
                    }
                  }}
                >
                  <Trash2Icon className="size-4" />
                </IconButton>
              </div>
            )}
          </div>
          {place.notes && (
            <p className="mt-2 text-sm whitespace-pre-wrap text-[#5E5954]">{place.notes}</p>
          )}
          <Stays residences={place.residences} onPerson={onPerson} />
        </article>
      ))}
      {editing && (
        <PlaceDialog
          place={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function Stays({
  residences,
  onPerson,
}: {
  residences: Residence[];
  onPerson: (id: string) => void;
}) {
  const { family } = useTree();
  const now = new Date().getFullYear();
  const stays = residences.flatMap((r) => {
    const person = family.byId.get(r.person_id);
    if (!person) return [];
    const from = yearOf(r.from_date);
    // Without an end date, they stayed until they died or still live there.
    const to = yearOf(r.to_date) ?? yearOf(person.date_of_death) ?? now;
    return [{ r, person, from, to: from === undefined ? to : Math.max(from, to) }];
  });
  if (stays.length === 0) return null;
  const known = stays.filter((s) => s.from !== undefined);
  const start = Math.min(...known.map((s) => s.from!));
  const end = Math.max(...known.map((s) => s.to), start + 1);
  const pct = (year: number) => ((year - start) / (end - start)) * 100;
  return (
    <div className="mt-4">
      <ul className="flex flex-col gap-2">
        {stays.map(({ r, person, from, to }, i) => (
          <li
            key={i}
            className="grid grid-cols-1 gap-1 sm:grid-cols-[minmax(0,150px)_1fr] sm:items-center sm:gap-3"
          >
            <PersonChip person={person} onClick={() => onPerson(person.id)} />
            {from === undefined ? (
              <span className="text-xs text-[#8C8782]">Dates not known</span>
            ) : (
              <div className="relative h-6 rounded-md bg-[#F5F2E9]">
                <div
                  title={`${nameOf(person)}: ${formatDate(r.from_date)} – ${formatDate(r.to_date) || to}`}
                  className="absolute inset-y-0 flex min-w-1.5 items-center overflow-hidden rounded-md px-2 text-[11px] font-medium whitespace-nowrap text-white"
                  style={{
                    left: `${pct(from)}%`,
                    width: `${Math.max(pct(to) - pct(from), 1)}%`,
                    background: accentOf(person.gender),
                  }}
                >
                  {from} – {r.to_date || to !== now ? to : 'now'}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {known.length > 0 && (
        <div className="mt-1 flex justify-between text-[11px] text-[#8C8782] sm:ml-[162px]">
          <span>{start}</span>
          <span>{end}</span>
        </div>
      )}
    </div>
  );
}

function PlaceDialog({ place, onClose }: { place?: Place; onClose: () => void }) {
  const { treeId, people, refreshPlaces } = useTree();
  const [name, setName] = useState(place?.name ?? '');
  const [address, setAddress] = useState(place?.address ?? '');
  const [notes, setNotes] = useState(place?.notes ?? '');
  const [residences, setResidences] = useState<Residence[]>(place?.residences ?? []);
  const [saving, setSaving] = useState(false);
  const patch = (i: number, change: Partial<Residence>) =>
    setResidences((list) => list.map((r, n) => (n === i ? { ...r, ...change } : r)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const data = { name, address, notes, residences: residences.filter((r) => r.person_id) };
    try {
      if (place) await placeApi.update(treeId, place.id, data);
      else await placeApi.create(treeId, data);
      await refreshPlaces();
      onClose();
    } catch (err) {
      toast.error(errorText(err));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={place ? 'Edit home' : 'Add a home'}
      className="sm:max-w-lg"
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="Name">
          {(id) => (
            <input
              id={id}
              autoFocus
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Grandma's farm"
              className={inputClass}
            />
          )}
        </Field>
        <Field label="Address">
          {(id) => (
            <input
              id={id}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className={inputClass}
            />
          )}
        </Field>
        <Field label="Notes">
          {(id) => (
            <textarea
              id={id}
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className={`${inputClass} h-auto py-2`}
            />
          )}
        </Field>
        <div className="flex flex-col gap-2">
          <p className="text-xs font-medium text-[#5E5954]">Who lived there</p>
          {residences.map((r, i) => (
            <div
              key={i}
              className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-start gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
            >
              <select
                aria-label="Person"
                value={r.person_id}
                onChange={(e) => patch(i, { person_id: e.target.value })}
                className={`${inputClass} col-span-2 sm:col-span-1`}
              >
                <option value="">Choose</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {nameOf(p)}
                  </option>
                ))}
              </select>
              <IconButton
                label="Remove"
                className="col-start-3 row-start-1 sm:col-start-4"
                onClick={() => setResidences((list) => list.filter((_, n) => n !== i))}
              >
                <XIcon className="size-4" />
              </IconButton>
              <div className="col-start-1 row-start-2 sm:col-start-2 sm:row-start-1">
                <DateInput
                  aria-label="From"
                  placeholder="From"
                  value={r.from_date}
                  onChange={(from_date) => patch(i, { from_date })}
                />
              </div>
              <div className="col-start-2 row-start-2 sm:col-start-3 sm:row-start-1">
                <DateInput
                  aria-label="Until"
                  placeholder="Until"
                  value={r.to_date}
                  onChange={(to_date) => patch(i, { to_date })}
                />
              </div>
            </div>
          ))}
          <SoftButton
            className="self-start"
            onClick={() =>
              setResidences([...residences, { person_id: '', from_date: '', to_date: '' }])
            }
          >
            <PlusIcon className="size-4" /> Add person
          </SoftButton>
        </div>
        <div className="flex justify-end gap-2">
          <SoftButton onClick={onClose}>Cancel</SoftButton>
          <PrimaryButton type="submit" disabled={saving || !name.trim()}>
            Save
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
}

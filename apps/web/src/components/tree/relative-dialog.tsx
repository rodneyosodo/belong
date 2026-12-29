import { useState } from 'react';

import { useTree } from '@/hooks/use-tree';
import type { Person } from '@/lib/api';
import { lifespan } from '@/lib/dates';
import { nameOf } from '@/lib/family';
import { likelyClan, relationsFor, type RelativeKind } from '@/lib/relate';

import type { Side } from './person-card';
import {
  CLANS_LIST,
  DateInput,
  Field,
  inputClass,
  Modal,
  PrimaryButton,
  Segments,
  SoftButton,
} from './ui';

const KINDS: Record<Side, { value: RelativeKind; label: string }[]> = {
  parent: [
    { value: 'parent', label: 'Birth parent' },
    { value: 'adopted-parent', label: 'Adoptive' },
    { value: 'step-parent', label: 'Step' },
  ],
  child: [
    { value: 'child', label: 'Child' },
    { value: 'adopted', label: 'Adopted' },
    { value: 'step-child', label: 'Step' },
    { value: 'pet', label: 'Pet' },
  ],
  partner: [
    { value: 'spouse', label: 'Partner' },
    { value: 'sibling', label: 'Sibling' },
    { value: 'half-sibling', label: 'Half-sibling' },
  ],
};

const GENDERS = [
  { value: 'female', label: 'Female' },
  { value: 'male', label: 'Male' },
  { value: 'other', label: 'Other' },
];

export type RelativeRequest = { person: Person | null; side: Side; kind?: RelativeKind };

export function RelativeDialog({
  request,
  onClose,
  onAdded,
}: {
  request: RelativeRequest;
  onClose: () => void;
  onAdded: (id: string) => void;
}) {
  const { family, people, addPerson, connect } = useTree();
  const { person, side } = request;
  const partners = person ? family.spouses(person.id) : [];
  const parents = person ? family.parents(person.id) : [];

  const [kind, setKind] = useState<RelativeKind>(
    request.kind ?? (person ? KINDS[side][0].value : 'none'),
  );
  const [first, setFirst] = useState('');
  const [last, setLast] = useState(
    person && kind !== 'spouse' && side !== 'partner' ? person.last_name : '',
  );
  const [middle, setMiddle] = useState('');
  const [gender, setGender] = useState('');
  const [born, setBorn] = useState('');
  const [died, setDied] = useState('');
  const [species, setSpecies] = useState('Dog');
  const [otherParent, setOtherParent] = useState(partners.length === 1 ? partners[0].id : '');
  const [sharedParent, setSharedParent] = useState(parents[0]?.id ?? '');
  // Follows the family until someone types another.
  const [typedClan, setClan] = useState<string | null>(null);
  const clan = typedClan ?? (person ? likelyClan(family, person, kind, otherParent) : '');
  const [existing, setExisting] = useState('');
  const [saving, setSaving] = useState(false);

  const isChild = kind === 'child' || kind === 'adopted';
  const isSibling = kind === 'sibling' || kind === 'half-sibling';
  const linkable = kind !== 'none' && kind !== 'pet';

  const relate = (id: string) =>
    person ? relationsFor(family, person, kind, id, { otherParent, sharedParent }) : [];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    let id: string | null;
    if (existing) id = (await connect(relate(existing))) ? existing : null;
    else {
      id = await addPerson(
        {
          first_name: first,
          last_name: kind === 'pet' ? '' : last,
          gender,
          date_of_birth: born,
          date_of_death: died,
          metadata:
            kind === 'pet'
              ? { species, owner_id: person!.id }
              : {
                  ...(middle.trim() && { middle_name: middle.trim() }),
                  ...(clan.trim() && { clan: clan.trim() }),
                },
        },
        relate,
      );
    }
    setSaving(false);
    if (id) onAdded(id);
  };

  const others = people.filter((p) => p.id !== person?.id);
  return (
    <Modal
      open
      onClose={onClose}
      title={person ? `Add a relative of ${nameOf(person)}` : 'Add a person'}
    >
      <form onSubmit={submit} className="flex flex-col gap-3">
        {person && (
          <Segments label="Relation" value={kind} options={KINDS[side]} onChange={setKind} />
        )}
        {linkable && others.length > 0 && (
          <Field label="Who">
            {(id) => (
              <select
                id={id}
                value={existing}
                onChange={(e) => setExisting(e.target.value)}
                className={inputClass}
              >
                <option value="">Someone new</option>
                {others.map((p) => (
                  <option key={p.id} value={p.id}>
                    {[nameOf(p), lifespan(p)].filter(Boolean).join(', ')}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {!existing && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label={kind === 'pet' ? 'Name' : 'First name'}>
                {(id) => (
                  <input
                    id={id}
                    autoFocus
                    value={first}
                    onChange={(e) => setFirst(e.target.value)}
                    className={inputClass}
                  />
                )}
              </Field>
              {kind === 'pet' ? (
                <Field label="Kind of animal">
                  {(id) => (
                    <input
                      id={id}
                      value={species}
                      onChange={(e) => setSpecies(e.target.value)}
                      className={inputClass}
                    />
                  )}
                </Field>
              ) : (
                <Field label="Last name">
                  {(id) => (
                    <input
                      id={id}
                      value={last}
                      onChange={(e) => setLast(e.target.value)}
                      className={inputClass}
                    />
                  )}
                </Field>
              )}
            </div>
            {kind !== 'pet' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Other names">
                  {(id) => (
                    <input
                      id={id}
                      value={middle}
                      onChange={(e) => setMiddle(e.target.value)}
                      className={inputClass}
                    />
                  )}
                </Field>
                <Field label="Clan">
                  {(id) => (
                    <input
                      id={id}
                      list={CLANS_LIST}
                      value={clan}
                      onChange={(e) => setClan(e.target.value)}
                      className={inputClass}
                    />
                  )}
                </Field>
              </div>
            )}
            {kind !== 'pet' && (
              <Segments label="Gender" value={gender} options={GENDERS} onChange={setGender} />
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Born">
                {(id) => <DateInput id={id} value={born} onChange={setBorn} />}
              </Field>
              <Field label="Died">
                {(id) => (
                  <DateInput id={id} value={died} onChange={setDied} placeholder="If applicable" />
                )}
              </Field>
            </div>
          </>
        )}
        {isChild && others.length > 0 && (
          <Field label="Other parent">
            {(id) => (
              <select
                id={id}
                value={otherParent}
                onChange={(e) => setOtherParent(e.target.value)}
                className={inputClass}
              >
                <option value="">Not known</option>
                {[
                  ...partners.map((l) => l.person),
                  ...others.filter((p) => !partners.some((l) => l.id === p.id)),
                ].map((p) => (
                  <option key={p.id} value={p.id}>
                    {nameOf(p)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {kind === 'half-sibling' && parents.length > 1 && (
          <Field label="Parent they share">
            {(id) => (
              <select
                id={id}
                value={sharedParent}
                onChange={(e) => setSharedParent(e.target.value)}
                className={inputClass}
              >
                {parents.map((l) => (
                  <option key={l.id} value={l.id}>
                    {nameOf(l.person)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {isSibling && parents.length === 0 && (
          <p className="text-xs text-[#8C8782]">
            Add their parents later and siblings will line up under them.
          </p>
        )}
        <div className="mt-1 flex justify-end gap-2">
          <SoftButton onClick={onClose}>Cancel</SoftButton>
          <PrimaryButton
            type="submit"
            disabled={saving || (!existing && !first.trim() && !last.trim())}
          >
            {existing ? 'Connect' : 'Add'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
}

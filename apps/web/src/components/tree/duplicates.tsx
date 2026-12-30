import { ArrowLeftIcon, CopyCheckIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import { mergeApi, type Person } from '@/lib/api';
import { lifespan } from '@/lib/dates';
import { findDuplicates, pairKey } from '@/lib/duplicates';
import { completeness, isPet, nameOf } from '@/lib/family';
import { labelOf, MERGE_FIELDS, readField, showValue, toPatch } from '@/lib/fields';

import { Empty, Field, inputClass, Modal, Portrait, PrimaryButton, SoftButton } from './ui';

/** Finds people entered twice. With `person`, only looks for doubles of that one. */
export function DuplicatesDialog({
  person,
  onClose,
  onMerged,
}: {
  person?: Person;
  onClose: () => void;
  onMerged: (id: string) => void;
}) {
  const { treeId, family } = useTree();
  const [distinct, setDistinct] = useState<Set<string> | null>(null);
  const [pair, setPair] = useState<[string, string] | null>(null);
  useEffect(() => {
    mergeApi
      .distinct(treeId)
      .then((rows) => setDistinct(new Set(rows.map((r) => pairKey(r.person_a_id, r.person_b_id)))))
      .catch((err) => {
        toast.error(errorText(err));
        setDistinct(new Set());
      });
  }, [treeId]);

  const found = useMemo(
    () =>
      distinct
        ? findDuplicates(family, distinct).filter(
            (d) => !person || d.a.id === person.id || d.b.id === person.id,
          )
        : null,
    [family, distinct, person],
  );
  const [a, b] = pair?.map((id) => family.byId.get(id)) ?? [];

  if (a && b) {
    return (
      <MergeDialog
        a={a}
        b={b}
        onBack={() => setPair(null)}
        onClose={onClose}
        onMerged={(id) => {
          setPair(null);
          onMerged(id);
        }}
      />
    );
  }

  const others = family.persons.filter(
    (p) => person && p.id !== person.id && isPet(p) === isPet(person),
  );
  return (
    <Modal
      open
      onClose={onClose}
      title={person ? `Is ${nameOf(person)} here twice?` : 'Possible duplicates'}
      description="Compare two people, then merge them into one. You can undo a merge."
      className="sm:max-w-xl"
    >
      {person && (
        <Field label="Merge with">
          {(id) => (
            <select
              id={id}
              value=""
              onChange={(e) => setPair([person.id, e.target.value])}
              className={inputClass}
            >
              <option value="">Choose a person</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {[nameOf(p), lifespan(p)].filter(Boolean).join(', ')}
                </option>
              ))}
            </select>
          )}
        </Field>
      )}
      {found?.length === 0 && (
        <Empty icon={CopyCheckIcon} title={person ? 'No likely matches' : 'No duplicates found'}>
          {person
            ? 'You can still choose someone above.'
            : 'If you spot a pair this missed, open one of them and choose “Merge with a duplicate”.'}
        </Empty>
      )}
      <ul className="flex flex-col gap-2">
        {found?.slice(0, 50).map((d) => (
          <li
            key={pairKey(d.a.id, d.b.id)}
            className="flex flex-wrap items-center gap-3 rounded-xl border border-[#DAD6C9] bg-white p-3"
          >
            <div className="flex min-w-0 flex-1 flex-col gap-1.5">
              {[d.a, d.b].map((p) => (
                <div key={p.id} className="flex items-center gap-2 text-sm">
                  <Portrait person={p} className="size-7 text-[10px]" />
                  <span className="min-w-0 font-medium text-[#2D2926]">{nameOf(p)}</span>
                  <span className="shrink-0 text-xs text-[#5E5954]">{lifespan(p)}</span>
                </div>
              ))}
              <p className="text-xs text-[#5E5954]">{d.reasons.join(', ')}</p>
            </div>
            <div className="flex gap-2">
              <SoftButton
                onClick={async () => {
                  try {
                    await mergeApi.markDistinct(treeId, d.a.id, d.b.id);
                    setDistinct((prev) => new Set(prev).add(pairKey(d.a.id, d.b.id)));
                  } catch (err) {
                    toast.error(errorText(err));
                  }
                }}
              >
                Different people
              </SoftButton>
              <PrimaryButton onClick={() => setPair([d.a.id, d.b.id])}>Compare</PrimaryButton>
            </div>
          </li>
        ))}
      </ul>
      {found && found.length > 50 && (
        <p className="text-xs text-[#5E5954]">Showing the 50 most likely of {found.length}.</p>
      )}
    </Modal>
  );
}

type Choice = 'a' | 'b' | 'both';

function MergeDialog({
  a: first,
  b: second,
  onBack,
  onClose,
  onMerged,
}: {
  a: Person;
  b: Person;
  onBack: () => void;
  onClose: () => void;
  onMerged: (id: string) => void;
}) {
  const { family, memories, mergePeople, fields: treeFields } = useTree();
  // The fuller profile is the one that stays; the other is folded into it.
  const [a, b] = useMemo(() => {
    const filled = (p: Person) =>
      completeness(p, family, memories.filter((m) => m.person_ids.includes(p.id)).length).percent;
    return filled(second) > filled(first) ? [second, first] : [first, second];
  }, [first, second, family, memories]);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [saving, setSaving] = useState(false);

  const mergeFields = [
    ...MERGE_FIELDS,
    ...treeFields
      .map((f) => `metadata.${f.key}`)
      .filter((f) => !MERGE_FIELDS.includes(f)),
  ];
  const fieldDefs = treeFields.map((f) => ({ key: f.key, label: f.label }));
  const fields = mergeFields.map((f) => ({
    f,
    label: labelOf(f, fieldDefs),
    x: readField(a, f),
    y: readField(b, f),
  }));
  const conflicts = fields.filter(({ x, y }) => x && y && x !== y);
  const gained = fields.filter(({ x, y }) => !x && y);
  const choiceOf = (f: string): Choice => choices[f] ?? (f === 'metadata.notes' ? 'both' : 'a');

  const submit = async () => {
    setSaving(true);
    const values: Record<string, unknown> = Object.fromEntries(gained.map(({ f, y }) => [f, y]));
    for (const { f, x, y } of conflicts) {
      const choice = choiceOf(f);
      if (choice !== 'a') values[f] = choice === 'b' ? y : `${x}\n\n${y}`;
    }
    if ('metadata.notes' in values && a.bio) values.bio = '';
    if (!a.is_deceased && (b.is_deceased || values.date_of_death)) values.is_deceased = true;
    if (await mergePeople(a, b, toPatch(values))) onMerged(a.id);
    else setSaving(false);
  };

  const option = (f: string, choice: Choice, label: React.ReactNode) => (
    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[#DAD6C9] bg-white p-2 text-sm has-checked:border-[#2F5D4A] has-checked:bg-[#2F5D4A]/10">
      <input
        type="radio"
        name={f}
        checked={choiceOf(f) === choice}
        onChange={() => setChoices({ ...choices, [f]: choice })}
        className="mt-0.5 size-4 shrink-0 accent-[#2F5D4A]"
      />
      <span className="line-clamp-4 min-w-0 break-words whitespace-pre-wrap">{label}</span>
    </label>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title="Merge into one person"
      description="Relatives, memories, photos, homes and pets from both are kept."
      className="sm:max-w-xl"
    >
      <div className="grid grid-cols-2 gap-2">
        {[a, b].map((p) => {
          const relatives = [
            ...family.parents(p.id),
            ...family.spouses(p.id),
            ...family.children(p.id),
          ];
          return (
            <div key={p.id} className="flex min-w-0 items-start gap-2.5">
              <Portrait person={p} className="size-11" />
              <div className="min-w-0 text-sm">
                <p className="font-semibold break-words text-[#2D2926]">{nameOf(p)}</p>
                <p className="text-xs text-[#5E5954]">{lifespan(p) || 'No dates'}</p>
                <p className="text-xs text-[#5E5954]">
                  {relatives.length > 0
                    ? `With ${relatives.map((l) => l.person.first_name || nameOf(l.person)).join(', ')}`
                    : 'No relatives yet'}
                </p>
              </div>
            </div>
          );
        })}
      </div>
      {conflicts.length > 0 && (
        <p className="text-sm font-medium text-[#2D2926]">These differ. Choose what to keep:</p>
      )}
      {conflicts.map(({ f, label, x, y }) => (
        <fieldset key={f} className="grid grid-cols-2 gap-2">
          <legend className="mb-1 text-xs font-medium text-[#5E5954]">{label}</legend>
          {option(
            f,
            'a',
            f === 'avatar_url' ? <Portrait person={a} className="size-14" /> : showValue(f, x),
          )}
          {option(
            f,
            'b',
            f === 'avatar_url' ? <Portrait person={b} className="size-14" /> : showValue(f, y),
          )}
          {f === 'metadata.notes' && (
            <div className="col-span-2">{option(f, 'both', 'Keep both')}</div>
          )}
        </fieldset>
      ))}
      {gained.length > 0 && (
        <p className="text-sm text-[#5E5954]">
          Filled in from the other card:{' '}
          {gained.map(({ label }) => label.toLowerCase()).join(', ')}.
        </p>
      )}
      <div className="flex justify-between gap-2">
        <SoftButton onClick={onBack}>
          <ArrowLeftIcon className="size-4" /> Back
        </SoftButton>
        <PrimaryButton disabled={saving} onClick={submit}>
          {saving ? 'Merging…' : 'Merge'}
        </PrimaryButton>
      </div>
    </Modal>
  );
}

import { useState } from 'react';

import { useTree } from '@/hooks/use-tree';
import { authClient } from '@/lib/auth-client';

import { Field, inputClass, PrimaryButton } from './ui';

const splitName = (name: string) => {
  const words = name.trim().split(/\s+/);
  const last_name = words.length > 1 ? words.pop()! : '';
  return { first_name: words.join(' '), last_name };
};

/** Starts a tree from three names. Whatever is left empty is simply not added. */
export function QuickStart({ onDone }: { onDone: (id: string) => void }) {
  const { addPerson } = useTree();
  const { data: session } = authClient.useSession();
  const user = session?.user as { name: string; isAnonymous?: boolean } | undefined;
  const [you, setYou] = useState(user && !user.isAnonymous ? user.name : '');
  const [mother, setMother] = useState('');
  const [father, setFather] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const id = await addPerson(splitName(you), () => []);
    if (!id) return setSaving(false);
    for (const [name, gender] of [
      [mother, 'female'],
      [father, 'male'],
    ]) {
      if (!name.trim()) continue;
      await addPerson({ ...splitName(name), gender }, (parent) => [
        { person_a_id: parent, person_b_id: id, type: 'child' },
      ]);
    }
    onDone(id);
  };

  const field = (label: string, value: string, set: (v: string) => void, required = false) => (
    <Field label={label}>
      {(id) => (
        <input
          id={id}
          required={required}
          maxLength={200}
          value={value}
          onChange={(e) => set(e.target.value)}
          className={inputClass}
        />
      )}
    </Field>
  );

  return (
    <form
      onSubmit={submit}
      className="mt-4 flex w-80 max-w-full flex-col gap-3 rounded-2xl border border-[#D6D0BE] bg-[#FBFAF5] p-5 text-left"
    >
      {field('Your name', you, setYou, true)}
      {field('Your mother (optional)', mother, setMother)}
      {field('Your father (optional)', father, setFather)}
      <PrimaryButton type="submit" disabled={saving || !you.trim()}>
        {saving ? 'Planting…' : 'Start my tree'}
      </PrimaryButton>
    </form>
  );
}

import { CombineIcon, ExternalLinkIcon, GitBranchIcon, Link2Icon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import type { Person } from '@/lib/api';
import { lifespan } from '@/lib/dates';
import { nameOf } from '@/lib/family';

const clean = (value: unknown) =>
  String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Shows where a combined-tree person comes from, and lets the owner correct the match. */
export function CombinedPersonSection({
  person,
  onSelect,
}: {
  person: Person;
  onSelect: (id: string) => void;
}) {
  const { family, setMatch } = useTree();
  const [busy, setBusy] = useState(false);
  const origins = useMemo(() => person.origins ?? [], [person.origins]);
  const originTrees = useMemo(() => new Set(origins.map((o) => o.tree_id)), [origins]);

  const candidates = useMemo(() => {
    const first = clean(person.first_name);
    const last = clean(person.last_name);
    return family.persons
      .filter(
        (p) =>
          p.id !== person.id &&
          !!p.origins?.length &&
          p.origins.every((o) => !originTrees.has(o.tree_id)),
      )
      .map((p) => {
        const sameName =
          (!!first && clean(p.first_name) === first) || (!!last && clean(p.last_name) === last);
        return { p, sameName };
      })
      .toSorted(
        (a, b) => Number(b.sameName) - Number(a.sameName) || nameOf(a.p).localeCompare(nameOf(b.p)),
      )
      .slice(0, 200);
  }, [family.persons, person, originTrees]);

  if (origins.length === 0) return null;

  const link = async (otherId: string) => {
    if (!otherId) return;
    setBusy(true);
    try {
      const canonical = await setMatch(person.id, otherId, 'same');
      if (canonical) onSelect(canonical);
      toast.success('Linked as the same person');
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const separate = async (originPersonId: string) => {
    const others = origins.filter((o) => o.person_id !== originPersonId);
    if (others.length === 0) return;
    setBusy(true);
    try {
      for (const other of others) {
        await setMatch(originPersonId, other.person_id, 'different');
      }
      toast.success('Kept as separate people');
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-[#D6D0BE] bg-white p-3">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-[#5E5954]">
        <CombineIcon className="size-3.5 text-[#2F5D4A]" />
        Combined from {origins.length} {origins.length === 1 ? 'tree' : 'trees'}
      </h3>
      <ul className="flex flex-col gap-1">
        {origins.map((origin) => (
          <li key={`${origin.tree_id}-${origin.person_id}`} className="flex items-center gap-2">
            <a
              href={`/tree/${origin.tree_id}?person=${origin.person_id}`}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-sm font-medium text-[#2F5D4A] hover:underline"
              title={`Open in ${origin.tree_name}`}
            >
              <GitBranchIcon className="size-3.5 shrink-0" />
              <span className="truncate">{origin.tree_name}</span>
              <ExternalLinkIcon className="size-3 shrink-0" />
            </a>
            {origin.person_id === person.id ? (
              <span className="shrink-0 rounded-full bg-[#ECEAE1] px-2 py-0.5 text-[10px] font-medium text-[#5E5954]">
                Primary
              </span>
            ) : (
              origins.length > 1 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void separate(origin.person_id)}
                  className="shrink-0 text-[11px] font-medium text-[#8C8782] hover:text-[#A65F46] disabled:opacity-50"
                >
                  Not the same
                </button>
              )
            )}
          </li>
        ))}
      </ul>
      <p className="text-xs leading-relaxed text-[#8C8782]">
        This combined view is read-only. Open a source tree to edit someone.
      </p>
      {candidates.length > 0 && (
        <label className="flex flex-col gap-1 pt-1">
          <span className="flex items-center gap-1.5 text-xs font-medium text-[#5E5954]">
            <Link2Icon className="size-3.5" /> Same person in another tree?
          </span>
          <select
            aria-label="Link to someone in another source tree"
            value=""
            disabled={busy}
            onChange={(e) => void link(e.target.value)}
            className="h-9 w-full rounded-lg border border-[#DAD6C9] bg-white px-2.5 text-sm text-[#2D2926] outline-none focus-visible:border-[#2F5D4A] focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/25 disabled:opacity-50"
          >
            <option value="">Choose someone…</option>
            {candidates.map(({ p }) => (
              <option key={p.id} value={p.id}>
                {[nameOf(p), lifespan(p)].filter(Boolean).join(', ')}
                {p.origins?.length ? ` — ${p.origins.map((o) => o.tree_name).join(', ')}` : ''}
              </option>
            ))}
          </select>
        </label>
      )}
    </section>
  );
}

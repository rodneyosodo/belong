import { CombineIcon, Loader2, UsersIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { treeApi, type Tree, type TreeSource } from '@/lib/api';

import { PrimaryButton } from './ui';

/** Owner-only picker for which separate trees feed a live combined tree. */
export function CombinedSourcesPanel({
  tree,
  onSaved,
}: {
  tree: Tree;
  onSaved?: (sources: TreeSource[]) => void;
}) {
  const [trees, setTrees] = useState<Tree[]>([]);
  const [selected, setSelected] = useState<string[]>(() =>
    (tree.sources ?? []).filter((s) => s.available).map((s) => s.id),
  );
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const current = tree.sources ?? [];

  useEffect(() => {
    let active = true;
    treeApi
      .list({ stats: false })
      .then((data) => {
        if (!active) return;
        const seen = new Set<string>();
        setTrees(
          [...data.owned, ...data.shared].filter((t) => {
            if (t.kind === 'combined' || seen.has(t.id)) return false;
            seen.add(t.id);
            return true;
          }),
        );
      })
      .catch((err) => toast.error(err instanceof Error ? err.message : 'Failed to load trees'))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const save = async () => {
    if (selected.length < 2) return;
    setSaving(true);
    try {
      const result = await treeApi.updateSources(tree.id, selected);
      toast.success('Source trees updated');
      onSaved?.(result.sources);
      window.dispatchEvent(new Event('trees-changed'));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to update source trees');
    } finally {
      setSaving(false);
    }
  };

  const unavailable = current.filter((s) => !s.available);
  const extraCurrent = current.filter((s) => s.available && !trees.some((t) => t.id === s.id));

  return (
    <div className="bg-card flex max-w-2xl flex-col gap-4 rounded-xl border p-5">
      <div className="flex items-start gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#E8E4D8] text-[#2F5D4A]">
          <CombineIcon className="size-4" />
        </div>
        <div>
          <h2 className="font-semibold text-[#2D2926]">Source Trees</h2>
          <p className="mt-1 text-sm text-[#5E5954]">
            This combined tree is a live, read-only view. Pick at least two separate trees to pull
            in. Edits still happen in those trees.
          </p>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 text-sm text-[#5E5954]">
          <Loader2 className="size-4 animate-spin" /> Loading trees…
        </div>
      ) : (
        <div className="flex max-h-80 flex-col gap-1 overflow-y-auto rounded-lg border bg-[#F5F2E9] p-1.5">
          {trees.map((t) => (
            <label
              key={t.id}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm hover:bg-white"
            >
              <input
                type="checkbox"
                checked={selected.includes(t.id)}
                onChange={() => toggle(t.id)}
                className="size-4 accent-[#2F5D4A]"
              />
              <span className="min-w-0 flex-1 truncate font-medium text-[#2D2926]">{t.name}</span>
              <span className="flex shrink-0 items-center gap-1 text-xs text-[#8C8782]">
                <UsersIcon className="size-3" />
                {t.person_count ?? 0}
              </span>
            </label>
          ))}
          {extraCurrent.map((s) => (
            <label
              key={s.id}
              className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm hover:bg-white"
            >
              <input
                type="checkbox"
                checked={selected.includes(s.id)}
                onChange={() => toggle(s.id)}
                className="size-4 accent-[#2F5D4A]"
              />
              <span className="min-w-0 flex-1 truncate font-medium text-[#2D2926]">{s.name}</span>
              <span className="shrink-0 text-xs text-[#8C8782]">{s.person_count} people</span>
            </label>
          ))}
          {unavailable.length > 0 && (
            <div className="mt-1 rounded-md border border-[#E7C9B8] bg-[#FBF3EE] px-3 py-2 text-xs text-[#8A4B2F]">
              {unavailable.map((s) => s.name).join(', ')} {unavailable.length === 1 ? 'is' : 'are'}{' '}
              no longer available to you. Saving will remove{' '}
              {unavailable.length === 1 ? 'it' : 'them'} from this view.
            </div>
          )}
        </div>
      )}

      {selected.length === 1 && (
        <p className="text-xs text-[#A65F46]">Choose at least one more tree.</p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <PrimaryButton disabled={saving || selected.length < 2} onClick={() => void save()}>
          {saving && <Loader2 className="size-4 animate-spin" />}
          Save Source Trees
        </PrimaryButton>
        <span className="text-xs text-[#8C8782]">
          {selected.length} {selected.length === 1 ? 'tree' : 'trees'} selected
        </span>
      </div>
    </div>
  );
}

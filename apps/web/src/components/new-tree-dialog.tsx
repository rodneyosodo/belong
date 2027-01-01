import { useNavigate } from '@tanstack/react-router';
import { Button } from '@workspace/ui/components/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogClose,
} from '@workspace/ui/components/dialog';
import { Input } from '@workspace/ui/components/input';
import { Label } from '@workspace/ui/components/label';
import {
  CombineIcon,
  GitBranchIcon,
  UploadIcon,
  FileTextIcon,
  Loader2,
  UsersIcon,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { toast } from 'sonner';

import { treeApi, type Tree } from '@/lib/api';

interface NewTreeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: () => void;
}

export function NewTreeDialog({ open, onOpenChange, onCreated }: NewTreeDialogProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [method, setMethod] = useState<'scratch' | 'gedcom' | 'combine'>('scratch');
  const [trees, setTrees] = useState<Tree[]>([]);
  const [treesLoading, setTreesLoading] = useState(false);
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) {
      setSourceIds([]);
      return;
    }
    let active = true;
    setTreesLoading(true);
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
      .catch((err) => {
        if (active) toast.error(err instanceof Error ? err.message : 'Failed to load trees');
      })
      .finally(() => {
        if (active) setTreesLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open]);

  const canCombine = sourceIds.length >= 2;
  const ready = !!name.trim() && (method !== 'combine' || canCombine);

  const toggleSource = (id: string) =>
    setSourceIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const handleCreate = async () => {
    if (!ready) return;
    setLoading(true);
    try {
      const tree = await treeApi.create({
        name: name.trim(),
        description: description.trim(),
        ...(method === 'combine' ? { source_tree_ids: sourceIds } : {}),
      });
      toast.success(
        method === 'combine'
          ? `"${tree.name}" is now live from ${sourceIds.length} trees`
          : `"${tree.name}" created`,
      );
      setName('');
      setDescription('');
      setMethod('scratch');
      setSourceIds([]);
      onOpenChange(false);
      window.dispatchEvent(new Event('trees-changed'));
      onCreated?.();
      if (method === 'gedcom') navigate({ to: '/import', search: { treeId: tree.id } });
      else navigate({ to: '/tree/$id', params: { id: tree.id } });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create tree');
    } finally {
      setLoading(false);
    }
  };

  const option = (value: typeof method, title: string, subtitle: string, icon: ReactNode) => (
    <button
      type="button"
      onClick={() => setMethod(value)}
      className={`flex items-center gap-3 rounded-lg border p-3 text-left transition-colors sm:p-3.5 ${
        method === value ? 'border-brand bg-paper-2' : 'border-line bg-paper-2 hover:bg-surface'
      }`}
    >
      <div
        className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
          method === value ? 'bg-brand text-on-solid' : 'bg-surface-4 text-ink-3'
        }`}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-ink text-sm font-medium">{title}</p>
        <p className="text-ink-3 text-xs">{subtitle}</p>
      </div>
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-line bg-surface-3 rounded-2xl p-0 sm:max-w-xl">
        <DialogHeader className="border-line flex flex-row items-center gap-3 border-b p-4 sm:p-6">
          <div className="bg-brand flex size-10 shrink-0 items-center justify-center rounded-xl">
            <GitBranchIcon className="text-on-solid size-5" />
          </div>
          <div>
            <DialogTitle className="text-ink font-['Playfair_Display_Variable'] text-xl font-semibold">
              Create New Tree
            </DialogTitle>
            <DialogDescription className="text-ink-2 text-sm">
              Start a new family tree, import one, or combine trees you already have
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-4 sm:gap-5 sm:px-6">
          <div className="flex flex-col gap-1.5">
            <Label className="text-ink text-[13px] font-medium">Tree Name</Label>
            <Input
              placeholder={method === 'combine' ? 'e.g. Our Whole Family' : 'e.g. Anderson Family'}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="border-line bg-paper-2 text-ink placeholder:text-ink-3 h-11 rounded-lg px-3 text-sm outline-none"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-ink text-[13px] font-medium">Description</Label>
            <textarea
              placeholder={
                method === 'combine'
                  ? 'What this combined view brings together...'
                  : 'Brief description of this family tree...'
              }
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="border-line bg-paper-2 text-ink placeholder:text-ink-3 h-20 resize-none rounded-lg border px-3 py-2.5 text-sm outline-none"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label className="text-ink text-[13px] font-medium">Start Method</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {option(
                'scratch',
                'Start Fresh',
                'Build from scratch',
                <FileTextIcon className="size-4" />,
              )}
              {option(
                'gedcom',
                'Import GEDCOM',
                'Upload a .ged file',
                <UploadIcon className="size-4" />,
              )}
              {option(
                'combine',
                'Combine Trees',
                'Live view of 2+ trees',
                <CombineIcon className="size-4" />,
              )}
            </div>
          </div>

          {method === 'combine' && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-ink text-[13px] font-medium">Source Trees</Label>
                <span className="text-ink-2 text-xs">
                  {sourceIds.length} of {trees.length} selected
                </span>
              </div>
              <p className="text-ink-2 text-xs leading-relaxed">
                The combined tree stays read-only and updates live when either source tree changes.
                People with the same name and birth date are matched into one card.
              </p>
              {treesLoading ? (
                <div className="border-line bg-paper-2 text-ink-2 flex items-center gap-2 rounded-lg border p-3 text-sm">
                  <Loader2 className="size-4 animate-spin" /> Loading your trees…
                </div>
              ) : trees.length < 2 ? (
                <p className="border-line bg-paper-2 text-ink-2 rounded-lg border p-3 text-sm">
                  You need at least two separate trees to combine. Create another tree first.
                </p>
              ) : (
                <div className="border-line bg-paper-2 max-h-48 overflow-y-auto rounded-lg border p-1">
                  {trees.map((tree) => (
                    <label
                      key={tree.id}
                      className="hover:bg-surface flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        checked={sourceIds.includes(tree.id)}
                        onChange={() => toggleSource(tree.id)}
                        className="accent-brand size-4"
                      />
                      <span className="text-ink min-w-0 flex-1 truncate font-medium">
                        {tree.name}
                      </span>
                      <span className="text-ink-3 flex shrink-0 items-center gap-1 text-xs">
                        <UsersIcon className="size-3" />
                        {tree.person_count ?? 0}
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {sourceIds.length === 1 && (
                <p className="text-clay text-xs">Choose at least one more tree.</p>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="border-line flex flex-row flex-wrap items-center justify-end gap-2 border-t p-4 sm:gap-3 sm:p-6">
          <DialogClose
            render={
              <Button
                variant="ghost"
                className="border-line bg-surface text-ink-2 hover:bg-surface-3 h-11 rounded-lg border px-5 text-sm font-medium sm:px-6"
              >
                Cancel
              </Button>
            }
          />
          <Button
            disabled={!ready || loading}
            onClick={handleCreate}
            className="bg-brand text-on-solid hover:bg-brand-hover h-11 rounded-lg px-5 text-sm font-semibold disabled:opacity-50 sm:px-6"
          >
            {loading && <Loader2 className="mr-2 size-4 animate-spin" />}
            {method === 'combine' ? 'Create Combined Tree' : 'Create Tree'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

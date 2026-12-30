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
        method === value
          ? 'border-[#2F5D4A] bg-[#F5F2E9]'
          : 'border-[#DAD6C9] bg-[#F5F2E9] hover:bg-white'
      }`}
    >
      <div
        className={`flex size-9 shrink-0 items-center justify-center rounded-lg ${
          method === value ? 'bg-[#2F5D4A] text-[#F5F2E9]' : 'bg-[#E8E4D8] text-[#8C8782]'
        }`}
      >
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-sm font-medium text-[#2D2926]">{title}</p>
        <p className="text-xs text-[#8C8782]">{subtitle}</p>
      </div>
    </button>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl border-[#DAD6C9] bg-[#ECEAE1] p-0 sm:max-w-xl">
        <DialogHeader className="flex flex-row items-center gap-3 border-b border-[#DAD6C9] p-4 sm:p-6">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#2F5D4A]">
            <GitBranchIcon className="size-5 text-[#F5F2E9]" />
          </div>
          <div>
            <DialogTitle className="font-['Playfair_Display_Variable'] text-xl font-semibold text-[#2D2926]">
              Create New Tree
            </DialogTitle>
            <DialogDescription className="text-sm text-[#5E5954]">
              Start a new family tree, import one, or combine trees you already have
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-4 sm:gap-5 sm:px-6">
          <div className="flex flex-col gap-1.5">
            <Label className="text-[13px] font-medium text-[#2D2926]">Tree Name</Label>
            <Input
              placeholder={method === 'combine' ? 'e.g. Our Whole Family' : 'e.g. Anderson Family'}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-11 rounded-lg border-[#DAD6C9] bg-[#F5F2E9] px-3 text-sm text-[#2D2926] outline-none placeholder:text-[#8C8782]"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-[13px] font-medium text-[#2D2926]">Description</Label>
            <textarea
              placeholder={
                method === 'combine'
                  ? 'What this combined view brings together...'
                  : 'Brief description of this family tree...'
              }
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="h-20 resize-none rounded-lg border border-[#DAD6C9] bg-[#F5F2E9] px-3 py-2.5 text-sm text-[#2D2926] outline-none placeholder:text-[#8C8782]"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label className="text-[13px] font-medium text-[#2D2926]">Start Method</Label>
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
                <Label className="text-[13px] font-medium text-[#2D2926]">Source Trees</Label>
                <span className="text-xs text-[#5E5954]">
                  {sourceIds.length} of {trees.length} selected
                </span>
              </div>
              <p className="text-xs leading-relaxed text-[#5E5954]">
                The combined tree stays read-only and updates live when either source tree changes.
                People with the same name and birth date are matched into one card.
              </p>
              {treesLoading ? (
                <div className="flex items-center gap-2 rounded-lg border border-[#DAD6C9] bg-[#F5F2E9] p-3 text-sm text-[#5E5954]">
                  <Loader2 className="size-4 animate-spin" /> Loading your trees…
                </div>
              ) : trees.length < 2 ? (
                <p className="rounded-lg border border-[#DAD6C9] bg-[#F5F2E9] p-3 text-sm text-[#5E5954]">
                  You need at least two separate trees to combine. Create another tree first.
                </p>
              ) : (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-[#DAD6C9] bg-[#F5F2E9] p-1">
                  {trees.map((tree) => (
                    <label
                      key={tree.id}
                      className="flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-sm hover:bg-white"
                    >
                      <input
                        type="checkbox"
                        checked={sourceIds.includes(tree.id)}
                        onChange={() => toggleSource(tree.id)}
                        className="size-4 accent-[#2F5D4A]"
                      />
                      <span className="min-w-0 flex-1 truncate font-medium text-[#2D2926]">
                        {tree.name}
                      </span>
                      <span className="flex shrink-0 items-center gap-1 text-xs text-[#8C8782]">
                        <UsersIcon className="size-3" />
                        {tree.person_count ?? 0}
                      </span>
                    </label>
                  ))}
                </div>
              )}
              {sourceIds.length === 1 && (
                <p className="text-xs text-[#A65F46]">Choose at least one more tree.</p>
              )}
            </div>
          )}
        </div>

        <DialogFooter className="flex flex-row flex-wrap items-center justify-end gap-2 border-t border-[#DAD6C9] p-4 sm:gap-3 sm:p-6">
          <DialogClose
            render={
              <Button
                variant="ghost"
                className="h-11 rounded-lg border border-[#DAD6C9] bg-white px-5 text-sm font-medium text-[#5E5954] hover:bg-[#ECEAE1] sm:px-6"
              >
                Cancel
              </Button>
            }
          />
          <Button
            disabled={!ready || loading}
            onClick={handleCreate}
            className="h-11 rounded-lg bg-[#2F5D4A] px-5 text-sm font-semibold text-[#F5F2E9] hover:bg-[#264C3C] disabled:opacity-50 sm:px-6"
          >
            {loading && <Loader2 className="mr-2 size-4 animate-spin" />}
            {method === 'combine' ? 'Create Combined Tree' : 'Create Tree'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

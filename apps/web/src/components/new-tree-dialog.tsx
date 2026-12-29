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
import { GitBranchIcon, UploadIcon, FileTextIcon, Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { treeApi } from '@/lib/api';

interface NewTreeDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated?: () => void;
}

export function NewTreeDialog({ open, onOpenChange, onCreated }: NewTreeDialogProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [method, setMethod] = useState<'scratch' | 'gedcom'>('scratch');
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  const handleCreate = async () => {
    if (!name.trim()) return;
    setLoading(true);
    try {
      const tree = await treeApi.create({ name: name.trim(), description: description.trim() });
      toast.success(`"${tree.name}" created`);
      setName('');
      setDescription('');
      setMethod('scratch');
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl border-[#DAD6C9] bg-[#ECEAE1] p-0">
        <DialogHeader className="flex flex-row items-center gap-3 border-b border-[#DAD6C9] p-4 sm:p-6">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#2F5D4A]">
            <GitBranchIcon className="size-5 text-[#F5F2E9]" />
          </div>
          <div>
            <DialogTitle className="font-['Playfair_Display_Variable'] text-xl font-semibold text-[#2D2926]">
              Create New Tree
            </DialogTitle>
            <DialogDescription className="text-sm text-[#5E5954]">
              Start a new family tree or import one
            </DialogDescription>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-4 px-4 sm:gap-5 sm:px-6">
          <div className="flex flex-col gap-1.5">
            <Label className="text-[13px] font-medium text-[#2D2926]">Tree Name</Label>
            <Input
              placeholder="e.g. Anderson Family"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-11 rounded-lg border-[#DAD6C9] bg-[#F5F2E9] px-3 text-sm text-[#2D2926] outline-none placeholder:text-[#8C8782]"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <Label className="text-[13px] font-medium text-[#2D2926]">Description</Label>
            <textarea
              placeholder="Brief description of this family tree..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              className="h-20 resize-none rounded-lg border border-[#DAD6C9] bg-[#F5F2E9] px-3 py-2.5 text-sm text-[#2D2926] outline-none placeholder:text-[#8C8782]"
            />
          </div>

          <div className="flex flex-col gap-2">
            <Label className="text-[13px] font-medium text-[#2D2926]">Start Method</Label>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3">
              <button
                type="button"
                onClick={() => setMethod('scratch')}
                className={`flex items-center gap-3 rounded-lg border p-3 text-left transition-colors sm:p-4 ${
                  method === 'scratch'
                    ? 'border-[#2F5D4A] bg-[#F5F2E9]'
                    : 'border-[#DAD6C9] bg-[#F5F2E9] hover:bg-white'
                }`}
              >
                <div
                  className={`flex size-9 items-center justify-center rounded-lg ${
                    method === 'scratch' ? 'bg-[#2F5D4A]' : 'bg-[#E8E4D8]'
                  }`}
                >
                  <FileTextIcon
                    className={`size-4 ${
                      method === 'scratch' ? 'text-[#F5F2E9]' : 'text-[#8C8782]'
                    }`}
                  />
                </div>
                <div>
                  <p className="text-sm font-medium text-[#2D2926]">Start Fresh</p>
                  <p className="text-xs text-[#8C8782]">Build from scratch</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMethod('gedcom')}
                className={`flex items-center gap-3 rounded-lg border p-3 text-left transition-colors sm:p-4 ${
                  method === 'gedcom'
                    ? 'border-[#2F5D4A] bg-[#F5F2E9]'
                    : 'border-[#DAD6C9] bg-[#F5F2E9] hover:bg-white'
                }`}
              >
                <div
                  className={`flex size-9 items-center justify-center rounded-lg ${
                    method === 'gedcom' ? 'bg-[#2F5D4A]' : 'bg-[#E8E4D8]'
                  }`}
                >
                  <UploadIcon
                    className={`size-4 ${
                      method === 'gedcom' ? 'text-[#F5F2E9]' : 'text-[#8C8782]'
                    }`}
                  />
                </div>
                <div>
                  <p className="text-sm font-medium text-[#2D2926]">Import GEDCOM</p>
                  <p className="text-xs text-[#8C8782]">Upload a .ged file</p>
                </div>
              </button>
            </div>
          </div>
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
            disabled={!name.trim() || loading}
            onClick={handleCreate}
            className="h-11 rounded-lg bg-[#2F5D4A] px-5 text-sm font-semibold text-[#F5F2E9] hover:bg-[#264C3C] disabled:opacity-50 sm:px-6"
          >
            {loading && <Loader2 className="mr-2 size-4 animate-spin" />}
            Create Tree
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

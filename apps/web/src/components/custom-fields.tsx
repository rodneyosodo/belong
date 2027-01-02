import { Button } from '@workspace/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@workspace/ui/components/card';
import { Input } from '@workspace/ui/components/input';
import { Label } from '@workspace/ui/components/label';
import { PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { errorText } from '@/hooks/use-tree';
import { fieldApi, type TreeField } from '@/lib/api';

/** Owner-defined detail fields, such as a house, a naming tradition or a community. */
export function CustomFieldsPanel({ treeId }: { treeId: string }) {
  const [fields, setFields] = useState<TreeField[] | null>(null);
  const [label, setLabel] = useState('');
  const [hint, setHint] = useState('');
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<TreeField | null>(null);
  const [editLabel, setEditLabel] = useState('');
  const [editHint, setEditHint] = useState('');

  const load = () =>
    fieldApi
      .list(treeId)
      .then(setFields)
      .catch((err) => {
        toast.error(errorText(err));
        setFields([]);
      });
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [treeId]);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    setSaving(true);
    try {
      const created = await fieldApi.create(treeId, { label: label.trim(), hint: hint.trim() });
      setFields((prev) => [...(prev ?? []), created]);
      setLabel('');
      setHint('');
      toast.success(`Added field “${created.label}”`);
      window.dispatchEvent(new Event('trees-changed'));
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing || !editLabel.trim()) return;
    try {
      const updated = await fieldApi.update(treeId, editing.id, {
        label: editLabel.trim(),
        hint: editHint.trim(),
      });
      setFields((prev) => prev?.map((f) => (f.id === updated.id ? updated : f)) ?? null);
      setEditing(null);
      toast.success('Field updated');
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  const remove = async (field: TreeField) => {
    if (
      !confirm(
        `Remove the field “${field.label}”? Any values already entered will stay in the tree but will no longer be shown.`,
      )
    )
      return;
    try {
      await fieldApi.delete(treeId, field.id);
      setFields((prev) => prev?.filter((f) => f.id !== field.id) ?? null);
      toast.success(`Removed “${field.label}”`);
      window.dispatchEvent(new Event('trees-changed'));
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  return (
    <Card className="border-line-4 shadow-sm">
      <CardHeader>
        <CardTitle className="text-ink font-['Playfair_Display'] text-lg font-semibold">
          Custom fields
        </CardTitle>
        <CardDescription className="text-ink-2 text-sm">
          Add details that matter to this family. Each one appears on every person’s profile and
          travels with GEDCOM export and import.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        <form
          onSubmit={add}
          className="border-line-4 bg-paper-3 flex flex-col gap-3 rounded-xl border p-3"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="custom-field-label">Field name</Label>
              <Input
                id="custom-field-label"
                value={label}
                maxLength={60}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. House, Title, Community"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="custom-field-hint">Hint (optional)</Label>
              <Input
                id="custom-field-hint"
                value={hint}
                maxLength={160}
                onChange={(e) => setHint(e.target.value)}
                placeholder="Shown under the field"
              />
            </div>
          </div>
          <Button type="submit" disabled={saving || !label.trim()} className="self-start">
            <PlusIcon className="mr-2 size-4" />
            {saving ? 'Adding…' : 'Add field'}
          </Button>
        </form>

        {fields === null ? (
          <p className="text-ink-3 text-sm">Loading fields…</p>
        ) : fields.length === 0 ? (
          <p className="text-ink-3 text-sm">
            No custom fields yet. Built-in details like clan, nickname and education stay available
            for everyone.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {fields.map((field) =>
              editing?.id === field.id ? (
                <li key={field.id} className="border-olive/40 bg-surface rounded-xl border p-3">
                  <form onSubmit={saveEdit} className="flex flex-col gap-3">
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`edit-label-${field.id}`}>Field name</Label>
                        <Input
                          id={`edit-label-${field.id}`}
                          value={editLabel}
                          maxLength={60}
                          onChange={(e) => setEditLabel(e.target.value)}
                        />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor={`edit-hint-${field.id}`}>Hint</Label>
                        <Input
                          id={`edit-hint-${field.id}`}
                          value={editHint}
                          maxLength={160}
                          onChange={(e) => setEditHint(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <Button type="submit" disabled={!editLabel.trim()}>
                        Save
                      </Button>
                      <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                        Cancel
                      </Button>
                    </div>
                  </form>
                </li>
              ) : (
                <li
                  key={field.id}
                  className="border-line-4 bg-surface flex items-start justify-between gap-3 rounded-xl border px-3 py-2.5"
                >
                  <div className="min-w-0">
                    <p className="text-ink font-medium">{field.label}</p>
                    {field.hint && <p className="text-ink-3 text-xs">{field.hint}</p>}
                    <p className="text-ink-3 mt-0.5 font-mono text-[11px]">
                      GEDCOM type: {field.key}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Edit ${field.label}`}
                      onClick={() => {
                        setEditing(field);
                        setEditLabel(field.label);
                        setEditHint(field.hint);
                      }}
                    >
                      <PencilIcon className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label={`Remove ${field.label}`}
                      onClick={() => remove(field)}
                    >
                      <Trash2Icon className="size-4" />
                    </Button>
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

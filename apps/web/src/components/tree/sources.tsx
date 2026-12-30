import { ExternalLinkIcon, PencilIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import { sourceApi, type Person, type Source } from '@/lib/api';

import { Field, IconButton, PrimaryButton, SoftButton, inputClass } from './ui';

/** Sources cited for a person's facts and stories. Editable by anyone who can edit the tree. */
export function SourcesSection({ person }: { person: Person }) {
  const tree = useTree();
  const { treeId, canEdit, sources } = tree;
  const mine = sources.filter((s) => s.person_id === person.id);
  const [editing, setEditing] = useState<Source | 'new' | null>(null);
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const start = (source: Source | 'new') => {
    setEditing(source);
    setTitle(source === 'new' ? '' : source.title);
    setUrl(source === 'new' ? '' : source.url);
    setNote(source === 'new' ? '' : source.note);
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !editing) return;
    setSaving(true);
    try {
      const data = { title: title.trim(), url: url.trim(), note: note.trim() };
      if (editing === 'new') await sourceApi.create(treeId, { person_id: person.id, ...data });
      else await sourceApi.update(treeId, editing.id, data);
      // The write already succeeded: close the form before refreshing so a retry can't insert twice.
      setEditing(null);
      await tree.refreshSources().catch((err) => {
        toast.error(`Source saved, but the list could not refresh: ${errorText(err)}`);
      });
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (source: Source) => {
    if (!confirm(`Remove the source “${source.title}”?`)) return;
    try {
      await sourceApi.delete(treeId, source.id);
      await tree.refreshSources().catch((err) => {
        toast.error(`Source removed, but the list could not refresh: ${errorText(err)}`);
      });
    } catch (err) {
      toast.error(errorText(err));
    }
  };

  if (!canEdit && mine.length === 0) return null;

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold text-[#5E5954]">
          Sources{mine.length > 0 && ` (${mine.length})`}
        </h3>
        {canEdit && !editing && (
          <button
            type="button"
            onClick={() => start('new')}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#7D6B3D] hover:underline pointer-coarse:px-2 pointer-coarse:py-2.5"
          >
            <PlusIcon className="size-3" /> Add source
          </button>
        )}
      </div>
      {mine.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {mine.map((s) => (
            <li
              key={s.id}
              className="flex items-start gap-2 rounded-lg border border-[#D6D0BE] bg-white px-3 py-2"
            >
              <div className="min-w-0 flex-1 text-sm">
                <p className="flex items-center gap-1 font-medium text-[#2D2926]">
                  {/^https?:\/\//i.test(s.url) ? (
                    <a
                      href={s.url}
                      target="_blank"
                      rel="noreferrer"
                      className="break-words text-[#7D6B3D] hover:underline"
                    >
                      {s.title}
                    </a>
                  ) : (
                    <span className="break-words">{s.title}</span>
                  )}
                  {/^https?:\/\//i.test(s.url) && <ExternalLinkIcon className="size-3 shrink-0" />}
                </p>
                {s.note && (
                  <p className="mt-0.5 text-xs break-words whitespace-pre-wrap text-[#5E5954]">
                    {s.note}
                  </p>
                )}
                {s.url && !/^https?:\/\//i.test(s.url) && (
                  <p className="mt-0.5 text-xs break-words text-[#8C8782]">{s.url}</p>
                )}
              </div>
              {canEdit && (
                <div className="flex shrink-0">
                  <IconButton label={`Edit source ${s.title}`} onClick={() => start(s)}>
                    <PencilIcon className="size-3.5" />
                  </IconButton>
                  <IconButton label={`Remove source ${s.title}`} onClick={() => remove(s)}>
                    <Trash2Icon className="size-3.5" />
                  </IconButton>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <form
          onSubmit={save}
          className="flex flex-col gap-2.5 rounded-xl border border-[#D6D0BE] bg-white p-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-[#2D2926]">
              {editing === 'new' ? 'New source' : 'Edit source'}
            </h4>
            <IconButton label="Cancel" onClick={() => setEditing(null)}>
              <XIcon className="size-3.5" />
            </IconButton>
          </div>
          <Field label="Title">
            {(id) => (
              <input
                id={id}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Book, record, interview or website"
                className={inputClass}
              />
            )}
          </Field>
          <Field label="Link" hint="Optional http(s) address">
            {(id) => (
              <input
                id={id}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://…"
                className={inputClass}
              />
            )}
          </Field>
          <Field label="Note">
            {(id) => (
              <textarea
                id={id}
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Page, record number or what it supports"
                className={`${inputClass} h-auto resize-y py-2 leading-relaxed`}
              />
            )}
          </Field>
          <div className="flex justify-end gap-2">
            <SoftButton onClick={() => setEditing(null)}>Cancel</SoftButton>
            <PrimaryButton type="submit" disabled={saving || !title.trim()}>
              {saving ? 'Saving…' : 'Save source'}
            </PrimaryButton>
          </div>
        </form>
      )}
    </section>
  );
}

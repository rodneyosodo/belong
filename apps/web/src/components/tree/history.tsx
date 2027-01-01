import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import { mergeApi, type HistoryEntry, type Person } from '@/lib/api';
import { lineageOf } from '@/lib/family';
import { labelOf, readField, showValue, toPatch } from '@/lib/fields';

const ACTIONS: Record<string, string> = {
  added: 'added this person',
  imported: 'imported this person',
  edited: 'made changes',
  removed: 'removed this person',
  restored: 'brought this person back',
};

function describe(h: HistoryEntry): string {
  const other = h.other_name || 'someone';
  const { type, parent } = h.changes as { type?: string; parent?: boolean };
  if (h.action === 'merged') return `merged another card for ${other} into this one`;
  if (h.action === 'unmerged') return `undid the merge with ${other}`;
  if (type) {
    const kind = lineageOf(type);
    const role = !kind ? (type === 'spouse' ? 'partner' : type) : parent ? 'parent' : 'child';
    if (h.action === 'connected') return `connected ${other} as ${role}`;
    if (h.action === 'disconnected') return `disconnected ${other} (${role})`;
    return `updated the relationship with ${other}`;
  }
  return ACTIONS[h.action] ?? h.action;
}

/** Field changes only, without the notes a relationship or merge entry carries. */
const fieldChanges = (h: HistoryEntry) =>
  Object.entries(h.changes).filter((c): c is [string, [unknown, unknown]] => Array.isArray(c[1]));

function viaLabel(h: HistoryEntry) {
  const parts: string[] = [];
  if (h.api_key_name || h.api_key_prefix) {
    parts.push(
      `API key “${h.api_key_name || 'unnamed'}”${h.api_key_prefix ? ` (${h.api_key_prefix}…)` : ''}`,
    );
  }
  if (h.client === 'mcp') parts.push(h.tool ? `MCP · ${h.tool}` : 'MCP');
  else if (h.client && h.client !== 'web') parts.push(h.client);
  return parts.join(' · ');
}

export function History({ person }: { person: Person }) {
  const { treeId, family, canEdit, updatePerson, undoMerge, fields: treeFields } = useTree();
  const fieldDefs = treeFields.map((f) => ({ key: f.key, label: f.label }));
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  // Any edit to the tree replaces `family`, so the list is never behind what is on screen.
  useEffect(() => {
    let current = true;
    mergeApi
      .history(treeId, person.id)
      .then((rows) => current && setEntries(rows))
      .catch((err) => current && toast.error(errorText(err)));
    return () => {
      current = false;
    };
  }, [treeId, person.id, family]);

  const show = (field: string, value: unknown) => {
    const owner = field === 'metadata.owner_id' && family.byId.get(String(value));
    return owner ? owner.first_name : showValue(field, value);
  };
  /** What putting an entry back would change now. Photos stored the old way can't be put back. */
  const revertible = (h: HistoryEntry) =>
    fieldChanges(h).filter(([field, [before]]) => {
      if (before === 'data:') return false;
      const now = field === 'bio' ? person.bio : readField(person, field);
      return now !== String(before);
    });

  return (
    <ol className="flex flex-col gap-4">
      {entries?.map((h) => {
        const back = h.action === 'edited' ? revertible(h) : [];
        return (
          <li key={`${h.id}-${h.action}`} className="text-sm">
            <p className="text-[#2D2926]">
              <strong>{h.author ?? 'Someone'}</strong> {describe(h)}
            </p>
            <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#5E5954]">
              <time dateTime={h.created_at}>
                {new Date(h.created_at).toLocaleString(undefined, {
                  day: 'numeric',
                  month: 'short',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </time>
              {viaLabel(h) && (
                <span className="rounded-full bg-[#ECEAE1] px-1.5 py-0.5 text-[10px] font-medium">
                  via {viaLabel(h)}
                </span>
              )}
            </div>
            {fieldChanges(h).length > 0 && (
              <dl className="mt-1.5 flex flex-col gap-1.5 rounded-lg bg-[#ECEAE1]/60 p-2.5 text-xs">
                {fieldChanges(h).map(([field, [before, after]]) => (
                  <div key={field}>
                    <dt className="font-medium text-[#5E5954]">{labelOf(field, fieldDefs)}</dt>
                    <dd className="break-words whitespace-pre-wrap text-[#2D2926]">
                      <del className="text-[#5E5954]">{show(field, before)}</del>
                      {' → '}
                      <ins className="no-underline">{show(field, after)}</ins>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {canEdit && back.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  updatePerson(
                    person.id,
                    toPatch(Object.fromEntries(back.map(([field, [before]]) => [field, before]))),
                  )
                }
                className="mt-1 text-xs font-medium text-[#2F5D4A] hover:underline pointer-coarse:py-2.5"
              >
                Put back the earlier {back.length === 1 ? 'value' : 'values'}
              </button>
            )}
            {canEdit && h.merge_id && (
              <button
                type="button"
                onClick={() => undoMerge(h.merge_id!)}
                className="mt-1 text-xs font-medium text-[#2F5D4A] hover:underline pointer-coarse:py-2.5"
              >
                Undo this merge
              </button>
            )}
          </li>
        );
      })}
    </ol>
  );
}

import { Button } from '@workspace/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@workspace/ui/components/card';
import { Input } from '@workspace/ui/components/input';
import { Loader2, RotateCcwIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { historyApi, type AuditEntry, type RevisionEntry } from '@/lib/api';

const PAGE_SIZE = 50;

const dateText = (value: string) =>
  new Date(value).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

const valueText = (value: unknown) => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return value === '' ? '—' : value;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') return String(value);
  const text = JSON.stringify(value);
  return text && text.length > 300 ? `${text.slice(0, 300)}…` : text;
};

const clientLabel: Record<string, string> = {
  web: 'Web',
  mcp: 'MCP',
  api: 'API',
  cli: 'CLI',
  system: 'System',
};

type DiffLayout = 'stacked' | 'split';
type DiffSegment = { text: string; changed: boolean };

const tokenize = (value: string) => value.match(/[A-Za-z0-9_]+|\s+|[^A-Za-z0-9_\s]+/g) ?? [value];

/** Small LCS word diff so changed parts are highlighted inline, like a code diff. */
function splitDiff(before: string, after: string): { old: DiffSegment[]; next: DiffSegment[] } {
  const a = tokenize(before);
  const b = tokenize(after);
  if (a.length > 250 || b.length > 250 || a.length * b.length > 40_000) {
    return {
      old: [{ text: before, changed: before !== after }],
      next: [{ text: after, changed: before !== after }],
    };
  }
  const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const old: DiffSegment[] = [];
  const next: DiffSegment[] = [];
  const push = (target: DiffSegment[], text: string, changed: boolean) => {
    const last = target[target.length - 1];
    if (last && last.changed === changed) last.text += text;
    else target.push({ text, changed });
  };
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      push(old, a[i], false);
      push(next, b[j], false);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      push(old, a[i], true);
      i++;
    } else {
      push(next, b[j], true);
      j++;
    }
  }
  while (i < a.length) push(old, a[i++], true);
  while (j < b.length) push(next, b[j++], true);
  return { old, next };
}

function DiffLine({ kind, segments }: { kind: 'old' | 'new'; segments: DiffSegment[] }) {
  const old = kind === 'old';
  return (
    <div
      className={`flex gap-2 px-2 py-1 text-xs break-words whitespace-pre-wrap ${
        old ? 'bg-[#FEF2F2]' : 'bg-[#F0FDF4]'
      }`}
    >
      <span
        className={`shrink-0 font-mono select-none ${old ? 'text-[#991B1B]' : 'text-[#166534]'}`}
      >
        {old ? '-' : '+'}
      </span>
      <span className="min-w-0">
        {segments.length === 0
          ? ' '
          : segments.map((segment, index) => (
              <span
                key={index}
                className={
                  segment.changed
                    ? old
                      ? 'rounded-[2px] bg-[#FECACA] text-[#7F1D1D]'
                      : 'rounded-[2px] bg-[#BBF7D0] text-[#14532D]'
                    : ''
                }
              >
                {segment.text}
              </span>
            ))}
      </span>
    </div>
  );
}

function Changes({ changes, layout }: { changes: Record<string, unknown>; layout: DiffLayout }) {
  const entries = Object.entries(changes ?? {});
  if (entries.length === 0) return null;
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {entries.map(([key, value]) => {
        const pair = Array.isArray(value) && value.length === 2 ? value : null;
        if (!pair) {
          return (
            <div key={key} className="overflow-hidden rounded-lg border border-[#E7E2D6] text-xs">
              <div className="bg-[#F1EEE5] px-2 py-1 font-mono text-[10px] text-[#5E5954]">
                {key}
              </div>
              <div className="bg-[#F8F6F0] px-2 py-1 break-words whitespace-pre-wrap text-[#2D2926]">
                {valueText(value)}
              </div>
            </div>
          );
        }
        const diff = splitDiff(valueText(pair[0]), valueText(pair[1]));
        return (
          <div key={key} className="overflow-hidden rounded-lg border border-[#E7E2D6]">
            <div className="flex items-center justify-between bg-[#F1EEE5] px-2 py-1 font-mono text-[10px] text-[#5E5954]">
              <span>{key}</span>
              <span className="text-[#8C8782]">- / +</span>
            </div>
            {layout === 'split' ? (
              <div className="grid grid-cols-2 divide-x divide-[#E7E2D6]">
                <DiffLine kind="old" segments={diff.old} />
                <DiffLine kind="new" segments={diff.next} />
              </div>
            ) : (
              <div>
                <DiffLine kind="old" segments={diff.old} />
                <DiffLine kind="new" segments={diff.next} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const statusFor = (action: string) => {
  if (/(delete|remove|revoke|cancel|reject)/.test(action)) {
    return { code: 'D', label: 'Deleted', tone: 'bg-[#FDE2E1] text-[#991B1B]' };
  }
  if (/(restore|unmerge)/.test(action)) {
    return { code: 'R', label: 'Restored', tone: 'bg-[#DCE7F5] text-[#2B5B8A]' };
  }
  if (/(create|add|upload|import|join|accept)/.test(action)) {
    return { code: 'A', label: 'Added', tone: 'bg-[#DCE8E1] text-[#2F5D4A]' };
  }
  return { code: 'M', label: 'Modified', tone: 'bg-[#F5EBD3] text-[#7D6B3D]' };
};

function StatusBadge({ action }: { action: string }) {
  const status = statusFor(action);
  return (
    <span
      title={status.label}
      className={`inline-flex size-5 shrink-0 items-center justify-center rounded-full font-mono text-[10px] font-bold ${status.tone}`}
    >
      {status.code}
    </span>
  );
}

const actionTone = (action: string) => {
  if (/(delete|remove|revoke|cancel)/.test(action)) return 'bg-[#B45309]';
  if (/(create|add|upload|restore|join|accept)/.test(action)) return 'bg-[#2F5D4A]';
  if (/(update|edit|react|merge|unmerge|role)/.test(action)) return 'bg-[#7D6B3D]';
  return 'bg-[#8C8782]';
};

function Attribution({
  entry,
}: {
  entry: Pick<AuditEntry, 'api_key_name' | 'api_key_prefix' | 'client' | 'tool'>;
}) {
  const tags: string[] = [];
  if (entry.api_key_name || entry.api_key_prefix) {
    tags.push(
      `API key “${entry.api_key_name || 'unnamed'}”${entry.api_key_prefix ? ` (${entry.api_key_prefix}…)` : ''}`,
    );
  }
  if (entry.client && entry.client !== 'web') {
    tags.push(
      entry.client === 'mcp' && entry.tool
        ? `MCP · ${entry.tool}`
        : (clientLabel[entry.client] ?? entry.client),
    );
  } else if (entry.tool) {
    tags.push(entry.tool);
  }
  if (tags.length === 0) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {tags.map((tag) => (
        <span
          key={tag}
          className="rounded-full bg-[#ECEAE1] px-1.5 py-0.5 text-[10px] font-medium text-[#5E5954]"
        >
          {tag}
        </span>
      ))}
    </span>
  );
}

export function HistoryPanel({
  treeId,
  canRestore,
  onRestored,
}: {
  treeId: string;
  canRestore: boolean;
  onRestored?: () => void | Promise<void>;
}) {
  const [revisions, setRevisions] = useState<RevisionEntry[] | null>(null);
  const [audit, setAudit] = useState<AuditEntry[] | null>(null);
  const [currentRevisionId, setCurrentRevisionId] = useState<string | null>(null);
  const generationRef = useRef(0);
  const [hasMoreRevisions, setHasMoreRevisions] = useState(false);
  const [hasMoreAudit, setHasMoreAudit] = useState(false);
  const [loadingMoreRevisions, setLoadingMoreRevisions] = useState(false);
  const [loadingMoreAudit, setLoadingMoreAudit] = useState(false);
  const [client, setClient] = useState('');
  const [draftQuery, setDraftQuery] = useState('');
  const [query, setQuery] = useState('');
  const [layout, setLayout] = useState<DiffLayout>('stacked');
  const [restoring, setRestoring] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    const generation = ++generationRef.current;
    setLoading(true);
    setLoadingMoreRevisions(false);
    setLoadingMoreAudit(false);
    try {
      const [revs, log, latest] = await Promise.all([
        historyApi.revisions(treeId, {
          limit: PAGE_SIZE,
          offset: 0,
          q: query || undefined,
        }),
        historyApi.audit(treeId, {
          limit: PAGE_SIZE,
          offset: 0,
          client: client || undefined,
          q: query || undefined,
        }),
        query ? historyApi.revisions(treeId, { limit: 1 }) : Promise.resolve(null),
      ]);
      if (generation !== generationRef.current) return;
      setRevisions(revs);
      setHasMoreRevisions(revs.length === PAGE_SIZE);
      setAudit(log);
      setHasMoreAudit(log.length === PAGE_SIZE);
      setCurrentRevisionId(latest ? (latest[0]?.id ?? null) : (revs[0]?.id ?? null));
    } catch (err) {
      if (generation === generationRef.current) {
        toast.error(err instanceof Error ? err.message : 'Failed to load history');
      }
    } finally {
      if (generation === generationRef.current) setLoading(false);
    }
  }, [treeId, client, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMoreRevisions = async () => {
    if (!revisions || loadingMoreRevisions) return;
    const generation = generationRef.current;
    setLoadingMoreRevisions(true);
    try {
      const next = await historyApi.revisions(treeId, {
        limit: PAGE_SIZE,
        offset: revisions.length,
        q: query || undefined,
      });
      if (generation !== generationRef.current) return;
      setRevisions((prev) => {
        const seen = new Set((prev ?? []).map((entry) => entry.id));
        return [...(prev ?? []), ...next.filter((entry) => !seen.has(entry.id))];
      });
      setHasMoreRevisions(next.length === PAGE_SIZE);
    } catch (err) {
      if (generation === generationRef.current) {
        toast.error(err instanceof Error ? err.message : 'Failed to load older versions');
      }
    } finally {
      if (generation === generationRef.current) setLoadingMoreRevisions(false);
    }
  };

  const loadMoreAudit = async () => {
    if (!audit || loadingMoreAudit) return;
    const generation = generationRef.current;
    setLoadingMoreAudit(true);
    try {
      const next = await historyApi.audit(treeId, {
        limit: PAGE_SIZE,
        offset: audit.length,
        client: client || undefined,
        q: query || undefined,
      });
      if (generation !== generationRef.current) return;
      setAudit((prev) => {
        const seen = new Set((prev ?? []).map((entry) => entry.id));
        return [...(prev ?? []), ...next.filter((entry) => !seen.has(entry.id))];
      });
      setHasMoreAudit(next.length === PAGE_SIZE);
    } catch (err) {
      if (generation === generationRef.current) {
        toast.error(err instanceof Error ? err.message : 'Failed to load older activity');
      }
    } finally {
      if (generation === generationRef.current) setLoadingMoreAudit(false);
    }
  };

  const restore = async (revision: RevisionEntry) => {
    if (
      !confirm(
        `Restore the tree to version ${revision.revision} (${dateText(revision.created_at)} by ${
          revision.actor_name || 'someone'
        })? The current version is kept in history, and this restore will be recorded as a new version.`,
      )
    ) {
      return;
    }
    setRestoring(revision.id);
    try {
      await historyApi.restore(treeId, revision.id);
      toast.success(`Restored version ${revision.revision}`);
      window.dispatchEvent(new Event('trees-changed'));
      await onRestored?.();
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to restore version');
    } finally {
      setRestoring(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setQuery(draftQuery.trim());
        }}
        className="flex flex-wrap items-center gap-2 rounded-xl border border-[#D6D0BE] bg-white p-2 shadow-sm"
      >
        <Input
          value={draftQuery}
          onChange={(event) => setDraftQuery(event.target.value)}
          placeholder="Search versions and activity by person, action or API key…"
          aria-label="Search history"
          className="h-8 min-w-48 flex-1 border-0 bg-transparent px-2 text-sm shadow-none focus-visible:ring-0"
        />
        {query && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setDraftQuery('');
              setQuery('');
            }}
          >
            Clear
          </Button>
        )}
        <Button type="submit" variant="outline" size="sm">
          Search
        </Button>
      </form>

      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-md border border-[#D6D0BE] bg-[#F8F6F0] px-2 py-1 font-mono text-[11px] font-medium text-[#5E5954]">
                <span className="size-1.5 rounded-full bg-[#2F5D4A]" />
                main
              </span>
              <span>Versions</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="inline-flex rounded-lg border border-[#D6D0BE] bg-[#F8F6F0] p-0.5 text-[10px]">
                {(['stacked', 'split'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setLayout(mode)}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      layout === mode
                        ? 'bg-white text-[#2D2926] shadow-sm'
                        : 'text-[#5E5954] hover:text-[#2D2926]'
                    }`}
                  >
                    {mode === 'stacked' ? 'Stacked' : 'Split'}
                  </button>
                ))}
              </span>
              {loading && <Loader2 className="size-4 animate-spin text-[#8C8782]" />}
            </span>
          </CardTitle>
          <CardDescription>
            A commit-style history of every change with code-style diffs. You can check out any
            earlier version; the checkout itself is added as a new version, so nothing newer is
            lost. Older versions load 50 at a time.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {revisions === null ? (
            <p className="text-sm text-[#8C8782]">Loading versions…</p>
          ) : revisions.length === 0 ? (
            <p className="text-sm text-[#8C8782]">
              {query ? 'No versions match that search.' : 'No versions yet.'}
            </p>
          ) : (
            <>
              <div className="relative">
                <span className="absolute top-2 bottom-2 left-[7px] w-px bg-[#D6D0BE]" />
                <ol className="flex flex-col">
                  {revisions.map((revision) => {
                    const isCurrent = revision.id === currentRevisionId;
                    return (
                      <li key={revision.id} className="relative pb-5 pl-7 last:pb-0">
                        <span
                          className={`absolute top-1 left-0 z-10 size-[15px] rounded-full border-2 ${
                            isCurrent
                              ? 'border-[#2F5D4A] bg-[#2F5D4A] shadow-[0_0_0_3px_#DCE8E1]'
                              : 'border-[#8C8782] bg-white'
                          }`}
                        />
                        <div className="rounded-xl border border-[#ECEAE1] bg-white px-3 py-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <StatusBadge action={revision.action} />
                                <code
                                  title={revision.id}
                                  className="rounded bg-[#F1EEE5] px-1.5 py-0.5 font-mono text-[11px] text-[#5E5954]"
                                >
                                  {revision.id.slice(0, 7)}
                                </code>
                                <span className="font-mono text-[11px] text-[#8C8782]">
                                  v{revision.revision}
                                </span>
                                {isCurrent && (
                                  <span className="rounded-full bg-[#2F5D4A] px-2 py-0.5 text-[10px] font-semibold text-white">
                                    HEAD
                                  </span>
                                )}
                                <strong className="text-sm text-[#2D2926]">
                                  {revision.actor_name || 'Someone'}
                                </strong>
                                <span className="text-sm text-[#2D2926]">
                                  {revision.summary || revision.action}
                                </span>
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#5E5954]">
                                <time dateTime={revision.created_at}>
                                  {dateText(revision.created_at)}
                                </time>
                                <span className="rounded-full bg-[#F1EEE5] px-1.5 py-0.5 font-mono text-[10px] text-[#5E5954]">
                                  {revision.action}
                                </span>
                                <Attribution entry={revision} />
                                <span>
                                  {revision.person_count} people · {revision.relationship_count}{' '}
                                  connections · {revision.memory_count} stories ·{' '}
                                  {revision.media_count} media
                                </span>
                              </div>
                              <Changes changes={revision.changes} layout={layout} />
                            </div>
                            {canRestore && !isCurrent && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={restoring !== null}
                                onClick={() => void restore(revision)}
                              >
                                {restoring === revision.id ? (
                                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                                ) : (
                                  <RotateCcwIcon className="mr-1.5 size-3.5" />
                                )}
                                Checkout
                              </Button>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 pl-7 text-xs text-[#5E5954]">
                <span>Showing {revisions.length} versions</span>
                {hasMoreRevisions && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loadingMoreRevisions}
                    onClick={() => void loadMoreRevisions()}
                  >
                    {loadingMoreRevisions && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                    Load older versions
                  </Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Activity and audit trail</CardTitle>
          <CardDescription>
            Every action taken on this tree, who did it, and the API key or client used. Entries
            load 50 at a time; older entries never expire.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {[
              ['', 'All'],
              ['web', 'Web'],
              ['mcp', 'MCP'],
              ['api', 'API'],
            ].map(([value, label]) => (
              <button
                key={value || 'all'}
                type="button"
                onClick={() => setClient(value)}
                className={`rounded-full border px-3 py-1 text-xs font-medium ${
                  client === value
                    ? 'border-[#2F5D4A] bg-[#2F5D4A] text-white'
                    : 'border-[#D6D0BE] bg-white text-[#5E5954] hover:text-[#2D2926]'
                }`}
              >
                {label}
              </button>
            ))}
            <Button type="button" variant="ghost" size="sm" onClick={() => void load()}>
              Refresh
            </Button>
          </div>
          {audit === null ? (
            <p className="text-sm text-[#8C8782]">Loading activity…</p>
          ) : audit.length === 0 ? (
            <p className="text-sm text-[#8C8782]">
              {query ? 'No activity matches that search.' : 'No matching activity yet.'}
            </p>
          ) : (
            <>
              <div className="relative">
                <span className="absolute top-2 bottom-2 left-[5px] w-px bg-[#E7E2D6]" />
                <ol className="flex flex-col">
                  {audit.map((entry) => (
                    <li key={entry.id} className="relative pb-4 pl-6 last:pb-0">
                      <span
                        className={`absolute top-1.5 left-0 size-[11px] rounded-full ring-4 ring-white ${actionTone(entry.action)}`}
                      />
                      <p className="flex flex-wrap items-center gap-2 text-sm text-[#2D2926]">
                        <StatusBadge action={entry.action} />
                        <strong>{entry.actor_name || 'Someone'}</strong>
                        <span>{entry.summary}</span>
                        <span className="rounded-full bg-[#F1EEE5] px-1.5 py-0.5 font-mono text-[10px] text-[#5E5954]">
                          {entry.action}
                        </span>
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#5E5954]">
                        <time dateTime={entry.created_at}>{dateText(entry.created_at)}</time>
                        {entry.actor_email && <span>{entry.actor_email}</span>}
                        <Attribution entry={entry} />
                      </div>
                      <Changes changes={entry.changes} layout={layout} />
                    </li>
                  ))}
                </ol>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 pl-6 text-xs text-[#5E5954]">
                <span>Showing {audit.length} entries</span>
                {hasMoreAudit && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loadingMoreAudit}
                    onClick={() => void loadMoreAudit()}
                  >
                    {loadingMoreAudit && <Loader2 className="mr-1.5 size-3.5 animate-spin" />}
                    Load older activity
                  </Button>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

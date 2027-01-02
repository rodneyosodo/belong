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
        old ? 'bg-danger-bg' : 'bg-success-bg'
      }`}
    >
      <span
        className={`shrink-0 font-mono select-none ${old ? 'text-danger-ink' : 'text-success-ink'}`}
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
                      ? 'bg-danger-line text-danger-ink rounded-[2px]'
                      : 'bg-success-line text-success-ink rounded-[2px]'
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
            <div key={key} className="border-line-5 overflow-hidden rounded-lg border text-xs">
              <div className="bg-surface-2 text-ink-2 px-2 py-1 font-mono text-[10px]">{key}</div>
              <div className="bg-paper-3 text-ink px-2 py-1 break-words whitespace-pre-wrap">
                {valueText(value)}
              </div>
            </div>
          );
        }
        const diff = splitDiff(valueText(pair[0]), valueText(pair[1]));
        return (
          <div key={key} className="border-line-5 overflow-hidden rounded-lg border">
            <div className="bg-surface-2 text-ink-2 flex items-center justify-between px-2 py-1 font-mono text-[10px]">
              <span>{key}</span>
              <span className="text-ink-3">- / +</span>
            </div>
            {layout === 'split' ? (
              <div className="divide-surface-5 grid grid-cols-2 divide-x">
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
    return { code: 'D', label: 'Deleted', tone: 'bg-danger-bg-2 text-danger-ink' };
  }
  if (/(restore|unmerge)/.test(action)) {
    return { code: 'R', label: 'Restored', tone: 'bg-info-bg text-info-ink' };
  }
  if (/(create|add|upload|import|join|accept)/.test(action)) {
    return { code: 'A', label: 'Added', tone: 'bg-brand-tint-2 text-brand-ink' };
  }
  return { code: 'M', label: 'Modified', tone: 'bg-gold-tint text-olive' };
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
  if (/(create|add|upload|restore|join|accept)/.test(action)) return 'bg-brand';
  if (/(update|edit|react|merge|unmerge|role)/.test(action)) return 'bg-olive';
  return 'bg-ink-3';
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
          className="bg-surface-3 text-ink-2 rounded-full px-1.5 py-0.5 text-[10px] font-medium"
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
        className="border-line-4 bg-surface flex flex-wrap items-center gap-2 rounded-xl border p-2 shadow-sm"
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
              <span className="border-line-4 bg-paper-3 text-ink-2 inline-flex items-center gap-1 rounded-md border px-2 py-1 font-mono text-[11px] font-medium">
                <span className="bg-brand size-1.5 rounded-full" />
                main
              </span>
              <span>Versions</span>
            </span>
            <span className="flex items-center gap-2">
              <span className="border-line-4 bg-paper-3 inline-flex rounded-lg border p-0.5 text-[10px]">
                {(['stacked', 'split'] as const).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setLayout(mode)}
                    className={`rounded-md px-2 py-0.5 font-medium ${
                      layout === mode
                        ? 'bg-surface text-ink shadow-sm'
                        : 'text-ink-2 hover:text-ink'
                    }`}
                  >
                    {mode === 'stacked' ? 'Stacked' : 'Split'}
                  </button>
                ))}
              </span>
              {loading && <Loader2 className="text-ink-3 size-4 animate-spin" />}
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
            <p className="text-ink-3 text-sm">Loading versions…</p>
          ) : revisions.length === 0 ? (
            <p className="text-ink-3 text-sm">
              {query ? 'No versions match that search.' : 'No versions yet.'}
            </p>
          ) : (
            <>
              <div className="relative">
                <span className="bg-line-4 absolute top-2 bottom-2 left-[7px] w-px" />
                <ol className="flex flex-col">
                  {revisions.map((revision) => {
                    const isCurrent = revision.id === currentRevisionId;
                    return (
                      <li key={revision.id} className="relative pb-5 pl-7 last:pb-0">
                        <span
                          className={`absolute top-1 left-0 z-10 size-[15px] rounded-full border-2 ${
                            isCurrent
                              ? 'border-brand bg-brand shadow-[0_0_0_3px_var(--brand-tint-2)]'
                              : 'border-ink-3 bg-surface'
                          }`}
                        />
                        <div className="border-line-6 bg-surface rounded-xl border px-3 py-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                <StatusBadge action={revision.action} />
                                <code
                                  title={revision.id}
                                  className="bg-surface-2 text-ink-2 rounded px-1.5 py-0.5 font-mono text-[11px]"
                                >
                                  {revision.id.slice(0, 7)}
                                </code>
                                <span className="text-ink-3 font-mono text-[11px]">
                                  v{revision.revision}
                                </span>
                                {isCurrent && (
                                  <span className="bg-brand rounded-full px-2 py-0.5 text-[10px] font-semibold text-white">
                                    HEAD
                                  </span>
                                )}
                                <strong className="text-ink text-sm">
                                  {revision.actor_name || 'Someone'}
                                </strong>
                                <span className="text-ink text-sm">
                                  {revision.summary || revision.action}
                                </span>
                              </div>
                              <div className="text-ink-2 mt-1 flex flex-wrap items-center gap-2 text-xs">
                                <time dateTime={revision.created_at}>
                                  {dateText(revision.created_at)}
                                </time>
                                <span className="bg-surface-2 text-ink-2 rounded-full px-1.5 py-0.5 font-mono text-[10px]">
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
              <div className="text-ink-2 mt-3 flex flex-wrap items-center justify-between gap-2 pl-7 text-xs">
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
                    ? 'border-brand bg-brand text-white'
                    : 'border-line-4 bg-surface text-ink-2 hover:text-ink'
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
            <p className="text-ink-3 text-sm">Loading activity…</p>
          ) : audit.length === 0 ? (
            <p className="text-ink-3 text-sm">
              {query ? 'No activity matches that search.' : 'No matching activity yet.'}
            </p>
          ) : (
            <>
              <div className="relative">
                <span className="bg-surface-5 absolute top-2 bottom-2 left-[5px] w-px" />
                <ol className="flex flex-col">
                  {audit.map((entry) => (
                    <li key={entry.id} className="relative pb-4 pl-6 last:pb-0">
                      <span
                        className={`absolute top-1.5 left-0 size-[11px] rounded-full ring-4 ring-white ${actionTone(entry.action)}`}
                      />
                      <p className="text-ink flex flex-wrap items-center gap-2 text-sm">
                        <StatusBadge action={entry.action} />
                        <strong>{entry.actor_name || 'Someone'}</strong>
                        <span>{entry.summary}</span>
                        <span className="bg-surface-2 text-ink-2 rounded-full px-1.5 py-0.5 font-mono text-[10px]">
                          {entry.action}
                        </span>
                      </p>
                      <div className="text-ink-2 mt-1 flex flex-wrap items-center gap-2 text-xs">
                        <time dateTime={entry.created_at}>{dateText(entry.created_at)}</time>
                        {entry.actor_email && <span>{entry.actor_email}</span>}
                        <Attribution entry={entry} />
                      </div>
                      <Changes changes={entry.changes} layout={layout} />
                    </li>
                  ))}
                </ol>
              </div>
              <div className="text-ink-2 flex flex-wrap items-center justify-between gap-2 pl-6 text-xs">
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

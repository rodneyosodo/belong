import { createFileRoute, useNavigate } from '@tanstack/react-router';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@workspace/ui/components/breadcrumb';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  CardDescription,
} from '@workspace/ui/components/card';
import { Separator } from '@workspace/ui/components/separator';
import { SidebarTrigger } from '@workspace/ui/components/sidebar';
import { AlertCircle, FileText, Loader2, PlusIcon, Upload } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { inputClass, PrimaryButton, SoftButton } from '@/components/tree/ui';
import { errorText } from '@/hooks/use-tree';
import { importApi, personApi, treeApi, type Person, type Tree } from '@/lib/api';
import { lifespan } from '@/lib/dates';
import { nameOf } from '@/lib/family';
import { findMatch, parseGedcom, type ParsedGedcom } from '@/lib/gedcom';

export const Route = createFileRoute('/_shell/import')({
  validateSearch: (search: Record<string, unknown>) => ({
    treeId: (search.treeId as string) || '',
  }),
  component: ImportPage,
});

type Row = { include: boolean; matchId: string };

function ImportPage() {
  const { treeId } = Route.useSearch();
  const navigate = useNavigate();
  const [trees, setTrees] = useState<Tree[]>([]);
  const [selectedTreeId, setSelectedTreeId] = useState(treeId);
  const [existing, setExisting] = useState<Person[]>([]);
  const [parsed, setParsed] = useState<ParsedGedcom | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    treeApi
      .list()
      .then(({ owned, shared }) => {
        const editable = [...owned, ...shared.filter((t) => t.user_role === 'admin')].filter(
          (t) => t.kind !== 'combined',
        );
        setTrees(editable);
        setSelectedTreeId((current) => current || editable[0]?.id || '');
      })
      .catch((err) => setError(errorText(err)));
  }, []);

  useEffect(() => {
    if (!selectedTreeId) return;
    personApi
      .list(selectedTreeId)
      .then(setExisting)
      .catch((err) => setError(errorText(err)));
  }, [selectedTreeId]);

  // Pair people up again whenever the file or the destination changes.
  useEffect(() => {
    const used = new Set<string>();
    setRows(
      (parsed?.persons ?? []).map((p) => {
        const match = findMatch(p, existing);
        const matchId = match && !used.has(match.id) ? match.id : '';
        if (matchId) used.add(matchId);
        return { include: true, matchId };
      }),
    );
  }, [parsed, existing]);

  const handleCreateTree = async () => {
    setCreating(true);
    setError(null);
    try {
      const tree = await treeApi.create({ name: 'Imported tree' });
      setTrees((prev) => [...prev, tree]);
      setSelectedTreeId(tree.id);
      window.dispatchEvent(new Event('trees-changed'));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setCreating(false);
    }
  };

  const openFile = async (file?: File) => {
    if (!file) return;
    setError(null);
    setParsed(null);
    setFileName(file.name);
    try {
      setParsed(parseGedcom(await readGedcomText(file)));
    } catch (err) {
      setError(errorText(err));
    }
  };

  const setRow = (i: number, change: Partial<Row>) =>
    setRows((prev) => prev.map((r, n) => (n === i ? { ...r, ...change } : r)));

  const chosen = rows.flatMap((r, i) => (r.include ? [i] : []));
  const merged = chosen.filter((i) => rows[i].matchId).length;

  const handleImport = async () => {
    if (!parsed || !selectedTreeId) return;
    setUploading(true);
    setError(null);
    try {
      const position = new Map(chosen.map((from, to) => [from, to]));
      const result = await importApi.gedcom(selectedTreeId, {
        persons: chosen.map((i) => ({
          ...parsed.persons[i],
          existing_id: rows[i].matchId || undefined,
        })),
        relationships: parsed.relationships.flatMap((r) => {
          const a = position.get(r.person_a_id);
          const b = position.get(r.person_b_id);
          return a === undefined || b === undefined
            ? []
            : [{ ...r, person_a_id: a, person_b_id: b }];
        }),
      });
      window.dispatchEvent(new Event('trees-changed'));
      toast.success(
        `Added ${result.person_count} people${result.merged_count ? `, matched ${result.merged_count}` : ''}`,
        {
          duration: 30_000,
          action: {
            label: 'Undo import',
            onClick: async () => {
              try {
                await importApi.undo(selectedTreeId, result.import_id);
                window.location.reload();
              } catch (err) {
                toast.error(errorText(err));
              }
            },
          },
        },
      );
      navigate({ to: '/tree/$id', params: { id: selectedTreeId } });
    } catch (err) {
      setError(errorText(err));
      setUploading(false);
    }
  };

  const selectedTree = trees.find((t) => t.id === selectedTreeId);
  const q = query.trim().toLowerCase();
  const visible = (parsed?.persons ?? [])
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => `${p.first_name} ${p.last_name}`.toLowerCase().includes(q))
    .slice(0, 300);

  return (
    <>
      <header className="flex h-16 shrink-0 items-center gap-2 border-b transition-[width,height] ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12">
        <div className="flex items-center gap-2 px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
          <Breadcrumb>
            <BreadcrumbList>
              <BreadcrumbItem className="hidden md:block">
                <BreadcrumbLink href="/">Belong</BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator className="hidden md:block" />
              <BreadcrumbItem>
                <BreadcrumbPage>Import GEDCOM</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
        </div>
      </header>
      <div className="flex flex-1 items-start justify-center p-6">
        <div className="w-full max-w-2xl space-y-4">
          <Card className="border-[#DAD6C9] shadow-sm">
            <CardHeader>
              <CardTitle className="flex items-center gap-2 font-['Playfair_Display_Variable'] text-lg font-semibold text-[#2D2926]">
                <Upload className="size-4 text-[#2F5D4A]" />
                Import GEDCOM
              </CardTitle>
              <CardDescription className="text-xs text-[#5E5954]">
                Upload a GEDCOM (.ged) file to populate a family tree.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div>
                <label className="mb-1.5 block text-sm font-medium text-[#2D2926]">
                  Import into
                </label>
                {trees.length > 0 ? (
                  <select
                    aria-label="Import into"
                    value={selectedTreeId}
                    onChange={(e) => setSelectedTreeId(e.target.value)}
                    className="w-full rounded-lg border border-[#DAD6C9] bg-white px-3 py-2 text-sm text-[#2D2926] outline-none focus:border-[#2F5D4A]"
                  >
                    {trees.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.person_count ?? 0} people)
                      </option>
                    ))}
                  </select>
                ) : (
                  <button
                    type="button"
                    onClick={handleCreateTree}
                    disabled={creating}
                    className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#DAD6C9] bg-[#F5F2E9] px-4 py-2 text-sm font-medium text-[#2D2926] hover:bg-white disabled:opacity-50"
                  >
                    {creating ? (
                      <>
                        <Loader2 className="size-4 animate-spin" />
                        Creating...
                      </>
                    ) : (
                      <>
                        <PlusIcon className="size-4" />
                        Create New Tree
                      </>
                    )}
                  </button>
                )}
              </div>

              {selectedTreeId && (
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    openFile(e.dataTransfer.files[0]);
                  }}
                  className="flex w-full cursor-pointer flex-col items-center gap-3 rounded-xl border-2 border-dashed border-[#DAD6C9] bg-white p-8 text-center transition-colors hover:border-[#2F5D4A]"
                >
                  <FileText className="size-8 text-[#8C8782]" />
                  <div>
                    <p className="text-sm font-medium text-[#2D2926]">
                      {fileName ?? 'Choose a .ged file, or drop it here'}
                    </p>
                    <p className="mt-0.5 text-xs text-[#8C8782]">
                      GEDCOM 5.5.1 and 7.0. Nothing is added until you confirm.
                    </p>
                  </div>
                </button>
              )}

              <input
                ref={fileRef}
                type="file"
                accept=".ged,.gedcom"
                aria-label="GEDCOM file"
                hidden
                onChange={(e) => {
                  openFile(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />

              {error && (
                <div className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">
                  <AlertCircle className="mt-0.5 size-4 shrink-0" />
                  <div>
                    <p className="font-medium">Import Error</p>
                    <p className="text-red-600">{error}</p>
                  </div>
                </div>
              )}

              {parsed && parsed.warnings.length > 0 && (
                <details className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
                  <summary className="cursor-pointer font-medium">
                    {parsed.warnings.length} thing{parsed.warnings.length > 1 && 's'} to check in
                    this file
                  </summary>
                  <ul className="mt-1 list-disc pl-4">
                    {parsed.warnings.slice(0, 50).map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                </details>
              )}
            </CardContent>
          </Card>

          {parsed && (
            <Card className="border-[#DAD6C9] shadow-sm">
              <CardHeader>
                <CardTitle className="text-base text-[#2D2926]">
                  {chosen.length} of {parsed.persons.length} people selected
                </CardTitle>
                <CardDescription>
                  {merged > 0
                    ? `${merged} already on your tree. Only their empty fields will be filled in.`
                    : 'Everyone selected will be added as a new person.'}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex gap-2">
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search this file"
                    aria-label="Search this file"
                    className={inputClass}
                  />
                  <SoftButton
                    onClick={() => setRows((r) => r.map((x) => ({ ...x, include: true })))}
                  >
                    All
                  </SoftButton>
                  <SoftButton
                    onClick={() => setRows((r) => r.map((x) => ({ ...x, include: false })))}
                  >
                    None
                  </SoftButton>
                </div>
                <ul className="max-h-96 divide-y divide-[#ECEAE1] overflow-y-auto">
                  {visible.map(({ p, i }) => {
                    const row = rows[i];
                    if (!row) return null;
                    const name = `${p.first_name} ${p.last_name}`.trim() || 'Unnamed';
                    const connected = familyIndexes(parsed, i);
                    return (
                      <li key={i} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                        <label className="flex min-w-40 flex-1 items-center gap-2">
                          <input
                            type="checkbox"
                            checked={row.include}
                            onChange={(e) => setRow(i, { include: e.target.checked })}
                            className="size-4 accent-[#2F5D4A]"
                          />
                          <span>
                            <span className="font-medium text-[#2D2926]">{name}</span>{' '}
                            <span className="text-[#8C8782]">{lifespan(p)}</span>
                          </span>
                        </label>
                        <button
                          type="button"
                          className="text-xs font-medium text-[#2F5D4A] hover:underline"
                          onClick={() =>
                            setRows((r) => r.map((x, n) => ({ ...x, include: connected.has(n) })))
                          }
                        >
                          Only this branch
                        </button>
                        {existing.length > 0 && row.include && (
                          <div className="w-48">
                            <select
                              aria-label={`Match for ${name}`}
                              value={row.matchId}
                              onChange={(e) => setRow(i, { matchId: e.target.value })}
                              className={inputClass}
                            >
                              <option value="">Add as new</option>
                              {existing.map((e) => (
                                <option
                                  key={e.id}
                                  value={e.id}
                                  disabled={rows.some((r, n) => n !== i && r.matchId === e.id)}
                                >
                                  Same as {nameOf(e)}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
                {!q && parsed.persons.length > visible.length && (
                  <p className="text-xs text-[#8C8782]">
                    Showing the first {visible.length}. Search to find anyone else; everyone
                    selected is imported.
                  </p>
                )}
                <PrimaryButton
                  className="w-full"
                  onClick={handleImport}
                  disabled={uploading || chosen.length === 0 || !selectedTreeId}
                >
                  {uploading
                    ? 'Importing…'
                    : `Import ${chosen.length} people to ${selectedTree?.name ?? 'your tree'}`}
                </PrimaryButton>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

/** A person's ancestors and descendants in the file, with everyone's partners. */
function familyIndexes({ relationships }: ParsedGedcom, start: number): Set<number> {
  const found = new Set<number>();
  for (const up of [true, false]) {
    const queue = [start];
    const seen = new Set(queue);
    for (const id of queue) {
      found.add(id);
      for (const r of relationships) {
        if (r.type === 'spouse') {
          if (r.person_a_id === id) found.add(r.person_b_id);
          if (r.person_b_id === id) found.add(r.person_a_id);
          continue;
        }
        const [from, to] = up ? [r.person_b_id, r.person_a_id] : [r.person_a_id, r.person_b_id];
        if (from === id && !seen.has(to)) {
          seen.add(to);
          queue.push(to);
        }
      }
    }
  }
  return found;
}

/** Older programs save GEDCOM as UTF-16 or Windows-1252 rather than UTF-8. */
async function readGedcomText(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

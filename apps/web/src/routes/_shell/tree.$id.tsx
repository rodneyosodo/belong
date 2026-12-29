import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { SidebarTrigger } from '@workspace/ui/components/sidebar';
import { Skeleton } from '@workspace/ui/components/skeleton';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import {
  BookOpenIcon,
  CloudAlertIcon,
  CloudIcon,
  CopyCheckIcon,
  DownloadIcon,
  FanIcon,
  HouseIcon,
  MessageCircleIcon,
  NetworkIcon,
  PlusIcon,
  PrinterIcon,
  SettingsIcon,
  Share2Icon,
  UploadIcon,
  UserPlusIcon,
  UsersIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { InviteDialog } from '@/components/invite';
import { Canvas, centerCard } from '@/components/tree/canvas';
import { Chat, useUnread } from '@/components/tree/chat';
import { ContextMenu } from '@/components/tree/context-menu';
import { DuplicatesDialog } from '@/components/tree/duplicates';
import { FanChart } from '@/components/tree/fan-chart';
import { Inspector } from '@/components/tree/inspector';
import { Stories } from '@/components/tree/memories';
import type { Side } from '@/components/tree/person-card';
import { Places } from '@/components/tree/places';
import { PrintStudio } from '@/components/tree/print-studio';
import { QuickStart } from '@/components/tree/quick-start';
import { RelativeDialog, type RelativeRequest } from '@/components/tree/relative-dialog';
import { Empty, PrimaryButton, SoftButton } from '@/components/tree/ui';
import { errorText, TreeProvider, useTree } from '@/hooks/use-tree';
import { backupApi, treeApi, type Person } from '@/lib/api';
import { copyText } from '@/lib/device';
import { toGedcom } from '@/lib/gedcom';
import { useSaveState } from '@/lib/save-state';
import { download } from '@/lib/scene';

const VIEWS = {
  tree: { label: 'Tree', icon: NetworkIcon },
  fan: { label: 'Fan', icon: FanIcon },
  stories: { label: 'Stories', icon: BookOpenIcon },
  places: { label: 'Places', icon: HouseIcon },
} as const;
type View = keyof typeof VIEWS;

type Search = { view?: View; person?: string };

export const Route = createFileRoute('/_shell/tree/$id')({
  validateSearch: (search: Record<string, unknown>): Search => ({
    view: (search.view as string) in VIEWS ? (search.view as View) : undefined,
    person: typeof search.person === 'string' ? search.person : undefined,
  }),
  component: TreeRoute,
});

function TreeRoute() {
  const { id } = Route.useParams();
  return (
    <TreeProvider key={id} treeId={id}>
      <ReactFlowProvider>
        <TreePage />
      </ReactFlowProvider>
    </TreeProvider>
  );
}

function TreePage() {
  const { id } = Route.useParams();
  const { view = 'tree', person: selected } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const state = useTree();
  const { tree, data, error, family, positions, canEdit, isMember, undo, redo } = state;
  const flow = useReactFlow();
  const [adding, setAdding] = useState<RelativeRequest | null>(null);
  const [menu, setMenu] = useState<{ person: Person; x: number; y: number } | null>(null);
  const [chat, setChat] = useState(false);
  const unread = useUnread(chat);
  const [duplicates, setDuplicates] = useState<{ person?: Person } | null>(null);
  const closeDuplicates = useCallback(() => setDuplicates(null), []);
  const [printing, setPrinting] = useState(false);
  const [inviting, setInviting] = useState(false);

  const go = useCallback(
    (search: Search) =>
      void navigate({
        search: (prev) => ({ ...prev, ...search }),
        replace: true,
        resetScroll: false,
      }),
    [navigate],
  );
  const select = useCallback((person: string | null) => go({ person: person ?? undefined }), [go]);
  const onAdd = useCallback((person: Person, side: Side) => setAdding({ person, side }), []);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = useCallback(
    (person: Person, x: number, y: number) => setMenu({ person, x, y }),
    [],
  );
  const closePrint = useCallback(() => setPrinting(false), []);

  const locate = useCallback(
    (personId: string) => {
      const p = positions[personId];
      if (!p) return;
      go({ view: undefined });
      setTimeout(() => centerCard(flow, p), 50);
    },
    [flow, positions, go],
  );

  // Bring a just-added card into view once it has a position.
  const [justAdded, setJustAdded] = useState<string | null>(null);
  useEffect(() => {
    if (!justAdded || !positions[justAdded]) return;
    locate(justAdded);
    setJustAdded(null);
  }, [justAdded, positions, locate]);

  useEffect(() => {
    if (!canEdit) return;
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [role=dialog]')) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) redo();
      else undo();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [undo, redo, canEdit]);

  useEffect(() => {
    if (tree) document.title = `${tree.name} · Belong`;
  }, [tree]);

  if (error) {
    // What the browsers call a request that never got an answer.
    const offline = /failed to fetch|networkerror|load failed/i.test(error);
    return (
      <Empty icon={NetworkIcon} title="This tree can't be opened">
        <p>
          {error === 'Unauthorized'
            ? 'It is private. Sign in to see it.'
            : offline
              ? 'The server did not answer. Check your connection and try again.'
              : error}
        </p>
        {offline && (
          <PrimaryButton className="mt-4" onClick={() => window.location.reload()}>
            Try again
          </PrimaryButton>
        )}
        <Link to="/" className="mt-3 block font-medium text-[#7D6B3D] underline">
          Go to your trees
        </Link>
      </Empty>
    );
  }

  const person = selected ? family.byId.get(selected) : undefined;
  const empty = !!data && family.persons.length === 0;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#F5F2E9] max-md:pb-14">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-[#D6D0BE] bg-[#FBFAF5] px-3 max-md:gap-1.5 max-md:px-2">
        <SidebarTrigger />
        <h1 className="min-w-0 truncate font-['Playfair_Display_Variable'] text-lg font-semibold text-[#2D2926] max-md:text-base">
          {tree?.name ?? <Skeleton className="h-5 w-32" />}
        </h1>
        {canEdit && <SaveBadge />}
        {/* On a phone this is the bar along the bottom, within reach of a thumb. */}
        <nav
          aria-label="Views"
          className="flex bg-[#EDEAD8] max-md:absolute max-md:inset-x-0 max-md:bottom-0 max-md:z-10 max-md:h-14 max-md:border-t max-md:border-[#D6D0BE] max-md:bg-[#FBFAF5] md:mx-auto md:rounded-lg md:p-0.5"
        >
          {Object.entries(VIEWS).map(([key, v]) => (
            <button
              key={key}
              type="button"
              aria-current={view === key ? 'page' : undefined}
              aria-label={v.label}
              onClick={() => go({ view: key === 'tree' ? undefined : (key as View) })}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium text-[#5E5954] focus-visible:ring-2 focus-visible:ring-[#7D6B3D]/50 focus-visible:outline-none aria-[current]:text-[#2D2926] max-md:flex-1 max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:text-xs max-md:aria-[current]:text-[#7D6B3D] md:aria-[current]:bg-white md:aria-[current]:shadow-sm pointer-coarse:md:min-h-10 pointer-coarse:md:min-w-10"
            >
              <v.icon className="size-4 max-md:size-5" />
              <span className="md:max-lg:hidden">{v.label}</span>
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1.5 md:ml-0">
          {canEdit && (
            <PrimaryButton
              aria-label="Add person"
              className="px-2.5 xl:px-4"
              onClick={() => setAdding({ person: null, side: 'child' })}
            >
              <PlusIcon className="size-4" />
              <span className="hidden xl:inline">Add person</span>
            </PrimaryButton>
          )}
          <SoftButton
            aria-label="Print and export"
            title="Print and export"
            className="px-2.5 max-md:hidden"
            disabled={!data || empty}
            onClick={() => setPrinting(true)}
          >
            <PrinterIcon className="size-4" />
            <span className="hidden xl:inline">Print</span>
          </SoftButton>
          {tree?.user_role === 'owner' && (
            <SoftButton
              aria-label="Invite family"
              title="Invite family"
              className="px-2.5"
              onClick={() => setInviting(true)}
            >
              <UserPlusIcon className="size-4" />
              <span className="hidden xl:inline">Invite</span>
            </SoftButton>
          )}
          {isMember && (
            <SoftButton
              aria-label="Family chat"
              title="Family chat"
              aria-pressed={chat}
              className="relative px-2.5 aria-pressed:bg-[#EDEAD8]"
              onClick={() => setChat(!chat)}
            >
              <MessageCircleIcon className="size-4" />
              {unread && (
                <span className="absolute -top-1 -right-1 size-2.5 rounded-full border-2 border-[#FBFAF5] bg-[#C2410C]">
                  <span className="sr-only">New activity</span>
                </span>
              )}
            </SoftButton>
          )}
          <FilesMenu
            onDuplicates={() => setDuplicates({})}
            onPrint={empty ? undefined : () => setPrinting(true)}
          />
          {tree?.user_role === 'owner' && (
            <Link
              to="/tree/$id/settings"
              params={{ id }}
              aria-label="Settings"
              title="Settings"
              className="hidden h-9 items-center rounded-lg border border-[#D6D0BE] bg-white px-2.5 hover:bg-[#F5F2E9] md:inline-flex"
            >
              <SettingsIcon className="size-4" />
            </Link>
          )}
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <main className="relative min-w-0 flex-1 overflow-y-auto">
          {!data ? (
            <div className="flex h-full items-center justify-center gap-10" aria-label="Loading">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-44 w-40 rounded-2xl" />
              ))}
            </div>
          ) : empty && (view === 'tree' || view === 'fan') ? (
            <div className="flex h-full items-center justify-center">
              <Empty icon={NetworkIcon} title={canEdit ? 'Start with you' : 'Nobody here yet'}>
                {canEdit && (
                  <>
                    <p>The rest of the family grows from these cards.</p>
                    <div className="flex justify-center">
                      <QuickStart
                        onDone={(added) => {
                          select(added);
                          setJustAdded(added);
                        }}
                      />
                    </div>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <SoftButton onClick={() => setAdding({ person: null, side: 'child' })}>
                        <PlusIcon className="size-4" /> Start with someone else
                      </SoftButton>
                      <Link
                        to="/import"
                        search={{ treeId: id }}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#D6D0BE] bg-white px-3 text-sm font-medium"
                      >
                        <UploadIcon className="size-4" /> Import GEDCOM
                      </Link>
                    </div>
                  </>
                )}
              </Empty>
            </div>
          ) : view === 'tree' ? (
            <Canvas
              selected={person?.id ?? null}
              onSelect={select}
              onAdd={onAdd}
              onContextMenu={openMenu}
            />
          ) : view === 'fan' ? (
            <FanChart root={person?.id ?? null} onPerson={select} />
          ) : view === 'stories' ? (
            <Stories onPerson={select} />
          ) : (
            <Places onPerson={select} />
          )}
        </main>
        {person && !chat && (
          <Inspector
            person={person}
            onClose={() => select(null)}
            onSelect={select}
            onLocate={() => locate(person.id)}
            onAdd={onAdd}
            onMerge={() => setDuplicates({ person })}
          />
        )}
        {chat && (
          <Chat
            onClose={() => setChat(false)}
            onOpen={async ({ kind, target, names }) => {
              if (kind === 'removed') {
                if (canEdit && confirm(`Bring ${names[0] || 'this person'} back to the tree?`)) {
                  if (await state.restorePerson(target)) toast.success('Back on the tree');
                }
                return;
              }
              setChat(false);
              if (kind === 'memory') go({ view: 'stories' });
              else if (kind === 'place') go({ view: 'places' });
              else {
                select(target);
                locate(target);
              }
            }}
          />
        )}
      </div>

      {adding && (
        <RelativeDialog
          request={adding}
          onClose={() => setAdding(null)}
          onAdded={(added) => {
            setAdding(null);
            select(added);
            setJustAdded(added);
          }}
        />
      )}
      {menu && (
        <ContextMenu
          {...menu}
          onClose={closeMenu}
          onAdd={setAdding}
          onDelete={async () => {
            if (await state.deletePerson(menu.person)) {
              if (selected === menu.person.id) select(null);
              toast.success('Removed from the tree', {
                action: { label: 'Undo', onClick: () => undo() },
              });
            }
          }}
        />
      )}
      {duplicates && (
        <DuplicatesDialog
          person={duplicates.person}
          onClose={closeDuplicates}
          onMerged={(id) => {
            // Working through a list stays open; a merge from someone's profile is done.
            if (duplicates.person) closeDuplicates();
            select(id);
            toast.success('Merged into one person', {
              action: { label: 'Undo', onClick: () => undo() },
            });
          }}
        />
      )}
      {inviting && tree && (
        <InviteDialog treeId={id} treeName={tree.name} onClose={() => setInviting(false)} />
      )}
      {printing && <PrintStudio onClose={closePrint} />}
    </div>
  );
}

function SaveBadge() {
  const state = useSaveState();
  const Icon = state === 'failed' ? CloudAlertIcon : CloudIcon;
  return (
    <span
      role="status"
      className={`flex items-center gap-1 text-xs whitespace-nowrap ${state === 'failed' ? 'text-red-700' : 'text-[#5E5954] max-md:sr-only'}`}
    >
      <Icon className="size-3.5" />
      <span className="max-md:sr-only">
        {{ saved: 'Saved', saving: 'Saving…', failed: 'Last change not saved' }[state]}
      </span>
    </span>
  );
}

function FilesMenu({ onDuplicates, onPrint }: { onDuplicates: () => void; onPrint?: () => void }) {
  const { treeId, tree, data, canEdit, isMember, setTree } = useTree();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (
        e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  if (!tree || !data) return null;

  const attempt = async (fn: () => Promise<unknown> | void) => {
    setOpen(false);
    try {
      await fn();
    } catch (err) {
      toast.error(errorText(err));
    }
  };
  const url = `${window.location.origin}/tree/${treeId}`;
  const gedcom = (version: '5.5.1' | '7.0') =>
    download(toGedcom(data.persons, data.relationships, version), `${tree.name}.ged`);
  const copy = async (text: string, what: string) => {
    if (!tree.is_public && tree.user_role === 'owner') {
      if (!confirm('This tree is private. Let anyone with the link view it?')) return;
      setTree({ ...(await treeApi.update(treeId, { is_public: true })), user_role: 'owner' });
    }
    if (!(await copyText(text))) throw new Error('Your browser did not allow copying');
    toast.success(
      tree.is_public || tree.user_role === 'owner'
        ? `${what} copied`
        : `${what} copied. Only members can open it.`,
    );
  };
  const item =
    'flex w-full items-center gap-2.5 px-3 py-2 text-left text-sm hover:bg-[#F5F2E9] pointer-coarse:py-3';
  return (
    <div ref={ref} className="relative">
      <SoftButton
        aria-label="Share and files"
        title="Share and files"
        aria-expanded={open}
        className="px-2.5"
        onClick={() => setOpen(!open)}
      >
        <Share2Icon className="size-4" />
      </SoftButton>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-1 max-h-[calc(100svh-8rem)] w-60 overflow-y-auto rounded-xl border border-[#D6D0BE] bg-white py-1 shadow-lg">
          {tree.user_role === 'owner' && (
            <Link
              to="/tree/$id/settings"
              params={{ id: treeId }}
              search={{ tab: 'members' }}
              className={item}
            >
              <UsersIcon className="size-4 text-[#7D6B3D]" /> Members and invitations
            </Link>
          )}
          {tree.user_role === 'owner' && (
            <Link to="/tree/$id/settings" params={{ id: treeId }} className={`${item} md:hidden`}>
              <SettingsIcon className="size-4 text-[#7D6B3D]" /> Settings
            </Link>
          )}
          {onPrint && (
            <button
              type="button"
              className={`${item} md:hidden`}
              onClick={() => {
                setOpen(false);
                onPrint();
              }}
            >
              <PrinterIcon className="size-4 text-[#7D6B3D]" /> Print and export
            </button>
          )}
          <button type="button" className={item} onClick={() => attempt(() => copy(url, 'Link'))}>
            <Share2Icon className="size-4 text-[#7D6B3D]" /> Copy view-only link
          </button>
          <button
            type="button"
            className={item}
            onClick={() =>
              attempt(() =>
                copy(
                  `<iframe src="${url}" width="800" height="600" style="border:1px solid #D6D0BE;border-radius:8px" title="Family tree"></iframe>`,
                  'Embed code',
                ),
              )
            }
          >
            <NetworkIcon className="size-4 text-[#7D6B3D]" /> Copy embed code
          </button>
          <hr className="my-1 border-[#EDEAD8]" />
          <button type="button" className={item} onClick={() => attempt(() => gedcom('7.0'))}>
            <DownloadIcon className="size-4 text-[#7D6B3D]" /> Export GEDCOM 7.0
          </button>
          <button type="button" className={item} onClick={() => attempt(() => gedcom('5.5.1'))}>
            <DownloadIcon className="size-4 text-[#7D6B3D]" /> Export GEDCOM 5.5.1
          </button>
          {isMember && (
            <button
              type="button"
              className={item}
              onClick={() =>
                attempt(async () =>
                  download(
                    JSON.stringify(await backupApi.download(treeId)),
                    `${tree.name}.belong.json`,
                    'application/json',
                  ),
                )
              }
            >
              <DownloadIcon className="size-4 text-[#7D6B3D]" /> Full backup with photos
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              className={item}
              onClick={() => {
                setOpen(false);
                onDuplicates();
              }}
            >
              <CopyCheckIcon className="size-4 text-[#7D6B3D]" /> Find duplicates
            </button>
          )}
          {canEdit && (
            <Link to="/import" search={{ treeId }} className={item}>
              <UploadIcon className="size-4 text-[#7D6B3D]" /> Import GEDCOM
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

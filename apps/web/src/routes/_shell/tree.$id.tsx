import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { SidebarTrigger } from '@workspace/ui/components/sidebar';
import { Skeleton } from '@workspace/ui/components/skeleton';
import { cn } from '@workspace/ui/lib/utils';
import { ReactFlowProvider, useReactFlow } from '@xyflow/react';
import {
  BookOpenIcon,
  CombineIcon,
  CopyCheckIcon,
  DownloadIcon,
  FanIcon,
  HistoryIcon,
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
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Canvas, centerCard } from '@/components/tree/canvas';
import { LineMenu, Menu, type MenuRequest } from '@/components/tree/context-menu';
import type { CardActions, Point } from '@/components/tree/person-card';
import { QuickStart } from '@/components/tree/quick-start';
import type { RelativeRequest } from '@/components/tree/relative-dialog';
import { SaveBadge } from '@/components/tree/save-badge';
import {
  BAR,
  CLANS_LIST,
  Empty,
  IconButton,
  PrimaryButton,
  SoftButton,
} from '@/components/tree/ui';
import { errorText, TreeProvider, useTree } from '@/hooks/use-tree';
import { useUnread } from '@/hooks/use-unread';
import { backupApi, mediaApi, treeApi, type Person } from '@/lib/api';
import { copyText, isPhone } from '@/lib/device';
import { isPet, nameOf } from '@/lib/family';
import { toGedcom } from '@/lib/gedcom';
import { birthParents, likelyClan, relationsFor, type RelativeKind } from '@/lib/relate';
import { download } from '@/lib/scene';

const VIEWS = {
  tree: { label: 'Tree', icon: NetworkIcon },
  fan: { label: 'Fan', icon: FanIcon },
  stories: { label: 'Stories', icon: BookOpenIcon },
  places: { label: 'Places', icon: HouseIcon },
} as const;
type View = keyof typeof VIEWS;

type Search = { view?: View; person?: string };

// Heavy, on-demand panels stay out of the first bundle so a tree opens quickly on 3G.
const Chat = lazy(() => import('@/components/tree/chat').then((m) => ({ default: m.Chat })));
const DuplicatesDialog = lazy(() =>
  import('@/components/tree/duplicates').then((m) => ({ default: m.DuplicatesDialog })),
);
const FamilyBook = lazy(() =>
  import('@/components/tree/family-book').then((m) => ({ default: m.FamilyBook })),
);
const FanChart = lazy(() =>
  import('@/components/tree/fan-chart').then((m) => ({ default: m.FanChart })),
);
const Inspector = lazy(() =>
  import('@/components/tree/inspector').then((m) => ({ default: m.Inspector })),
);
const InviteDialog = lazy(() =>
  import('@/components/invite').then((m) => ({ default: m.InviteDialog })),
);
const Stories = lazy(() =>
  import('@/components/tree/memories').then((m) => ({ default: m.Stories })),
);
const PhotoCrop = lazy(() =>
  import('@/components/tree/photo-crop').then((m) => ({ default: m.PhotoCrop })),
);
const Places = lazy(() => import('@/components/tree/places').then((m) => ({ default: m.Places })));
const PrintStudio = lazy(() =>
  import('@/components/tree/print-studio').then((m) => ({ default: m.PrintStudio })),
);
const RelativeDialog = lazy(() =>
  import('@/components/tree/relative-dialog').then((m) => ({ default: m.RelativeDialog })),
);

function ViewLoading() {
  return (
    <div className="flex h-full items-center justify-center gap-10" aria-label="Loading">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-44 w-40 rounded-2xl" />
      ))}
    </div>
  );
}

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
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [line, setLine] = useState<{ id: string; at: Point } | null>(null);
  const closeLine = useCallback(() => setLine(null), []);
  const [naming, setNaming] = useState<string | null>(null);
  const stopNaming = useCallback(() => setNaming(null), []);
  const [photo, setPhoto] = useState<{ person: Person; file: File } | null>(null);
  const closePhoto = useCallback(() => setPhoto(null), []);
  const [chat, setChat] = useState(false);
  const unread = useUnread(chat);
  const [duplicates, setDuplicates] = useState<{ person?: Person } | null>(null);
  const closeDuplicates = useCallback(() => setDuplicates(null), []);
  const [printing, setPrinting] = useState(false);
  const [booking, setBooking] = useState(false);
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
  const closeMenu = useCallback(() => setMenu(null), []);

  /** Puts a relative on the tree at once. Their name is typed on the card that appears. */
  const { addPerson, deletePerson, updatePerson } = state;
  const quickAdd = useCallback(
    async (person: Person, kind: RelativeKind, otherParent = '') => {
      // Keeps the card that was clicked in place while the others make room.
      select(person.id);
      const clan = likelyClan(family, person, kind, otherParent);
      const added = await addPerson(
        { first_name: '', last_name: '', metadata: clan ? { clan } : {} },
        (newId) => relationsFor(family, person, kind, newId, { otherParent }),
      );
      if (!added) return;
      select(added);
      setNaming(added);
    },
    [addPerson, family, select],
  );

  const addChild = useCallback(
    (person: Person, at: Point) => {
      const partners = family.spouses(person.id);
      // Even one partner is not always the other parent.
      if (partners.length === 0) return void quickAdd(person, 'child');
      setMenu({
        title: `Child of ${nameOf(person)} and…`,
        at,
        items: [
          ...partners.map((l) => ({
            label: nameOf(l.person),
            onPick: () => void quickAdd(person, 'child', l.id),
          })),
          { label: 'Other parent not known', onPick: () => void quickAdd(person, 'child') },
        ],
      });
    },
    [family, quickAdd],
  );
  const addParent = useCallback(
    (person: Person) =>
      birthParents(family, person.id).length < 2
        ? void quickAdd(person, 'parent')
        : setAdding({ person, side: 'parent', kind: 'step-parent' }),
    [family, quickAdd],
  );

  const remove = useCallback(
    async (person: Person) => {
      if (!(await deletePerson(person))) return;
      if (selected === person.id) select(null);
      toast.success(`${nameOf(person)} removed`, {
        action: { label: 'Undo', onClick: () => undo() },
      });
    },
    [deletePerson, select, selected, undo],
  );

  const cards = useMemo<CardActions>(
    () => ({
      add: (person, side, at) => {
        if (side === 'parent') return addParent(person);
        if (side === 'child') return addChild(person, at);
        setMenu({
          title: `Beside ${nameOf(person)}`,
          at,
          items: [
            { label: 'Partner', onPick: () => void quickAdd(person, 'spouse') },
            { label: 'Brother or sister', onPick: () => void quickAdd(person, 'sibling') },
          ],
        });
      },
      rename: setNaming,
      saveName: (person, name) => void updatePerson(person.id, name),
      pickPhoto: (person, file) => setPhoto({ person, file }),
    }),
    [addParent, addChild, quickAdd, updatePerson],
  );

  const openMenu = useCallback(
    (person: Person, at: Point) =>
      setMenu({
        title: nameOf(person),
        at,
        items: [
          {
            label: 'Rename',
            onPick: () => {
              // On a phone the name is typed in the details, which show whoever is selected.
              select(person.id);
              setNaming(person.id);
            },
          },
          ...(isPet(person)
            ? []
            : [
                { label: 'Add parent', onPick: () => addParent(person) },
                { label: 'Add partner', onPick: () => void quickAdd(person, 'spouse') },
                { label: 'Add sibling', onPick: () => void quickAdd(person, 'sibling') },
                { label: 'Add child', onPick: () => addChild(person, at) },
                {
                  label: 'Add pet',
                  onPick: () => setAdding({ person, side: 'child', kind: 'pet' }),
                },
                {
                  label: 'Adopted, step, or already here…',
                  onPick: () => setAdding({ person, side: 'child', kind: 'adopted' }),
                },
              ]),
          { label: 'Remove from tree', danger: true, onPick: () => void remove(person) },
        ],
      }),
    [addParent, addChild, quickAdd, remove, select],
  );
  const closePrint = useCallback(() => setPrinting(false), []);
  const closeBook = useCallback(() => setBooking(false), []);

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
      if ((e.target as HTMLElement).closest('input, textarea, select, [role=dialog], [role=menu]'))
        return;
      // Only for keys pressed on the canvas, not in a menu or panel that happens to be open.
      const target = e.target as HTMLElement;
      const onCanvas = target === document.body || target.closest('.react-flow');
      const person = selected && view === 'tree' && onCanvas && family.byId.get(selected);
      if (person && !document.querySelector('[role=dialog], [role=menu]')) {
        if (e.key === 'F2') {
          e.preventDefault();
          setNaming(person.id);
        }
        // Backspace is the delete key of a Mac. Undo brings the person back.
        if (e.key === 'Delete' || e.key === 'Backspace') {
          e.preventDefault();
          void remove(person);
        }
      }
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) redo();
      else undo();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [undo, redo, canEdit, selected, view, family, remove]);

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
        <Link to="/" className="mt-3 block font-medium text-[#2F5D4A] underline">
          Go to your trees
        </Link>
      </Empty>
    );
  }

  const person = selected ? family.byId.get(selected) : undefined;
  const empty = !!data && family.persons.length === 0;
  const relationship = line && family.relationshipById.get(line.id);
  // The canvas fills the page and everything else floats on it.
  const canvas = view === 'tree' && !empty;
  const clans = [...new Set(family.persons.map((p) => String(p.metadata.clan ?? '').trim()))]
    .filter(Boolean)
    .toSorted();
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-[#F6F4EE] text-[#2D2926] max-md:pb-14">
      <datalist id={CLANS_LIST}>
        {clans.map((c) => (
          <option key={c} value={c} />
        ))}
      </datalist>
      <header
        className={cn(
          'pointer-events-none z-30 flex shrink-0 items-center justify-between gap-2 p-3 *:pointer-events-auto max-md:p-2 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(max-content,1fr)]',
          canvas && 'absolute inset-x-0 top-0',
        )}
      >
        <div className={cn(BAR, 'min-w-0 gap-1 pr-3 md:max-w-full md:justify-self-start')}>
          <SidebarTrigger />
          <TreeName />
          {tree?.kind === 'combined' && (
            <span
              title={`Live combined view of ${tree.source_count ?? tree.sources?.length ?? 0} source trees`}
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#E8E4D8] px-2 py-0.5 text-[10px] font-semibold text-[#2F5D4A]"
            >
              <CombineIcon className="size-3" />
              <span className="max-sm:sr-only">Combined</span>
            </span>
          )}
          {canEdit && !canvas && <SaveBadge />}
        </div>
        {/* On a phone this is the bar along the bottom, within reach of a thumb. */}
        <nav
          aria-label="Views"
          className="flex border-[#E3DED0] bg-white/95 max-md:fixed max-md:inset-x-0 max-md:bottom-0 max-md:z-10 max-md:h-14 max-md:border-t md:gap-0.5 md:rounded-2xl md:border md:p-1 md:shadow-[0_1px_2px_rgba(45,41,38,.06),0_6px_20px_rgba(45,41,38,.08)]"
        >
          {Object.entries(VIEWS).map(([key, v]) => (
            <button
              key={key}
              type="button"
              aria-current={view === key ? 'page' : undefined}
              aria-label={v.label}
              onClick={() => go({ view: key === 'tree' ? undefined : (key as View) })}
              className="flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium text-[#5E5954] hover:text-[#2D2926] focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/50 focus-visible:outline-none aria-[current]:text-[#2D2926] max-md:flex-1 max-md:flex-col max-md:justify-center max-md:gap-0.5 max-md:text-xs max-md:aria-[current]:text-[#2F5D4A] md:aria-[current]:bg-[#2F5D4A] md:aria-[current]:text-white pointer-coarse:md:min-h-10 pointer-coarse:md:min-w-10"
            >
              <v.icon className="size-4 max-md:size-5" />
              <span className="md:max-lg:hidden">{v.label}</span>
            </button>
          ))}
        </nav>
        <div className={cn(BAR, 'gap-1 max-md:gap-0 md:justify-self-end')}>
          {canEdit && (
            <IconButton
              label="Add person"
              className="xl:w-auto xl:gap-1.5 xl:px-2.5"
              onClick={() => setAdding({ person: null, side: 'child' })}
            >
              <PlusIcon className="size-4" />
              <span className="hidden text-sm font-medium xl:inline">Add person</span>
            </IconButton>
          )}
          {isMember && (
            <IconButton
              label="Family chat"
              aria-pressed={chat}
              className="relative"
              onClick={() => setChat(!chat)}
            >
              <MessageCircleIcon className="size-4" />
              {unread && (
                <span className="absolute top-0.5 right-0.5 size-2.5 rounded-full border-2 border-white bg-[#C2410C]">
                  <span className="sr-only">New activity</span>
                </span>
              )}
            </IconButton>
          )}
          <FilesMenu
            onDuplicates={() => setDuplicates({})}
            onPrint={empty ? undefined : () => setPrinting(true)}
            onBook={empty ? undefined : () => setBooking(true)}
          />
          {tree?.user_role === 'owner' && tree.kind !== 'combined' && (
            <PrimaryButton
              aria-label="Invite family"
              className="h-8 rounded-xl px-2.5 xl:px-3.5"
              onClick={() => setInviting(true)}
            >
              <UserPlusIcon className="size-4" />
              <span className="hidden xl:inline">Invite</span>
            </PrimaryButton>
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
              <Empty
                icon={NetworkIcon}
                title={
                  canEdit
                    ? 'Start with you'
                    : tree?.kind === 'combined'
                      ? 'No one to show yet'
                      : 'Nobody here yet'
                }
              >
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
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[#DAD6C9] bg-white px-3 text-sm font-medium"
                      >
                        <UploadIcon className="size-4" /> Import GEDCOM
                      </Link>
                    </div>
                  </>
                )}
                {!canEdit && tree?.kind === 'combined' && (
                  <>
                    <p>
                      This combined tree pulls people in live from its source trees. Add at least
                      two source trees, or make sure you can open them.
                    </p>
                    {tree.user_role === 'owner' && (
                      <Link
                        to="/tree/$id/settings"
                        params={{ id }}
                        search={{ tab: 'sources' }}
                        className="mt-2 inline-block font-medium text-[#2F5D4A] underline"
                      >
                        Choose source trees
                      </Link>
                    )}
                  </>
                )}
              </Empty>
            </div>
          ) : view === 'tree' ? (
            <Canvas
              selected={person?.id ?? null}
              naming={isPhone() ? null : naming}
              actions={cards}
              onSelect={select}
              onContextMenu={openMenu}
              onLine={(lineId, at) => setLine({ id: lineId, at })}
            />
          ) : view === 'fan' ? (
            <Suspense fallback={<ViewLoading />}>
              <FanChart root={person?.id ?? null} onPerson={select} />
            </Suspense>
          ) : view === 'stories' ? (
            <Suspense fallback={<ViewLoading />}>
              <Stories onPerson={select} />
            </Suspense>
          ) : (
            <Suspense fallback={<ViewLoading />}>
              <Places onPerson={select} />
            </Suspense>
          )}
        </main>
        {person && !chat && (
          <Suspense fallback={null}>
            <Inspector
              person={person}
              onClose={() => select(null)}
              onSelect={select}
              onLocate={() => locate(person.id)}
              onAdd={(p, side) => setAdding({ person: p, side })}
              onMerge={() => setDuplicates({ person })}
              onPhoto={(file) => setPhoto({ person, file })}
              floating={canvas}
              focusName={isPhone() && naming === person.id}
              onNameFocused={stopNaming}
            />
          </Suspense>
        )}
        {chat && (
          <Suspense fallback={null}>
            <Chat
              floating={canvas}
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
          </Suspense>
        )}
      </div>

      {adding && (
        <Suspense fallback={null}>
          <RelativeDialog
            request={adding}
            onClose={() => setAdding(null)}
            onAdded={(added) => {
              setAdding(null);
              select(added);
              setJustAdded(added);
            }}
          />
        </Suspense>
      )}
      {menu && <Menu {...menu} onClose={closeMenu} />}
      {line && relationship && (
        <LineMenu
          rel={relationship}
          family={family}
          at={line.at}
          onClose={closeLine}
          onStatus={(status) => void state.updateRelationship(relationship, { status })}
          onKind={(type) => {
            closeLine();
            if (type !== relationship.type) void state.setKind(relationship, type);
          }}
          onDisconnect={async () => {
            closeLine();
            if (await state.disconnect(relationship.id)) {
              toast.success('Connection removed', {
                action: { label: 'Undo', onClick: () => undo() },
              });
            }
          }}
        />
      )}
      {photo && (
        <Suspense fallback={null}>
          <PhotoCrop
            file={photo.file}
            onClose={closePhoto}
            onDone={async (file) => {
              const uploaded = await mediaApi.upload(id, file, { person_id: photo.person.id });
              await updatePerson(photo.person.id, { avatar_url: `/api/media/${uploaded.id}` });
              await state.refreshMemories();
            }}
          />
        </Suspense>
      )}
      {duplicates && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
      {inviting && tree && (
        <Suspense fallback={null}>
          <InviteDialog treeId={id} treeName={tree.name} onClose={() => setInviting(false)} />
        </Suspense>
      )}
      {printing && (
        <Suspense fallback={null}>
          <PrintStudio onClose={closePrint} />
        </Suspense>
      )}
      {booking && (
        <Suspense fallback={null}>
          <FamilyBook onClose={closeBook} />
        </Suspense>
      )}
    </div>
  );
}

/** The owner renames the tree by clicking its name. */
function TreeName() {
  const { tree, treeId, setTree } = useTree();
  const [draft, setDraft] = useState<string | null>(null);
  const font =
    "font-['Playfair_Display_Variable'] text-lg font-semibold text-[#2D2926] max-md:text-base";
  if (!tree) return <Skeleton className="h-5 w-32" />;
  if (draft !== null) {
    const save = async () => {
      const name = draft.trim();
      setDraft(null);
      if (!name || name === tree.name) return;
      try {
        setTree({ ...(await treeApi.update(treeId, { name })), user_role: tree.user_role });
        window.dispatchEvent(new Event('trees-changed'));
      } catch (err) {
        toast.error(errorText(err));
      }
    };
    return (
      <input
        autoFocus
        aria-label="Name of the tree"
        value={draft}
        maxLength={200}
        onFocus={(e) => e.target.select()}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setDraft(null);
        }}
        className={`w-56 min-w-0 rounded-md bg-[#F6F4EE] px-1 outline-none ${font}`}
      />
    );
  }
  return (
    <h1 className={`min-w-0 truncate ${font}`}>
      {tree.user_role === 'owner' ? (
        <button
          type="button"
          title={`${tree.name} (click to rename)`}
          onClick={() => setDraft(tree.name)}
          className="max-w-full truncate rounded-md px-1 hover:bg-[#F1EEE5] focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/50 focus-visible:outline-none"
        >
          {tree.name}
        </button>
      ) : (
        <span title={tree.name} className="px-1">
          {tree.name}
        </span>
      )}
    </h1>
  );
}

function FilesMenu({
  onDuplicates,
  onPrint,
  onBook,
}: {
  onDuplicates: () => void;
  onPrint?: () => void;
  onBook?: () => void;
}) {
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
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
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
    download(toGedcom(data.persons, data.relationships, version, data.sources), `${tree.name}.ged`);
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
      <IconButton label="Share and files" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Share2Icon className="size-4" />
      </IconButton>
      {open && (
        <div className="absolute top-full right-0 z-30 mt-2 max-h-[calc(100svh-8rem)] w-60 overflow-y-auto rounded-xl border border-[#DAD6C9] bg-white py-1 shadow-lg">
          {tree.user_role === 'owner' && tree.kind !== 'combined' && (
            <Link
              to="/tree/$id/settings"
              params={{ id: treeId }}
              search={{ tab: 'members' }}
              className={item}
            >
              <UsersIcon className="size-4 text-[#2F5D4A]" /> Members and invitations
            </Link>
          )}
          {tree.user_role === 'owner' && (
            <Link to="/tree/$id/settings" params={{ id: treeId }} className={item}>
              <SettingsIcon className="size-4 text-[#2F5D4A]" /> Settings
            </Link>
          )}
          {isMember && (
            <Link
              to="/tree/$id/settings"
              params={{ id: treeId }}
              search={{ tab: 'history' }}
              className={item}
            >
              <HistoryIcon className="size-4 text-[#2F5D4A]" /> History &amp; activity
            </Link>
          )}
          {onPrint && (
            <button
              type="button"
              className={item}
              onClick={() => {
                setOpen(false);
                onPrint();
              }}
            >
              <PrinterIcon className="size-4 text-[#2F5D4A]" /> Print and export
            </button>
          )}
          {onBook && (
            <button
              type="button"
              className={item}
              onClick={() => {
                setOpen(false);
                onBook();
              }}
            >
              <BookOpenIcon className="size-4 text-[#7D6B3D]" /> Family book
            </button>
          )}
          <button type="button" className={item} onClick={() => attempt(() => copy(url, 'Link'))}>
            <Share2Icon className="size-4 text-[#2F5D4A]" /> Copy view-only link
          </button>
          <button
            type="button"
            className={item}
            onClick={() =>
              attempt(() =>
                copy(
                  `<iframe src="${url}" width="800" height="600" style="border:1px solid #DAD6C9;border-radius:8px" title="Family tree"></iframe>`,
                  'Embed code',
                ),
              )
            }
          >
            <NetworkIcon className="size-4 text-[#2F5D4A]" /> Copy embed code
          </button>
          <hr className="my-1 border-[#ECEAE1]" />
          <button type="button" className={item} onClick={() => attempt(() => gedcom('7.0'))}>
            <DownloadIcon className="size-4 text-[#2F5D4A]" /> Export GEDCOM 7.0
          </button>
          <button type="button" className={item} onClick={() => attempt(() => gedcom('5.5.1'))}>
            <DownloadIcon className="size-4 text-[#2F5D4A]" /> Export GEDCOM 5.5.1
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
              <DownloadIcon className="size-4 text-[#2F5D4A]" /> Full backup with photos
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
              <CopyCheckIcon className="size-4 text-[#2F5D4A]" /> Find duplicates
            </button>
          )}
          {canEdit && (
            <Link to="/import" search={{ treeId }} className={item}>
              <UploadIcon className="size-4 text-[#2F5D4A]" /> Import GEDCOM
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

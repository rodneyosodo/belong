import {
  BabyIcon,
  BookOpenIcon,
  BriefcaseIcon,
  CrossIcon,
  FileIcon,
  GraduationCapIcon,
  HeartIcon,
  HomeIcon,
  MedalIcon,
  PaperclipIcon,
  PencilIcon,
  PinIcon,
  PlaneIcon,
  PlusIcon,
  SearchIcon,
  ShieldIcon,
  StethoscopeIcon,
  Trash2Icon,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree, type TreeState } from '@/hooks/use-tree';
import { mediaApi, mediaUrl, memoryApi, type Media, type Memory, type Person } from '@/lib/api';
import { dateKey, formatDate, isDeceased, yearOf } from '@/lib/dates';
import { isPet, nameOf } from '@/lib/family';
import { shrinkPhoto } from '@/lib/image';

import {
  DateInput,
  Empty,
  Field,
  IconButton,
  inputClass,
  Modal,
  PeoplePicker,
  PersonChip,
  PrimaryButton,
  Segments,
  SoftButton,
} from './ui';

export const MEMORY_TYPES: Record<string, { label: string; icon: React.ElementType }> = {
  custom: { label: 'Story', icon: BookOpenIcon },
  education: { label: 'Education', icon: GraduationCapIcon },
  career: { label: 'Work', icon: BriefcaseIcon },
  residence: { label: 'Home', icon: HomeIcon },
  military: { label: 'Military', icon: ShieldIcon },
  award: { label: 'Achievement', icon: MedalIcon },
  medical: { label: 'Health', icon: StethoscopeIcon },
  travel: { label: 'Travel', icon: PlaneIcon },
};

type Entry = {
  key: string;
  date: string;
  title: string;
  icon: React.ElementType;
  people: Person[];
  memory?: Memory;
};

/** Memories plus the births, weddings, moves and deaths already recorded elsewhere. */
export function timeline(tree: Pick<TreeState, 'family' | 'memories' | 'places'>, id?: string) {
  const { family, memories, places } = tree;
  const entries: Entry[] = memories.map((m) => ({
    key: m.id,
    date: m.date,
    title: m.title,
    icon: (MEMORY_TYPES[m.type] ?? MEMORY_TYPES.custom).icon,
    people: m.person_ids.flatMap((x) => family.byId.get(x) ?? []),
    memory: m,
  }));
  for (const p of family.persons) {
    const at = (place: unknown) => (place ? ` in ${place}` : '');
    if (p.date_of_birth) {
      entries.push({
        key: `b-${p.id}`,
        date: p.date_of_birth,
        title: `${nameOf(p)} was born${at(p.metadata.birth_place)}`,
        icon: BabyIcon,
        people: [p],
      });
    }
    if (p.date_of_death) {
      entries.push({
        key: `d-${p.id}`,
        date: p.date_of_death,
        title: `${nameOf(p)} died${at(p.metadata.death_place)}`,
        icon: CrossIcon,
        people: [p],
      });
    }
  }
  for (const r of family.relationships) {
    const couple = [family.byId.get(r.person_a_id), family.byId.get(r.person_b_id)];
    if (r.type !== 'spouse' || !couple[0] || !couple[1]) continue;
    if (!r.metadata.date && !id) continue;
    const verb = r.metadata.status === 'partner' ? 'got together' : 'married';
    entries.push({
      key: `m-${r.id}`,
      date: String(r.metadata.date ?? ''),
      title: `${nameOf(couple[0])} and ${nameOf(couple[1])} ${verb}${r.metadata.place ? ` in ${r.metadata.place}` : ''}`,
      icon: HeartIcon,
      people: couple as Person[],
    });
  }
  for (const place of places) {
    for (const [i, r] of place.residences.entries()) {
      const p = family.byId.get(r.person_id);
      if (!p || !r.from_date) continue;
      entries.push({
        key: `r-${place.id}-${i}`,
        date: r.from_date,
        title: `${nameOf(p)} moved to ${place.name}`,
        icon: HomeIcon,
        people: [p],
      });
    }
  }
  return entries
    .filter((e) => !id || e.people.some((p) => p.id === id))
    .toSorted((a, b) => dateKey(a.date).localeCompare(dateKey(b.date)));
}

export function MediaTile({ media, onDelete }: { media: Media; onDelete?: () => void }) {
  const src = mediaUrl(`/api/media/${media.id}`);
  const kind = media.mime.split('/')[0];
  return (
    <div className="group/media relative">
      {kind === 'image' ? (
        <a href={src} target="_blank" rel="noreferrer">
          <img
            src={src}
            alt={media.name}
            loading="lazy"
            decoding="async"
            className="aspect-square w-full rounded-lg border border-[#DAD6C9] object-cover"
          />
        </a>
      ) : kind === 'audio' ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <audio controls preload="none" src={src} title={media.name} className="w-full" />
      ) : kind === 'video' ? (
        // eslint-disable-next-line jsx-a11y/media-has-caption
        <video controls preload="metadata" src={src} className="w-full rounded-lg" />
      ) : (
        <a
          href={src}
          target="_blank"
          rel="noreferrer"
          className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-[#DAD6C9] bg-white p-2 text-xs text-[#5E5954]"
        >
          <FileIcon className="size-5" />
          <span className="line-clamp-2 w-full text-center break-words">{media.name}</span>
        </a>
      )}
      {onDelete && (
        <button
          type="button"
          aria-label={`Delete ${media.name}`}
          onClick={() => confirm(`Delete ${media.name}?`) && onDelete()}
          className="absolute top-1 right-1 rounded-md bg-white/90 p-1 text-[#5E5954] shadow-sm hover:text-red-600 md:opacity-0 md:group-hover/media:opacity-100 md:focus-visible:opacity-100"
        >
          <Trash2Icon className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/** Uploads files one by one, reporting the ones that fail. */
export function useUpload() {
  const { treeId, refreshMemories } = useTree();
  const [uploading, setUploading] = useState(false);
  const upload = async (
    files: Iterable<File>,
    owner: { person_id?: string; memory_id?: string },
  ) => {
    setUploading(true);
    for (const file of files) {
      try {
        await mediaApi.upload(treeId, await shrinkPhoto(file), owner);
      } catch (err) {
        toast.error(`${file.name}: ${errorText(err)}`);
      }
    }
    await refreshMemories().catch(() => {});
    setUploading(false);
  };
  return { uploading, upload };
}

export const FILE_TYPES = 'image/*,application/pdf,text/plain,audio/*,video/mp4,video/webm';

export function MemoryDialog({
  memory,
  personId,
  onClose,
}: {
  memory?: Memory;
  personId?: string;
  onClose: () => void;
}) {
  const tree = useTree();
  const { upload } = useUpload();
  const [title, setTitle] = useState(memory?.title ?? '');
  const [type, setType] = useState(memory?.type ?? 'custom');
  const [date, setDate] = useState(memory?.date ?? '');
  const [body, setBody] = useState(memory?.body ?? '');
  const [ids, setIds] = useState(memory?.person_ids ?? (personId ? [personId] : []));
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const data = { title, type, date, body, person_ids: ids };
    try {
      const saved = memory
        ? await memoryApi.update(tree.treeId, memory.id, data)
        : await memoryApi.create(tree.treeId, data);
      await upload(files, { memory_id: saved.id });
      onClose();
    } catch (err) {
      toast.error(errorText(err));
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={memory ? 'Edit memory' : 'Add a memory'}>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <Field label="Title">
          {(id) => (
            <input
              id={id}
              autoFocus
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="The summer at the lake"
              className={inputClass}
            />
          )}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Kind">
            {(id) => (
              <select
                id={id}
                value={type}
                onChange={(e) => setType(e.target.value)}
                className={inputClass}
              >
                {Object.entries(MEMORY_TYPES).map(([value, t]) => (
                  <option key={value} value={value}>
                    {t.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="When">
            {(id) => <DateInput id={id} value={date} onChange={setDate} />}
          </Field>
        </div>
        <Field label="The story">
          {(id) => (
            <textarea
              id={id}
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className={`${inputClass} h-auto py-2 leading-relaxed`}
            />
          )}
        </Field>
        <div>
          <p className="mb-1 text-xs font-medium text-[#5E5954]">Who was there</p>
          <PeoplePicker people={tree.family.persons} value={ids} onChange={setIds} />
        </div>
        <Field label="Photos and files" hint="Photos, PDF, text, audio or video, up to 10 MB each">
          {(id) => (
            <input
              id={id}
              type="file"
              multiple
              accept={FILE_TYPES}
              onChange={(e) => setFiles([...(e.target.files ?? [])])}
              className="text-sm text-[#5E5954] file:mr-3 file:rounded-lg file:border file:border-solid file:border-[#DAD6C9] file:bg-white file:px-3 file:py-1.5 file:text-sm file:font-medium"
            />
          )}
        </Field>
        <div className="flex justify-end gap-2">
          <SoftButton onClick={onClose}>Cancel</SoftButton>
          <PrimaryButton type="submit" disabled={saving || !title.trim()}>
            {saving ? 'Saving…' : 'Save'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
}

export function TimelineEntry({
  entry,
  onEdit,
  onPerson,
}: {
  entry: Entry;
  onEdit: (m: Memory) => void;
  onPerson?: (id: string) => void;
}) {
  const { treeId, canEdit, media, refreshMemories } = useTree();
  const { memory } = entry;
  const files = memory ? media.filter((m) => m.memory_id === memory.id) : [];
  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await refreshMemories();
    } catch (err) {
      toast.error(errorText(err));
    }
  };
  const Icon = entry.icon;
  if (!memory) {
    return (
      <li className="flex items-center gap-3 py-1.5 text-sm text-[#5E5954]">
        <Icon className="size-4 shrink-0 text-[#B9AF8F]" />
        <span className="min-w-0 flex-1">{entry.title}</span>
        <time className="shrink-0 text-xs">{formatDate(entry.date)}</time>
      </li>
    );
  }
  return (
    <li className="rounded-xl border border-[#DAD6C9] bg-white p-4">
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-4 shrink-0 text-[#2F5D4A]" />
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold text-[#2D2926]">{memory.title}</h3>
          <p className="text-xs text-[#8C8782]">
            {[formatDate(memory.date), memory.author && `added by ${memory.author}`]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>
        {canEdit && (
          <div className="flex">
            <IconButton
              label={memory.pinned ? 'Unpin' : 'Pin as a top story'}
              aria-pressed={memory.pinned}
              onClick={() =>
                act(() => memoryApi.update(treeId, memory.id, { pinned: !memory.pinned }))
              }
            >
              <PinIcon className="size-4" />
            </IconButton>
            <IconButton label="Edit" onClick={() => onEdit(memory)}>
              <PencilIcon className="size-4" />
            </IconButton>
            <IconButton
              label="Delete"
              onClick={() =>
                confirm(`Delete "${memory.title}" and its photos? This can't be undone.`) &&
                act(() => memoryApi.delete(treeId, memory.id))
              }
            >
              <Trash2Icon className="size-4" />
            </IconButton>
          </div>
        )}
      </div>
      {memory.body && (
        <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-[#2D2926]">
          {memory.body}
        </p>
      )}
      {files.length > 0 && (
        <div className="mt-3 grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-2">
          {files.map((m) => (
            <MediaTile
              key={m.id}
              media={m}
              onDelete={canEdit ? () => act(() => mediaApi.delete(treeId, m.id)) : undefined}
            />
          ))}
        </div>
      )}
      {onPerson && entry.people.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {entry.people.map((p) => (
            <PersonChip key={p.id} person={p} onClick={() => onPerson(p.id)} />
          ))}
        </div>
      )}
    </li>
  );
}

export function Stories({ onPerson }: { onPerson: (id: string) => void }) {
  const tree = useTree();
  const [view, setView] = useState<'timeline' | 'photos' | 'dates'>('timeline');
  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<Memory | 'new' | null>(null);
  const { family, memories, places, media, canEdit } = tree;

  const entries = useMemo(() => timeline({ family, memories, places }), [family, memories, places]);
  const q = query.trim().toLowerCase();
  const shown = entries.filter((e) =>
    [e.title, e.memory?.body, formatDate(e.date), ...e.people.map(nameOf)]
      .join(' ')
      .toLowerCase()
      .includes(q),
  );
  const pinned = shown.filter((e) => e.memory?.pinned);
  const decades = new Map<string, Entry[]>();
  for (const e of shown) {
    const year = yearOf(e.date);
    const key = year === undefined ? 'Undated' : `${Math.floor(year / 10) * 10}s`;
    decades.set(key, [...(decades.get(key) ?? []), e]);
  }
  const photos = media.filter((m) => m.mime.startsWith('image/'));

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-4 md:p-8">
      <div className="flex flex-wrap items-center gap-3">
        <div className="w-72 max-w-full">
          <Segments
            label="View"
            value={view}
            onChange={setView}
            options={[
              { value: 'timeline', label: 'Timeline' },
              { value: 'photos', label: `Photos (${photos.length})` },
              { value: 'dates', label: 'Birthdays' },
            ]}
          />
        </div>
        {view === 'timeline' && (
          <div className="relative min-w-40 flex-1">
            <SearchIcon className="pointer-events-none absolute inset-y-0 left-2.5 my-auto size-4 text-[#8C8782]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search memories"
              aria-label="Search memories"
              className={`${inputClass} pl-8`}
            />
          </div>
        )}
        {canEdit && (
          <PrimaryButton className="ml-auto" onClick={() => setEditing('new')}>
            <PlusIcon className="size-4" /> Add memory
          </PrimaryButton>
        )}
      </div>

      {view === 'photos' &&
        (photos.length === 0 ? (
          <Empty icon={PaperclipIcon} title="No photos yet">
            Add them to a memory or to someone's profile and they gather here.
          </Empty>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
            {photos.map((m) => (
              <MediaTile key={m.id} media={m} />
            ))}
          </div>
        ))}

      {view === 'dates' && <Birthdays people={family.persons} onPerson={onPerson} />}

      {view === 'timeline' && shown.length === 0 && (
        <Empty icon={BookOpenIcon} title={q ? 'Nothing matches that search' : 'No stories yet'}>
          {!q && 'Births, weddings and moves appear here on their own as you fill in the tree.'}
        </Empty>
      )}
      {view === 'timeline' && pinned.length > 0 && (
        <section>
          <h2 className="mb-3 font-['Playfair_Display_Variable'] text-xl font-semibold">
            Top stories
          </h2>
          <ul className="flex flex-col gap-3">
            {pinned.map((e) => (
              <TimelineEntry key={e.key} entry={e} onEdit={setEditing} onPerson={onPerson} />
            ))}
          </ul>
        </section>
      )}
      {view === 'timeline' &&
        [...decades].map(([decade, list]) => (
          <section key={decade}>
            <h2 className="mb-2 font-['Playfair_Display_Variable'] text-xl font-semibold">
              {decade}
            </h2>
            <ul className="flex flex-col gap-2">
              {list.map((e) => (
                <TimelineEntry key={e.key} entry={e} onEdit={setEditing} onPerson={onPerson} />
              ))}
            </ul>
          </section>
        ))}
      {editing && (
        <MemoryDialog
          memory={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}

function Birthdays({ people, onPerson }: { people: Person[]; onPerson: (id: string) => void }) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const upcoming = people
    .filter((p) => !isDeceased(p) && /^\d{4}-\d\d-\d\d$/.test(p.date_of_birth))
    .map((p) => {
      const [year, month, day] = p.date_of_birth.split('-').map(Number);
      let next = new Date(today.getFullYear(), month - 1, day);
      if (next < today) next = new Date(today.getFullYear() + 1, month - 1, day);
      return { p, next, turns: next.getFullYear() - year };
    })
    .filter((b) => b.turns <= 120)
    .toSorted((a, b) => a.next.getTime() - b.next.getTime());
  if (upcoming.length === 0) {
    return (
      <Empty icon={BabyIcon} title="No birthdays to show">
        Add full birth dates for living relatives to see who is next.
      </Empty>
    );
  }
  return (
    <ul className="divide-y divide-[#ECEAE1] rounded-xl border border-[#DAD6C9] bg-white">
      {upcoming.map(({ p, next, turns }) => {
        const days = Math.round((next.getTime() - today.getTime()) / 86_400_000);
        return (
          <li key={p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <PersonChip person={p} onClick={() => onPerson(p.id)} />
            <span className="text-[#5E5954]">{isPet(p) ? `${turns}` : `turns ${turns}`}</span>
            <span className="ml-auto text-[#5E5954]">
              {next.toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}
            </span>
            <span className="w-20 text-right text-xs text-[#8C8782]">
              {days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export { type Entry };

export function AttachButton({ owner }: { owner: { person_id: string } }) {
  const input = useRef<HTMLInputElement>(null);
  const { uploading, upload } = useUpload();
  return (
    <>
      <SoftButton disabled={uploading} onClick={() => input.current?.click()} className="w-full">
        <PaperclipIcon className="size-4" />
        {uploading ? 'Uploading…' : 'Add photos or files'}
      </SoftButton>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={FILE_TYPES}
        aria-label="Add photos or files"
        onChange={async (e) => {
          const el = e.currentTarget;
          await upload([...(el.files ?? [])], owner);
          el.value = '';
        }}
      />
    </>
  );
}

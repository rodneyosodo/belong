import {
  BookOpenIcon,
  CombineIcon,
  HouseIcon,
  ImageIcon,
  SparklesIcon,
  UploadIcon,
  UserMinusIcon,
  UserPlusIcon,
} from 'lucide-react';

import type { Update } from '@/lib/api';

import { Empty } from './ui';

const KINDS: Record<
  Update['kind'],
  { icon: React.ElementType; text: (names: string, count: number) => string }
> = {
  person: { icon: UserPlusIcon, text: (names) => `added ${names} to the tree` },
  import: { icon: UploadIcon, text: (names) => `imported ${names}` },
  memory: { icon: BookOpenIcon, text: (names) => `shared ${names}` },
  place: { icon: HouseIcon, text: (names) => `added ${names} to the family homes` },
  removed: { icon: UserMinusIcon, text: (names) => `removed ${names} from the tree` },
  merged: { icon: CombineIcon, text: (names) => `merged two cards for ${names}` },
  media: {
    icon: ImageIcon,
    text: (names, count) => `added ${count === 1 ? 'a file' : `${count} files`} for ${names}`,
  },
};

const listNames = ({ names, total }: Update) => {
  const shown = names.map((n) => n || 'someone');
  const rest = total - shown.length;
  if (rest > 0) shown.push(rest === 1 ? '1 other' : `${rest} others`);
  return shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}` : shown[0];
};

const when = (iso: string) => {
  const date = new Date(iso);
  const today = new Date().toDateString() === date.toDateString();
  return date.toLocaleString(
    undefined,
    today ? { hour: '2-digit', minute: '2-digit' } : { day: 'numeric', month: 'short' },
  );
};

export function Updates({
  updates,
  me,
  onOpen,
}: {
  updates: Update[] | null;
  me?: string;
  onOpen: (update: Update) => void;
}) {
  if (updates?.length === 0) {
    return (
      <Empty icon={SparklesIcon} title="Nothing new yet">
        People, photos and stories show up here as the family adds them.
      </Empty>
    );
  }
  return (
    <ul className="flex flex-col gap-1">
      {updates?.map((u) => {
        const { icon: Icon, text } = KINDS[u.kind];
        return (
          <li key={u.id}>
            <button
              type="button"
              onClick={() => onOpen(u)}
              className="flex w-full items-start gap-3 rounded-lg p-2 text-left text-sm hover:bg-[#ECEAE1]/60 focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/50 focus-visible:outline-none"
            >
              <Icon className="mt-0.5 size-4 shrink-0 text-[#2F5D4A]" />
              <span className="min-w-0 flex-1 text-[#2D2926]">
                <strong>{u.user_id === me ? 'You' : (u.author ?? 'Someone')}</strong>{' '}
                {text(listNames(u), u.count)}
              </span>
              <time dateTime={u.created_at} className="shrink-0 text-xs text-[#8C8782]">
                {when(u.created_at)}
              </time>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

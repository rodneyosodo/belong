import { cn } from '@workspace/ui/lib/utils';
import { MessageCircleIcon, SendIcon, Trash2Icon, XIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import { messageApi, treeMembersApi, updatesApi, type Message, type Update } from '@/lib/api';
import { authClient } from '@/lib/auth-client';

import { Empty, IconButton, inputClass, panelClass, Segments } from './ui';
import { Updates } from './updates';

const EMOJI = ['❤️', '👍', '😂', '😮', '😢'];
const POLL_MS = 8000;

const seenKey = (treeId: string) => `belong-seen-${treeId}`;

/** Whether relatives wrote or added something since this browser last had the panel open. */
export function useUnread(open: boolean) {
  const { treeId, isMember } = useTree();
  const me = authClient.useSession().data?.user.id;
  const [unread, setUnread] = useState(false);
  useEffect(() => {
    if (!isMember || !me) return;
    if (open) {
      setUnread(false);
      return () => localStorage.setItem(seenKey(treeId), new Date().toISOString());
    }
    const check = async () => {
      if (document.hidden) return;
      const [messages, updates] = await Promise.all([messageApi.list(treeId), updatesApi(treeId)]);
      const seen = localStorage.getItem(seenKey(treeId)) ?? '';
      setUnread([...messages, ...updates].some((x) => x.user_id !== me && x.created_at > seen));
    };
    const run = () => void check().catch(() => {});
    run();
    document.addEventListener('visibilitychange', run);
    return () => document.removeEventListener('visibilitychange', run);
  }, [open, treeId, isMember, me]);
  return unread;
}

export function Chat({
  floating,
  onClose,
  onOpen,
}: {
  floating: boolean;
  onClose: () => void;
  onOpen: (update: Update) => void;
}) {
  const { treeId, tree } = useTree();
  const { data: session } = authClient.useSession();
  const me = session?.user;
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [members, setMembers] = useState<{ id: string; name: string }[]>([]);
  const [tab, setTab] = useState<'chat' | 'updates'>('chat');
  const [updates, setUpdates] = useState<Update[] | null>(null);
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(
    () =>
      Promise.all([messageApi.list(treeId).then(setMessages), updatesApi(treeId).then(setUpdates)]),
    [treeId],
  );
  useEffect(() => {
    load().catch((err) => toast.error(errorText(err)));
    treeMembersApi(treeId)
      .then(setMembers)
      .catch(() => {});
    const timer = setInterval(() => {
      if (!document.hidden) load().catch(() => {});
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [load, treeId]);
  const count = messages?.length;
  useEffect(() => {
    // Newer browsers return a promise here, which React would take for a cleanup.
    void end.current?.scrollIntoView({ block: 'end' });
  }, [count, tab]);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await load();
      return true;
    } catch (err) {
      toast.error(errorText(err));
      return false;
    }
  };

  const mention = draft.match(/@([^@\n]*)$/);
  const suggestions = mention
    ? members
        .filter((m) => m.id !== me?.id && m.name.toLowerCase().startsWith(mention[1].toLowerCase()))
        .slice(0, 4)
    : [];

  // Longest names first, so "@Ann Lee" isn't matched as "@Ann".
  const names = members.map((m) => m.name).toSorted((a, b) => b.length - a.length);
  const pattern =
    names.length > 0 &&
    new RegExp(
      `(@(?:${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')}))`,
      'g',
    );
  const withMentions = (body: string) =>
    pattern
      ? body.split(pattern).map((part, i) =>
          i % 2 ? (
            <strong
              key={i}
              className={cn(
                part === `@${me?.name}` && 'rounded bg-[#F3D9A0] px-0.5 text-[#2D2926]',
              )}
            >
              {part}
            </strong>
          ) : (
            part
          ),
        )
      : body;

  return (
    <aside
      aria-label="Family chat"
      className={cn(
        'absolute inset-0 z-20 flex flex-col overflow-hidden max-md:rounded-none',
        // On a phone the bar at the top floats over the canvas, and would cover the close button.
        floating && 'max-md:top-14',
        panelClass(floating),
      )}
    >
      <header className="flex items-center justify-between border-b border-[#ECEAE1] p-4">
        <h2 className="font-['Playfair_Display_Variable'] text-xl font-semibold">Family</h2>
        <IconButton label="Close" onClick={onClose}>
          <XIcon className="size-4" />
        </IconButton>
      </header>
      <div className="px-4 pt-3">
        <Segments
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'chat', label: 'Chat' },
            { value: 'updates', label: 'Updates' },
          ]}
        />
      </div>
      {tab === 'updates' && (
        <div className="flex-1 overflow-y-auto p-3">
          <Updates updates={updates} me={me?.id} onOpen={onOpen} />
        </div>
      )}
      <div className="flex-1 overflow-y-auto p-4" hidden={tab !== 'chat'}>
        {messages?.length === 0 && (
          <Empty icon={MessageCircleIcon} title="Say hello">
            Everyone invited to this tree can read and write here.
          </Empty>
        )}
        <ul className="flex flex-col gap-3">
          {messages?.map((m) => {
            const mine = m.user_id === me?.id;
            return (
              <li key={m.id} className={cn('group flex max-w-[85%] flex-col', mine && 'self-end')}>
                <p className={cn('mb-0.5 text-xs text-[#8C8782]', mine && 'text-right')}>
                  {!mine && `${m.author} · `}
                  {new Date(m.created_at).toLocaleString(undefined, {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
                <p
                  className={cn(
                    'rounded-2xl px-3 py-2 text-sm break-words whitespace-pre-wrap',
                    mine ? 'bg-[#2F5D4A] text-white' : 'border border-[#DAD6C9] bg-white',
                  )}
                >
                  {withMentions(m.body)}
                </p>
                <div className={cn('mt-1 flex items-center gap-0.5', mine && 'justify-end')}>
                  {EMOJI.map((emoji) => {
                    const who = m.reactions[emoji] ?? [];
                    return (
                      <button
                        key={emoji}
                        type="button"
                        aria-label={`React ${emoji}`}
                        aria-pressed={!!me && who.includes(me.id)}
                        onClick={() => act(() => messageApi.react(treeId, m.id, emoji))}
                        className={cn(
                          'rounded-full px-1.5 py-0.5 text-xs hover:bg-[#ECEAE1] aria-pressed:bg-[#ECEAE1]',
                          who.length === 0 &&
                            'md:opacity-0 md:group-focus-within:opacity-60 md:group-hover:opacity-60',
                        )}
                      >
                        {emoji}
                        {who.length > 0 && ` ${who.length}`}
                      </button>
                    );
                  })}
                  {(mine || tree?.user_role === 'owner') && (
                    <button
                      type="button"
                      aria-label="Delete message"
                      onClick={() => act(() => messageApi.delete(treeId, m.id))}
                      className="p-1 text-[#8C8782] hover:text-red-600 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
                    >
                      <Trash2Icon className="size-3.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        <div ref={end} />
      </div>
      <form
        hidden={tab !== 'chat'}
        className="relative flex gap-2 border-t border-[#ECEAE1] p-3 [[hidden]]:hidden"
        onSubmit={async (e) => {
          e.preventDefault();
          const body = draft.trim();
          if (body && (await act(() => messageApi.create(treeId, { body })))) setDraft('');
        }}
      >
        {suggestions.length > 0 && (
          <ul className="absolute bottom-full left-3 mb-1 max-w-[calc(100%-1.5rem)] overflow-hidden rounded-lg border border-[#DAD6C9] bg-white shadow-lg">
            {suggestions.map((m) => (
              <li key={m.id}>
                <button
                  type="button"
                  onClick={() => {
                    setDraft(draft.replace(/@([^@\n]*)$/, `@${m.name} `));
                    input.current?.focus();
                  }}
                  title={m.name}
                  className="w-full truncate px-3 py-1.5 text-left text-sm hover:bg-[#F5F2E9]"
                >
                  {m.name}
                </button>
              </li>
            ))}
          </ul>
        )}
        <input
          ref={input}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message, @ to mention"
          aria-label="Message"
          className={inputClass}
        />
        <IconButton label="Send" type="submit" disabled={!draft.trim()} className="size-9">
          <SendIcon className="size-4" />
        </IconButton>
      </form>
    </aside>
  );
}

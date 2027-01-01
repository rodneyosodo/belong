import { useEffect, useState } from 'react';

import { useTree } from '@/hooks/use-tree';
import { messageApi, updatesApi } from '@/lib/api';
import { useSession } from '@/lib/auth-client';

const seenKey = (treeId: string) => `belong-seen-${treeId}`;

/** Whether relatives wrote or added something since this browser last had the panel open. */
export function useUnread(open: boolean) {
  const { treeId, isMember } = useTree();
  const me = useSession().data?.user.id;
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

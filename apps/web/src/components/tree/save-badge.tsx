import { CloudAlertIcon, CloudIcon } from 'lucide-react';

import { useSaveState } from '@/lib/save-state';

/** Whether everything typed so far has reached the server. */
export function SaveBadge() {
  const state = useSaveState();
  const Icon = state === 'failed' ? CloudAlertIcon : CloudIcon;
  return (
    <span
      role="status"
      className={`flex items-center gap-1 text-xs whitespace-nowrap md:px-2 ${state === 'failed' ? 'text-red-700' : 'text-[#5E5954] max-md:sr-only'}`}
    >
      <Icon className="size-3.5" />
      <span className="max-md:sr-only">
        {{ saved: 'Saved', saving: 'Saving…', failed: 'Last change not saved' }[state]}
      </span>
    </span>
  );
}

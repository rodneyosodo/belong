import { useEffect, useRef } from 'react';

import type { Person } from '@/lib/api';
import { isPet, nameOf } from '@/lib/family';

import type { RelativeRequest } from './relative-dialog';

const ITEMS: { label: string; side: RelativeRequest['side']; kind: RelativeRequest['kind'] }[] = [
  { label: 'Add parent', side: 'parent', kind: 'parent' },
  { label: 'Add partner', side: 'partner', kind: 'spouse' },
  { label: 'Add sibling', side: 'partner', kind: 'sibling' },
  { label: 'Add child', side: 'child', kind: 'child' },
  { label: 'Add pet', side: 'child', kind: 'pet' },
];

export function ContextMenu({
  person,
  x,
  y,
  onAdd,
  onDelete,
  onClose,
}: {
  person: Person;
  x: number;
  y: number;
  onAdd: (request: RelativeRequest) => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  const item =
    'block w-full px-3 py-1.5 text-left text-sm hover:bg-[#F5F2E9] focus:bg-[#F5F2E9] focus:outline-none';
  return (
    <div
      ref={ref}
      role="menu"
      aria-label={nameOf(person)}
      style={{
        left: Math.min(x, window.innerWidth - 190),
        top: Math.min(y, window.innerHeight - 230),
      }}
      className="fixed z-50 w-44 rounded-xl border border-[#D6D0BE] bg-white py-1 shadow-lg"
    >
      {!isPet(person) &&
        ITEMS.map((i) => (
          <button
            key={i.label}
            type="button"
            role="menuitem"
            className={item}
            onClick={() => {
              onAdd({ person, side: i.side, kind: i.kind });
              onClose();
            }}
          >
            {i.label}
          </button>
        ))}
      <button
        type="button"
        role="menuitem"
        className={`${item} text-red-700`}
        onClick={() => {
          onDelete();
          onClose();
        }}
      >
        Remove from tree
      </button>
    </div>
  );
}

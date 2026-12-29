import { useEffect, useRef } from 'react';

import type { Relationship } from '@/lib/api';
import { lineageOf, nameOf, type Family } from '@/lib/family';

import type { Point } from './person-card';
import { Segments } from './ui';

/** A small panel at the pointer that closes on Escape or a press anywhere else. */
function Popup({
  label,
  at,
  onClose,
  className,
  children,
  ...props
}: {
  label: string;
  at: Point;
  onClose: () => void;
  className: string;
  children: React.ReactNode;
  role: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current!;
    const { width, height } = box.getBoundingClientRect();
    box.style.left = `${Math.max(8, Math.min(at.x, window.innerWidth - width - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(at.y, window.innerHeight - height - 8))}px`;
  }, [at]);
  useEffect(() => {
    const from = document.activeElement as HTMLElement | null;
    ref.current?.querySelector('button')?.focus();
    const onDown = (e: Event) => !ref.current?.contains(e.target as Node) && onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        from?.focus?.();
      }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      aria-label={label}
      className={`fixed z-50 rounded-xl border border-[#DDD8CA] bg-white shadow-lg ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export type MenuItem = { label: string; danger?: boolean; onPick: () => void };
export type MenuRequest = { title: string; at: Point; items: MenuItem[] };

export function Menu({ title, at, items, onClose }: MenuRequest & { onClose: () => void }) {
  return (
    <Popup role="menu" label={title} at={at} onClose={onClose} className="w-56 py-1">
      <p title={title} className="truncate px-3 pt-1 pb-1.5 text-xs font-medium text-[#6B665E]">
        {title}
      </p>
      <div className="max-h-72 overflow-y-auto">
        {items.map((i, n) => (
          <button
            key={n}
            type="button"
            role="menuitem"
            onKeyDown={(e) => {
              const step = { ArrowDown: 'next', ArrowUp: 'previous' }[e.key];
              if (!step) return;
              e.preventDefault();
              const next = e.currentTarget[`${step}ElementSibling` as 'nextElementSibling'];
              (next as HTMLElement | null)?.focus();
            }}
            className={`block w-full px-3 py-1.5 text-left text-sm hover:bg-[#F5F2E9] focus:bg-[#F5F2E9] focus:outline-none pointer-coarse:py-3 ${i.danger ? 'text-red-700' : 'text-[#2D2926]'}`}
            onClick={() => {
              onClose();
              i.onPick();
            }}
          >
            {i.label}
          </button>
        ))}
      </div>
    </Popup>
  );
}

const PARTNER_KINDS = [
  { value: '', label: 'Married' },
  { value: 'partner', label: 'Partners' },
  { value: 'divorced', label: 'Divorced' },
];
export const PARENT_KINDS = [
  { value: 'child', label: 'By birth' },
  { value: 'adopted', label: 'Adopted' },
  { value: 'step-parent', label: 'Step' },
];
const SIBLING_KINDS = [
  { value: 'sibling', label: 'Sibling' },
  { value: 'half-sibling', label: 'Half-sibling' },
];

/** The option a parent's connection stands for; several stored types mean the same. */
export const parentKind = (type: string) =>
  ({ birth: 'child', adopted: 'adopted', step: 'step-parent' })[lineageOf(type)];

/** What a line between two people means, changed right where it is. */
export function LineMenu({
  rel,
  family,
  at,
  onStatus,
  onKind,
  onDisconnect,
  onClose,
}: {
  rel: Relationship;
  family: Family;
  at: Point;
  onStatus: (status: string) => void;
  onKind: (type: string) => void;
  onDisconnect: () => void;
  onClose: () => void;
}) {
  const a = nameOf(family.byId.get(rel.person_a_id)!);
  const b = nameOf(family.byId.get(rel.person_b_id)!);
  const lineage = lineageOf(rel.type);
  const kind = lineage ? parentKind(rel.type) : rel.type;
  const title = lineage ? `${a}, parent of ${b}` : `${a} and ${b}`;
  return (
    <Popup role="dialog" label={title} at={at} onClose={onClose} className="w-72 p-3">
      <p className="mb-2 text-sm font-medium text-[#2D2926]">{title}</p>
      {rel.type === 'spouse' ? (
        <Segments
          label="Status"
          value={String(rel.metadata?.status ?? '')}
          options={PARTNER_KINDS}
          onChange={onStatus}
        />
      ) : (
        <Segments
          label="Kind"
          value={kind}
          options={lineage ? PARENT_KINDS : SIBLING_KINDS}
          onChange={(type) => (type === kind ? onClose() : onKind(type))}
        />
      )}
      <button
        type="button"
        onClick={onDisconnect}
        className="mt-2 rounded-md px-1 py-1 text-sm text-red-700 hover:underline focus-visible:ring-2 focus-visible:ring-red-700/40 focus-visible:outline-none pointer-coarse:py-2.5"
      >
        Remove this connection
      </button>
    </Popup>
  );
}

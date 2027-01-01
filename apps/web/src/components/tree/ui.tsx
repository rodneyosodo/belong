import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@workspace/ui/components/dialog';
import { cn } from '@workspace/ui/lib/utils';
import { XIcon } from 'lucide-react';
import { useEffect, useId, useState } from 'react';

import { mediaUrl, type Person } from '@/lib/api';
import { formatDate, normalizeDate, parseDate } from '@/lib/dates';
import { initialsOf, isPet, nameOf } from '@/lib/family';
import { accentOf, FIGURE } from '@/lib/scene';

export const inputClass =
  'h-9 pointer-coarse:h-11 w-full rounded-lg border border-[#DAD6C9] bg-white px-3 text-sm text-[#2D2926] outline-none placeholder:text-[#8C8782] focus-visible:border-[#2F5D4A] focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/25 disabled:bg-transparent disabled:opacity-80';

/** The clans already on the tree, offered while typing one. Rendered once by the tree page. */
export const CLANS_LIST = 'clans';

/** A toolbar floating over the canvas. */
export const BAR =
  'flex max-w-[calc(100vw-1.5rem)] items-center rounded-2xl border border-[#E3DED0] bg-white/95 p-1 shadow-[0_1px_2px_rgba(45,41,38,.06),0_6px_20px_rgba(45,41,38,.08)]';

/** Room the details take on the right of the canvas. */
export const PANEL_WIDTH = 372;

/** Details and chat float over the canvas, and stand beside every other view. */
export const panelClass = (floating: boolean) =>
  cn(
    'bg-[#FDFCF9] md:w-[360px] md:shrink-0',
    floating
      ? 'md:absolute md:inset-x-auto md:top-[72px] md:right-3 md:bottom-3 md:h-auto md:rounded-2xl md:border md:border-[#E3DED0] md:shadow-[0_8px_32px_rgba(45,41,38,.12)]'
      : 'md:static md:h-auto md:rounded-none md:border-t-0 md:border-l md:border-[#E3DED0] md:shadow-none',
  );

export function PrimaryButton({ className, ...props }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-9 pointer-coarse:h-11 pointer-coarse:min-w-10 items-center justify-center gap-2 rounded-lg bg-[#2F5D4A] px-4 text-sm font-semibold text-[#F5F2E9] hover:bg-[#264C3C] focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/50 focus-visible:outline-none disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export function SoftButton({ className, ...props }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-9 pointer-coarse:h-11 pointer-coarse:min-w-10 items-center justify-center gap-1.5 rounded-lg border border-[#DAD6C9] bg-white px-3 text-sm font-medium text-[#2D2926] hover:bg-[#F5F2E9] focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/50 focus-visible:outline-none disabled:opacity-45',
        className,
      )}
      {...props}
    />
  );
}

export function IconButton({
  label,
  className,
  ...props
}: React.ComponentProps<'button'> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex size-8 pointer-coarse:size-10 shrink-0 items-center justify-center rounded-lg text-[#5E5954] hover:bg-[#ECEAE1] hover:text-[#2D2926] focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/50 focus-visible:outline-none disabled:opacity-40 aria-pressed:bg-[#2F5D4A] aria-pressed:text-white',
        className,
      )}
      {...props}
    />
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: (id: string) => React.ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-[#5E5954]">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-xs text-[#8C8782]">{hint}</p>}
    </div>
  );
}

export function Segments<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg bg-[#ECEAE1] p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className="flex-1 rounded-md px-2 py-1.5 text-xs font-medium whitespace-nowrap text-[#5E5954] focus-visible:ring-2 focus-visible:ring-[#2F5D4A]/50 focus-visible:outline-none aria-checked:bg-white aria-checked:text-[#2D2926] aria-checked:shadow-sm pointer-coarse:py-2.5"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Text field that commits on blur or Enter, so every edit is a single undo step. */
export function CommitInput({
  value,
  onCommit,
  multiline,
  ...props
}: {
  value: string;
  onCommit: (value: string) => void;
  multiline?: boolean;
  id?: string;
  placeholder?: string;
  disabled?: boolean;
  list?: string;
  'aria-label'?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => draft.trim() !== value && onCommit(draft.trim());
  if (multiline) {
    return (
      <textarea
        {...props}
        rows={4}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        className={cn(inputClass, 'h-auto resize-y py-2 leading-relaxed')}
      />
    );
  }
  return (
    <input
      {...props}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      className={inputClass}
    />
  );
}

export const DATE_HINT = '1960-05-14, May 1960, 1960 or c. 1940s';

/** Free-text date: exact when known, fuzzy when not. */
export function DateInput({
  value,
  onChange,
  ...props
}: {
  value: string;
  onChange: (value: string) => void;
  id?: string;
  disabled?: boolean;
  placeholder?: string;
  'aria-label'?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const unclear = draft.trim() !== '' && !parseDate(draft);
  return (
    <div>
      <input
        placeholder="1960-05-14"
        {...props}
        value={draft}
        aria-invalid={unclear}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          const next = normalizeDate(draft);
          setDraft(next);
          if (next !== value) onChange(next);
        }}
        onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
        className={`${inputClass} max-sm:px-2`}
      />
      {draft && (
        <p className={cn('mt-1 text-xs', unclear ? 'text-[#A65F46]' : 'text-[#8C8782]')}>
          {unclear ? `Kept as written. For sorting, use ${DATE_HINT}` : formatDate(draft)}
        </p>
      )}
    </div>
  );
}

/** A pale, opaque shade of a color. */
export const tint = (color: string, percent: number) =>
  `color-mix(in srgb, ${color} ${percent}%, white)`;

/** A photo, or initials. With a color, a plain figure in it takes the place of the initials. */
export function Portrait({
  person,
  className,
  color,
}: {
  person: Person;
  className?: string;
  color?: string;
}) {
  const accent = color ?? accentOf(person.gender);
  if (person.avatar_url) {
    return (
      <img
        src={mediaUrl(person.avatar_url)}
        alt=""
        draggable={false}
        loading="lazy"
        decoding="async"
        className={cn('shrink-0 rounded-full border object-cover', className)}
        style={{ borderColor: accent }}
      />
    );
  }
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 items-center justify-center overflow-hidden rounded-full border font-semibold',
        className,
      )}
      style={
        color
          ? { background: tint(color, 12), color, borderColor: '#E3DED0' }
          : { background: `${accent}22`, color: accent, borderColor: `${accent}88` }
      }
    >
      {isPet(person) ? (
        <span className={color && 'text-2xl'}>🐾</span>
      ) : color ? (
        <svg viewBox="0 0 64 64" fill="currentColor" className="size-full">
          <path d={FIGURE} />
        </svg>
      ) : (
        initialsOf(person)
      )}
    </span>
  );
}

export function PersonChip({
  person,
  onClick,
  children,
}: {
  person: Person;
  onClick?: () => void;
  children?: React.ReactNode;
}) {
  const content = (
    <>
      <Portrait person={person} className="size-6 text-[10px]" />
      <span title={nameOf(person)} className="truncate">
        {nameOf(person)}
      </span>
      {children}
    </>
  );
  const className =
    'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-[#DAD6C9] bg-white py-0.5 pr-2.5 pl-0.5 text-xs font-medium text-[#2D2926] pointer-coarse:py-1.5 pointer-coarse:pl-1.5';
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(className, 'hover:bg-[#F5F2E9]')}>
      {content}
    </button>
  ) : (
    <span className={className}>{content}</span>
  );
}

/** Searchable multi-select of people. */
export function PeoplePicker({
  people,
  value,
  onChange,
}: {
  people: Person[];
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const selected = people.filter((p) => value.includes(p.id));
  const matches = query.trim()
    ? people
        .filter(
          (p) =>
            !value.includes(p.id) && nameOf(p).toLowerCase().includes(query.trim().toLowerCase()),
        )
        .slice(0, 6)
    : [];
  return (
    <div className="flex flex-col gap-2">
      {selected.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {selected.map((p) => (
            <PersonChip key={p.id} person={p}>
              <button
                type="button"
                aria-label={`Remove ${nameOf(p)}`}
                onClick={() => onChange(value.filter((id) => id !== p.id))}
                className="-mr-1 px-1 text-[#8C8782] hover:text-red-600"
              >
                ×
              </button>
            </PersonChip>
          ))}
        </div>
      )}
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search people to add"
        aria-label="Search people to add"
        className={inputClass}
      />
      {matches.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {matches.map((p) => (
            <PersonChip
              key={p.id}
              person={p}
              onClick={() => {
                onChange([...value, p.id]);
                setQuery('');
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function Modal({
  title,
  description,
  open,
  onClose,
  children,
  className,
}: {
  title: string;
  description?: string;
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className={cn(
          'max-h-[90svh] gap-4 overflow-y-auto rounded-2xl border-[#DAD6C9] bg-[#FBFAF5] p-5 text-[#2D2926] sm:max-w-md',
          className,
        )}
      >
        <IconButton label="Close" onClick={onClose} className="absolute top-3 right-3">
          <XIcon className="size-4" />
        </IconButton>
        <DialogHeader className="p-0 pr-8">
          <DialogTitle
            style={{ fontFamily: "'Playfair Display Variable'" }}
            className="text-xl font-semibold text-[#2D2926]"
          >
            {title}
          </DialogTitle>
          <DialogDescription className={description ? 'text-sm text-[#5E5954]' : 'sr-only'}>
            {description ?? title}
          </DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function Empty({
  icon: Icon,
  title,
  children,
}: {
  icon: React.ElementType;
  title: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
      <Icon className="size-8 text-[#B9AF8F]" />
      <p className="font-medium text-[#2D2926]">{title}</p>
      <div className="max-w-sm text-sm text-[#5E5954]">{children}</div>
    </div>
  );
}

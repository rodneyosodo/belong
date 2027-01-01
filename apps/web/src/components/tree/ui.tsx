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
  'h-9 pointer-coarse:h-11 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none placeholder:text-ink-3 focus-visible:border-brand-ink focus-visible:ring-2 focus-visible:ring-brand-ink/25 disabled:bg-transparent disabled:opacity-80';

/** The clans already on the tree, offered while typing one. Rendered once by the tree page. */
export const CLANS_LIST = 'clans';

/** A toolbar floating over the canvas. */
export const BAR =
  'flex max-w-[calc(100vw-1.5rem)] items-center rounded-2xl border border-line-3 bg-surface/95 p-1 shadow-[0_1px_2px_rgba(45,41,38,.06),0_6px_20px_rgba(45,41,38,.08)]';

/** Room the details take on the right of the canvas. */
export const PANEL_WIDTH = 372;

/** Details and chat float over the canvas, and stand beside every other view. */
export const panelClass = (floating: boolean) =>
  cn(
    'bg-paper-4 md:w-[360px] md:shrink-0',
    floating
      ? 'md:absolute md:inset-x-auto md:top-[72px] md:right-3 md:bottom-3 md:h-auto md:rounded-2xl md:border md:border-line-3 md:shadow-[0_8px_32px_rgba(45,41,38,.12)]'
      : 'md:static md:h-auto md:rounded-none md:border-t-0 md:border-l md:border-line-3 md:shadow-none',
  );

export function PrimaryButton({ className, ...props }: React.ComponentProps<'button'>) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-9 pointer-coarse:h-11 pointer-coarse:min-w-10 items-center justify-center gap-2 rounded-lg bg-brand px-4 text-sm font-semibold text-on-solid hover:bg-brand-hover focus-visible:ring-2 focus-visible:ring-brand-ink/50 focus-visible:outline-none disabled:opacity-50',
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
        'inline-flex h-9 pointer-coarse:h-11 pointer-coarse:min-w-10 items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-paper-2 focus-visible:ring-2 focus-visible:ring-brand-ink/50 focus-visible:outline-none disabled:opacity-45',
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
        'inline-flex size-8 pointer-coarse:size-10 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-surface-3 hover:text-ink focus-visible:ring-2 focus-visible:ring-brand-ink/50 focus-visible:outline-none disabled:opacity-40 aria-pressed:bg-brand aria-pressed:text-white',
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
      <label htmlFor={id} className="text-ink-2 text-xs font-medium">
        {label}
      </label>
      {children(id)}
      {hint && <p className="text-ink-3 text-xs">{hint}</p>}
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
    <div role="radiogroup" aria-label={label} className="bg-surface-3 flex rounded-lg p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled}
          onClick={() => onChange(o.value)}
          className="text-ink-2 focus-visible:ring-brand-ink/50 aria-checked:bg-surface aria-checked:text-ink flex-1 rounded-md px-2 py-1.5 text-xs font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:outline-none aria-checked:shadow-sm pointer-coarse:py-2.5"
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
        <p className={cn('mt-1 text-xs', unclear ? 'text-clay' : 'text-ink-3')}>
          {unclear ? `Kept as written. For sorting, use ${DATE_HINT}` : formatDate(draft)}
        </p>
      )}
    </div>
  );
}

/** A pale, opaque shade of a color. */
export const tint = (color: string, percent: number) =>
  `color-mix(in srgb, ${color} ${percent}%, var(--surface))`;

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
          ? { background: tint(color, 12), color, borderColor: 'var(--line-3)' }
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
    'inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-line bg-surface py-0.5 pr-2.5 pl-0.5 text-xs font-medium text-ink pointer-coarse:py-1.5 pointer-coarse:pl-1.5';
  return onClick ? (
    <button type="button" onClick={onClick} className={cn(className, 'hover:bg-paper-2')}>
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
                className="text-ink-3 -mr-1 px-1 hover:text-red-600"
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
          'max-h-[90svh] gap-4 overflow-y-auto rounded-2xl border-line bg-paper-3 p-5 text-ink sm:max-w-md',
          className,
        )}
      >
        <IconButton label="Close" onClick={onClose} className="absolute top-3 right-3">
          <XIcon className="size-4" />
        </IconButton>
        <DialogHeader className="p-0 pr-8">
          <DialogTitle
            style={{ fontFamily: "'Playfair Display Variable'" }}
            className="text-ink text-xl font-semibold"
          >
            {title}
          </DialogTitle>
          <DialogDescription className={description ? 'text-ink-2 text-sm' : 'sr-only'}>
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
      <Icon className="text-ink-5 size-8" />
      <p className="text-ink font-medium">{title}</p>
      <div className="text-ink-2 max-w-sm text-sm">{children}</div>
    </div>
  );
}

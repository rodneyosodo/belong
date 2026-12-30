import { BookOpenIcon, DownloadIcon, PrinterIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import { buildBook, DEFAULT_BOOK_OPTIONS, STORY_TYPE_LABELS, type BookOptions } from '@/lib/book';
import { loadBookImages, makeBookPdf } from '@/lib/book-pdf';
import { formatDate } from '@/lib/dates';
import { download } from '@/lib/scene';

import { IconButton, PrimaryButton, Portrait, SoftButton } from './ui';

const OPTIONS: [keyof BookOptions, string][] = [
  ['photos', 'Portraits'],
  ['details', 'Profile details'],
  ['stories', 'Stories and timeline'],
  ['sources', 'Sources'],
  ['places', 'Places and homes'],
];

/** A printable family history book made from the people, stories and places already on the tree. */
export function FamilyBook({ onClose }: { onClose: () => void }) {
  const { tree, family, memories, places, sources, fields, data } = useTree();
  const [options, setOptions] = useState<BookOptions>(DEFAULT_BOOK_OPTIONS);
  const imagesPromise = useRef<Promise<Map<string, string>> | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState('');

  const model = useMemo(
    () =>
      buildBook(
        {
          tree: { name: tree?.name ?? 'Family history', description: tree?.description ?? '' },
          family,
          memories,
          places,
          sources,
          fields,
        },
        options,
      ),
    [tree, family, memories, places, sources, fields, options],
  );

  useEffect(() => {
    if (!data) return;
    imagesPromise.current = loadBookImages(data.persons).catch(() => new Map<string, string>());
  }, [data]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const inerted: HTMLElement[] = [];
    let node: HTMLElement | null = dialog;
    while (node) {
      const parent: HTMLElement | null = node.parentElement;
      if (!parent || parent === document.body) break;
      for (const sibling of Array.from(parent.children)) {
        if (sibling !== node && sibling instanceof HTMLElement && !sibling.hasAttribute('inert')) {
          sibling.setAttribute('inert', '');
          inerted.push(sibling);
        }
      }
      node = parent;
    }
    const focusable = () =>
      [
        ...dialog.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null);
    focusable()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const list = focusable();
      if (list.length === 0) {
        e.preventDefault();
        dialog.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      if (!dialog.contains(document.activeElement)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      for (const el of inerted) el.removeAttribute('inert');
      if (opener?.isConnected) opener.focus();
    };
  }, [onClose]);

  const run = async (label: string, job: () => Promise<void>) => {
    setBusy(label);
    try {
      await job();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy('');
    }
  };

  const pdf = async () => {
    const images =
      options.photos && imagesPromise.current
        ? await imagesPromise.current
        : new Map<string, string>();
    return makeBookPdf(model, images, options);
  };
  const fileName = `${tree?.name ?? 'Family history'} - family book.pdf`;
  const first = model.chapters[0];

  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Family book"
      tabIndex={-1}
      className="fixed inset-0 z-50 flex flex-col bg-[#E4DFCF] md:flex-row"
    >
      <div className="flex min-h-0 flex-1 justify-center overflow-y-auto p-4 md:p-8">
        <div className="flex w-full max-w-4xl flex-col gap-5">
          <div className="grid gap-5 lg:grid-cols-2">
            <article
              aria-label="Book cover preview"
              className="mx-auto flex aspect-[210/297] w-full max-w-[380px] flex-col items-center justify-between border border-[#D6D0BE] bg-[#F6F4EE] p-8 text-center shadow-xl"
            >
              <span className="pt-8 font-mono text-[10px] font-semibold tracking-[0.22em] text-[#7D6B3D]">
                FAMILY HISTORY
              </span>
              <div>
                <h2 className="font-['Playfair_Display_Variable'] text-3xl leading-tight font-semibold text-[#2D2926]">
                  {model.title}
                </h2>
                {model.description && (
                  <p className="mx-auto mt-4 line-clamp-5 max-w-[15rem] text-sm leading-relaxed text-[#5E5954] italic">
                    {model.description}
                  </p>
                )}
              </div>
              <div className="pb-6 text-xs text-[#5E5954]">
                <p>
                  {model.counts.people} {model.counts.people === 1 ? 'person' : 'people'} ·{' '}
                  {model.counts.stories} {model.counts.stories === 1 ? 'story' : 'stories'}
                </p>
                <p className="mt-1">
                  {model.generatedAt.toLocaleDateString(undefined, {
                    day: 'numeric',
                    month: 'long',
                    year: 'numeric',
                  })}
                </p>
              </div>
            </article>

            <article
              aria-label="First chapter preview"
              className="mx-auto flex aspect-[210/297] w-full max-w-[380px] flex-col overflow-hidden border border-[#D6D0BE] bg-[#FDFCF9] p-7 shadow-xl"
            >
              {first ? (
                <>
                  <div className="flex items-start justify-between gap-3 border-b border-[#D6D0BE] pb-3">
                    <div className="min-w-0">
                      <h3 className="font-['Playfair_Display_Variable'] text-2xl leading-tight font-semibold text-[#2D2926]">
                        {first.name}
                      </h3>
                      {first.lifespan && (
                        <p className="mt-1 text-xs text-[#5E5954] italic">{first.lifespan}</p>
                      )}
                      {first.aliases.length > 0 && (
                        <p className="mt-1 text-[11px] text-[#5E5954]">
                          Also known as {first.aliases.join(' · ')}
                        </p>
                      )}
                    </div>
                    {options.photos && (
                      <Portrait person={first.person} className="size-16 shrink-0 text-base" />
                    )}
                  </div>
                  <div className="mt-3 flex min-h-0 flex-1 flex-col gap-2 overflow-hidden text-[11px] leading-relaxed text-[#2D2926]">
                    {first.notes && (
                      <div>
                        <p className="font-semibold text-[#5E5954]">Life &amp; notes</p>
                        <p className="mt-0.5 line-clamp-6 whitespace-pre-wrap">{first.notes}</p>
                      </div>
                    )}
                    {options.details && first.details.length > 0 && (
                      <div>
                        <p className="font-semibold text-[#5E5954]">Details</p>
                        <dl className="mt-0.5">
                          {first.details.slice(0, 5).map((d) => (
                            <div key={d.label} className="flex gap-1">
                              <dt className="shrink-0 text-[#5E5954]">{d.label}:</dt>
                              <dd className="truncate">{d.value}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    )}
                    {options.stories && first.stories.length > 0 && (
                      <div>
                        <p className="font-semibold text-[#5E5954]">Stories</p>
                        {first.stories.slice(0, 2).map((s) => (
                          <div key={s.id} className="mt-0.5">
                            <p className="font-medium">{s.title}</p>
                            <p className="text-[10px] text-[#8C8782] italic">
                              {[formatDate(s.date), STORY_TYPE_LABELS[s.type] ?? 'Story']
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                    {options.sources && first.sources.length > 0 && (
                      <div>
                        <p className="font-semibold text-[#5E5954]">Sources</p>
                        {first.sources.slice(0, 3).map((s) => (
                          <p key={s.id} className="truncate">
                            {s.title}
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                  <p className="mt-2 border-t border-[#EDEAD8] pt-2 text-right font-mono text-[9px] text-[#8C8782]">
                    2
                  </p>
                </>
              ) : (
                <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center text-[#8C8782]">
                  <BookOpenIcon className="size-8 text-[#B9AF8F]" />
                  <p className="text-sm">Add people to the tree to write their chapters.</p>
                </div>
              )}
            </article>
          </div>
        </div>
      </div>

      <aside className="flex max-h-[50svh] w-full flex-col border-t border-[#D6D0BE] bg-[#FBFAF5] md:max-h-none md:w-80 md:border-t-0 md:border-l">
        <header className="flex items-center justify-between p-4 pb-2">
          <h2 className="font-['Playfair_Display_Variable'] text-xl font-semibold">Family book</h2>
          <IconButton label="Close" onClick={onClose}>
            <XIcon className="size-4" />
          </IconButton>
        </header>
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 pt-2">
          <p className="text-sm leading-relaxed text-[#5E5954]">
            Turn this tree’s people, stories, sources and places into a printable A4 history book.
            Every chapter uses what is already on the tree.
          </p>
          <fieldset className="flex flex-col gap-2 text-sm">
            <legend className="mb-1 text-xs font-medium text-[#5E5954]">Include in the book</legend>
            {OPTIONS.map(([key, label]) => (
              <label key={key} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={options[key]}
                  onChange={(e) => setOptions({ ...options, [key]: e.target.checked })}
                  className="size-4 accent-[#7D6B3D]"
                />
                {label}
              </label>
            ))}
          </fieldset>
          <p role="status" className="rounded-xl bg-[#EDEAD8]/60 p-3 text-sm text-[#5E5954]">
            <strong className="text-[#2D2926]">
              {model.counts.people} {model.counts.people === 1 ? 'chapter' : 'chapters'}
            </strong>
            {model.counts.stories > 0 &&
              `, ${model.counts.stories} ${model.counts.stories === 1 ? 'story' : 'stories'}`}
            {model.counts.sources > 0 &&
              `, ${model.counts.sources} ${model.counts.sources === 1 ? 'source' : 'sources'}`}
            {model.counts.places > 0 &&
              `, ${model.counts.places} ${model.counts.places === 1 ? 'place' : 'places'}`}
            . The cover, contents and chapters are generated as an A4 PDF.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 border-t border-[#D6D0BE] p-4">
          <PrimaryButton
            className="px-2 whitespace-nowrap"
            disabled={!!busy}
            onClick={() =>
              run('pdf', async () => {
                download((await pdf()).output('blob'), fileName);
              })
            }
          >
            <DownloadIcon className="size-4" />
            {busy === 'pdf' ? 'Preparing…' : 'Download PDF'}
          </PrimaryButton>
          <SoftButton
            className="px-2 whitespace-nowrap"
            disabled={!!busy}
            onClick={() =>
              run('print', async () => {
                const blob = (await pdf()).output('blob');
                const url = URL.createObjectURL(blob);
                const frame = document.createElement('iframe');
                frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
                frame.src = url;
                frame.addEventListener('load', () => frame.contentWindow?.print());
                document.body.append(frame);
                setTimeout(() => {
                  frame.remove();
                  URL.revokeObjectURL(url);
                }, 120_000);
              })
            }
          >
            <PrinterIcon className="size-4" />
            {busy === 'print' ? 'Preparing…' : 'Print'}
          </SoftButton>
        </div>
      </aside>
    </div>
  );
}

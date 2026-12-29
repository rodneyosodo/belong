import { cn } from '@workspace/ui/lib/utils';
import { EyeIcon, EyeOffIcon, XIcon } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';

import { errorText, useTree } from '@/hooks/use-tree';
import { nameOf } from '@/lib/family';
import { paginate, PAPER, type PrintSetup } from '@/lib/print';
import { buildScene, download, loadImages, paint, sceneToSvg } from '@/lib/scene';

import { Field, IconButton, inputClass, PrimaryButton, Segments, SoftButton } from './ui';

const TOGGLES = ['title', 'photos', 'dates', 'ages', 'clans', 'notes', 'pets'] as const;

export function PrintStudio({ onClose }: { onClose: () => void }) {
  const { family, positions, mode, data } = useTree();
  const name = data!.tree.name;
  const [setup, setSetup] = useState<PrintSetup>({
    paper: navigator.language === 'en-US' ? 'letter' : 'a4',
    landscape: true,
    margin: 10,
    overlap: 10,
    cols: 1,
    rows: 1,
  });
  const [show, setShow] = useState({
    title: true,
    photos: true,
    dates: true,
    ages: false,
    clans: true,
    notes: false,
    pets: true,
  });
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [images, setImages] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState('');

  useEffect(() => {
    loadImages(family).then((loaded) => setImages(new Map(loaded)));
  }, [family]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const scene = useMemo(
    () =>
      buildScene(family, positions, images, {
        ...show,
        title: show.title ? name : undefined,
        hidden,
        horizontal: mode === 'LR',
      }),
    [family, positions, images, show, hidden, mode, name],
  );
  const { paper, area, scale, pages, cols, rows } = useMemo(
    () => paginate(scene, setup),
    [scene, setup],
  );
  const set = (change: Partial<PrintSetup>) => setSetup((s) => ({ ...s, ...change }));
  const [src, setSrc] = useState('');
  useEffect(() => {
    const url = URL.createObjectURL(new Blob([sceneToSvg(scene)], { type: 'image/svg+xml' }));
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [scene]);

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

  const makePdf = async () => {
    const { jsPDF } = await import('jspdf');
    const orientation = setup.landscape ? 'landscape' : 'portrait';
    const pdf = new jsPDF({ orientation, unit: 'mm', format: [paper.w, paper.h] });
    // 300 dpi on small sheets, easing off on posters to keep the file printable.
    const dpi = Math.max(paper.w, paper.h) > 450 ? 150 : pages.length > 6 ? 200 : 300;
    for (const [i, page] of pages.entries()) {
      if (i > 0) pdf.addPage([paper.w, paper.h], orientation);
      const canvas = await paint(scene, page.region, (dpi / 25.4) * scale);
      pdf.addImage(
        canvas.toDataURL('image/jpeg', 0.92),
        'JPEG',
        setup.margin,
        setup.margin,
        area.w,
        area.h,
      );
      if (pages.length > 1) {
        pdf.setFontSize(7).setTextColor(140);
        pdf.text(`Row ${page.row + 1}, column ${page.col + 1}`, setup.margin, paper.h - 3);
      }
    }
    pdf.setProperties({ title: name });
    return pdf;
  };

  // Card height on paper, which is what decides whether names are readable.
  const textMm = 14 * scale;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Print and export"
      className="fixed inset-0 z-50 flex flex-col bg-[#E4DFCF] md:flex-row"
    >
      <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-4 md:p-10">
        <div
          className="grid w-full gap-1.5"
          style={{
            gridTemplateColumns: `repeat(${cols}, 1fr)`,
            maxWidth: `min(100%, calc((100svh - 120px) * ${(paper.w * cols) / (paper.h * rows)}))`,
          }}
        >
          {pages.map((page) => (
            <div
              key={`${page.row}-${page.col}`}
              className="relative bg-white shadow-md"
              style={{ aspectRatio: `${paper.w} / ${paper.h}` }}
            >
              <div
                className="absolute overflow-hidden outline-1 outline-[#DAD6C9] outline-dashed"
                style={{
                  inset: `${(setup.margin / paper.h) * 100}% ${(setup.margin / paper.w) * 100}%`,
                }}
              >
                {scene.body && src && (
                  <img
                    src={src}
                    alt={page.row + page.col === 0 ? `Print preview of ${name}` : ''}
                    className="absolute max-w-none"
                    style={{
                      left: `${((scene.x - page.region.x) / page.region.width) * 100}%`,
                      top: `${((scene.y - page.region.y) / page.region.height) * 100}%`,
                      width: `${(scene.width / page.region.width) * 100}%`,
                    }}
                  />
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="flex max-h-[55svh] w-full flex-col border-l border-[#DAD6C9] bg-[#FBFAF5] md:max-h-none md:w-80">
        <header className="flex items-center justify-between p-4 pb-2">
          <h2 className="font-['Playfair_Display_Variable'] text-xl font-semibold">
            Print and export
          </h2>
          <IconButton label="Close" onClick={onClose}>
            <XIcon className="size-4" />
          </IconButton>
        </header>
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 pt-2">
          <Field label="Paper">
            {(id) => (
              <select
                id={id}
                value={setup.paper}
                onChange={(e) => set({ paper: e.target.value as PrintSetup['paper'] })}
                className={inputClass}
              >
                {Object.entries(PAPER).map(([key, p]) => (
                  <option key={key} value={key}>
                    {p.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Segments
            label="Orientation"
            value={setup.landscape ? 'l' : 'p'}
            options={[
              { value: 'p', label: 'Portrait' },
              { value: 'l', label: 'Landscape' },
            ]}
            onChange={(v) => set({ landscape: v === 'l' })}
          />
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ['cols', 'Sheets across', 1, 8],
                ['rows', 'Sheets down', 1, 8],
                ['margin', 'Margin (mm)', 0, 40],
                ['overlap', 'Overlap (mm)', 0, 40],
              ] as const
            ).map(([key, label, min, max]) => (
              <Field key={key} label={label}>
                {(id) => (
                  <input
                    id={id}
                    type="number"
                    min={min}
                    max={max}
                    value={setup[key]}
                    disabled={key === 'overlap' && setup.cols * setup.rows === 1}
                    onChange={(e) =>
                      set({
                        [key]: Math.min(max, Math.max(min, Math.round(+e.target.value) || min)),
                      })
                    }
                    className={inputClass}
                  />
                )}
              </Field>
            ))}
          </div>
          <p className="text-sm text-[#5E5954]" role="status">
            {pages.length} {pages.length === 1 ? 'sheet' : 'sheets'}
            {pages.length < setup.cols * setup.rows && ', as the rest would be blank'}. Names print{' '}
            {textMm.toFixed(1)} mm high
            {textMm < 1.8 ? ', which is hard to read. Use more sheets or larger paper.' : '.'}
          </p>
          <fieldset className="grid grid-cols-2 gap-2 text-sm">
            <legend className="mb-1.5 text-xs font-medium text-[#5E5954]">Show</legend>
            {TOGGLES.map((key) => (
              <label key={key} className="flex items-center gap-2 capitalize">
                <input
                  type="checkbox"
                  checked={show[key]}
                  onChange={(e) => setShow({ ...show, [key]: e.target.checked })}
                  className="size-4 accent-[#2F5D4A]"
                />
                {key}
              </label>
            ))}
          </fieldset>
          <details>
            <summary className="cursor-pointer text-sm font-medium">
              People on the chart ({family.persons.length - hidden.size} of {family.persons.length})
            </summary>
            <ul className="mt-2 max-h-56 overflow-y-auto">
              {family.persons.map((p) => {
                const off = hidden.has(p.id);
                return (
                  <li key={p.id} className="flex items-center justify-between text-sm">
                    <span
                      title={nameOf(p)}
                      className={cn('truncate', off && 'text-[#8C8782] line-through')}
                    >
                      {nameOf(p)}
                    </span>
                    <IconButton
                      label={`${off ? 'Show' : 'Hide'} ${nameOf(p)}`}
                      onClick={() => {
                        const next = new Set(hidden);
                        if (!next.delete(p.id)) next.add(p.id);
                        setHidden(next);
                      }}
                    >
                      {off ? <EyeOffIcon className="size-4" /> : <EyeIcon className="size-4" />}
                    </IconButton>
                  </li>
                );
              })}
            </ul>
          </details>
        </div>
        <div className="grid grid-cols-2 gap-2 border-t border-[#DAD6C9] p-4">
          <PrimaryButton
            disabled={!!busy || !scene.body}
            onClick={() =>
              run('pdf', async () => download((await makePdf()).output('blob'), `${name}.pdf`))
            }
          >
            {busy === 'pdf' ? 'Preparing…' : 'Download PDF'}
          </PrimaryButton>
          <SoftButton
            disabled={!!busy || !scene.body}
            onClick={() =>
              run('print', async () => {
                const pdf = await makePdf();
                const url = URL.createObjectURL(pdf.output('blob'));
                const frame = document.createElement('iframe');
                frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
                frame.src = url;
                frame.addEventListener('load', () => frame.contentWindow?.print());
                document.body.append(frame);
                // The print dialog reads from the frame, so it has to outlive this click.
                setTimeout(() => {
                  frame.remove();
                  URL.revokeObjectURL(url);
                }, 120_000);
              })
            }
          >
            {busy === 'print' ? 'Preparing…' : 'Print'}
          </SoftButton>
          <SoftButton
            disabled={!!busy || !scene.body}
            onClick={() =>
              run('png', async () => {
                const canvas = await paint(scene, scene, 2);
                const blob = await new Promise<Blob | null>((resolve) => {
                  canvas.toBlob(resolve);
                });
                if (!blob) throw new Error('This tree is too large for a PNG. Use PDF or SVG.');
                download(blob, `${name}.png`);
              })
            }
          >
            PNG
          </SoftButton>
          <SoftButton
            disabled={!!busy || !scene.body}
            title="Vector file, sharp at any size for a print shop"
            onClick={() => download(sceneToSvg(scene, '#fff'), `${name}.svg`, 'image/svg+xml')}
          >
            SVG
          </SoftButton>
        </div>
      </div>
    </div>
  );
}

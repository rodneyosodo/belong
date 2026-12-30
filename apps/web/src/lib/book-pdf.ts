import type { jsPDF as JsPdf } from 'jspdf';

import { mediaUrl, type Person } from './api';
import { STORY_TYPE_LABELS, type BookChapter, type BookModel, type BookOptions } from './book';
import { formatDate } from './dates';

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN = 20;
const CONTENT = PAGE_W - MARGIN * 2;

type TextStyle = {
  size?: number;
  style?: 'normal' | 'bold' | 'italic';
  color?: [number, number, number];
  width?: number;
  line?: number;
  gap?: number;
  x?: number;
};

const FONTS = [
  ['BookSerif-Regular.ttf', 'BookSerif', 'normal'],
  ['BookSerif-Bold.ttf', 'BookSerif', 'bold'],
  ['BookSerif-Italic.ttf', 'BookSerif', 'italic'],
  ['BookSerif-BoldItalic.ttf', 'BookSerif', 'bolditalic'],
  ['BookCJK-Regular.ttf', 'BookCJK', 'normal'],
  ['BookCJK-Regular.ttf', 'BookCJK', 'italic'],
  ['BookCJK-Bold.ttf', 'BookCJK', 'bold'],
  ['BookCJK-Bold.ttf', 'BookCJK', 'bolditalic'],
] as const;

const fontCache = new Map<string, string>();

async function fontBase64(file: string): Promise<string> {
  const cached = fontCache.get(file);
  if (cached) return cached;
  const res = await fetch(`/fonts/${file}`);
  if (!res.ok) throw new Error('Could not load the book font');
  const bytes = new Uint8Array(await res.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  const data = btoa(binary);
  fontCache.set(file, data);
  return data;
}

async function registerFonts(pdf: JsPdf) {
  const files = [...new Set(FONTS.map(([file]) => file))];
  const data = await Promise.all(
    files.map(async (file) => [file, await fontBase64(file)] as const),
  );
  for (const [file, base64] of data) pdf.addFileToVFS(file, base64);
  for (const [file, family, style] of FONTS) pdf.addFont(file, family, style);
}

const CJK = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF\u3000-\u30FF]/;

function applyFont(pdf: JsPdf, value: string, style: TextStyle['style'] = 'normal', size?: number) {
  const cjk = CJK.test(value);
  const family = cjk ? 'BookCJK' : 'BookSerif';
  const fontStyle = cjk
    ? style === 'bold'
      ? 'bold'
      : style === 'italic'
        ? 'italic'
        : 'normal'
    : style;
  pdf.setFont(family, fontStyle);
  if (size) pdf.setFontSize(size);
}

/** Makes a PDF from every chapter, using the same model the on-screen preview shows. */
export async function makeBookPdf(
  model: BookModel,
  images: Map<string, string>,
  options: BookOptions = {
    photos: true,
    details: true,
    stories: true,
    sources: true,
    places: true,
  },
): Promise<JsPdf> {
  const { jsPDF } = await import('jspdf');
  const pdf: JsPdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  await registerFonts(pdf);
  const bottom = PAGE_H - MARGIN - 8;
  let y = MARGIN;

  const newPage = () => {
    pdf.addPage();
    y = MARGIN;
  };
  const ensure = (height: number) => {
    if (y + height > bottom) newPage();
  };
  const text = (value: string, style: TextStyle = {}) => {
    if (!value.trim()) return;
    const size = style.size ?? 11;
    const lineHeight = style.line ?? size * 0.48;
    applyFont(pdf, value, style.style ?? 'normal', size);
    const color = style.color ?? [45, 41, 38];
    pdf.setTextColor(color[0], color[1], color[2]);
    const lines = pdf.splitTextToSize(value, style.width ?? CONTENT) as string[];
    for (const line of lines) {
      ensure(lineHeight);
      pdf.text(line, style.x ?? MARGIN, y);
      y += lineHeight;
    }
    y += style.gap ?? 2;
  };
  const rule = () => {
    pdf.setDrawColor(214, 208, 190);
    pdf.setLineWidth(0.3);
    pdf.line(MARGIN, y, MARGIN + CONTENT, y);
    y += 5;
  };

  // Cover
  pdf.setFillColor(246, 244, 238);
  pdf.rect(0, 0, PAGE_W, PAGE_H, 'F');
  pdf.setDrawColor(125, 107, 61);
  pdf.setLineWidth(0.6);
  pdf.rect(12, 12, PAGE_W - 24, PAGE_H - 24);
  applyFont(pdf, 'FAMILY HISTORY', 'bold', 9);
  pdf.setTextColor(125, 107, 61);
  pdf.text('FAMILY HISTORY', PAGE_W / 2, 48, { align: 'center' });
  applyFont(pdf, model.title, 'bold', 28);
  pdf.setTextColor(45, 41, 38);
  const titleLines = pdf.splitTextToSize(model.title, CONTENT) as string[];
  let titleBottom = 78;
  for (const line of titleLines) {
    pdf.text(line, PAGE_W / 2, titleBottom, { align: 'center' });
    titleBottom += 12;
  }
  let descriptionOverflow: string[] = [];
  if (model.description) {
    applyFont(pdf, model.description, 'italic', 12);
    pdf.setTextColor(94, 89, 84);
    const descLines = pdf.splitTextToSize(model.description, CONTENT - 20) as string[];
    const descTop = titleBottom + 2;
    const lineHeight = 6;
    const room = Math.max(0, Math.floor((PAGE_H - 64 - descTop) / lineHeight));
    for (const [i, line] of descLines.slice(0, room).entries()) {
      pdf.text(line, PAGE_W / 2, descTop + i * lineHeight, { align: 'center' });
    }
    descriptionOverflow = descLines.slice(room);
  }
  applyFont(pdf, model.title, 'normal', 9);
  pdf.setTextColor(94, 89, 84);
  const generated = model.generatedAt.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
  pdf.text(
    `${model.counts.people} ${model.counts.people === 1 ? 'person' : 'people'} · ${model.counts.stories} ${model.counts.stories === 1 ? 'story' : 'stories'}`,
    PAGE_W / 2,
    PAGE_H - 46,
    { align: 'center' },
  );
  pdf.text(generated, PAGE_W / 2, PAGE_H - 38, { align: 'center' });

  if (descriptionOverflow.length > 0) {
    newPage();
    y = MARGIN + 2;
    text('About this family', { size: 20, style: 'bold', line: 9.5, gap: 3 });
    rule();
    applyFont(pdf, model.description, 'italic', 12);
    pdf.setTextColor(94, 89, 84);
    for (const line of descriptionOverflow) {
      ensure(6);
      pdf.text(line, MARGIN, y);
      y += 6;
    }
    y += 3;
  }

  // Contents
  newPage();
  y = MARGIN + 2;
  text('Contents', { size: 24, style: 'bold', line: 11, gap: 4 });
  rule();
  for (const [i, chapter] of model.chapters.entries()) {
    ensure(8);
    text(`${i + 1}. ${chapter.name}${chapter.lifespan ? `  ·  ${chapter.lifespan}` : ''}`, {
      size: 11,
      line: 5.4,
      gap: 1.6,
    });
  }
  if (model.places.length > 0) {
    y += 3;
    text('Places', { size: 13, style: 'bold', line: 6, gap: 1.5 });
    for (const item of model.places) {
      text(item.place.name, { size: 10.5, line: 5, gap: 1 });
    }
  }

  // Chapters
  for (const chapter of model.chapters) {
    newPage();
    y = MARGIN + 2;
    const chapterTop = y;
    const startPage = pdf.getNumberOfPages();
    const image = options.photos ? images.get(chapter.person.id) : undefined;
    const imageW = 42;
    if (image) {
      const x = MARGIN + CONTENT - imageW;
      pdf.addImage(image, 'JPEG', x, chapterTop, imageW, imageW, undefined, 'FAST');
      pdf.setDrawColor(214, 208, 190);
      pdf.setLineWidth(0.4);
      pdf.rect(x, chapterTop, imageW, imageW);
    }
    const headerWidth = image ? CONTENT - imageW - 6 : CONTENT;
    text(chapter.name, { size: 24, style: 'bold', width: headerWidth, line: 10.5, gap: 1 });
    if (chapter.lifespan) {
      text(chapter.lifespan, {
        size: 12,
        style: 'italic',
        color: [94, 89, 84],
        width: headerWidth,
        line: 6,
        gap: 1.5,
      });
    }
    if (chapter.aliases.length > 0) {
      text(`Also known as ${chapter.aliases.join(' · ')}`, {
        size: 10.5,
        width: headerWidth,
        color: [94, 89, 84],
        gap: 1.5,
      });
    }
    if (image && pdf.getNumberOfPages() === startPage) {
      y = Math.max(y, chapterTop + imageW + 5);
    }
    rule();
    renderChapter(chapter, options, text, ensure);
  }

  // Places
  if (options.places && model.places.length > 0) {
    newPage();
    y = MARGIN + 2;
    text('Places', { size: 24, style: 'bold', line: 11, gap: 4 });
    rule();
    for (const item of model.places) {
      ensure(18);
      text(item.place.name, { size: 15, style: 'bold', line: 7, gap: 1 });
      if (item.place.address) {
        text(item.place.address, { size: 10, color: [94, 89, 84], line: 5, gap: 1 });
      }
      if (item.place.notes) {
        text(item.place.notes, { size: 10.5, line: 5, gap: 1.5 });
      }
      for (const resident of item.residents) {
        const dates = [resident.from, resident.to].filter(Boolean).map(formatDate).join(' – ');
        text(`· ${resident.name}${dates ? `  (${dates})` : ''}`, {
          size: 10.5,
          line: 5,
          gap: 0.8,
        });
      }
      y += 3;
    }
  }

  // Footer with page numbers.
  const pages = pdf.getNumberOfPages();
  for (let page = 2; page <= pages; page++) {
    pdf.setPage(page);
    applyFont(pdf, model.title, 'normal', 8);
    pdf.setTextColor(140, 135, 130);
    pdf.text(model.title, MARGIN, PAGE_H - 10);
    pdf.text(String(page), PAGE_W - MARGIN, PAGE_H - 10, { align: 'right' });
  }
  pdf.setProperties({ title: model.title });
  return pdf;
}

function renderChapter(
  chapter: BookChapter,
  options: BookOptions,
  text: (value: string, style?: TextStyle) => void,
  ensure: (height: number) => void,
) {
  if (chapter.notes) {
    text('Life & notes', { size: 13, style: 'bold', line: 6.5, gap: 2 });
    for (const paragraph of chapter.notes.split(/\n{2,}/)) {
      text(paragraph, { size: 11, line: 5.3, gap: 2.5 });
    }
  }
  if (options.details && chapter.details.length > 0) {
    ensure(12);
    text('Details', { size: 13, style: 'bold', line: 6.5, gap: 2 });
    for (const detail of chapter.details) {
      text(`${detail.label}: ${detail.value}`, { size: 10.5, line: 5, gap: 1.2 });
    }
  }
  if (options.stories && chapter.stories.length > 0) {
    ensure(14);
    text('Stories', { size: 13, style: 'bold', line: 6.5, gap: 2 });
    for (const story of chapter.stories) {
      ensure(15);
      text(story.title, { size: 12, style: 'bold', line: 5.8, gap: 0.6 });
      const meta = [formatDate(story.date), STORY_TYPE_LABELS[story.type] ?? 'Story'].filter(
        Boolean,
      );
      if (meta.length > 0) {
        text(meta.join(' · '), {
          size: 9,
          style: 'italic',
          color: [140, 135, 130],
          line: 4.4,
          gap: 1,
        });
      }
      if (story.body) text(story.body, { size: 10.5, line: 5, gap: 3 });
      else text('', { gap: 1 });
    }
  }
  if (options.sources && chapter.sources.length > 0) {
    ensure(14);
    text('Sources', { size: 13, style: 'bold', line: 6.5, gap: 2 });
    for (const source of chapter.sources) {
      text(source.title, { size: 10.5, style: 'bold', line: 5, gap: 0.5 });
      if (source.url) {
        text(source.url, { size: 9, color: [125, 107, 61], line: 4.4, gap: 0.5 });
      }
      if (source.note) {
        text(source.note, { size: 9.5, style: 'italic', line: 4.6, gap: 1 });
      }
      text('', { gap: 1 });
    }
  }
}

/** Loads each person's portrait as a JPEG data URL, ready for jsPDF. */
export async function loadBookImages(persons: Person[]): Promise<Map<string, string>> {
  const source = (p: Person) => p.avatar_url;
  const people = persons.filter((p) => source(p));
  const out = new Map<string, string>();
  await Promise.all(
    people.map(async (person) => {
      try {
        const url = source(person);
        let data = url;
        if (!data.startsWith('data:')) {
          const res = await fetch(mediaUrl(data), { credentials: 'include' });
          if (!res.ok) return;
          const blob = await res.blob();
          data = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.addEventListener('load', () => resolve(reader.result as string));
            reader.addEventListener('error', () => reject(reader.error));
            reader.readAsDataURL(blob);
          });
        }
        const img = new Image();
        img.src = data;
        await img.decode();
        const max = 600;
        const scale = Math.min(1, max / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        out.set(person.id, canvas.toDataURL('image/jpeg', 0.88));
      } catch {
        // A portrait that cannot be read is simply left out of the book.
      }
    }),
  );
  return out;
}

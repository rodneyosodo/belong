import { mediaUrl } from './api';
import { ageOf, lifespan } from './dates';
import { isPet, nameOf, type Family } from './family';
import { BAND_H, CARD_H, CARD_W, edgeShape, familyColor, nameSize, type Positions } from './layout';

export type SceneOptions = {
  photos: boolean;
  dates: boolean;
  ages: boolean;
  clans: boolean;
  notes: boolean;
  pets: boolean;
  hidden: Set<string>;
  horizontal: boolean;
  title?: string;
};

export type Scene = { body: string; x: number; y: number; width: number; height: number };

const MARGIN = 24;
const FONT = `Inter Variable, Inter, Helvetica, Arial, sans-serif`;

// Control characters are illegal in XML and would make the whole drawing unreadable.
const escape = (s: string) =>
  s.replace(/\p{Cc}/gu, ' ').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

let measurer: CanvasRenderingContext2D | null | undefined;
function widthOf(text: string, font: string) {
  measurer ??=
    typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d');
  if (!measurer) return text.length * 7;
  measurer.font = font;
  return measurer.measureText(text).width;
}

/** Word-wraps to at most `max` lines, ending in "…" when something had to go. */
function wrap(text: string, size: number, weight: number, width: number, max: number): string[] {
  const font = `${weight} ${size}px ${FONT}`;
  const lines: string[] = [];
  let line = '';
  const words = text.split(/\s+/).filter(Boolean);
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && widthOf(next, font) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  const cut = lines.length > max;
  const shown = lines.slice(0, max);
  return shown.map((l, i) => {
    let chars = [...l];
    const more = cut && i === max - 1;
    if (!more && widthOf(l, font) <= width) return l;
    while (chars.length > 1 && widthOf(`${chars.join('')}…`, font) > width)
      chars = chars.slice(0, -1);
    return `${chars.join('')}…`;
  });
}

/** Draws the tree as SVG. Every export and the print preview come from here. */
export function buildScene(
  family: Family,
  positions: Positions,
  images: Map<string, string>,
  o: SceneOptions,
): Scene {
  const people = family.persons.filter(
    (p) => positions[p.id] && !o.hidden.has(p.id) && (o.pets || !isPet(p)),
  );
  const shown = new Set(people.map((p) => p.id));
  const out: string[] = [];

  const hearts: string[] = [];
  for (const r of family.relationships) {
    if (!shown.has(r.person_a_id) || !shown.has(r.person_b_id)) continue;
    const e = edgeShape(family, positions, r.id, o.horizontal);
    if (!e) continue;
    out.push(
      `<path d="${e.path}" fill="none" stroke="${e.color}" stroke-width="2" stroke-linejoin="round"${e.dash ? ` stroke-dasharray="${e.dash}"` : ''}/>`,
    );
    if (e.heart) {
      hearts.push(
        `<g transform="translate(${e.heart.x} ${e.heart.y})"><circle r="11" fill="#fff" stroke="${e.color}" stroke-width="1.5"/><path transform="translate(-6 -5.5) scale(.5)" fill="${e.color}" d="M12 21 3.5 12.6a5.6 5.6 0 0 1 8-7.8l.5.5.5-.5a5.6 5.6 0 0 1 8 7.8z"/></g>`,
      );
    }
  }
  // Pets hang off their owner with a dotted line.
  for (const p of people) {
    const owner = isPet(p) && positions[p.metadata.owner_id as string];
    if (!owner || !shown.has(p.metadata.owner_id as string)) continue;
    const at = positions[p.id];
    out.push(
      `<path d="M ${owner.x + CARD_W / 2} ${owner.y + CARD_H / 2} L ${at.x + CARD_W / 2} ${at.y + CARD_H / 2}" stroke="#8C8782" stroke-width="1.5" stroke-dasharray="2 5"/>`,
    );
  }
  out.push(...hearts);

  const text = (x: number, y: number, size: number, weight: number, fill: string, s: string) =>
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="middle">${escape(s)}</text>`;

  for (const p of people) {
    const { x, y } = positions[p.id];
    const cx = CARD_W / 2;
    const id = `clip-${p.id}`;
    const color = familyColor(family, p.id);
    const band = o.photos ? BAND_H : 10;
    const parts = [
      `<rect width="${CARD_W}" height="${CARD_H}" rx="18" fill="#fff"/>`,
      `<path d="M 0 ${band} V 18 A 18 18 0 0 1 18 0 H ${CARD_W - 18} A 18 18 0 0 1 ${CARD_W} 18 V ${band} Z" fill="${color}" fill-opacity=".24"/>`,
      `<rect width="${CARD_W}" height="${CARD_H}" rx="18" fill="none" stroke="${color}" stroke-width="1.5"/>`,
    ];
    const image = o.photos && p.avatar_url && images.get(p.avatar_url);
    if (o.photos) {
      parts.push(
        `<circle cx="${cx}" cy="${BAND_H}" r="35" fill="#fff"/>`,
        `<clipPath id="${id}"><circle cx="${cx}" cy="${BAND_H}" r="32"/></clipPath>`,
        image
          ? `<image href="${escape(image)}" x="${cx - 32}" y="${BAND_H - 32}" width="64" height="64" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`
          : `<circle cx="${cx}" cy="${BAND_H}" r="32" fill="${color}" fill-opacity=".12"/>${
              isPet(p)
                ? text(cx, BAND_H + 8, 22, 600, color, '🐾')
                : `<g clip-path="url(#${id})"><path transform="translate(${cx - 32} ${BAND_H - 32})" d="${FIGURE}" fill="${color}"/></g>`
            }`,
      );
    }

    const age = o.ages && ageOf(p);
    if (age) {
      parts.push(
        `<text x="11" y="19" font-size="11" font-weight="500" fill="#5E5954">${age.years}</text>`,
      );
    }

    type Row = { size: number; weight: number; fill: string; text: string; height: number };
    const size = nameSize(nameOf(p));
    const rows: Row[] = wrap(nameOf(p), size, 600, CARD_W - 20, 2).map((l) => ({
      size,
      weight: 600,
      fill: '#2D2926',
      text: l,
      height: size * 1.2,
    }));
    const life = o.dates && lifespan(p);
    if (life) rows.push({ size: 12, weight: 400, fill: '#5E5954', text: life, height: 16 });
    const clan = String(p.metadata?.clan ?? '').trim();
    if (o.clans && clan) {
      const [short] = wrap(clan, 10, 500, CARD_W - 20, 1);
      rows.push({ size: 10, weight: 500, fill: '#6B665E', text: short, height: 14 });
    }
    // The text stands in the middle of what the portrait leaves free.
    const top = o.photos ? BAND_H + 36 : band;
    const free = () => CARD_H - 8 - top - rows.reduce((sum, r) => sum + r.height, 0);
    const note = o.notes && String(p.metadata?.notes || p.bio || '');
    const room = Math.floor(free() / 12);
    for (const l of note && room > 0 ? wrap(note, 9.5, 400, CARD_W - 20, room) : []) {
      rows.push({ size: 9.5, weight: 400, fill: '#6B665E', text: l, height: 12 });
    }
    let line = top + free() / 2;
    for (const r of rows) {
      parts.push(text(cx, line + r.height * 0.76, r.size, r.weight, r.fill, r.text));
      line += r.height;
    }
    out.push(`<g transform="translate(${x} ${y})">${parts.join('')}</g>`);
  }

  const xs = people.map((p) => positions[p.id].x);
  const ys = people.map((p) => positions[p.id].y);
  const x0 = Math.min(...xs, Infinity);
  const y0 = Math.min(...ys, Infinity);
  if (people.length === 0) return { body: '', x: 0, y: 0, width: 400, height: 300 };
  const titleSpace = o.title ? 70 : 0;
  const width = Math.max(...xs) + CARD_W - x0 + MARGIN * 2;
  if (o.title) {
    // A long title is set smaller, down to a size that can still be read, and then cut.
    const title = (size: number) => wrap(o.title!, size, 600, width - MARGIN * 2, 1)[0];
    const size = [34, 28, 22].find((s) => !title(s).endsWith('…')) ?? 18;
    out.push(
      `<text x="${x0 - MARGIN + width / 2}" y="${y0 - MARGIN - 20}" font-family="Playfair Display Variable, Playfair Display, Georgia, serif" font-size="${size}" font-weight="600" fill="#2D2926" text-anchor="middle">${escape(title(size))}</text>`,
    );
  }
  return {
    body: `<g font-family="${FONT}">${out.join('')}</g>`,
    x: x0 - MARGIN,
    y: y0 - MARGIN - titleSpace,
    width,
    height: Math.max(...ys) + CARD_H - y0 + MARGIN * 2 + titleSpace,
  };
}

/** Head and shoulders in a 64 by 64 square, for people without a photo. */
export const FIGURE =
  'M32 13c6.6 0 11 5 11 11.8S38.6 38 32 38s-11-6.4-11-13.2S25.4 13 32 13zM10 64c0-13 8.5-21 17-21.5 1.5 2 3 3 5 3s3.5-1 5-3C45.5 43 54 51 54 64z';

export const accentOf = (gender: string) =>
  gender === 'female' ? '#A65F46' : gender === 'male' ? '#4F7A6B' : '#7D6B3D';

export function sceneToSvg(s: Scene, background?: string): string {
  const bg = background
    ? `<rect x="${s.x}" y="${s.y}" width="${s.width}" height="${s.height}" fill="${background}"/>`
    : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s.width}" height="${s.height}" viewBox="${s.x} ${s.y} ${s.width} ${s.height}">${bg}${s.body}</svg>`;
}

const imageCache = new Map<string, string>();

/** An SVG used as an image can't load anything, so photos have to be inlined first. */
export async function loadImages(family: Family): Promise<Map<string, string>> {
  const urls = [...new Set(family.persons.map((p) => p.avatar_url).filter(Boolean))];
  await Promise.all(
    urls.map(async (url) => {
      if (imageCache.has(url)) return;
      if (url.startsWith('data:')) return void imageCache.set(url, url);
      try {
        const res = await fetch(mediaUrl(url), { credentials: 'include' });
        if (!res.ok) return;
        const blob = await res.blob();
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.addEventListener('load', () => resolve(reader.result as string));
          reader.addEventListener('error', () => reject(reader.error));
          reader.readAsDataURL(blob);
        });
        imageCache.set(url, data);
      } catch {
        // A photo that can't be read falls back to initials.
      }
    }),
  );
  return imageCache;
}

const MAX_SIDE = 12_000;

/** Paints a region of the scene (in scene units) to a canvas `pixels` wide. */
export async function paint(
  scene: Scene,
  region: { x: number; y: number; width: number; height: number },
  scale: number,
): Promise<HTMLCanvasElement> {
  const safe = Math.min(scale, MAX_SIDE / region.width, MAX_SIDE / region.height);
  const svg = sceneToSvg({ ...scene, ...region })
    .replace(/width="[\d.]+"/, `width="${region.width * safe}"`)
    .replace(/height="[\d.]+"/, `height="${region.height * safe}"`);
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(region.width * safe);
    canvas.height = Math.round(region.height * safe);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function download(data: Blob | string, name: string, type = 'text/plain') {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

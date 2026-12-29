import type { Scene } from './scene';

export const PAPER = {
  a4: { label: 'A4 (210 × 297 mm)', w: 210, h: 297 },
  letter: { label: 'US Letter (8.5 × 11 in)', w: 215.9, h: 279.4 },
  legal: { label: 'US Legal (8.5 × 14 in)', w: 215.9, h: 355.6 },
  tabloid: { label: 'Tabloid (11 × 17 in)', w: 279.4, h: 431.8 },
  a3: { label: 'A3 (297 × 420 mm)', w: 297, h: 420 },
  a2: { label: 'A2 (420 × 594 mm)', w: 420, h: 594 },
  a1: { label: 'A1 (594 × 841 mm)', w: 594, h: 841 },
  a0: { label: 'A0 (841 × 1189 mm)', w: 841, h: 1189 },
  p18x24: { label: 'Poster 18 × 24 in', w: 457.2, h: 609.6 },
  p24x36: { label: 'Poster 24 × 36 in', w: 609.6, h: 914.4 },
} as const;

export type PrintSetup = {
  paper: keyof typeof PAPER;
  landscape: boolean;
  margin: number;
  /** Strip kept in common between neighbours, so they can be taped together. */
  overlap: number;
  cols: number;
  rows: number;
};

export type Page = {
  /** Printable area of this sheet, in scene units. */
  region: { x: number; y: number; width: number; height: number };
  col: number;
  row: number;
};

/** Splits the scene over cols × rows sheets, as large as fits. All paper sizes are in mm. */
export function paginate(scene: Pick<Scene, 'x' | 'y' | 'width' | 'height'>, s: PrintSetup) {
  const { w, h } = PAPER[s.paper];
  const paper = s.landscape ? { w: h, h: w } : { w, h };
  const area = { w: paper.w - s.margin * 2, h: paper.h - s.margin * 2 };
  const span = (side: number, count: number) => side * count - s.overlap * (count - 1);
  const scale = Math.min(span(area.w, s.cols) / scene.width, span(area.h, s.rows) / scene.height); // mm per scene unit
  // One direction usually sets the scale; the other may not need every sheet it was given.
  const needed = (size: number, side: number) =>
    Math.max(1, Math.ceil((size * scale - s.overlap) / (side - s.overlap) - 1e-6));
  const cols = Math.min(s.cols, needed(scene.width, area.w));
  const rows = Math.min(s.rows, needed(scene.height, area.h));
  const total = { w: span(area.w, cols), h: span(area.h, rows) };
  // Center the tree on the assembled wall chart.
  const x0 = scene.x - (total.w / scale - scene.width) / 2;
  const y0 = scene.y - (total.h / scale - scene.height) / 2;
  const pages: Page[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      pages.push({
        col,
        row,
        region: {
          x: x0 + (col * (area.w - s.overlap)) / scale,
          y: y0 + (row * (area.h - s.overlap)) / scale,
          width: area.w / scale,
          height: area.h / scale,
        },
      });
    }
  }
  return { paper, area, scale, pages, cols, rows };
}

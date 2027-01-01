import { useTheme } from '@workspace/ui/components/theme-provider';
import { DownloadIcon, FanIcon } from 'lucide-react';
import { useRef, useState } from 'react';

import { useTree } from '@/hooks/use-tree';
import type { Person } from '@/lib/api';
import { lifespan } from '@/lib/dates';
import { isPhone } from '@/lib/device';
import { lineageOf, nameOf, shorten } from '@/lib/family';
import { accentOf, download } from '@/lib/scene';

import { Empty, inputClass, SoftButton } from './ui';

const CENTER = 70;
const RING = 92;
const START = -200;
const SWEEP = 220;

const point = (r: number, degrees: number) => {
  const a = (degrees * Math.PI) / 180;
  return [r * Math.cos(a), r * Math.sin(a)].map((n) => n.toFixed(2)).join(' ');
};

/** How many letters fit across the circle in the middle. */
const CENTER_FIT = 13;

/** Ancestors as rings around one person: parents, grandparents, great-grandparents… */
export function FanChart({
  root,
  onPerson,
}: {
  root: string | null;
  onPerson: (id: string) => void;
}) {
  const { family, people } = useTree();
  const { theme } = useTheme();
  const dark =
    theme === 'dark' ||
    (theme === 'system' &&
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  const palette = dark
    ? {
        empty: '#322f2a',
        stroke: '#141310',
        ink: '#f5f2e9',
        ink2: '#c9c3b8',
        center: '#23211d',
        arc: 0.26,
        emptyOpacity: 0.65,
      }
    : {
        empty: '#eceae1',
        stroke: '#fff',
        ink: '#2d2926',
        ink2: '#5e5954',
        center: '#fff',
        arc: 0.16,
        emptyOpacity: 0.35,
      };
  const svg = useRef<SVGSVGElement>(null);
  // Default to someone at the bottom of the longest line, whose fan is the fullest.
  const [picked, setPicked] = useState(
    () =>
      root ??
      people.reduce<{ id: string; n: number } | null>((best, p) => {
        const n = family.ancestors(p.id).size;
        return best && best.n >= n ? best : { id: p.id, n };
      }, null)?.id ??
      '',
  );
  const [rings, setRings] = useState(() => (isPhone() ? 3 : 4));
  const person = family.byId.get(picked);
  if (!person) {
    return (
      <Empty icon={FanIcon} title="Nobody to chart yet">
        Add a person and their parents to see their ancestors fan out.
      </Empty>
    );
  }

  const parentsOf = (p: Person | null): [Person | null, Person | null] => {
    if (!p) return [null, null];
    const all = family.parents(p.id);
    const birth = all.filter((l) => lineageOf(l.rel.type) === 'birth');
    const line = (birth.length > 0 ? birth : all).map((l) => l.person);
    const father = line.find((x) => x.gender === 'male') ?? line.find((x) => x.gender !== 'female');
    return [father ?? null, line.find((x) => x !== father) ?? null];
  };
  const generations: (Person | null)[][] = [[person]];
  for (let g = 1; g <= rings; g++) generations.push(generations[g - 1].flatMap(parentsOf));

  const size = CENTER + RING * rings + 10;
  const height = size + CENTER + RING * rings * Math.sin((20 * Math.PI) / 180) + 10;
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 p-4">
        <div className="w-56">
          <select
            aria-label="Center person"
            value={picked}
            onChange={(e) => setPicked(e.target.value)}
            className={inputClass}
          >
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {nameOf(p)}
              </option>
            ))}
          </select>
        </div>
        <label className="text-ink-2 flex items-center gap-2 text-sm">
          Generations
          <input
            type="range"
            min={2}
            max={6}
            value={rings}
            onChange={(e) => setRings(+e.target.value)}
            className="accent-brand"
          />
          {rings}
        </label>
        <SoftButton
          className="ml-auto"
          onClick={() =>
            download(
              new XMLSerializer().serializeToString(svg.current!),
              `${nameOf(person)} ancestors.svg`,
              'image/svg+xml',
            )
          }
        >
          <DownloadIcon className="size-4" /> SVG
        </SoftButton>
      </div>
      {/* Shrunk to a phone's width the names can't be read, so there it scrolls sideways. */}
      <div
        ref={(el) => {
          if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
        }}
        className="flex min-h-0 flex-1 overflow-x-auto"
      >
        <svg
          ref={svg}
          role="img"
          aria-label={`Ancestors of ${nameOf(person)}`}
          viewBox={`${-size} ${-size} ${size * 2} ${height}`}
          className="h-full w-full shrink-0 p-2 max-md:w-[640px]"
          fontFamily="Inter Variable, Inter, sans-serif"
        >
          {generations.slice(1).map((ring, g) => {
            const step = SWEEP / ring.length;
            const inner = CENTER + RING * g;
            const outer = inner + RING;
            return ring.map((p, i) => {
              const a = START + i * step;
              const mid = a + step / 2;
              const large = step > 180 ? 1 : 0;
              // Narrow slices read outward along the radius, wide ones follow the ring.
              const radial = step * (Math.PI / 180) * inner < 90;
              const flip = mid < -90;
              const r = (inner + outer) / 2;
              const turn = radial ? mid + (flip ? 180 : 0) : mid + 90;
              const room = radial ? RING - 12 : step * (Math.PI / 180) * r - 14;
              const font = radial
                ? Math.min(11, Math.max(5, step * (Math.PI / 180) * inner * 0.42))
                : 12;
              const fit = Math.max(3, Math.floor(room / (font * 0.56)));
              const name = p ? nameOf(p) : '';
              const label = shorten(name, fit);
              const years = p ? lifespan(p) : '';
              const twoLines = years && (!radial || font >= 9) && years.length <= fit + 2;
              return (
                <g
                  key={`${g}-${i}`}
                  onClick={() => p && onPerson(p.id)}
                  className={p ? 'cursor-pointer hover:opacity-80' : ''}
                >
                  <title>{p ? `${name} ${years}` : 'Not known'}</title>
                  <path
                    d={`M ${point(inner, a)} L ${point(outer, a)} A ${outer} ${outer} 0 ${large} 1 ${point(outer, a + step)} L ${point(inner, a + step)} A ${inner} ${inner} 0 ${large} 0 ${point(inner, a)} Z`}
                    fill={p ? accentOf(p.gender) : palette.empty}
                    fillOpacity={p ? palette.arc + 0.04 * (g % 2) : palette.emptyOpacity}
                    stroke={palette.stroke}
                    strokeWidth={2}
                  />
                  {p && (
                    <g
                      transform={`translate(${point(r, mid)}) rotate(${turn})`}
                      textAnchor="middle"
                    >
                      <text
                        y={twoLines ? -1 : font * 0.35}
                        fontSize={font}
                        fontWeight={600}
                        fill={palette.ink}
                      >
                        {label}
                      </text>
                      {twoLines && (
                        <text y={font + 1} fontSize={font * 0.82} fill={palette.ink2}>
                          {years}
                        </text>
                      )}
                    </g>
                  )}
                </g>
              );
            });
          })}
          <g>
            <title>{`${nameOf(person)} ${lifespan(person)}`.trim()}</title>
            <circle
              r={CENTER - 3}
              fill={palette.center}
              stroke={accentOf(person.gender)}
              strokeWidth={2}
            />
            <text textAnchor="middle" fontSize={13} fontWeight={600} fill={palette.ink} y={-4}>
              {shorten(person.first_name || nameOf(person), CENTER_FIT)}
            </text>
            <text textAnchor="middle" fontSize={13} fontWeight={600} fill={palette.ink} y={12}>
              {person.first_name && shorten(person.last_name, CENTER_FIT)}
            </text>
            <text textAnchor="middle" fontSize={10} fill={palette.ink2} y={28}>
              {lifespan(person)}
            </text>
          </g>
        </svg>
      </div>
    </div>
  );
}

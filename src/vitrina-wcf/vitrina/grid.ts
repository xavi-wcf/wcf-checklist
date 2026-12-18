import type { Layout, Size } from './types';

export const sizeOf = (l: Layout, id: string): Size => l.sizes[id] ?? [1, 1];
export const key = (r: number, c: number) => `${r},${c}`;

export type PlaceResult =
  | { ok: true }
  | { ok: false; why: 'bounds' | 'height' | 'off' | 'collision'; blocker?: string };

/** Mapa "fila,col" -> figureId de los slots ocupados en una balda. */
export function occupancy(l: Layout, sid: string, exclude?: string): Record<string, string> {
  const m: Record<string, string> = {};
  for (const [fid, p] of Object.entries(l.placements)) {
    if (p.s !== sid || fid === exclude) continue;
    const [w, h] = sizeOf(l, fid);
    for (let r = p.r; r < p.r + h; r++) for (let c = p.c; c < p.c + w; c++) m[key(r, c)] = fid;
  }
  return m;
}

export function canPlace(l: Layout, sid: string, id: string, r: number, c: number, size?: Size): PlaceResult {
  const s = l.shelves.find(x => x.id === sid);
  if (!s) return { ok: false, why: 'bounds' };
  const [w, h] = size ?? sizeOf(l, id);
  if (r < 1 || c < 1 || c + w - 1 > s.cols) return { ok: false, why: 'bounds' };
  if (r + h - 1 > s.rows) return { ok: false, why: h > 1 ? 'height' : 'bounds' };
  const occ = occupancy(l, sid, id);
  for (let y = r; y < r + h; y++)
    for (let x = c; x < c + w; x++) {
      const k = key(y, x);
      if (s.off.includes(k)) return { ok: false, why: 'off' };
      if (occ[k]) return { ok: false, why: 'collision', blocker: occ[k] };
    }
  return { ok: true };
}

/** Primer hueco libre, empezando por la fila del fondo. */
export function firstFit(l: Layout, id: string, minRow = 1) {
  for (const s of l.shelves)
    for (let r = s.rows; r >= minRow; r--)
      for (let c = 1; c <= s.cols; c++) if (canPlace(l, s.id, id, r, c).ok) return { s: s.id, r, c };
  return null;
}

/** Saca de las baldas las figuras que ya no caben tras cambiar filas/columnas. */
export function evictOutOfBounds(l: Layout, sid: string): { layout: Layout; evicted: number } {
  const s = l.shelves.find(x => x.id === sid);
  if (!s) return { layout: l, evicted: 0 };
  const placements = { ...l.placements };
  let evicted = 0;
  for (const [fid, p] of Object.entries(placements)) {
    if (p.s !== sid) continue;
    const [w, h] = sizeOf(l, fid);
    if (p.r + h - 1 > s.rows || p.c + w - 1 > s.cols) {
      delete placements[fid];
      evicted++;
    }
  }
  return { layout: { ...l, placements }, evicted };
}

import type { Layout, Placement, Size } from './types';

export const sizeOf = (l: Layout, id: string): Size => l.sizes[id] ?? [1, 1];
export const key = (r: number, c: number) => `${r},${c}`;
/** Contenedor: ocupa su área pero deja meter figuras dentro (p. ej. la casa de Goku). */
export const isContainer = (l: Layout, id: string) => l.containers.includes(id);

export type PlaceResult =
  | { ok: true }
  | { ok: false; why: 'bounds' | 'height' | 'off' | 'collision'; blocker?: string };

type Kind = 'normal' | 'container' | 'all';

/** Mapa "fila,col" -> figureId de los slots ocupados en una balda, por figuras normales, contenedores o todas. */
export function occupancy(l: Layout, sid: string, exclude?: string, kind: Kind = 'all'): Record<string, string> {
  const m: Record<string, string> = {};
  for (const [fid, p] of Object.entries(l.placements)) {
    if (p.s !== sid || fid === exclude) continue;
    const cont = isContainer(l, fid);
    if ((kind === 'normal' && cont) || (kind === 'container' && !cont)) continue;
    const [w, h] = sizeOf(l, fid);
    for (let r = p.r; r < p.r + h; r++) for (let c = p.c; c < p.c + w; c++) if (!m[key(r, c)] || !cont) m[key(r, c)] = fid;
  }
  return m;
}

/** Slots bloqueados dentro de los contenedores de una balda: "fila,col" absoluto -> id del contenedor. */
export function containerBlocked(l: Layout, sid: string): Record<string, string> {
  const m: Record<string, string> = {};
  for (const cid of l.containers) {
    const p = l.placements[cid];
    if (!p || p.s !== sid) continue;
    const [w, h] = sizeOf(l, cid);
    for (const rel of l.blocked[cid] ?? []) {
      const [dr, dc] = rel.split(',').map(Number);
      if (dr < h && dc < w) m[key(p.r + dr, p.c + dc)] = cid;
    }
  }
  return m;
}

/**
 * Figura normal: no puede chocar con otras figuras normales (sí puede ir dentro de un contenedor).
 * Contenedor: no puede chocar con otros contenedores (las figuras normales que cubra quedan "dentro").
 */
export function canPlace(l: Layout, sid: string, id: string, r: number, c: number, size?: Size, asContainer?: boolean): PlaceResult {
  const s = l.shelves.find(x => x.id === sid);
  if (!s) return { ok: false, why: 'bounds' };
  const [w, h] = size ?? sizeOf(l, id);
  if (r < 1 || c < 1 || c + w - 1 > s.cols) return { ok: false, why: 'bounds' };
  if (r + h - 1 > s.rows) return { ok: false, why: h > 1 ? 'height' : 'bounds' };
  const cont = asContainer ?? isContainer(l, id);
  const occ = occupancy(l, sid, id, cont ? 'container' : 'normal');
  const cb = cont ? {} : containerBlocked(l, sid);
  for (let y = r; y < r + h; y++)
    for (let x = c; x < c + w; x++) {
      const k = key(y, x);
      if (s.off.includes(k) || cb[k]) return { ok: false, why: 'off' };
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

/** Figuras normales que están enteras dentro del área de un contenedor. */
export function insideOf(l: Layout, containerId: string): string[] {
  const cp = l.placements[containerId];
  if (!cp) return [];
  const [cw, ch] = sizeOf(l, containerId);
  return Object.entries(l.placements)
    .filter(([fid, p]) => {
      if (fid === containerId || p.s !== cp.s || isContainer(l, fid)) return false;
      const [w, h] = sizeOf(l, fid);
      return p.r >= cp.r && p.c >= cp.c && p.r + h <= cp.r + ch && p.c + w <= cp.c + cw;
    })
    .map(([fid]) => fid);
}

/** Mueve un contenedor y arrastra con él las figuras que tiene dentro. */
export function moveContainer(l: Layout, id: string, sid: string, r: number, c: number): { ok: true; layout: Layout } | { ok: false; res: PlaceResult } {
  const old = l.placements[id];
  const inner = insideOf(l, id);
  const placements: Record<string, Placement> = { ...l.placements };
  inner.forEach(fid => delete placements[fid]);
  let tmp: Layout = { ...l, placements };
  const res = canPlace(tmp, sid, id, r, c);
  if (!res.ok) return { ok: false, res };
  tmp.placements[id] = { s: sid, r, c };
  if (old) {
    const dr = r - old.r, dc = c - old.c;
    for (const fid of inner) {
      const p = l.placements[fid];
      const np = { s: sid, r: p.r + dr, c: p.c + dc };
      const rr = canPlace(tmp, sid, fid, np.r, np.c);
      if (!rr.ok) return { ok: false, res: rr };
      tmp = { ...tmp, placements: { ...tmp.placements, [fid]: np } };
    }
  }
  return { ok: true, layout: tmp };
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

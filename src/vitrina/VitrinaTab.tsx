import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as RPointerEvent, type ReactNode } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { useVitrina, type CatSeries } from './useVitrina';
import { canPlace, containerBlocked, evictOutOfBounds, firstFit, isContainer, key, moveContainer, occupancy, sizeOf, type PlaceResult } from './grid';
import { isExtra, type CatalogFigure, type Extra, type Layout, type Size, type Status } from './types';
import './vitrina.css';

const SIZES: Size[] = [[1, 1], [2, 1], [3, 1], [1, 2], [2, 2], [3, 2]];
const POOL_LIMIT = 300;

type Props = {
  supabase: SupabaseClient;
  userId: string;
  data: CatSeries[];
  owned: Set<number>;
  wishlist: Set<number>;
  standalone?: boolean;
  /** El ImageUploader de la app (recorte + subida a R2), para la foto de las figuras extra */
  renderImageUploader?: (currentUrl: string, onUploaded: (url: string) => void) => ReactNode;
  /** Abre la herramienta de sagas (admin) */
  onOpenSagas?: () => void;
};
type ExtraForm = { id: string; isNew: boolean; name: string; brand: string; image: string; size: Size; container: boolean; saga: string };

/** Selector libre de ancho × alto (para piezas grandes tipo 5×3) */
function SizeSelects({ size, onChange }: { size: Size; onChange: (s: Size) => void }) {
  return (
    <div className="vit-custom">
      <label>
        Ancho
        <select value={size[0]} onChange={e => onChange([Number(e.target.value), size[1]])}>
          {Array.from({ length: 12 }, (_, i) => (
            <option key={i + 1}>{i + 1}</option>
          ))}
        </select>
      </label>
      <label>
        Alto
        <select value={size[1]} onChange={e => onChange([size[0], Number(e.target.value)])}>
          {Array.from({ length: 8 }, (_, i) => (
            <option key={i + 1}>{i + 1}</option>
          ))}
        </select>
      </label>
    </div>
  );
}
type Filter = 'all' | Status | 'extra';
type Target = { kind: 'cell'; s: string; r: number; c: number; res: PlaceResult } | { kind: 'pool' } | null;
type Preview = { s: string; row: string; col: string; ok: boolean } | null;
type Drag = { id: string; x: number; y: number; moved: boolean; target: Target; el: HTMLElement };

export default function VitrinaTab({ supabase, userId, data, owned, wishlist, standalone, renderImageUploader, onOpenSagas }: Props) {
  const { loading, error, catalog, status, layout, setLayout, save, reload, sagas } = useVitrina(supabase, userId, data, owned, wishlist);

  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [franchise, setFranchise] = useState('');
  const [sagaFilter, setSagaFilter] = useState('');
  const [showResin, setShowResin] = useState(true);
  const [offMode, setOffMode] = useState(false);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [toast, setToast] = useState<{ msg: string; ok?: boolean } | null>(null);
  const [preview, setPreview] = useState<Preview>(null);
  const [overPool, setOverPool] = useState(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [elsewhere, setElsewhere] = useState(false);
  const [extraForm, setExtraForm] = useState<ExtraForm | null>(null);
  const [confirmExtraDel, setConfirmExtraDel] = useState(false);

  const ghostRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const layoutRef = useRef<Layout | null>(layout);
  const nameOf = (id: string) => catalog.get(id)?.name ?? id;
  const why = (res: PlaceResult) =>
    res.ok
      ? ''
      : res.why === 'collision'
        ? `Choca con ${nameOf(res.blocker ?? '')}`
        : res.why === 'height'
          ? 'No hay escalón detrás para su altura'
          : res.why === 'off'
            ? 'Hay un slot no usable'
            : 'Se sale de la balda';
  const whyRef = useRef(why);
  useEffect(() => {
    layoutRef.current = layout;
    whyRef.current = why;
  });

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(t);
  }, [toast]);

  // ---------- drag & drop con pointer events (ratón y táctil) ----------
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current;
      const l = layoutRef.current;
      if (!d || !l) return;
      if (!d.moved) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
        d.moved = true;
        setDraggingId(d.id);
        setMenu(null);
      }
      e.preventDefault();
      const g = ghostRef.current;
      if (g) {
        g.style.left = `${e.clientX}px`;
        g.style.top = `${e.clientY}px`;
      }
      const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
      const cell = under?.closest<HTMLElement>('.vit-cell');
      if (cell) {
        const s = l.shelves.find(x => x.id === cell.dataset.s);
        if (!s) return;
        const [w, h] = sizeOf(l, d.id);
        const r = Number(cell.dataset.r);
        const c = Number(cell.dataset.c) - Math.floor((w - 1) / 2);
        const res = canPlace(l, s.id, d.id, r, c);
        d.target = { kind: 'cell', s: s.id, r, c, res };
        const c0 = Math.max(1, c), cR = Math.min(s.cols, c + w - 1), rT = Math.min(s.rows, r + h - 1);
        const pv = { s: s.id, row: `${s.rows - rT + 1} / span ${rT - r + 1}`, col: `${c0 + 1} / span ${cR - c0 + 1}`, ok: res.ok };
        setPreview(p => (p && p.s === pv.s && p.row === pv.row && p.col === pv.col && p.ok === pv.ok ? p : pv));
        setOverPool(false);
      } else if (under?.closest('.vit-pool')) {
        d.target = { kind: 'pool' };
        setPreview(null);
        setOverPool(true);
      } else {
        d.target = null;
        setPreview(null);
        setOverPool(false);
      }
    };
    const finish = (cancel: boolean) => {
      const d = drag.current;
      drag.current = null;
      if (!d) return;
      if (!d.moved) {
        if (!cancel) {
          const b = d.el.getBoundingClientRect();
          setConfirmExtraDel(false);
          setMenu({ id: d.id, x: b.left, y: b.bottom });
        }
        return;
      }
      setDraggingId(null);
      setPreview(null);
      setOverPool(false);
      const t = d.target;
      if (cancel || !t) return;
      if (t.kind === 'pool') {
        setLayout(l => {
          if (!l || !l.placements[d.id]) return l;
          const placements = { ...l.placements };
          delete placements[d.id];
          return { ...l, placements };
        });
      } else if (layoutRef.current && isContainer(layoutRef.current, d.id)) {
        // el contenedor se mueve con las figuras que tiene dentro
        const mv = moveContainer(layoutRef.current, d.id, t.s, t.r, t.c);
        if (mv.ok) setLayout(mv.layout);
        else setToast({ msg: whyRef.current(mv.res) });
      } else if (t.res.ok) {
        setLayout(l => (l ? { ...l, placements: { ...l.placements, [d.id]: { s: t.s, r: t.r, c: t.c } } } : l));
      } else {
        setToast({ msg: whyRef.current(t.res) });
      }
    };
    const onUp = () => finish(false);
    const onCancel = () => finish(true);
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('.vit-menu')) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    document.addEventListener('pointermove', onMove, { passive: false });
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [setLayout]);

  const startDrag = (e: RPointerEvent<HTMLElement>, id: string) => {
    if (e.button > 0) return;
    drag.current = { id, x: e.clientX, y: e.clientY, moved: false, target: null, el: e.currentTarget };
  };

  // ---------- datos derivados ----------
  const available = useMemo(
    () =>
      [...status.entries()]
        .filter(([id]) => catalog.has(id))
        .map(([id, st]) => ({ fig: catalog.get(id) as CatalogFigure, st }))
        .sort((a, b) => a.fig.franchise.localeCompare(b.fig.franchise) || a.fig.set.localeCompare(b.fig.set)),
    [status, catalog],
  );
  const franchises = useMemo(() => [...new Set(available.map(a => a.fig.franchise))].sort(), [available]);
  // Todas las sagas definidas (para asignar saga a una figura extra), por franquicia y orden
  const allSagas = useMemo(() => [...sagas.values()].sort((a, b) => a.franchise.localeCompare(b.franchise) || a.order - b.order), [sagas]);
  // Sagas con figuras de tu colección (de la franquicia elegida, si hay una), en orden cronológico
  const sagaOptions = useMemo(() => {
    const ids = new Set(
      available.filter(a => a.fig.saga && (!franchise || a.fig.franchise === franchise) && (showResin || !a.fig.resin)).map(a => a.fig.saga as string),
    );
    return [...ids]
      .map(id => sagas.get(id))
      .filter((s): s is NonNullable<typeof s> => !!s)
      .sort((a, b) => a.franchise.localeCompare(b.franchise) || a.order - b.order);
  }, [available, franchise, sagas, showResin]);

  if (elsewhere)
    return (
      <div className="vit vit-msg">
        La vitrina está abierta en otra ventana.
        <br />
        <button onClick={() => { setElsewhere(false); reload(); }}>Mostrarla aquí</button>
      </div>
    );
  if (loading) return <div className="vit vit-msg">Cargando vitrina…</div>;
  if (error || !layout) return <div className="vit vit-msg">Error al cargar: {error ?? 'sin datos'}</div>;

  const ql = q.trim().toLowerCase();
  const matches = (f: CatalogFigure) =>
    (!ql || f.name.toLowerCase().includes(ql) || f.set.toLowerCase().includes(ql)) && (!sagaFilter || f.saga === sagaFilter);
  const highlighting = !!ql || !!sagaFilter;
  const pool = available.filter(
    a =>
      !layout.placements[a.fig.id] &&
      (filter === 'all' || (filter === 'extra' ? isExtra(a.fig.id) : a.st === filter)) &&
      (!franchise || a.fig.franchise === franchise) &&
      (showResin || !a.fig.resin) &&
      matches(a.fig),
  );
  const pendingTotal = available.filter(a => !layout.placements[a.fig.id]).length;
  const orphans = Object.keys(layout.placements).filter(id => !status.has(id) || !catalog.has(id));
  const where = ql
    ? available
        .filter(a => matches(a.fig))
        .slice(0, 6)
        .map(a => {
          const p = layout.placements[a.fig.id];
          const s = p && layout.shelves.find(x => x.id === p.s);
          return `${a.fig.name} → ${s ? `${s.name}, fila ${p.r}, slot ${p.c}` : 'sin colocar'}`;
        })
    : [];

  // ---------- acciones ----------
  const update = (fn: (l: Layout) => Layout) => setLayout(l => (l ? fn(l) : l));

  const updateShelf = (sid: string, patch: Partial<Layout['shelves'][number]>) => {
    let evicted = 0;
    update(l => {
      const shelves = l.shelves.map(s => {
        if (s.id !== sid) return s;
        const n = { ...s, ...patch };
        n.off = n.off.filter(k => {
          const [r, c] = k.split(',').map(Number);
          return r <= n.rows && c <= n.cols;
        });
        return n;
      });
      const res = evictOutOfBounds({ ...l, shelves }, sid);
      evicted = res.evicted;
      return res.layout;
    });
    setTimeout(() => evicted && setToast({ msg: `${evicted} figura${evicted > 1 ? 's vuelven' : ' vuelve'} a la lista` }));
  };

  const toggleOff = (sid: string, r: number, c: number) => {
    if (!offMode) return;
    const k = key(r, c);
    if (occupancy(layout, sid, undefined, 'normal')[k]) return; // hay una figura encima
    const cid = occupancy(layout, sid, undefined, 'container')[k];
    if (cid) {
      // slot dentro de un contenedor: el bloqueo se guarda relativo al contenedor y se mueve con él
      const p = layout.placements[cid];
      const rel = `${r - p.r},${c - p.c}`;
      update(l => {
        const cur = l.blocked[cid] ?? [];
        return { ...l, blocked: { ...l.blocked, [cid]: cur.includes(rel) ? cur.filter(x => x !== rel) : [...cur, rel] } };
      });
      return;
    }
    update(l => ({
      ...l,
      shelves: l.shelves.map(s => (s.id === sid ? { ...s, off: s.off.includes(k) ? s.off.filter(x => x !== k) : [...s.off, k] } : s)),
    }));
  };

  const setSize = (id: string, size: Size) => {
    const p = layout.placements[id];
    if (p) {
      const res = canPlace(layout, p.s, id, p.r, p.c, size);
      if (!res.ok) return setToast({ msg: `Con ${size[0]}×${size[1]} no cabe aquí: ${why(res).toLowerCase()}` });
    }
    update(l => {
      const sizes = { ...l.sizes };
      if (size[0] === 1 && size[1] === 1) delete sizes[id];
      else sizes[id] = size;
      return { ...l, sizes };
    });
  };

  const toggleContainer = (id: string) => {
    const on = !isContainer(layout, id);
    const p = layout.placements[id];
    if (p) {
      const res = canPlace(layout, p.s, id, p.r, p.c, undefined, on);
      if (!res.ok)
        return setToast({ msg: on ? `No puede ser contenedor aquí: ${why(res).toLowerCase()}` : 'Primero saca las figuras que tiene dentro' });
    }
    update(l => ({ ...l, containers: on ? [...l.containers, id] : l.containers.filter(x => x !== id) }));
  };

  const unplace = (ids: string[]) =>
    update(l => {
      const placements = { ...l.placements };
      ids.forEach(id => delete placements[id]);
      return { ...l, placements };
    });

  const autoPlace = (ids: string[]) => {
    let n = 0, k = 0;
    update(l => {
      let cur = l;
      for (const id of ids) {
        const p = firstFit(cur, id);
        if (p) {
          cur = { ...cur, placements: { ...cur.placements, [id]: p } };
          n++;
        } else k++;
      }
      return cur;
    });
    setTimeout(() => setToast(n ? { msg: `${n} colocadas${k ? `, ${k} no caben` : ''}`, ok: true } : { msg: 'No queda hueco' }));
  };

  const addShelf = () =>
    update(l => ({
      ...l,
      shelves: [...l.shelves, { id: `b${Date.now()}`, name: `Balda ${l.shelves.length + 1}`, rows: 4, cols: 15, off: [] }],
    }));

  const deleteShelf = (sid: string) => {
    if (confirmDel !== sid) return setConfirmDel(sid);
    setConfirmDel(null);
    update(l => {
      const placements = Object.fromEntries(Object.entries(l.placements).filter(([, p]) => p.s !== sid));
      return { ...l, shelves: l.shelves.filter(s => s.id !== sid), placements };
    });
  };

  const openExtraForm = (id?: string) => {
    const x = id ? layout.extras.find(e => e.id === id) : undefined;
    setExtraForm(
      x
        ? { id: x.id, isNew: false, name: x.name, brand: x.brand, image: x.image, size: sizeOf(layout, x.id), container: isContainer(layout, x.id), saga: x.saga ?? '' }
        : { id: `x-${Date.now()}`, isNew: true, name: '', brand: '', image: '', size: [1, 1], container: false, saga: '' },
    );
    setMenu(null);
  };

  const saveExtra = () => {
    if (!extraForm || !extraForm.name.trim()) return;
    const id = extraForm.id;
    const item: Extra = { id, name: extraForm.name.trim(), brand: extraForm.brand.trim(), image: extraForm.image };
    if (extraForm.saga) item.saga = extraForm.saga;
    let size = extraForm.size;
    let cont = extraForm.container;
    const p = layout.placements[id];
    if (p && !canPlace(layout, p.s, id, p.r, p.c, size, cont).ok) {
      size = sizeOf(layout, id);
      cont = isContainer(layout, id);
      setToast({ msg: 'Guardada, pero el tamaño o el modo contenedor no cabían en su sitio: se mantienen los anteriores' });
    }
    update(l => {
      const exists = l.extras.some(x => x.id === id);
      // si la foto terminó de subirse después de guardar, no la pisamos con una vacía
      const prev = l.extras.find(x => x.id === id);
      if (prev && !item.image && prev.image) item.image = prev.image;
      const extras = exists ? l.extras.map(x => (x.id === id ? item : x)) : [...l.extras, item];
      const sizes = { ...l.sizes };
      if (size[0] === 1 && size[1] === 1) delete sizes[id];
      else sizes[id] = size;
      const containers = cont ? [...new Set([...l.containers, id])] : l.containers.filter(x => x !== id);
      return { ...l, extras, sizes, containers };
    });
    setExtraForm(null);
  };

  // La subida puede acabar después de pulsar Guardar: la foto se aplica igualmente a la figura
  const onExtraImage = (id: string, url: string) => {
    setExtraForm(f => (f && f.id === id ? { ...f, image: url } : f));
    update(l => (l.extras.some(x => x.id === id) ? { ...l, extras: l.extras.map(x => (x.id === id ? { ...x, image: url } : x)) } : l));
  };

  const deleteExtra = (id: string) => {
    if (!confirmExtraDel) return setConfirmExtraDel(true);
    setConfirmExtraDel(false);
    update(l => {
      const placements = { ...l.placements };
      const sizes = { ...l.sizes };
      delete placements[id];
      delete sizes[id];
      return { ...l, extras: l.extras.filter(x => x.id !== id), containers: l.containers.filter(x => x !== id), placements, sizes };
    });
    setMenu(null);
  };

  const menuFig = menu && catalog.get(menu.id);
  const menuPos = menu
    ? {
        left: Math.min(window.innerWidth - 250, Math.max(8, menu.x)),
        top: menu.y + 400 > window.innerHeight ? Math.max(8, menu.y - 440) : menu.y + 6,
      }
    : undefined;
  const dragFig = draggingId ? catalog.get(draggingId) : undefined;

  return (
    <div className={`vit${standalone ? ' standalone' : ''}${draggingId ? ' dragging' : ''}${offMode ? ' offmode' : ''}`}>
      <header className="vit-head">
        <h2>
          Mi vitrina <small>Solo admin · {save === 'saving' ? 'guardando…' : save === 'saved' ? 'guardado' : save === 'error' ? 'error al guardar' : ''}</small>
        </h2>
        <div className="vit-tools">
          <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Personaje" aria-label="Buscar personaje" />
          <button className={offMode ? 'on' : ''} onClick={() => setOffMode(m => !m)} title="Clic en slots vacíos para marcarlos como no usables">
            Slots no usables
          </button>
          <button onClick={() => autoPlace(pool.map(a => a.fig.id))} disabled={!pool.length}>
            Colocar las de la lista
          </button>
          <button onClick={addShelf}>+ Balda</button>
          {onOpenSagas && (
            <button onClick={onOpenSagas} title="Asignar y revisar la saga de cada figura">
              Sagas
            </button>
          )}
          {!standalone && (
            <button
              onClick={() => {
                const w = window.open(`${window.location.origin}/?vista=vitrina`, 'wcf-vitrina', 'width=1500,height=950');
                if (w) setElsewhere(true);
                else setToast({ msg: 'El navegador ha bloqueado la ventana: permite ventanas emergentes para wcfchecklist.com' });
              }}
              title="Abrir la vitrina en una ventana aparte, en horizontal"
            >
              Abrir en ventana ↗
            </button>
          )}
        </div>
      </header>
      {where.length > 0 && <div className="vit-where">{where.join('  ·  ')}</div>}
      {orphans.length > 0 && (
        <div className="vit-warn">
          {orphans.length} figura{orphans.length > 1 ? 's' : ''} colocada{orphans.length > 1 ? 's' : ''} ya no está{orphans.length > 1 ? 'n' : ''} en tu colección.{' '}
          <button onClick={() => unplace(orphans)}>Quitarlas de la vitrina</button>
        </div>
      )}

      <div className="vit-main">
        <aside className={`vit-pool${overPool ? ' over' : ''}`} aria-label="Figuras sin colocar">
          <h3>
            Sin colocar <span>({pendingTotal})</span>
          </h3>
          <div className="vit-filters">
            <select value={filter} onChange={e => setFilter(e.target.value as Filter)} aria-label="Estado">
              <option value="all">Posesión y wishlist</option>
              <option value="owned">Solo en posesión</option>
              <option value="wishlist">Solo wishlist</option>
              <option value="extra">Solo figuras extra</option>
            </select>
            <select value={franchise} onChange={e => { setFranchise(e.target.value); setSagaFilter(''); }} aria-label="Franquicia">
              <option value="">Todas las franquicias</option>
              {franchises.map(f => (
                <option key={f}>{f}</option>
              ))}
            </select>
            {sagaOptions.length > 0 && (
              <select value={sagaFilter} onChange={e => setSagaFilter(e.target.value)} aria-label="Saga" title="Filtra la lista y resalta esa saga en las baldas">
                <option value="">Todas las sagas</option>
                {[...new Set(sagaOptions.map(s => `${s.franchise} · ${s.group}`))].map(g => (
                  <optgroup key={g} label={g}>
                    {sagaOptions.filter(s => `${s.franchise} · ${s.group}` === g).map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            )}
            <label className="vit-check">
              <input type="checkbox" checked={showResin} onChange={e => setShowResin(e.target.checked)} />
              Mostrar resinas
            </label>
            <button onClick={() => openExtraForm()} title="Figura que no es WCF: solo existe en la vitrina">
              + Figura extra
            </button>
          </div>
          <div className="vit-list">
            {pool.slice(0, POOL_LIMIT).map(({ fig, st }) => {
              const [w, h] = sizeOf(layout, fig.id);
              return (
                <div key={fig.id} className={`vit-chip ${st}${draggingId === fig.id ? ' lift' : ''}`} onPointerDown={e => startDrag(e, fig.id)} title={`${fig.name} · ${fig.set}`}>
                  {fig.image ? <img src={fig.image} alt="" loading="lazy" draggable={false} /> : <span className="vit-noimg" />}
                  <span className="nm">
                    {fig.name}
                    <small>{fig.set}</small>
                  </span>
                  <span className="sz">
                    {w}×{h}
                    {st === 'wishlist' && <em>wish</em>}
                    {isExtra(fig.id) && <em className="x">extra</em>}
                    {fig.resin && <em className="r">resina</em>}
                  </span>
                </div>
              );
            })}
            {pool.length > POOL_LIMIT && <p className="vit-note">Mostrando {POOL_LIMIT} de {pool.length}. Filtra por franquicia o busca.</p>}
            {!pool.length && <p className="vit-note">{pendingTotal ? 'Ninguna coincide con el filtro.' : 'Todas colocadas.'}</p>}
          </div>
        </aside>

        <section className="vit-cab">
          {layout.shelves.map(s => {
            // Solo cuentan como ocupados los slots con una figura normal encima: el área libre
            // dentro de un contenedor sigue siendo espacio disponible.
            const occ = occupancy(layout, s.id, undefined, 'normal');
            const placed = Object.entries(layout.placements)
              .filter(([id, p]) => p.s === s.id && catalog.has(id))
              .sort(([a], [b]) => Number(isContainer(layout, b)) - Number(isContainer(layout, a)));
            const cb = containerBlocked(layout, s.id);
            const total = s.rows * s.cols;
            const blockedN = s.off.length + Object.keys(cb).length;
            const used = Object.keys(occ).length;
            const free = Math.max(0, total - used - blockedN);
            return (
              <article key={s.id} className="vit-shelf">
                <div className="vit-led" />
                <div className="vit-sh">
                  <input className="vit-sname" value={s.name} onChange={e => updateShelf(s.id, { name: e.target.value })} aria-label="Nombre de la balda" />
                  <label>
                    Filas
                    <select value={s.rows} onChange={e => updateShelf(s.id, { rows: Number(e.target.value) })}>
                      {Array.from({ length: 8 }, (_, i) => (
                        <option key={i + 1}>{i + 1}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Slots por fila
                    <select value={s.cols} onChange={e => updateShelf(s.id, { cols: Number(e.target.value) })}>
                      {Array.from({ length: 40 }, (_, i) => (
                        <option key={i + 1}>{i + 1}</option>
                      ))}
                    </select>
                  </label>
                  <button className={confirmDel === s.id ? 'on' : ''} onClick={() => deleteShelf(s.id)} onBlur={() => setConfirmDel(null)}>
                    {confirmDel === s.id ? '¿Seguro? Pulsa otra vez' : 'Eliminar balda'}
                  </button>
                  <div className="vit-stats">
                    Ocupados <b>{used}</b> de {total} slots · libres <b>{free}</b> · {placed.length} figuras
                    {blockedN ? ` · ${blockedN} no usables` : ''}
                  </div>
                </div>
                <div className="vit-wrap">
                  <div className="vit-grid" style={{ '--cols': s.cols } as CSSProperties}>
                    {Array.from({ length: s.rows }, (_, i) => {
                      const r = i + 1;
                      const dr = s.rows - r + 1;
                      return [
                        <div key={`l${r}`} className="vit-lab" style={{ gridRow: dr }}>
                          {r}
                          {r === s.rows ? <i>fondo</i> : r === 1 ? <i>delante</i> : null}
                        </div>,
                        <div key={`s${r}`} className="vit-step" style={{ gridRow: dr }} />,
                        ...Array.from({ length: s.cols }, (_, j) => {
                          const c = j + 1;
                          return (
                            <div
                              key={`c${r}-${c}`}
                              className={`vit-cell${s.off.includes(key(r, c)) ? ' off' : ''}`}
                              data-s={s.id}
                              data-r={r}
                              data-c={c}
                              style={{ gridRow: dr, gridColumn: c + 1 }}
                              onClick={() => toggleOff(s.id, r, c)}
                            />
                          );
                        }),
                      ];
                    })}
                    {placed.map(([id, p]) => {
                      const f = catalog.get(id) as CatalogFigure;
                      const st = status.get(id) ?? 'gone';
                      const [w, h] = sizeOf(layout, id);
                      const top = s.rows - (p.r + h - 1) + 1;
                      const hl = highlighting ? (matches(f) ? ' hit' : ' dim') : '';
                      const cont = isContainer(layout, id);
                      return (
                        <div
                          key={id}
                          className={`vit-tile ${st}${cont ? ' container' : ''}${hl}${draggingId === id ? ' lift' : ''}`}
                          style={{ gridRow: `${top} / span ${h}`, gridColumn: `${p.c + 1} / span ${w}`, '--w': w, '--hh': h } as CSSProperties}
                          onPointerDown={e => startDrag(e, id)}
                          title={`${f.name} · ${f.set}`}
                        >
                          {h > 1 && !cont && (
                            <em className="vit-cover">
                              tapa fila{h > 2 ? 's' : ''} {Array.from({ length: h - 1 }, (_, k) => p.r + k + 1).join(', ')}
                            </em>
                          )}
                          <div className="vit-body">{f.image ? <img src={f.image} alt={f.name} loading="lazy" draggable={false} /> : <b>{f.name}</b>}</div>
                          {st === 'wishlist' && <small className="vit-badge">wishlist</small>}
                          {st === 'gone' && <small className="vit-badge gone">fuera</small>}
                          {isExtra(id) && <small className="vit-badge extra">extra</small>}
                          {cont && <small className="vit-badge box">contenedor</small>}
                          {(w > 1 || h > 1) && <small className="vit-tag">{w}×{h}</small>}
                        </div>
                      );
                    })}
                    {Object.keys(cb).map(k => {
                      const [r, c] = k.split(',').map(Number);
                      return <div key={`cb${k}`} className="vit-cblock" style={{ gridRow: s.rows - r + 1, gridColumn: c + 1 }} />;
                    })}
                    {preview?.s === s.id && <div className={`vit-preview${preview.ok ? '' : ' bad'}`} style={{ gridRow: preview.row, gridColumn: preview.col }} />}
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      </div>

      {dragFig && (
        <div ref={ghostRef} className="vit-ghost vit-chip">
          {dragFig.image && <img src={dragFig.image} alt="" draggable={false} />}
          <span className="nm">{dragFig.name}</span>
        </div>
      )}

      {menu && menuFig && (
        <div className="vit-menu" style={menuPos} role="dialog" aria-label="Opciones de figura">
          <h4>{menuFig.name}</h4>
          <p>
            {menuFig.set}
            {(() => {
              const p = layout.placements[menu.id];
              const s = p && layout.shelves.find(x => x.id === p.s);
              return s ? ` · ${s.name}, fila ${p.r}, slot ${p.c}` : ' · sin colocar';
            })()}
          </p>
          <div className="vit-sizes">
            {SIZES.map(([w, h]) => {
              const [cw, ch] = sizeOf(layout, menu.id);
              return (
                <button key={`${w}x${h}`} className={cw === w && ch === h ? 'on' : ''} onClick={() => setSize(menu.id, [w, h])} title={`${w} de ancho × ${h} de alto`}>
                  {w}×{h}
                </button>
              );
            })}
          </div>
          <SizeSelects size={sizeOf(layout, menu.id)} onChange={sz => setSize(menu.id, sz)} />
          <label className="vit-check">
            <input type="checkbox" checked={isContainer(layout, menu.id)} onChange={() => toggleContainer(menu.id)} />
            Contenedor: se pueden meter figuras dentro
          </label>
          {layout.placements[menu.id] ? (
            <button onClick={() => { unplace([menu.id]); setMenu(null); }}>Devolver a la lista</button>
          ) : (
            <button onClick={() => { autoPlace([menu.id]); setMenu(null); }}>Colocar en el primer hueco</button>
          )}
          {isExtra(menu.id) && (
            <>
              <button onClick={() => openExtraForm(menu.id)}>Editar figura extra</button>
              <button className={confirmExtraDel ? 'on' : ''} onClick={() => deleteExtra(menu.id)}>
                {confirmExtraDel ? '¿Seguro? Pulsa otra vez' : 'Borrar figura extra'}
              </button>
            </>
          )}
        </div>
      )}

      {extraForm && (
        <div className="vit-modal-bg" onPointerDown={e => e.target === e.currentTarget && setExtraForm(null)}>
          <div className="vit-modal" role="dialog" aria-label="Figura extra">
            <h4>{extraForm.isNew ? 'Nueva figura extra' : 'Editar figura extra'}</h4>
            <p className="vit-note">Solo existe en tu vitrina: no se añade al catálogo de WCF Checklist ni a tu colección.</p>
            <label>
              Nombre
              <input autoFocus value={extraForm.name} onChange={e => setExtraForm({ ...extraForm, name: e.target.value })} placeholder="Ej.: Goku Grandista" />
            </label>
            <label>
              Tipo o marca <span>(opcional)</span>
              <input value={extraForm.brand} onChange={e => setExtraForm({ ...extraForm, brand: e.target.value })} placeholder="Ej.: Banpresto, SH Figuarts" />
            </label>
            {allSagas.length > 0 && (
              <label>
                Saga <span>(opcional)</span>
                <select value={extraForm.saga} onChange={e => setExtraForm({ ...extraForm, saga: e.target.value })}>
                  <option value="">Sin saga</option>
                  {[...new Set(allSagas.map(s => `${s.franchise} · ${s.group}`))].map(g => (
                    <optgroup key={g} label={g}>
                      {allSagas.filter(s => `${s.franchise} · ${s.group}` === g).map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </label>
            )}
            <SizeSelects size={extraForm.size} onChange={size => setExtraForm({ ...extraForm, size })} />
            <label className="vit-check">
              <input type="checkbox" checked={extraForm.container} onChange={e => setExtraForm({ ...extraForm, container: e.target.checked })} />
              Contenedor: se pueden meter figuras dentro (casas, dioramas…)
            </label>
            <div className="vit-upl">
              {renderImageUploader ? (
                renderImageUploader(extraForm.image, url => onExtraImage(extraForm.id, url))
              ) : (
                <label>
                  URL de la foto
                  <input value={extraForm.image} onChange={e => setExtraForm({ ...extraForm, image: e.target.value })} />
                </label>
              )}
            </div>
            <p className="vit-note">{extraForm.image ? 'Foto lista ✓' : 'Sin foto todavía. Espera a que se vea la miniatura antes de guardar.'}</p>
            <div className="vit-row">
              <button type="button" onClick={() => setExtraForm(null)}>
                Cancelar
              </button>
              <button type="button" className="on" disabled={!extraForm.name.trim()} onClick={saveExtra}>
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && <div className={`vit-toast${toast.ok ? ' ok' : ''}`} role="status">{toast.msg}</div>}
    </div>
  );
}

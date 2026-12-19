import { useEffect, useMemo, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emptyLayout, type CatalogFigure, type Layout, type Status } from './types';

// Forma mínima del catálogo que ya carga App.tsx (Series -> sets / groups -> sets -> figures)
export type CatFigure = { id: number; name: string; image?: string; saga?: string };
export type CatSet = { id: number; name: string; figures: CatFigure[] };
export type CatSaga = { id: string; group: string; name: string; order: number };
export type CatSeries = { id: number; name: string; category?: string; sets?: CatSet[]; groups?: { name: string; sets: CatSet[] }[]; sagas?: CatSaga[] };

// Las series de resina se agrupan con su franquicia oficial: "Dragon Ball (Resina)" -> "Dragon Ball"
export const franchiseOf = (name: string) => name.replace(/\s*\((resina|resin)\)\s*$/i, '').trim();

function flattenCatalog(data: CatSeries[]): Map<string, CatalogFigure> {
  const out = new Map<string, CatalogFigure>();
  let resin = false;
  const addSets = (sets: CatSet[] | undefined, franchise: string) => {
    for (const s of sets ?? [])
      for (const f of s.figures ?? [])
        out.set(String(f.id), { id: String(f.id), name: f.name, image: f.image ?? '', franchise, set: s.name, saga: f.saga, resin });
  };
  for (const sr of data) {
    resin = sr.category === 'resina';
    const fr = franchiseOf(sr.name);
    addSets(sr.sets, fr);
    for (const g of sr.groups ?? []) addSets(g.sets, fr);
  }
  return out;
}

export const EXTRA_FRANCHISE = 'Figuras extra';

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function useVitrina(
  supabase: SupabaseClient,
  userId: string,
  data: CatSeries[],
  owned: Set<number>,
  wishlist: Set<number>,
) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [layout, setLayout] = useState<Layout | null>(null);

  const wcfCatalog = useMemo(() => flattenCatalog(data), [data]);
  // Sagas de todas las series que ya las tienen: id -> { franquicia, grupo, nombre, orden }
  const sagas = useMemo(() => {
    const m = new Map<string, CatSaga & { franchise: string }>();
    for (const sr of data) for (const sg of sr.sagas ?? []) m.set(sg.id, { ...sg, franchise: franchiseOf(sr.name) });
    return m;
  }, [data]);

  const extras = layout?.extras;
  // Catálogo = figuras WCF + extras de la vitrina (las extras siempre cuentan como "en posesión")
  const catalog = useMemo(() => {
    const m = new Map(wcfCatalog);
    for (const x of extras ?? []) {
      // con saga, la extra cuenta como de esa franquicia (sale al filtrar por ella y por la saga)
      const sg = x.saga ? sagas.get(x.saga) : undefined;
      m.set(x.id, { id: x.id, name: x.name, image: x.image, franchise: sg?.franchise ?? EXTRA_FRANCHISE, set: x.brand || 'Figura extra', saga: sg ? x.saga : undefined });
    }
    return m;
  }, [wcfCatalog, extras, sagas]);
  const status = useMemo(() => {
    const st = new Map<string, Status>();
    wishlist.forEach(id => st.set(String(id), 'wishlist'));
    owned.forEach(id => st.set(String(id), 'owned')); // posesión gana
    for (const x of extras ?? []) st.set(x.id, 'owned');
    return st;
  }, [owned, wishlist, extras]);
  const [save, setSave] = useState<SaveState>('idle');
  const loaded = useRef(false);
  const [nonce, setNonce] = useState(0);
  const reload = () => {
    loaded.current = false;
    setLoading(true);
    setNonce(n => n + 1);
  };

  useEffect(() => {
    let cancel = false;
    (async () => {
      const { data: row, error } = await supabase.from('wcf_display').select('layout').eq('user_id', userId).maybeSingle();
      if (cancel) return;
      if (error) setError(error.message);
      else {
        const l = (row?.layout as Layout | undefined) ?? emptyLayout();
        setLayout({ shelves: l.shelves ?? [], extras: l.extras ?? [], containers: l.containers ?? [], blocked: l.blocked ?? {}, placements: l.placements ?? {}, sizes: l.sizes ?? {} });
      }
      setLoading(false);
    })();
    return () => {
      cancel = true;
    };
  }, [supabase, userId, nonce]);

  // Guardado con debounce cada vez que cambia la distribución
  useEffect(() => {
    if (!layout) return;
    if (!loaded.current) {
      loaded.current = true;
      return;
    }
    setSave('saving');
    const t = setTimeout(async () => {
      const { error } = await supabase
        .from('wcf_display')
        .upsert({ user_id: userId, layout, updated_at: new Date().toISOString() });
      setSave(error ? 'error' : 'saved');
    }, 800);
    return () => clearTimeout(t);
  }, [layout, supabase, userId]);

  return { loading, error, catalog, status, layout, setLayout, save, reload, sagas };
}

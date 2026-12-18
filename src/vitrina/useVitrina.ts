import { useEffect, useRef, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { emptyLayout, type CatalogFigure, type Layout, type Status } from './types';

type Json = unknown;
type Node = Record<string, unknown>;

/** Recorre franquicias -> sets (y grupos anidados si los hay) -> figures. */
function flattenCatalog(rows: { id: string; data: Json }[]): Map<string, CatalogFigure> {
  const out = new Map<string, CatalogFigure>();
  const walk = (node: Node, franchise: string, set: string) => {
    if (Array.isArray(node.figures))
      for (const f of node.figures as Node[]) {
        if (f?.id == null) continue;
        out.set(String(f.id), {
          id: String(f.id),
          name: String(f.name ?? ''),
          image: String(f.image ?? ''),
          franchise,
          set,
        });
      }
    for (const k of ['sets', 'groups', 'subsets'])
      if (Array.isArray(node[k]))
        for (const child of node[k] as Node[]) if (child) walk(child, franchise, String(child.name ?? set));
  };
  for (const row of rows) {
    const list = Array.isArray(row.data) ? (row.data as Node[]) : [row.data as Node];
    for (const fr of list) if (fr && typeof fr === 'object') walk(fr, String(fr.name ?? row.id), '');
  }
  return out;
}

/** Acepta array de ids, array de objetos {id}, objeto {id: true} u objetos anidados por franquicia. */
function idsFrom(v: Json): string[] {
  if (!v) return [];
  if (Array.isArray(v))
    return v
      .map(x => (x && typeof x === 'object' ? String((x as Node).id ?? (x as Node).figureId ?? '') : String(x)))
      .filter(Boolean);
  if (typeof v === 'object')
    return Object.entries(v as Node).flatMap(([k, val]) =>
      Array.isArray(val) || (val && typeof val === 'object') ? idsFrom(val) : val ? [k] : [],
    );
  return [];
}
// "1780480485796_B" -> "1780480485796" (por si las variantes van como sufijo)
const baseId = (k: string) => k.match(/^\d+/)?.[0] ?? k;

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export function useVitrina(supabase: SupabaseClient, userId: string) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [catalog, setCatalog] = useState<Map<string, CatalogFigure>>(new Map());
  const [status, setStatus] = useState<Map<string, Status>>(new Map());
  const [layout, setLayout] = useState<Layout | null>(null);
  const [save, setSave] = useState<SaveState>('idle');
  const loaded = useRef(false);

  useEffect(() => {
    let cancel = false;
    (async () => {
      try {
        const [cat, prog, disp] = await Promise.all([
          supabase.from('wcf_data').select('id,data'),
          supabase.from('wcf_progress').select('owned,wishlist').eq('user_id', userId).maybeSingle(),
          supabase.from('wcf_display').select('layout').eq('user_id', userId).maybeSingle(),
        ]);
        if (cat.error) throw cat.error;
        if (prog.error) throw prog.error;
        if (disp.error) throw disp.error;
        if (cancel) return;

        const st = new Map<string, Status>();
        for (const k of idsFrom(prog.data?.wishlist)) st.set(baseId(k), 'wishlist');
        for (const k of idsFrom(prog.data?.owned)) st.set(baseId(k), 'owned'); // posesión gana

        const l = (disp.data?.layout as Layout | undefined) ?? emptyLayout();
        setCatalog(flattenCatalog(cat.data ?? []));
        setStatus(st);
        setLayout({ shelves: l.shelves ?? [], placements: l.placements ?? {}, sizes: l.sizes ?? {} });
      } catch (e) {
        if (!cancel) setError(e instanceof Error ? e.message : String((e as Node)?.message ?? e));
      } finally {
        if (!cancel) setLoading(false);
      }
    })();
    return () => {
      cancel = true;
    };
  }, [supabase, userId]);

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

  return { loading, error, catalog, status, layout, setLayout, save };
}

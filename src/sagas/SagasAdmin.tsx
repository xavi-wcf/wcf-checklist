import { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { propuestaDragonBall, type Proposal } from './propuesta-dragon-ball';
import { propuestaOnePiece } from './propuesta-one-piece';
import './sagas.css';

// Tipos mínimos del catálogo de la app (los campos nuevos son opcionales: el resto de la app los ignora)
export type Saga = { id: string; group: string; name: string; order: number };
type Fig = { id: number; name: string; image?: string; saga?: string; sagaCheck?: boolean };
type FSet = { id: number; name: string; releaseDate?: string; figures: Fig[] };
export type SagaSeries = { id: number; name: string; category?: string; sets: FSet[]; groups: { sets: FSet[] }[]; sagas?: Saga[]; /** false = solo admin y colaboradores */ sagasPublic?: boolean };

const PROPOSALS: Proposal[] = [propuestaDragonBall, propuestaOnePiece];

type Edit = { saga?: string | null; check?: boolean };
type Row = { fig: Fig; set: FSet };
type Suggestion = { id: number; figure_id: number; series_name: string | null; saga: string | null; confirm: boolean; user_email: string | null; created_at: string };
const PAGE = 120;

/** Recorre todas las figuras de una serie (sets sueltos y sets dentro de grupos) aplicando fn. */
function mapFigures<T extends SagaSeries>(s: T, fn: (f: Fig) => Fig): T {
  const mapSets = (sets: FSet[]) => sets.map(st => ({ ...st, figures: st.figures.map(fn) }));
  return { ...s, sets: mapSets(s.sets ?? []), groups: (s.groups ?? []).map(g => ({ ...g, sets: mapSets(g.sets ?? []) })) } as T;
}
const countFigures = (s: SagaSeries) =>
  [...(s.sets ?? []), ...(s.groups ?? []).flatMap(g => g.sets ?? [])].reduce((n, st) => n + (st.figures?.length ?? 0), 0);

type Props<T> = {
  data: T[];
  onSave: (next: T[]) => void;
  onClose: () => void;
  supabase: SupabaseClient;
  userId: string;
  /** admin: edita el catálogo y revisa sugerencias · editor: solo envía sugerencias */
  mode: 'admin' | 'editor';
};

export default function SagasAdmin<T extends SagaSeries>({ data, onSave, onClose, supabase, userId, mode }: Props<T>) {
  const isAdmin = mode === 'admin';
  // Los colaboradores solo ven series que ya tienen sagas
  const visibleSeries = isAdmin ? data : data.filter(s => s.sagas?.length);
  const [seriesId, setSeriesId] = useState<number | undefined>(
    () => (visibleSeries.find(s => s.sagas?.length) ?? visibleSeries.find(s => s.name === 'Dragon Ball') ?? visibleSeries[0])?.id,
  );
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [sagaFilter, setSagaFilter] = useState<string>(''); // '' todas · '__none' sin saga · id
  const [onlyCheck, setOnlyCheck] = useState(false);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkSaga, setBulkSaga] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [notice, setNotice] = useState<{ msg: string; ok?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  // Colaborador: sus sugerencias pendientes (figura -> propuesta)
  const [mine, setMine] = useState<Record<number, { saga: string | null; confirm: boolean }>>({});
  // Admin: sugerencias pendientes de todos
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [showReview, setShowReview] = useState(false);
  const [reload, setReload] = useState(0);

  const series = data.find(s => s.id === seriesId);
  const sagas = useMemo(() => [...(series?.sagas ?? [])].sort((a, b) => a.order - b.order), [series]);
  const sagaName = (id?: string | null) => sagas.find(s => s.id === id)?.name ?? 'Sin saga';
  const groups = useMemo(() => [...new Set(sagas.map(s => s.group))], [sagas]);
  const dirty = Object.keys(edits).length;

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 3500);
    return () => clearTimeout(t);
  }, [notice]);

  // Cargar sugerencias pendientes
  useEffect(() => {
    let cancel = false;
    (async () => {
      let qy = supabase.from('wcf_saga_edits').select('id,figure_id,series_name,saga,confirm,user_email,created_at').eq('status', 'pending').order('created_at');
      if (!isAdmin) qy = qy.eq('user_id', userId);
      const { data: rowsDb, error } = await qy;
      if (cancel) return;
      if (error) { setNotice({ msg: `No se pudieron cargar las sugerencias: ${error.message}` }); return; }
      const list = (rowsDb ?? []) as Suggestion[];
      if (isAdmin) setSuggestions(list);
      else setMine(Object.fromEntries(list.map(s => [s.figure_id, { saga: s.saga, confirm: s.confirm }])));
    })();
    return () => { cancel = true; };
  }, [supabase, userId, isAdmin, reload]);

  const rows: Row[] = useMemo(() => {
    if (!series) return [];
    const out: Row[] = [];
    const seen = new Set<number>();
    const add = (sets: FSet[]) =>
      sets.forEach(st => st.figures.forEach(f => {
        if (seen.has(f.id)) return; // ids repetidos en el catálogo
        seen.add(f.id);
        out.push({ fig: f, set: st });
      }));
    add(series.sets ?? []);
    (series.groups ?? []).forEach(g => add(g.sets ?? []));
    return out.sort((a, b) => (a.set.releaseDate ?? '9999').localeCompare(b.set.releaseDate ?? '9999') || a.set.name.localeCompare(b.set.name));
  }, [series]);
  // Todas las figuras (de cualquier serie) por id, para la revisión de sugerencias
  const figIndex = useMemo(() => {
    const m = new Map<number, Row>();
    data.forEach(s => [...(s.sets ?? []), ...(s.groups ?? []).flatMap(g => g.sets ?? [])].forEach(st => st.figures.forEach(f => { if (!m.has(f.id)) m.set(f.id, { fig: f, set: st }); })));
    return m;
  }, [data]);

  // Propuesta aplicable: la de su mismo nombre o cualquiera que clasifique figuras de esta serie (p. ej. la serie de resina)
  const proposal = useMemo(
    () => (series ? PROPOSALS.find(p => p.series === series.name || rows.some(r => p.figures[String(r.fig.id)])) : undefined),
    [series, rows],
  );
  const proposalCount = proposal ? rows.filter(r => proposal.figures[String(r.fig.id)]).length : 0;

  /** Valor visible de una figura: cambio local > sugerencia propia pendiente (colaborador) > catálogo */
  const cur = (f: Fig) => {
    const e = edits[f.id];
    const m = !isAdmin ? mine[f.id] : undefined;
    const baseSaga = m && !m.confirm ? m.saga ?? undefined : f.saga;
    const baseCheck = m ? false : f.sagaCheck;
    return { saga: e && 'saga' in e ? e.saga ?? undefined : baseSaga, check: e && 'check' in e ? e.check : baseCheck };
  };
  const base = (f: Fig) => {
    const m = !isAdmin ? mine[f.id] : undefined;
    return { saga: m && !m.confirm ? m.saga ?? undefined : f.saga, check: m ? false : !!f.sagaCheck };
  };

  const ql = q.trim().toLowerCase();
  const filtered = rows.filter(({ fig, set }) => {
    const c = cur(fig);
    if (onlyCheck && !c.check) return false;
    if (sagaFilter === '__none' && c.saga) return false;
    if (sagaFilter && sagaFilter !== '__none' && c.saga !== sagaFilter) return false;
    if (ql && !fig.name.toLowerCase().includes(ql) && !set.name.toLowerCase().includes(ql)) return false;
    return true;
  });
  const pending = rows.filter(r => cur(r.fig).check).length;
  const noSaga = rows.filter(r => !cur(r.fig).saga).length;
  const seriesSuggestions = suggestions.filter(s => s.series_name === series?.name);
  const mineCount = rows.filter(r => mine[r.fig.id]).length;

  const setEdit = (id: number, patch: Edit) =>
    setEdits(e => {
      const f = rows.find(r => r.fig.id === id)?.fig;
      const b = f ? base(f) : { saga: undefined, check: false };
      const n = { ...e[id], ...patch };
      // si vuelve a su valor original, deja de ser un cambio pendiente
      const sameSaga = !('saga' in n) || (n.saga ?? undefined) === b.saga;
      const sameCheck = !('check' in n) || !!n.check === !!b.check;
      const next = { ...e };
      if (sameSaga && sameCheck) delete next[id];
      else next[id] = n;
      return next;
    });

  const assign = (id: number, saga: string) => setEdit(id, { saga: saga || null, check: false });

  const applyBulk = () => {
    if (!bulkSaga) return;
    selected.forEach(id => assign(id, bulkSaga === '__none' ? '' : bulkSaga));
    setSelected(new Set());
  };

  const toggleSel = (id: number) =>
    setSelected(s => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // ---- Admin: guardar en el catálogo ----
  const saveAdmin = () => {
    const next = data.map(s =>
      s.id !== seriesId
        ? s
        : mapFigures(s, f => {
            const e = edits[f.id];
            if (!e) return f;
            const nf: Fig = { ...f };
            if ('saga' in e) {
              if (e.saga) nf.saga = e.saga;
              else delete nf.saga;
            }
            if ('check' in e) {
              if (e.check) nf.sagaCheck = true;
              else delete nf.sagaCheck;
            }
            return nf;
          }),
    );
    onSave(next);
    setEdits({});
  };

  // ---- Colaborador: enviar sugerencias ----
  const sendSuggestions = async () => {
    if (!series) return;
    const list = Object.entries(edits).map(([id, e]) => {
      const f = rows.find(r => r.fig.id === Number(id))?.fig;
      const changedSaga = 'saga' in e;
      return {
        figure_id: Number(id),
        series_name: series.name,
        saga: changedSaga ? e.saga ?? null : (f ? cur(f).saga ?? null : null),
        confirm: !changedSaga && e.check === false,
        user_id: userId,
      };
    });
    if (!list.length) return;
    setBusy(true);
    const ids = list.map(l => l.figure_id);
    // una sola sugerencia pendiente por figura y colaborador: se sustituye la anterior
    const del = await supabase.from('wcf_saga_edits').delete().eq('user_id', userId).eq('status', 'pending').in('figure_id', ids);
    const ins = del.error ? del : await supabase.from('wcf_saga_edits').insert(list);
    setBusy(false);
    if (ins.error) return setNotice({ msg: `No se pudieron enviar: ${ins.error.message}` });
    setEdits({});
    setReload(n => n + 1);
    setNotice({ msg: `${list.length} sugerencia${list.length > 1 ? 's enviadas' : ' enviada'}. Xavi las revisará y aplicará.`, ok: true });
  };

  const withdraw = async (figureId: number) => {
    const { error } = await supabase.from('wcf_saga_edits').delete().eq('user_id', userId).eq('status', 'pending').eq('figure_id', figureId);
    if (error) return setNotice({ msg: error.message });
    setReload(n => n + 1);
  };

  // ---- Admin: aplicar / rechazar sugerencias ----
  const applySuggestions = async (list: Suggestion[]) => {
    if (!list.length) return;
    if (dirty) return setNotice({ msg: 'Guarda antes tus propios cambios pendientes.' });
    const byFig = new Map<number, Suggestion>();
    list.forEach(s => byFig.set(s.figure_id, s)); // si hay varias para la misma figura, gana la más reciente
    const names = new Set(list.map(s => s.series_name));
    const next = data.map(s =>
      !names.has(s.name)
        ? s
        : mapFigures(s, f => {
            const sg = byFig.get(f.id);
            if (!sg) return f;
            const nf: Fig = { ...f };
            if (!sg.confirm) {
              if (sg.saga) nf.saga = sg.saga;
              else delete nf.saga;
            }
            delete nf.sagaCheck;
            return nf;
          }),
    );
    onSave(next);
    setBusy(true);
    const { error } = await supabase.from('wcf_saga_edits').update({ status: 'applied', reviewed_at: new Date().toISOString() }).in('id', list.map(s => s.id));
    setBusy(false);
    if (error) setNotice({ msg: `Aplicadas en el catálogo, pero no se pudieron marcar como aplicadas: ${error.message}` });
    else setNotice({ msg: `${list.length} sugerencia${list.length > 1 ? 's aplicadas' : ' aplicada'}.`, ok: true });
    setReload(n => n + 1);
  };

  const rejectSuggestions = async (list: Suggestion[]) => {
    if (!list.length) return;
    setBusy(true);
    const { error } = await supabase.from('wcf_saga_edits').update({ status: 'rejected', reviewed_at: new Date().toISOString() }).in('id', list.map(s => s.id));
    setBusy(false);
    if (error) return setNotice({ msg: error.message });
    setNotice({ msg: `${list.length} sugerencia${list.length > 1 ? 's rechazadas' : ' rechazada'}.`, ok: true });
    setReload(n => n + 1);
  };

  const importProposal = () => {
    if (!series || !proposal) return;
    if (!window.confirm(`Se añadirán ${proposal.sagas.length} sagas a "${series.name}" y una saga propuesta a ${proposalCount} figuras. ¿Continuar?`)) return;
    const next = data.map(s =>
      s.id !== series.id
        ? s
        : ({
            ...mapFigures(s, f => {
              const p = proposal.figures[String(f.id)];
              if (!p) return f;
              const nf: Fig = { ...f, saga: p[0] };
              if (p[1]) nf.sagaCheck = true;
              else delete nf.sagaCheck;
              return nf;
            }),
            sagas: proposal.sagas,
            sagasPublic: false, // privada hasta que se revise y se marque "Visible para todos"
          } as T),
    );
    onSave(next);
    setEdits({});
  };

  // Visibilidad pública de las sagas de la serie (se aplica a oficial y resina, que comparten nombre)
  const isPublic = !!series && series.sagasPublic !== false;
  const togglePublic = (v: boolean) => {
    if (!series) return;
    if (dirty) return setNotice({ msg: 'Guarda antes tus cambios pendientes.' });
    if (v && !window.confirm(`Las sagas de "${series.name}" pasarán a verse en el filtro de la app para todo el mundo. ¿Continuar?`)) return;
    onSave(data.map(s => (s.name === series.name && s.sagas?.length ? ({ ...s, sagasPublic: v } as T) : s)));
    setNotice({ msg: v ? `Sagas de ${series.name} visibles para todos.` : `Sagas de ${series.name} ocultas: solo las veis tú y los colaboradores.`, ok: true });
  };

  const close = () => {
    if (dirty && !window.confirm(`Tienes ${dirty} cambios sin ${isAdmin ? 'guardar' : 'enviar'}. ¿Salir igualmente?`)) return;
    onClose();
  };

  const SagaOptions = () => (
    <>
      {groups.map(g => (
        <optgroup key={g} label={g}>
          {sagas.filter(s => s.group === g).map(s => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );

  return (
    <div className="sg-bg">
      <div className="sg">
        <header className="sg-head">
          <h2>
            Sagas <small>{isAdmin ? 'Admin' : 'Colaborador · tus cambios son sugerencias'}</small>
          </h2>
          <select value={seriesId} onChange={e => { setSeriesId(Number(e.target.value)); setEdits({}); setSelected(new Set()); setSagaFilter(''); setShowReview(false); }} aria-label="Serie">
            {[
              ['Oficiales', visibleSeries.filter(s => s.category !== 'resina')],
              ['Resinas', visibleSeries.filter(s => s.category === 'resina')],
            ].map(([label, list]) =>
              (list as T[]).length ? (
                <optgroup key={label as string} label={label as string}>
                  {(list as T[]).map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name} · {countFigures(s)} figuras
                      {s.sagas?.length ? ` · ${s.sagas.length} sagas` : ''}
                    </option>
                  ))}
                </optgroup>
              ) : null,
            )}
          </select>
          {isAdmin && sagas.length > 0 && (
            <label className="sg-pub" title="Si está desmarcada, el filtro de sagas de esta serie solo lo ves tú y los colaboradores">
              <input type="checkbox" checked={isPublic} onChange={e => togglePublic(e.target.checked)} />
              Visible para todos
            </label>
          )}
          {!isAdmin && sagas.length > 0 && !isPublic && <span className="sg-privtag">Privada (en revisión)</span>}
          <div className="sg-actions">
            {isAdmin && (
              <button className={showReview ? 'sg-on' : ''} onClick={() => setShowReview(v => !v)} title="Sugerencias de los colaboradores">
                Sugerencias{suggestions.length ? ` (${suggestions.length})` : ''}
              </button>
            )}
            {isAdmin ? (
              <button className="sg-primary" onClick={saveAdmin} disabled={!dirty}>
                {dirty ? `Guardar ${dirty} cambio${dirty > 1 ? 's' : ''}` : 'Sin cambios'}
              </button>
            ) : (
              <button className="sg-primary" onClick={sendSuggestions} disabled={!dirty || busy}>
                {dirty ? `Enviar ${dirty} sugerencia${dirty > 1 ? 's' : ''}` : 'Sin cambios'}
              </button>
            )}
            <button onClick={close}>Cerrar</button>
          </div>
        </header>
        {notice && <div className={`sg-notice${notice.ok ? ' ok' : ''}`}>{notice.msg}</div>}

        {!series ? (
          <div className="sg-empty"><p>No hay series con sagas todavía.</p></div>
        ) : isAdmin && showReview ? (
          // ---------- Revisión de sugerencias (admin) ----------
          <div className="sg-review">
            <div className="sg-filters">
              <b>{seriesSuggestions.length} sugerencias pendientes en {series.name}</b>
              {suggestions.length > seriesSuggestions.length && <span className="sg-count">({suggestions.length} en total, en todas las series)</span>}
              <span style={{ flex: 1 }} />
              <button className="sg-primary" onClick={() => applySuggestions(seriesSuggestions)} disabled={!seriesSuggestions.length || busy}>Aplicar todas</button>
              <button onClick={() => rejectSuggestions(seriesSuggestions)} disabled={!seriesSuggestions.length || busy}>Rechazar todas</button>
            </div>
            <div className="sg-list">
              {!seriesSuggestions.length && <p className="sg-empty">No hay sugerencias pendientes en esta serie.</p>}
              {seriesSuggestions.map(sg => {
                const r = figIndex.get(sg.figure_id);
                return (
                  <div key={sg.id} className="sg-sugg">
                    <div className="sg-img sm">{r?.fig.image ? <img src={r.fig.image} alt="" loading="lazy" /> : <span>{r?.fig.name ?? sg.figure_id}</span>}</div>
                    <div className="sg-sugg-txt">
                      <b>{r?.fig.name ?? `Figura ${sg.figure_id}`}</b>
                      <span className="sg-set">{r?.set.name}</span>
                      {sg.confirm ? (
                        <span>✓ Confirma <b>{sagaName(r?.fig.saga)}</b></span>
                      ) : (
                        <span>{sagaName(r?.fig.saga)} → <b>{sagaName(sg.saga)}</b></span>
                      )}
                      <span className="sg-set">{sg.user_email} · {new Date(sg.created_at).toLocaleDateString()}</span>
                    </div>
                    <div className="sg-sugg-btns">
                      <button className="sg-primary" onClick={() => applySuggestions([sg])} disabled={busy}>Aplicar</button>
                      <button onClick={() => rejectSuggestions([sg])} disabled={busy}>Rechazar</button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : !sagas.length ? (
          <div className="sg-empty">
            <p>
              <b>{series.name}</b> todavía no tiene sagas.
            </p>
            {isAdmin && proposal ? (
              <>
                <p>Hay una propuesta preparada con {proposal.sagas.length} sagas que clasifica {proposalCount} de las {rows.length} figuras de esta serie. Las dudosas quedan marcadas como "pendientes de revisar".</p>
                <button className="sg-primary" onClick={importProposal}>
                  Importar propuesta
                </button>
              </>
            ) : (
              <p>No hay ninguna propuesta para esta serie todavía.</p>
            )}
          </div>
        ) : (
          <>
            <div className="sg-filters">
              <input type="search" value={q} onChange={e => { setQ(e.target.value); setLimit(PAGE); }} placeholder="Personaje o set" aria-label="Buscar" />
              <select value={sagaFilter} onChange={e => { setSagaFilter(e.target.value); setLimit(PAGE); }} aria-label="Filtrar por saga">
                <option value="">Todas las sagas</option>
                <option value="__none">Sin saga ({noSaga})</option>
                <SagaOptions />
              </select>
              <label className="sg-check">
                <input type="checkbox" checked={onlyCheck} onChange={e => { setOnlyCheck(e.target.checked); setLimit(PAGE); }} />
                Solo pendientes de revisar ({pending})
              </label>
              {!isAdmin && mineCount > 0 && <span className="sg-count">Has enviado {mineCount} sugerencias pendientes en esta serie</span>}
              <span className="sg-count">{filtered.length} figuras</span>
            </div>

            {selected.size > 0 && (
              <div className="sg-bulk">
                <b>{selected.size} seleccionadas</b>
                <select value={bulkSaga} onChange={e => setBulkSaga(e.target.value)} aria-label="Saga para las seleccionadas">
                  <option value="">Asignar a…</option>
                  <option value="__none">Sin saga</option>
                  <SagaOptions />
                </select>
                <button className="sg-primary" onClick={applyBulk} disabled={!bulkSaga}>
                  Aplicar
                </button>
                <button onClick={() => setSelected(new Set(filtered.slice(0, limit).map(r => r.fig.id)))}>Seleccionar las visibles</button>
                <button onClick={() => setSelected(new Set())}>Quitar selección</button>
              </div>
            )}

            <div className="sg-grid">
              {filtered.slice(0, limit).map(({ fig, set }) => {
                const c = cur(fig);
                const changed = !!edits[fig.id];
                const sent = !isAdmin && !!mine[fig.id] && !changed;
                const sel = selected.has(fig.id);
                return (
                  <div key={fig.id} className={`sg-card${c.check ? ' check' : ''}${changed ? ' changed' : ''}${sent ? ' sent' : ''}${sel ? ' sel' : ''}`}>
                    <label className="sg-pick" title="Seleccionar">
                      <input type="checkbox" checked={sel} onChange={() => toggleSel(fig.id)} />
                    </label>
                    <div className="sg-img" onClick={() => toggleSel(fig.id)}>
                      {fig.image ? <img src={fig.image} alt={fig.name} loading="lazy" /> : <span>{fig.name}</span>}
                    </div>
                    <div className="sg-name" title={fig.name}>
                      {fig.name}
                    </div>
                    <div className="sg-set" title={set.name}>
                      {set.name}
                      {set.releaseDate ? ` · ${set.releaseDate.slice(0, 4)}` : ''}
                    </div>
                    <select value={c.saga ?? ''} onChange={e => assign(fig.id, e.target.value)} aria-label={`Saga de ${fig.name}`}>
                      <option value="">Sin saga</option>
                      <SagaOptions />
                    </select>
                    {c.check && (
                      <button className="sg-ok" onClick={() => setEdit(fig.id, { check: false })} title={`Confirmar "${sagaName(c.saga)}"`}>
                        ✓ Está bien
                      </button>
                    )}
                    {sent && (
                      <div className="sg-sent">
                        Sugerencia enviada{mine[fig.id].confirm ? ' (confirmada)' : ''}
                        <button onClick={() => withdraw(fig.id)} title="Retirar la sugerencia">Retirar</button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            {filtered.length > limit && (
              <div className="sg-more">
                <button onClick={() => setLimit(l => l + PAGE)}>Mostrar {Math.min(PAGE, filtered.length - limit)} más</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

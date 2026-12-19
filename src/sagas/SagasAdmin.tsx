import { useMemo, useState } from 'react';
import { propuestaDragonBall, type Proposal } from './propuesta-dragon-ball';
import './sagas.css';

// Tipos mínimos del catálogo de la app (los campos nuevos son opcionales: el resto de la app los ignora)
export type Saga = { id: string; group: string; name: string; order: number };
type Fig = { id: number; name: string; image?: string; saga?: string; sagaCheck?: boolean };
type FSet = { id: number; name: string; releaseDate?: string; figures: Fig[] };
export type SagaSeries = { id: number; name: string; category?: string; sets: FSet[]; groups: { sets: FSet[] }[]; sagas?: Saga[] };

const PROPOSALS: Proposal[] = [propuestaDragonBall];

type Edit = { saga?: string | null; check?: boolean };
type Row = { fig: Fig; set: FSet };
const PAGE = 120;

/** Recorre todas las figuras de una serie (sets sueltos y sets dentro de grupos) aplicando fn. */
function mapFigures<T extends SagaSeries>(s: T, fn: (f: Fig) => Fig): T {
  const mapSets = (sets: FSet[]) => sets.map(st => ({ ...st, figures: st.figures.map(fn) }));
  return { ...s, sets: mapSets(s.sets ?? []), groups: (s.groups ?? []).map(g => ({ ...g, sets: mapSets(g.sets ?? []) })) } as T;
}

const countFigures = (s: SagaSeries) =>
  [...(s.sets ?? []), ...(s.groups ?? []).flatMap(g => g.sets ?? [])].reduce((n, st) => n + (st.figures?.length ?? 0), 0);

export default function SagasAdmin<T extends SagaSeries>({ data, onSave, onClose }: { data: T[]; onSave: (next: T[]) => void; onClose: () => void }) {
  const [seriesId, setSeriesId] = useState<number>(() => (data.find(s => s.sagas?.length) ?? data.find(s => s.name === 'Dragon Ball') ?? data[0])?.id);
  const [edits, setEdits] = useState<Record<number, Edit>>({});
  const [sagaFilter, setSagaFilter] = useState<string>(''); // '' todas · '__none' sin saga · id
  const [onlyCheck, setOnlyCheck] = useState(false);
  const [q, setQ] = useState('');
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [bulkSaga, setBulkSaga] = useState('');
  const [limit, setLimit] = useState(PAGE);

  const series = data.find(s => s.id === seriesId);
  const sagas = useMemo(() => [...(series?.sagas ?? [])].sort((a, b) => a.order - b.order), [series]);
  const sagaName = (id?: string | null) => sagas.find(s => s.id === id)?.name ?? 'Sin saga';
  const groups = useMemo(() => [...new Set(sagas.map(s => s.group))], [sagas]);
  const dirty = Object.keys(edits).length;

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

  // Propuesta aplicable: la de su mismo nombre o cualquiera que clasifique figuras de esta serie (p. ej. la serie de resina)
  const proposal = useMemo(
    () => (series ? PROPOSALS.find(p => p.series === series.name || rows.some(r => p.figures[String(r.fig.id)])) : undefined),
    [series, rows],
  );
  const proposalCount = proposal ? rows.filter(r => proposal.figures[String(r.fig.id)]).length : 0;

  const cur = (f: Fig) => {
    const e = edits[f.id];
    return { saga: e && 'saga' in e ? e.saga ?? undefined : f.saga, check: e && 'check' in e ? e.check : f.sagaCheck };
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

  const setEdit = (id: number, patch: Edit) =>
    setEdits(e => {
      const f = rows.find(r => r.fig.id === id)?.fig;
      const n = { ...e[id], ...patch };
      // si vuelve a su valor original, deja de ser un cambio pendiente
      const sameSaga = !('saga' in n) || (n.saga ?? undefined) === f?.saga;
      const sameCheck = !('check' in n) || !!n.check === !!f?.sagaCheck;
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

  const save = () => {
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
          } as T),
    );
    onSave(next);
    setEdits({});
  };

  const close = () => {
    if (dirty && !window.confirm(`Tienes ${dirty} cambios sin guardar. ¿Salir sin guardar?`)) return;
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
            Sagas <small>Solo admin</small>
          </h2>
          <select value={seriesId} onChange={e => { setSeriesId(Number(e.target.value)); setEdits({}); setSelected(new Set()); setSagaFilter(''); }} aria-label="Serie">
            {[
              ['Oficiales', data.filter(s => s.category !== 'resina')],
              ['Resinas', data.filter(s => s.category === 'resina')],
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
          <div className="sg-actions">
            <button className="sg-primary" onClick={save} disabled={!dirty}>
              {dirty ? `Guardar ${dirty} cambio${dirty > 1 ? 's' : ''}` : 'Sin cambios'}
            </button>
            <button onClick={close}>Cerrar</button>
          </div>
        </header>

        {!series ? null : !sagas.length ? (
          <div className="sg-empty">
            <p>
              <b>{series.name}</b> todavía no tiene sagas.
            </p>
            {proposal ? (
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
                const sel = selected.has(fig.id);
                return (
                  <div key={fig.id} className={`sg-card${c.check ? ' check' : ''}${changed ? ' changed' : ''}${sel ? ' sel' : ''}`}>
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

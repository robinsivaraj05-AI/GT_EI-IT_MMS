import { useEffect, useMemo, useState } from 'react';
import { Zap, Plus, Trash2, RotateCcw, Save, AlertTriangle, CheckCircle2, Power, Settings2, Activity, FileText, Share2, ClipboardList, FolderOpen } from 'lucide-react';
import jsPDF from 'jspdf';
import { COMPANY_NAME } from '../config/dept';
import { useIsMobile } from '../hooks/useIsMobile';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { compsOf, defaultHvComps, type Comp } from '../utils/electricalBom';
import { lvByTransformer, sumPrio, prioOf, PRIOS, type Prio, type PrioKw, type LvTrLoad } from '../utils/lvLoad';
import ComponentEditor, { compSummary } from '../components/energy/ComponentEditor';

// Energy → HV Load Card: 11 kV switching station (3 EWE incomers, 3 bus sections, 2 bus couplers, outgoing feeders)
// Readings per incomer / feeder, bus totals, incomer-failure → bus-coupler transfer study, feeder load types.

interface Bus { id: string; name: string; ratingA: number; faultKa: number }
interface Incomer { id: string; code: string; name: string; bus: string; rmu: string; cable: string; ctRatio: string; capacityA: number; tclKw: number; mdlKw: number; from?: string; components?: Comp[] }
interface Coupler { id: string; name: string; between: [string, string]; ctRatio: string; normally: string; components?: Comp[] }
interface Feeder { code: string; name: string; bus: string; transformer: string; kva: number; ratio: string; lvPanel: string; tclKw: number; df: number; mdlKw: number; loadType: string; priority: string; area: string; spare: boolean; ctRatio: string; substation?: string; dg?: boolean; components?: Comp[] }
interface Cfg { voltageKv: number; pf: number; drawing: string; totalTclKw: number; totalMdlKw: number; buses: Bus[]; incomers: Incomer[]; couplers: Coupler[]; feeders: Feeder[]; updatedBy?: string; updatedAt?: string }
export interface Val { a?: number; kw?: number; pf?: number; kwh?: number }
interface Reading { id: string; at: string; shift: string; takenBy: string; busKv: Record<string, number>; incomers: Record<string, Val>; feeders: Record<string, Val>; couplers: Record<string, string>; remarks: string; recordedBy: string; recordedById: string }

export const LOAD_TYPES = ['Mixed LV distribution', 'Process / production line', 'Furnace / melting', 'Glass processing machines', 'HVAC / chillers', 'Air compressors', 'Pumps / cooling water',
  'Lighting & small power', 'Utilities (mixed)', 'Office / admin building', 'Warehouse / stores', 'Auxiliary / station supply', 'HV motor (direct)', 'Capacitor bank', 'Spare', 'Other'];
export const PRIORITIES = ['Critical', 'Essential', 'Non-essential'];
export const PRI_C: Record<string, [string, string]> = { Critical: ['#FEE2E2', '#B91C1C'], Essential: ['#DBEAFE', '#1D4ED8'], 'Non-essential': ['#F1F5F9', '#475569'] };
export const SQ3 = Math.sqrt(3);
export const n0 = (x: number) => Math.round(x).toLocaleString('en-US');
export const n1 = (x: number) => (Math.round(x * 10) / 10).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
export const fmtDT = (s?: string) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—';
export const localNow = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
export const pctC = (p: number) => p > 100 ? '#DC2626' : p > 85 ? '#D97706' : '#15803D';
export const chip = (t: string, [bg, c]: [string, string]) => <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 7px', borderRadius: 10, background: bg, color: c, whiteSpace: 'nowrap' }}>{t}</span>;
export const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '4px 9px', borderRadius: 6, border: `1px solid ${bd}`, background: bg, color: c, cursor: 'pointer', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 });
export const inp: React.CSSProperties = { padding: '5px 7px', border: '1px solid #CBD5E1', borderRadius: 6, fontSize: 12, width: '100%', boxSizing: 'border-box', background: '#fff' };

/** kW of a reading point: entered kW, else √3·kV·A·PF */
export const kwOf = (v: Val | undefined, kv: number, pf: number): number | undefined => v?.kw !== undefined ? v.kw : v?.a !== undefined ? SQ3 * kv * v.a * (v.pf ?? pf) : undefined;
export const ampOf = (kw: number, kv: number, pf: number) => kw / (SQ3 * kv * pf);

// ── Bus-transfer study ───────────────────────────────────────────────
interface Group { buses: string[]; healthy: Incomer[]; loadKw: number; shedKw: number; status: 'ok' | 'dead' | 'parallel'; fedBy?: Incomer; amps: number; pct: number }
interface Study { groups: Group[]; busGroup: Record<string, Group>; flows: Record<string, number>; supplied: number; lost: number; shed: number; overload: number; maxPct: number; parallel: boolean }
function study(cfg: Cfg, failed: Set<string>, closed: Set<string>, load: (f: Feeder) => number, shed: Set<string>): Study {
  const adj: Record<string, string[]> = Object.fromEntries(cfg.buses.map(b => [b.id, []]));
  cfg.couplers.filter(c => closed.has(c.id)).forEach(c => { adj[c.between[0]]?.push(c.between[1]); adj[c.between[1]]?.push(c.between[0]); });
  const seen = new Set<string>(), groups: Group[] = [], busGroup: Record<string, Group> = {};
  const busLoad = (b: string) => cfg.feeders.filter(f => f.bus === b && !shed.has(f.code)).reduce((s, f) => s + load(f), 0);
  for (const b of cfg.buses) {
    if (seen.has(b.id)) continue;
    const comp: string[] = [], q = [b.id]; seen.add(b.id);
    while (q.length) { const x = q.shift()!; comp.push(x); (adj[x] || []).forEach(y => { if (!seen.has(y)) { seen.add(y); q.push(y); } }); }
    const healthy = cfg.incomers.filter(i => comp.includes(i.bus) && !failed.has(i.id));
    const loadKw = comp.reduce((s, x) => s + busLoad(x), 0);
    const shedKw = cfg.feeders.filter(f => comp.includes(f.bus) && shed.has(f.code)).reduce((s, f) => s + load(f), 0);
    const fedBy = healthy.length === 1 ? healthy[0] : undefined;
    const amps = ampOf(loadKw, cfg.voltageKv, cfg.pf), pct = fedBy ? amps / (fedBy.capacityA || 1) * 100 : 0;
    const g: Group = { buses: comp, healthy, loadKw, shedKw, status: healthy.length === 0 ? 'dead' : healthy.length > 1 ? 'parallel' : 'ok', fedBy, amps, pct };
    groups.push(g); comp.forEach(x => busGroup[x] = g);
  }
  // power through each closed coupler = load on the side away from the feeding incomer
  const flows: Record<string, number> = {};
  cfg.couplers.filter(c => closed.has(c.id)).forEach(c => {
    const g = busGroup[c.between[0]]; if (!g?.fedBy) return;
    const side = new Set<string>([c.between[0]]), q = [c.between[0]];
    while (q.length) { const x = q.shift()!; (adj[x] || []).forEach(y => { if (side.has(y)) return; if ((x === c.between[0] && y === c.between[1]) || (x === c.between[1] && y === c.between[0])) return; side.add(y); q.push(y); }); }
    const far = side.has(g.fedBy.bus) ? g.buses.filter(b => !side.has(b)) : [...side];
    flows[c.id] = far.reduce((s, b) => s + busLoad(b), 0);
  });
  const supplied = groups.filter(g => g.status === 'ok').reduce((s, g) => s + g.loadKw, 0);
  const lost = groups.filter(g => g.status === 'dead').reduce((s, g) => s + g.loadKw, 0);
  const overload = groups.filter(g => g.status === 'ok').reduce((s, g) => s + Math.max(0, g.amps - (g.fedBy!.capacityA || 0)), 0);
  return { groups, busGroup, flows, supplied, lost, shed: groups.reduce((s, g) => s + g.shedKw, 0), overload, maxPct: Math.max(0, ...groups.map(g => g.pct)), parallel: groups.some(g => g.status === 'parallel') };
}
/** best coupler arrangement for a failure: no paralleling, least load lost, least overload, lowest loading, fewest couplers closed */
function bestCouplers(cfg: Cfg, failed: Set<string>, load: (f: Feeder) => number, shed: Set<string>): Set<string> {
  const ids = cfg.couplers.map(c => c.id); let best: { set: Set<string>; key: number[] } | null = null;
  for (let m = 0; m < (1 << ids.length); m++) {
    const set = new Set(ids.filter((_, i) => m & (1 << i))), s = study(cfg, failed, set, load, shed);
    if (s.parallel) continue;
    const key = [Math.round(s.lost), Math.round(s.overload), Math.round(s.maxPct * 10), set.size];
    const d = best ? key.findIndex((k, i) => k !== best!.key[i]) : -1;
    if (!best || (d >= 0 && key[d] < best.key[d])) best = { set, key };
  }
  return best?.set || new Set();
}

// ── Single-line diagram ──────────────────────────────────────────────
interface SldProps {
  cfg: Cfg; st?: Study; failed?: Set<string>; closed: Set<string>; shed?: Set<string>;
  inc: (i: Incomer) => { kw?: number; a?: number; extra?: string }; fdr: (f: Feeder) => { kw?: number; a?: number; extra?: string; design?: boolean; prio?: { p: Prio; kw: number; on: boolean }[] };
  onIncomer?: (i: Incomer) => void; onCoupler?: (c: Coupler) => void; onFeeder?: (f: Feeder) => void; onPrio?: (f: Feeder, p: Prio) => void;
  lv?: Record<string, LvTrLoad>; onFrom?: (i: Incomer, text: string) => void;
}
function Sld({ cfg, st, failed, closed, shed, inc, fdr, onIncomer, onCoupler, onFeeder, onPrio, lv, onFrom }: SldProps) {
  // Phones: the diagram is stacked — each bus with its incomer, bus bar and feeders (2 per row), couplers in between
  const m = useIsMobile();
  const [fromEdit, setFromEdit] = useState<{ i: Incomer; text: string } | null>(null);
  // LV load by priority (estimated kW, from the LV load card) under a feeder: stacked bar + one row per priority; falls back to the HV feeder priority
  const PR_COL: Record<Prio, string> = { Critical: '#DC2626', Essential: '#2563EB', 'Non-essential': '#64748B' };
  const PR_LBL: Record<Prio, string> = { Critical: 'Critical', Essential: 'Essential', 'Non-essential': 'Non-essential' };
  const prioChips = (f: Feeder) => {
    const t = !f.spare && lv?.[f.transformer], tot = t ? sumPrio(t.est) : 0;
    if (!t || tot <= 0.05) return chip(f.priority, PRI_C[f.priority] || PRI_C.Essential);
    return <div title="LV load card — estimated kW by priority" style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #E2E8F0', borderRadius: 6, background: '#F8FAFC', padding: '4px 5px 3px' }}>
      <div style={{ display: 'flex', height: 5, borderRadius: 3, overflow: 'hidden', background: '#E2E8F0', marginBottom: 3 }}>
        {PRIOS.map(p => (t.est[p] || 0) > 0 ? <div key={p} style={{ width: `${(t.est[p] / tot) * 100}%`, background: PR_COL[p] }}/> : null)}</div>
      {PRIOS.map(p => { const kw = t.est[p] || 0, has = kw > 0.05; return (
        <div key={p} style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 9, lineHeight: '13px', color: has ? '#1E293B' : '#94A3B8' }}>
          <span style={{ width: 6, height: 6, borderRadius: 2, flexShrink: 0, background: has ? PR_COL[p] : '#CBD5E1' }}/>
          <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{PR_LBL[p]}</span>
          <span style={{ marginLeft: 'auto', fontWeight: 800, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', color: has ? PR_COL[p] : '#94A3B8' }}>{has ? n0(kw) : '–'}</span>
        </div>); })}
    </div>;
  };
  // "Incoming from" box: full text wraps; every incomer box gets the height of the longest one so the buses stay aligned
  const fromLines = Math.min(6, Math.max(1, ...cfg.incomers.map(i => Math.ceil(((i.from || '').length + 6) / 26))));
  const fromH = 10 + fromLines * 13, incRowH = fromH + 6 + 104;
  const cols = cfg.buses.flatMap((b, i) => i ? ['74px', `${Math.max(2, cfg.feeders.filter(f => f.bus === b.id).length)}fr`] : [`${Math.max(2, cfg.feeders.filter(f => f.bus === b.id).length)}fr`]).join(' ');
  const busColor = (b: string) => { const g = st?.busGroup[b]; return !st ? '#2563EB' : g?.status === 'dead' ? '#DC2626' : g?.status === 'parallel' ? '#9333EA' : '#16A34A'; };
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={m ? { display: 'flex', flexDirection: 'column', gap: 4 } : { display: 'grid', gridTemplateColumns: cols, minWidth: 980, alignItems: 'stretch' }}>
        {cfg.buses.map((b, bi) => {
          const incs = cfg.incomers.filter(i => i.bus === b.id), feeders = cfg.feeders.filter(f => f.bus === b.id), g = st?.busGroup[b.id];
          const cpl = bi ? cfg.couplers.find(c => c.between.includes(cfg.buses[bi - 1].id) && c.between.includes(b.id)) : undefined;
          return [
            bi > 0 && <div key={'c' + b.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', ...(m ? { padding: '6px 0' } : {}) }}>
              {m ? <div style={{ width: 0, height: 12, borderLeft: '2px dashed #94A3B8' }}/> : <div style={{ height: incRowH + 14 }}/>}
              {cpl ? <button onClick={() => onCoupler?.(cpl)} disabled={!onCoupler} title={onCoupler ? 'Click to open / close' : ''}
                style={{ marginTop: m ? 0 : -14, width: m ? 140 : 66, padding: '4px 2px', borderRadius: 8, border: `2px solid ${closed.has(cpl.id) ? '#16A34A' : '#94A3B8'}`, background: closed.has(cpl.id) ? '#DCFCE7' : '#fff', cursor: onCoupler ? 'pointer' : 'default', zIndex: 1 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#1E293B' }}>{cpl.id}</div>
                <div style={{ fontSize: 9, color: '#64748B' }}>Bus coupler</div>
                <div style={{ fontSize: 10, fontWeight: 800, color: closed.has(cpl.id) ? '#15803D' : '#64748B' }}>{closed.has(cpl.id) ? '● CLOSED' : '○ OPEN'}</div>
                {st?.flows[cpl.id] !== undefined && <div style={{ fontSize: 9, color: '#15803D', fontWeight: 700 }}>{n0(st.flows[cpl.id])} kW</div>}
              </button> : <div/>}
              {m && <div style={{ width: 0, height: 12, borderLeft: '2px dashed #94A3B8' }}/>}
            </div>,
            <div key={b.id} style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8, height: m ? 'auto' : incRowH, flexWrap: m ? 'wrap' : 'nowrap' }}>
                {incs.map(i => { const v = inc(i), down = failed?.has(i.id), pc = v.a !== undefined ? v.a / (i.capacityA || 1) * 100 : undefined; return (
                  <div key={i.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: m ? '100%' : undefined, maxWidth: m ? 360 : undefined }}>
                  <div role={onFrom ? 'button' : undefined} onClick={onFrom ? () => setFromEdit({ i, text: i.from || '' }) : undefined} title={onFrom ? 'Click to enter where this incomer comes from' : i.from || ''}
                    style={{ width: m ? '100%' : 168, boxSizing: 'border-box', height: m ? 'auto' : fromH, overflow: 'hidden', whiteSpace: 'normal', overflowWrap: 'anywhere', fontSize: 10, lineHeight: '13px', padding: '4px 7px', borderRadius: 6, border: i.from ? '1.5px solid #DC2626' : '1px dashed #CBD5E1', background: i.from ? '#FEF2F2' : '#fff', color: i.from ? '#B91C1C' : '#94A3B8', fontWeight: i.from ? 800 : 500, cursor: onFrom ? 'pointer' : 'default' }}>
                    <span style={{ fontWeight: 800 }}>From:</span> {i.from || (onFrom ? 'click to enter…' : '—')}</div>
                  <div style={{ width: 2, height: 6, background: '#334155' }}/>
                  <button key={i.id} onClick={() => onIncomer?.(i)} disabled={!onIncomer} title={onIncomer ? 'Click to mark failed / restore' : ''}
                    style={{ width: m ? '100%' : 168, borderRadius: 10, border: `2px solid ${down ? '#DC2626' : '#0EA5E9'}`, background: down ? '#FEF2F2' : '#F0F9FF', padding: '6px 8px', textAlign: 'left', cursor: onIncomer ? 'pointer' : 'default' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span style={{ fontSize: 12, fontWeight: 800, color: '#0C4A6E' }}>{i.code} · {i.name}</span>{down ? <span style={{ fontSize: 9, fontWeight: 800, color: '#DC2626' }}>✕ FAILED</span> : <Power size={12} color="#16A34A"/>}</div>
                    <div style={{ fontSize: 9, color: '#64748B' }}>{i.rmu} · CT {i.ctRatio}</div>
                    <div style={{ fontSize: 15, fontWeight: 800, color: down ? '#DC2626' : '#0F172A', marginTop: 2 }}>{down ? '0 kW' : v.kw !== undefined ? `${n0(v.kw)} kW` : '—'}</div>
                    <div style={{ fontSize: 10, color: pc !== undefined ? pctC(pc) : '#64748B', fontWeight: 700 }}>{!down && v.a !== undefined ? `${n1(v.a)} A · ${n0(pc!)}% of ${i.capacityA} A` : v.extra || ''}</div>
                  </button></div>); })}
              </div>
              <div style={{ width: 2, height: 14, background: '#334155', margin: '0 auto' }}/>
              <div style={{ height: 8, borderRadius: 4, background: busColor(b.id), margin: m ? '0 4px' : bi === 0 ? '0 0 0 8px' : bi === cfg.buses.length - 1 ? '0 8px 0 0' : 0 }}/>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, padding: '3px 8px', color: '#334155' }}>
                <b>{b.name} · {cfg.voltageKv} kV · {b.ratingA} A</b>
                {g && <span style={{ fontWeight: 800, color: busColor(b.id) }}>{g.status === 'dead' ? 'DE-ENERGISED' : g.status === 'parallel' ? 'PARALLEL – NOT ALLOWED' : `fed by ${g.fedBy!.code}`}</span>}
              </div>
              {/* phones: 2 feeders per row (flex wrap — the global mobile CSS turns every inline grid into one column) */}
              <div style={m ? { display: 'flex', flexWrap: 'wrap', gap: 6, padding: '0 2px' } : { display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, feeders.length)}, 1fr)`, gap: 6, padding: '0 6px' }}>
                {feeders.map(f => { const v = fdr(f), off = shed?.has(f.code) || (g && g.status !== 'ok'), trPct = v.kw !== undefined && f.kva ? v.kw / cfg.pf / f.kva * 100 : undefined; return (
                  <div key={f.code} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', ...(m ? { width: 'calc(50% - 3px)', minWidth: 0 } : {}) }}>
                    <div style={{ width: 2, height: 16, background: off ? '#CBD5E1' : '#334155' }}/>
                    <button onClick={() => onFeeder?.(f)} disabled={!onFeeder} title={onFeeder ? (shed?.has(f.code) ? 'Click to restore this feeder' : 'Click to shed (trip) this feeder') : ''}
                      style={{ width: '100%', minWidth: 0, borderRadius: 8, border: `1.5px solid ${f.spare ? '#CBD5E1' : off ? '#FCA5A5' : '#CBD5E1'}`, background: shed?.has(f.code) ? '#FEF2F2' : f.spare ? '#F8FAFC' : '#fff', padding: '5px 5px', cursor: onFeeder ? 'pointer' : 'default', textAlign: 'center', opacity: f.spare ? 0.7 : 1 }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: '#1E293B' }}>{f.code}</div>
                      <div style={{ fontSize: 9, color: '#64748B', lineHeight: 1.2 }}>{f.spare ? 'Spare' : `${f.transformer} · ${f.kva} kVA${f.substation ? ` · ${f.substation}` : ''}${f.dg ? ' · DG' : ''}`}</div>
                      <div style={{ fontSize: 9, color: '#0369A1', lineHeight: 1.2, minHeight: 22, overflow: 'hidden' }}>{f.loadType}</div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: shed?.has(f.code) ? '#DC2626' : off ? '#94A3B8' : '#0F172A', textDecoration: shed?.has(f.code) ? 'line-through' : 'none' }}>{v.kw !== undefined ? n0(v.kw) : '—'}<span style={{ fontSize: 9, fontWeight: 600 }}> kW</span></div>
                      <div style={{ fontSize: 9, color: '#64748B' }}>{v.a !== undefined ? `${n1(v.a)} A` : v.extra || ' '}{v.design ? ' (design)' : ''}</div>
                      {v.prio && <div style={{ marginTop: 3, borderTop: '1px dashed #E2E8F0', paddingTop: 2 }}>{v.prio.map(x => { const [bg, c] = PRI_C[x.p] || PRI_C.Essential; return <span key={x.p} role={onPrio ? 'button' : undefined} title={onPrio ? (x.on ? `Disconnect ${x.p} load of ${f.code}` : `Connect ${x.p} load of ${f.code}`) : ''}
                        onClick={onPrio ? e => { e.stopPropagation(); onPrio(f, x.p); } : undefined}
                        style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 2, fontSize: 8.5, lineHeight: 1.3, margin: '1px 0', padding: '1px 3px', borderRadius: 4, cursor: onPrio ? 'pointer' : 'default',
                          background: x.on ? bg : 'transparent', border: `1px solid ${x.on ? c : '#E2E8F0'}`, color: x.on ? c : '#94A3B8', textDecoration: x.on ? 'none' : 'line-through', fontWeight: 700 }}>
                        <span style={{ whiteSpace: 'nowrap' }}>{onPrio ? (x.on ? '☑' : '☐') : ''}{({ Critical: 'Crit', Essential: 'Ess', 'Non-essential': 'Non-ess' } as Record<Prio, string>)[x.p]}</span><span style={{ whiteSpace: 'nowrap' }}>{n0(x.kw)}</span></span>; })}</div>}
                      {trPct !== undefined && <div style={{ height: 4, background: '#E2E8F0', borderRadius: 2, marginTop: 3 }}><div style={{ width: `${Math.min(100, trPct)}%`, height: 4, borderRadius: 2, background: pctC(trPct) }}/></div>}
                      {shed?.has(f.code) && <div style={{ fontSize: 9, fontWeight: 800, color: '#DC2626' }}>SHED</div>}
                    </button>
                    <div style={{ fontSize: 8, color: '#94A3B8', marginTop: 3, width: '100%', display: 'flex', justifyContent: 'center' }}>{prioChips(f)}</div>
                  </div>); })}
              </div>
            </div>,
          ];
        })}
      </div>
      {fromEdit && onFrom && <div onClick={() => setFromEdit(null)} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.35)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <div onClick={e => e.stopPropagation()} style={{ width: 'min(380px, 100%)', background: '#fff', borderRadius: 12, padding: 16, boxShadow: '0 10px 30px rgba(0,0,0,.2)' }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#0C4A6E' }}>{fromEdit.i.code} · {fromEdit.i.name} — incoming from</div>
          <div style={{ fontSize: 11, color: '#64748B', margin: '2px 0 8px' }}>Where the supply to this incomer comes from (e.g. EWE substation / RMU / feeder name).</div>
          <textarea autoFocus rows={3} value={fromEdit.text} maxLength={200} onChange={e => setFromEdit({ ...fromEdit, text: e.target.value })}
            style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #CBD5E1', borderRadius: 8, padding: 8, fontSize: 13, fontFamily: 'inherit', resize: 'vertical' }}/>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button className="btn-secondary" onClick={() => setFromEdit(null)}>Cancel</button>
            <button className="btn-primary" onClick={() => { onFrom(fromEdit.i, fromEdit.text.trim()); setFromEdit(null); }}>Save</button>
          </div>
        </div>
      </div>}
    </div>
  );
}

type Tab = 'live' | 'failure' | 'plan' | 'feeders';
/** stored emergency plan for one incomer-failure case */
interface EmPlan { key: string; failed: string[]; closed: string[]; keep: Prio[]; fKeep: Record<string, Prio[]>; shed: string[]; basis: string; capA: Record<string, number>; notes: string;
  summary?: { total: number; supplied: number; lost: number; through: number; couplers: string[]; incomers: { code: string; name: string; failed: boolean; kw: number; pct: number }[]; lvOff: number; lvOn: number };
  savedBy?: string; savedAt?: string }
const planKeyOf = (ids: Iterable<string>) => [...ids].sort().join('+');

export default function HvLoadCard() {
  const { user } = useAuth();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [lv, setLv] = useState<Record<string, LvTrLoad>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<Tab>('live');
  const [plans, setPlans] = useState<Record<string, EmPlan>>({});
  const [openPlan, setOpenPlan] = useState<{ plan: Partial<EmPlan>; n: number } | null>(null);

  const load = async () => {
    setLoading(true); setError('');
    try {
      const [c, l, st, pl] = await Promise.all([apiFetch('/api/hv/config'), apiFetch('/api/lv/config').catch(() => null), apiFetch('/api/lv/settings').catch(() => null), apiFetch('/api/hv/plans').catch(() => ({}))]);
      setCfg(c); setLv(l ? lvByTransformer(l.panels, st?.defaultDf ?? 0.7) : {}); setPlans(pl || {});
    }
    catch (e: any) { setError(e?.message || 'Could not load the HV load card'); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const call = async (fn: () => Promise<void>) => { setSaving(true); try { await fn(); } catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); } };

  if (loading) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>Loading HV load card…</div>;
  if (error || !cfg) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#B91C1C' }}>{error}<div style={{ marginTop: 10 }}><button className="btn-secondary" onClick={load}>Retry</button></div></div>;

  const TABS: [Tab, string, JSX.Element][] = [['live', 'SLD & feeder details', <Activity size={14}/>], ['failure', 'Incomer failure / Bus coupler', <AlertTriangle size={14}/>], ['plan', 'Emergency plan', <ClipboardList size={14}/>],
    ['feeders', 'Feeders & components', <Settings2 size={14}/>]];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#FEF3C7', color: '#B45309', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Zap size={22}/></div>
        <div><div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>HV Load Card — {cfg.voltageKv} kV Switching Station</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>{cfg.incomers.length} EWE incomers · {cfg.buses.length} bus sections · couplers {cfg.couplers.map(c => c.id).join(' / ')} · {cfg.feeders.length} outgoing feeders · {cfg.drawing}</div></div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8, flexWrap: 'wrap' }}>
          {TABS.map(([k, t, ic]) => <button key={k} onClick={() => setTab(k)} style={{ padding: '6px 11px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, background: tab === k ? '#fff' : 'transparent', color: tab === k ? '#1E293B' : '#64748B', boxShadow: tab === k ? '0 1px 2px rgba(0,0,0,.08)' : 'none' }}>{ic}{t}</button>)}
        </div>
      </div>
      {tab === 'live' && <HvDetails cfg={cfg} lv={lv} onFrom={isManager ? (i, text) => call(async () => setCfg(await apiFetch('/api/hv/config', { method: 'PUT', body: JSON.stringify({ ...cfg, incomers: cfg.incomers.map(x => x.id === i.id ? { ...x, from: text } : x) }) }))) : undefined}/>}
      {tab === 'failure' && <FailureView key={openPlan ? `p${openPlan.n}` : 'free'} cfg={cfg} readings={[]} lv={lv} init={openPlan?.plan} isManager={isManager} plans={plans}
        onSavePlan={pl => call(async () => { setPlans(await apiFetch(`/api/hv/plans/${encodeURIComponent(pl.key)}`, { method: 'PUT', body: JSON.stringify(pl) })); })}/>}
      {tab === 'plan' && <PlanView cfg={cfg} plans={plans} isManager={isManager} saving={saving}
        onOpen={pl => { setOpenPlan({ plan: pl, n: Date.now() }); setTab('failure'); }}
        onDelete={key => call(async () => { if (!confirm('Delete this emergency plan?')) return; setPlans(await apiFetch(`/api/hv/plans/${encodeURIComponent(key)}`, { method: 'DELETE' })); })}/>}
      {tab === 'feeders' && <FeedersView cfg={cfg} isManager={isManager} saving={saving}
        onSave={(c) => call(async () => setCfg(await apiFetch('/api/hv/config', { method: 'PUT', body: JSON.stringify(c) })))}
        onReset={() => call(async () => { if (!confirm('Reset the layout, feeder load types and capacities back to the SLD defaults?')) return; setCfg(await apiFetch('/api/hv/config/reset', { method: 'POST' })); })}/>}
    </div>
  );
}

// ── SLD (design loads) + feeder / breaker details ──────────────────
function HvDetails({ cfg, lv, onFrom }: { cfg: Cfg; lv: Record<string, LvTrLoad>; onFrom?: (i: Incomer, text: string) => void }) {
  const ka = cfg.buses[0]?.faultKa || 31.5, kv = cfg.voltageKv;
  const ic = (i: Incomer) => compsOf(i, () => defaultHvComps('incomer', i, ka, kv)), cc = (c: Coupler) => compsOf(c, () => defaultHvComps('coupler', c, ka, kv)), fc = (f: Feeder) => compsOf(f, () => defaultHvComps('feeder', f, ka, kv));
  const tcl = cfg.feeders.reduce((s, f) => s + f.tclKw, 0), mdl = cfg.feeders.reduce((s, f) => s + f.mdlKw, 0), trs = cfg.feeders.filter(f => f.transformer);
  const tile = (l: string, v: string, s: string, c: string) => <div key={l} className="glass-card" style={{ padding: '10px 14px', borderLeft: `4px solid ${c}` }}><div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>{l}</div><div style={{ fontSize: 19, fontWeight: 800 }}>{v}</div><div style={{ fontSize: 11, color: c, fontWeight: 700 }}>{s}</div></div>;
  return (
    <>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        {tile('Total connected load', `${n0(tcl)} kW`, 'sum of feeder TCL', '#0369A1')}
        {tile('Design max. demand', `${n0(mdl)} kW`, `${n1(ampOf(mdl, kv, cfg.pf))} A @ ${kv} kV`, '#7C3AED')}
        {cfg.incomers.map(i => tile(i.name, `${n0(i.mdlKw)} kW`, `design MDL · ${n0(ampOf(i.mdlKw, kv, cfg.pf) / i.capacityA * 100)}% of ${i.capacityA} A`, pctC(ampOf(i.mdlKw, kv, cfg.pf) / i.capacityA * 100)))}
        {tile('Transformers', `${trs.length}`, `${n0(trs.reduce((s, f) => s + f.kva, 0))} kVA installed`, '#15803D')}
        {Object.keys(lv).length > 0 && tile('LV load card', `${n0(Object.values(lv).reduce((s, t) => s + sumPrio(t.est), 0))} kW`, `estimated · ${n0(Object.values(lv).reduce((s, t) => s + sumPrio(t.conn), 0))} kW connected (${Object.keys(lv).length} LV panels)`, '#B45309')}
      </div>
      <div className="glass-card" style={{ padding: 14 }}>
        <div style={{ fontSize: 11, color: '#64748B', marginBottom: 8 }}>Design loads from the SLD (MDL = connected load × demand factor).</div>
        <Sld cfg={cfg} closed={new Set(cfg.couplers.filter(c => c.normally === 'Closed').map(c => c.id))} inc={i => ({ kw: i.mdlKw, a: ampOf(i.mdlKw, kv, cfg.pf) })} fdr={f => ({ kw: f.mdlKw || undefined, a: f.mdlKw ? ampOf(f.mdlKw, kv, cfg.pf) : undefined, design: !!f.mdlKw })} lv={lv} onFrom={onFrom}/>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1500 }}>
          <thead><tr><th>Panel</th><th>Incomer / feeder</th><th>Bus</th><th>Load type</th><th>Transformer → LV panel</th><th>CT ratio</th><th style={{ textAlign: 'right' }}>TCL kW</th><th style={{ textAlign: 'right' }}>MDL kW</th><th style={{ textAlign: 'right', background: '#FFFBEB' }}>LV connected kW</th><th style={{ textAlign: 'right', background: '#FFFBEB' }}>LV estimated kW</th><th style={{ background: '#FFFBEB' }}>Critical / Essential / Non-ess. (est.)</th><th>Components (make)</th></tr></thead>
          <tbody>
            {cfg.buses.map(b => [
              ...cfg.incomers.filter(i => i.bus === b.id).map(i => <tr key={i.id} style={{ background: '#F0F9FF' }}><td><b>{i.code}</b></td><td><b>{i.name}</b><div style={{ fontSize: 10, color: '#64748B' }}>{i.from && <span style={{ color: '#B91C1C', fontWeight: 800 }}>From: {i.from} · </span>}{i.rmu} · {i.cable}</div></td><td style={{ whiteSpace: 'nowrap' }}>{b.name}</td><td>EWE supply</td><td/><td>{i.ctRatio}</td><td style={{ textAlign: 'right' }}>{n0(i.tclKw)}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{n0(i.mdlKw)}</td><td style={{ textAlign: 'right' }}>{(() => { const v = cfg.feeders.filter(f => f.bus === b.id).reduce((s, f) => s + (lv[f.transformer] ? sumPrio(lv[f.transformer].conn) : 0), 0); return v ? n0(v) : ''; })()}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{(() => { const v = cfg.feeders.filter(f => f.bus === b.id).reduce((s, f) => s + (lv[f.transformer] ? sumPrio(lv[f.transformer].est) : 0), 0); return v ? n0(v) : ''; })()}</td><td/><td style={{ fontSize: 11, color: '#475569' }}>{compSummary(ic(i))}</td></tr>),
              ...cfg.feeders.filter(f => f.bus === b.id).map(f => <tr key={f.code} style={{ opacity: f.spare ? 0.6 : 1 }}><td>{f.code}</td><td>{f.name}{f.area && <div style={{ fontSize: 10, color: '#64748B' }}>{f.area}</div>}</td><td style={{ whiteSpace: 'nowrap' }}>{b.name}</td><td>{f.loadType} {chip(f.priority, PRI_C[f.priority] || PRI_C.Essential)}</td>
                <td>{f.transformer ? `${f.transformer} ${f.kva} kVA → ${f.lvPanel}${f.substation ? ` (${f.substation})` : ''}` : '—'}</td><td>{f.ctRatio}</td><td style={{ textAlign: 'right' }}>{f.tclKw ? n0(f.tclKw) : ''}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{f.mdlKw ? n0(f.mdlKw) : ''}</td>{(() => { const t = lv[f.transformer]; return t ? <><td style={{ textAlign: 'right' }}>{n0(sumPrio(t.conn))}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{n0(sumPrio(t.est))}</td><td style={{ fontSize: 11, whiteSpace: 'nowrap' }}>{PRIOS.map((p, k) => <span key={p} style={{ color: (PRI_C[p] || PRI_C.Essential)[1], fontWeight: 700 }}>{k ? ' / ' : ''}{n0(t.est[p])}</span>)}</td></> : <td colSpan={3} style={{ fontSize: 11, color: '#94A3B8' }}>{f.transformer ? 'LV SLD pending' : ''}</td>; })()}<td style={{ fontSize: 11, color: '#475569' }}>{compSummary(fc(f))}</td></tr>),
            ])}
            {cfg.couplers.map(c => <tr key={c.id} style={{ background: '#F8FAFC' }}><td><b>{c.id}</b></td><td>{c.name} (normally {c.normally.toLowerCase()})</td><td>{c.between.map(b => cfg.buses.find(x => x.id === b)?.name).join(' ↔ ')}</td><td>Bus coupler</td><td/><td>{c.ctRatio}</td><td/><td/><td/><td/><td/><td style={{ fontSize: 11, color: '#475569' }}>{compSummary(cc(c))}</td></tr>)}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── Incomer failure → bus-coupler transfer study ─────────────────────
type Basis = 'latest' | 'peak' | 'mdl' | 'tcl' | 'lvest' | 'lvconn';
const PRI_SHORT: Record<Prio, string> = { Critical: 'Critical', Essential: 'Essential', 'Non-essential': 'Non-essential' };
function FailureView({ cfg, readings, lv, init, isManager, plans, onSavePlan }: { cfg: Cfg; readings: Reading[]; lv: Record<string, LvTrLoad>; init?: Partial<EmPlan>; isManager: boolean; plans: Record<string, EmPlan>; onSavePlan: (p: EmPlan) => void }) {
  const { user } = useAuth();
  const hasLv = Object.keys(lv).length > 0;
  const [basis, setBasis] = useState<Basis>((init?.basis as Basis) || (readings.length ? 'latest' : hasLv ? 'lvest' : 'mdl'));
  const [keep, setKeep] = useState<Set<Prio>>(new Set(init?.keep || PRIOS));      // priorities picked up through the bus coupler (all feeders of the failed incomer's bus)
  const [fKeep, setFKeep] = useState<Record<string, Set<Prio>>>(Object.fromEntries(Object.entries(init?.fKeep || {}).map(([k, v]) => [k, new Set(v)])));   // per-feeder choice (overrides the above)
  const [failed, setFailed] = useState<Set<string>>(new Set(init?.failed || [cfg.incomers[0]?.id].filter(Boolean)));
  const [shed, setShed] = useState<Set<string>>(new Set(init?.shed || []));
  const [notes, setNotes] = useState(init?.notes || '');
  const [manual, setManual] = useState<Set<string> | null>(init?.closed ? new Set(init.closed) : null);
  const [capA, setCapA] = useState<Record<string, number>>({ ...Object.fromEntries(cfg.incomers.map(i => [i.id, i.capacityA])), ...(init?.capA || {}) });
  const c2: Cfg = useMemo(() => ({ ...cfg, incomers: cfg.incomers.map(i => ({ ...i, capacityA: capA[i.id] || i.capacityA })) }), [cfg, capA]);
  const latest = readings[0];
  const peak = useMemo(() => Object.fromEntries(cfg.feeders.map(f => [f.code, Math.max(0, ...readings.map(r => kwOf(r.feeders?.[f.code], r.busKv?.[f.bus] || cfg.voltageKv, cfg.pf) || 0))])), [cfg, readings]);
  // priority split of an HV feeder's load: from its LV panel (by transformer); HV-only feeders use the HV feeder priority
  const prioKw = (f: Feeder): { kw: PrioKw; design: boolean } => {
    const t = lv[f.transformer], one = (v: number): PrioKw => ({ Critical: 0, Essential: 0, 'Non-essential': 0, [prioOf(f.priority)]: v });
    const scale = (v: number): PrioKw => { const c = t ? sumPrio(t.conn) : 0; return c ? Object.fromEntries(PRIOS.map(p => [p, t!.conn[p] / c * v])) as PrioKw : one(v); };
    if (basis === 'lvest') return t ? { kw: t.est, design: false } : { kw: one(f.mdlKw), design: true };
    if (basis === 'lvconn') return t ? { kw: t.conn, design: false } : { kw: one(f.tclKw), design: true };
    if (basis === 'tcl') return { kw: scale(f.tclKw), design: true };
    if (basis === 'mdl') return { kw: scale(f.mdlKw), design: true };
    const r = loadInfoReading(f); return { kw: scale(r.kw), design: r.design };
  };
  const transferred = (bus: string) => cfg.incomers.some(i => i.bus === bus && failed.has(i.id));   // own incomer failed → fed through a coupler
  const keepOf = (f: Feeder): Set<Prio> => fKeep[f.code] ?? (transferred(f.bus) ? keep : new Set(PRIOS));
  const togglePrio = (f: Feeder, p: Prio) => { const n = new Set(keepOf(f)); n.has(p) ? n.delete(p) : n.add(p); setFKeep(x => ({ ...x, [f.code]: n })); setManual(null); };
  const loadInfo = (f: Feeder): { kw: number; design: boolean } => { const x = prioKw(f); return { kw: sumPrio(x.kw, keepOf(f)), design: x.design }; };
  const loadInfoReading = (f: Feeder): { kw: number; design: boolean } => {
    const v = basis === 'peak' ? (peak[f.code] || undefined) : kwOf(latest?.feeders?.[f.code], latest?.busKv?.[f.bus] || cfg.voltageKv, cfg.pf);
    return v !== undefined ? { kw: v, design: false } : { kw: f.mdlKw, design: true };
  };
  const load = (f: Feeder) => loadInfo(f).kw;
  const auto = bestCouplers(c2, failed, load, shed);
  const closed = manual || auto;
  const st = study(c2, failed, closed, load, shed);
  const normal = study(c2, new Set(), new Set(), load, new Set());
  const total = cfg.feeders.reduce((s, f) => s + sumPrio(prioKw(f).kw), 0);
  const xfer = cfg.feeders.filter(f => transferred(f.bus)), xferAll = xfer.reduce((s, f) => s + sumPrio(prioKw(f).kw), 0), xferKept = xfer.reduce((s, f) => s + (shed.has(f.code) ? 0 : load(f)), 0);
  const healthyCap = c2.incomers.filter(i => !failed.has(i.id)).reduce((s, i) => s + SQ3 * cfg.voltageKv * i.capacityA * cfg.pf, 0);
  // suggest shedding: per overloaded group, Non-essential first, then Essential (largest first); Critical never
  const suggestShed = () => {
    const s = new Set(shed);
    for (const g of st.groups.filter(x => x.status === 'ok' && x.pct > 100)) {
      const capKw = SQ3 * cfg.voltageKv * g.fedBy!.capacityA * cfg.pf; let kw = g.loadKw;
      const cands = cfg.feeders.filter(f => g.buses.includes(f.bus) && !s.has(f.code) && f.priority !== 'Critical' && load(f) > 0)
        .sort((a, b) => (a.priority === 'Non-essential' ? 0 : 1) - (b.priority === 'Non-essential' ? 0 : 1) || load(b) - load(a));
      for (const f of cands) { if (kw <= capKw) break; s.add(f.code); kw -= load(f); }
    }
    setShed(s);
  };
  const toggle = <T,>(set: Set<T>, v: T) => { const n = new Set(set); n.has(v) ? n.delete(v) : n.add(v); return n; };
  const steps: string[] = [];
  if (failed.size) {
    cfg.incomers.filter(i => failed.has(i.id)).forEach(i => steps.push(`Confirm ${i.code} ${i.name} breaker is OPEN (tripped) and racked out / earthed as required — no back-feed to EWE.`));
    if (st.lost > 0) steps.push(`⚠ ${n0(st.lost)} kW cannot be restored — no healthy incomer can reach ${st.groups.filter(g => g.status === 'dead').flatMap(g => g.buses).map(b => cfg.buses.find(x => x.id === b)?.name).join(', ')}.`);
    if (shed.size) steps.push(`Before closing the coupler, trip / keep OFF the shed feeders: ${[...shed].join(', ')}.`);
    cfg.feeders.filter(f => lv[f.transformer] && !shed.has(f.code)).forEach(f => {
      const off = PRIOS.filter(p => !keepOf(f).has(p)); if (!off.length) return;
      const list = lv[f.transformer].feeders.filter(x => off.includes(x.priority) && x.conn > 0);
      if (list.length) steps.push(`${transferred(f.bus) && closed.size ? 'Before closing the coupler, open' : 'Keep OFF'} these ${off.join(' / ')} LV feeders on ${f.transformer} (${f.code}): ${list.map(x => `${x.code} ${x.name}`).join('; ')}.`);
    });
    cfg.couplers.filter(c => closed.has(c.id)).forEach(c => { const g = st.busGroup[c.between[0]]; steps.push(`Close bus coupler ${c.id} (${cfg.buses.find(b => b.id === c.between[0])?.name} ↔ ${cfg.buses.find(b => b.id === c.between[1])?.name}) — transfers ${n0(st.flows[c.id] || 0)} kW, fed from ${g?.fedBy?.code} ${g?.fedBy?.name}.`); });
    st.groups.filter(g => g.status === 'ok').forEach(g => steps.push(`Watch ${g.fedBy!.code} ${g.fedBy!.name}: ${n1(g.amps)} A of ${g.fedBy!.capacityA} A (${n0(g.pct)}%)${g.pct > 100 ? ' — OVERLOADED, shed more load' : g.pct > 85 ? ' — high, monitor closely' : ''}.`));
    steps.push('When the failed incomer is restored: open the bus coupler FIRST, then close the incomer (never parallel two EWE incomers), then restore shed feeders one by one.');
  }

  // ── Emergency switching instruction (PDF): what stays ON / OFF for the scenario on screen ──
  const buildPdf = (): jsPDF => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), M = 10, now = new Date();
    const when = now.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const basisName = ({ lvest: 'LV load card - estimated (demand factors)', lvconn: 'LV load card - connected', mdl: 'Design max. demand (MDL)', tcl: 'Total connected load (TCL)', latest: 'Latest reading', peak: 'Peak reading' } as Record<string, string>)[basis] || basis;
    type RGB = [number, number, number];
    const GREEN: RGB = [22, 163, 74], RED: RGB = [220, 38, 38], DARK: RGB = [30, 41, 59], GREY: RGB = [148, 163, 184], PURPLE: RGB = [124, 58, 237];
    const PRC: Record<Prio, RGB> = { Critical: [185, 28, 28], Essential: [29, 78, 216], 'Non-essential': [71, 85, 105] };
    const txt = (t: string, x: number, y: number, size: number, opt: { bold?: boolean; color?: RGB; align?: 'left' | 'center' | 'right' } = {}) => {
      doc.setFont('helvetica', opt.bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...(opt.color || DARK)); doc.text(t, x, y, { align: opt.align || 'left' }); doc.setTextColor(0); };
    const wrap = (t: string, x: number, y: number, w: number, size: number, maxLines: number, opt: { bold?: boolean; color?: RGB } = {}) => {
      doc.setFont('helvetica', opt.bold ? 'bold' : 'normal'); doc.setFontSize(size); let ls: string[] = doc.splitTextToSize(t, w);
      if (ls.length > maxLines) { ls = ls.slice(0, maxLines); ls[maxLines - 1] = ls[maxLines - 1].replace(/.{0,2}$/, '..'); }
      doc.setTextColor(...(opt.color || DARK)); ls.forEach((l, k) => doc.text(l, x, y + k * size * 0.42, { align: 'center' })); doc.setTextColor(0); return ls.length; };
    const line = (x1: number, y1: number, x2: number, y2: number, c: RGB, w = 0.5) => { doc.setDrawColor(...c); doc.setLineWidth(w); doc.line(x1, y1, x2, y2); };
    /** breaker symbol: filled green square = ON / closed, white square with red X = OFF / open */
    const breaker = (cx: number, cy: number, on: boolean, sz = 3.6) => {
      const h = sz / 2; doc.setLineWidth(0.4);
      if (on) { doc.setFillColor(...GREEN); doc.setDrawColor(...GREEN); doc.rect(cx - h, cy - h, sz, sz, 'FD'); }
      else { doc.setFillColor(255, 255, 255); doc.setDrawColor(...RED); doc.rect(cx - h, cy - h, sz, sz, 'FD'); doc.line(cx - h, cy - h, cx + h, cy + h); doc.line(cx - h, cy + h, cx + h, cy - h); }
    };
    const box = (x: number, y: number, w: number, h: number, border: RGB, fill: RGB = [255, 255, 255]) => { doc.setFillColor(...fill); doc.setDrawColor(...border); doc.setLineWidth(0.4); doc.roundedRect(x, y, w, h, 1.2, 1.2, 'FD'); };
    const legend = (y: number) => {
      let x = W - M - 150; breaker(x, y - 1, true); txt('ON / CLOSED - keep in service', x + 3, y, 7);
      x += 50; breaker(x, y - 1, false); txt('OFF / OPEN - switch off & keep off', x + 3, y, 7);
      x += 54; ['Critical', 'Essential', 'Non-essential'].forEach((p, k) => txt(p === 'Non-essential' ? 'N = Non-ess' : `${p[0]} = ${p}`, x + k * 16 - (k ? 0 : 0), y, 6.5, { bold: true, color: PRC[p as Prio] }));
    };
    const pageHead = (title: string, sub: string) => {
      doc.setFillColor(185, 28, 28); doc.rect(0, 0, W, 14, 'F');
      txt('EMERGENCY SWITCHING INSTRUCTION', M, 6.5, 12, { bold: true, color: [255, 255, 255] });
      txt(`${COMPANY_NAME} · ${when} · failed: ${cfg.incomers.filter(i => failed.has(i.id)).map(i => i.code).join(', ') || 'none'}`, M, 11.5, 7.5, { color: [255, 255, 255] });
      txt(title, M, 21, 11, { bold: true }); if (sub) txt(sub, M, 25.5, 7.5, { color: [71, 85, 105] }); legend(21);
    };
    /** priority split, one per line: "C 891" — grey and struck through when not connected */
    const prioLine = (cx: number, y: number, kw: PrioKw, keepSet: Set<Prio>, live: boolean) => {
      PRIOS.filter(p => kw[p] > 0.05).forEach((p, k) => { const on = live && keepSet.has(p), yy = y + k * 3;
        txt(`${p === 'Non-essential' ? 'N' : p[0]} ${n0(kw[p])}`, cx, yy, 6, { bold: on, color: on ? PRC[p] : GREY, align: 'center' });
        if (!on) line(cx - 5, yy - 0.9, cx + 5, yy - 0.9, GREY, 0.25); });
    };
    const lvOn = (f: Feeder) => { const g = st.busGroup[f.bus]; return !f.spare && !shed.has(f.code) && g?.status === 'ok' && (load(f) > 0 || !lv[f.transformer]); };

    // ── page 1: scenario + HV single-line diagram ──
    pageHead(`1. HV switchgear ${cfg.voltageKv} kV - single-line diagram`, `Load basis: ${basisName} · plant ${n0(total)} kW · supplied ${n0(st.supplied)} kW · disconnected ${n0(total - st.supplied)} kW · through coupler ${n0(xferKept)} kW · prepared by ${user?.name || ''}`);
    const nb = cfg.buses.length, gapC = 22, cnt = cfg.buses.map(b => Math.max(2, cfg.feeders.filter(f => f.bus === b.id).length));
    const unit = (W - 2 * M - gapC * (nb - 1)) / cnt.reduce((a2, x) => a2 + x, 0);
    const yInc = 33, yIncBrk = 58, yBus = 66, yFBrk = 75, yFBox = 82, fBoxH = 40;
    let x = M; const busX: Record<string, [number, number]> = {};
    cfg.buses.forEach((b, bi) => {
      const w = cnt[bi] * unit, g = st.busGroup[b.id], energised = g?.status === 'ok'; busX[b.id] = [x, x + w];
      // incomer(s)
      cfg.incomers.filter(i => i.bus === b.id).forEach(i => {
        const cx = x + w / 2, down = failed.has(i.id), mine = g?.fedBy?.id === i.id, on = !down && mine;
        box(cx - 30, yInc, 60, 19, down ? RED : [14, 165, 233], down ? [254, 242, 242] : [240, 249, 255]);
        txt(`${i.code} · ${i.name}`, cx, yInc + 5, 8, { bold: true, align: 'center' });
        txt(down ? 'FAILED - breaker OPEN' : mine ? `${n0(g.loadKw)} kW · ${n1(g.amps)} A (${n0(g.pct)}%)` : 'standby', cx, yInc + 10.5, 7.5, { bold: true, color: down ? RED : mine ? (g.pct > 100 ? RED : GREEN) : GREY, align: 'center' });
        txt(`${i.rmu} · CT ${i.ctRatio}`, cx, yInc + 15.5, 6, { color: [100, 116, 139], align: 'center' });
        if (i.from) { doc.setFont('helvetica', 'bold'); doc.setFontSize(5.5); (doc.splitTextToSize(`From: ${i.from}`, Math.max(40, w / 2 - 4)) as string[]).slice(0, 2).forEach((ln, k) => txt(ln, cx + 2.5, yInc + 22.3 + k * 2.4, 5.5, { bold: true, color: RED })); }
        line(cx, yInc + 19, cx, yIncBrk - 1.8, on ? GREEN : GREY, 0.6); breaker(cx, yIncBrk, on, 4.2); line(cx, yIncBrk + 2.1, cx, yBus, on ? GREEN : GREY, 0.6);
        txt(on ? 'ON' : 'OFF', cx + 3.5, yIncBrk + 1, 7, { bold: true, color: on ? GREEN : RED });
      });
      // busbar
      doc.setDrawColor(...(energised ? GREEN : RED)); doc.setLineWidth(1.6); doc.line(x + 1, yBus, x + w - 1, yBus);
      txt(`${b.name} · ${cfg.voltageKv} kV`, x + 1, yBus - 1.8, 6.5, { bold: true });
      txt(g?.status === 'dead' ? 'DEAD' : g?.fedBy ? `fed by ${g.fedBy.code}` : '', x + w - 1, yBus - 1.8, 6.5, { bold: true, color: energised ? GREEN : RED, align: 'right' });
      // feeders
      cfg.feeders.filter(f => f.bus === b.id).forEach((f, k) => {
        const cx = x + unit * (k + 0.5), on = lvOn(f), c: RGB = f.spare ? GREY : on ? GREEN : RED;
        line(cx, yBus, cx, yFBrk - 1.8, energised ? GREEN : GREY, 0.45); breaker(cx, yFBrk, on); line(cx, yFBrk + 1.8, cx, yFBox, on ? GREEN : GREY, 0.45);
        box(cx - unit / 2 + 1, yFBox, unit - 2, fBoxH, c, f.spare ? [248, 250, 252] : on ? [240, 253, 244] : [254, 242, 242]);
        txt(f.code, cx, yFBox + 4.5, 8, { bold: true, align: 'center' });
        txt(f.spare ? 'Spare' : `${f.transformer} · ${f.kva} kVA`, cx, yFBox + 8.5, 6, { color: [71, 85, 105], align: 'center' });
        txt(f.spare ? 'OFF' : on ? 'ON' : 'OFF', cx, yFBox + 14, 9, { bold: true, color: f.spare ? GREY : on ? GREEN : RED, align: 'center' });
        if (!f.spare) txt(`${n0(on ? load(f) : 0)} kW`, cx, yFBox + 19, 8, { bold: true, align: 'center' });
        if (!f.spare) prioLine(cx, yFBox + 24, prioKw(f).kw, keepOf(f), on);
        if (!f.spare && !on) wrap(shed.has(f.code) ? 'tripped (shedding)' : g?.status !== 'ok' ? 'bus de-energised' : 'no LV load selected', cx, yFBox + 34.5, unit - 4, 5.5, 2, { color: RED });
        else if (on && f.substation) txt(`${f.substation}${f.dg ? ' · DG' : ''}`, cx, yFBox + 37, 5.5, { color: [100, 116, 139], align: 'center' });
      });
      x += w + gapC;
    });
    // bus couplers
    cfg.couplers.forEach(c => {
      const [a1, a2] = c.between, L = busX[a1], R = busX[a2]; if (!L || !R) return;
      const x1 = L[1] - 1, x2 = R[0] + 1, cx = (x1 + x2) / 2, on = closed.has(c.id);
      line(x1, yBus, cx - 2.3, yBus, on ? GREEN : GREY, 1.2); line(cx + 2.3, yBus, x2, yBus, on ? GREEN : GREY, 1.2); breaker(cx, yBus, on, 4.6);
      txt(c.id, cx, yBus - 4.5, 8, { bold: true, align: 'center' }); txt(on ? 'CLOSE' : 'OPEN', cx, yBus + 6, 7.5, { bold: true, color: on ? GREEN : RED, align: 'center' });
      if (on) txt(`${n0(st.flows[c.id] || 0)} kW`, cx, yBus + 10, 7, { bold: true, color: PURPLE, align: 'center' });
    });
    // incomer loading strip
    let yy = yFBox + fBoxH + 9;
    txt('Incomer loading after transfer', M, yy, 9, { bold: true }); yy += 5;
    c2.incomers.forEach((i, k) => { const g = st.busGroup[i.bus], mine = g?.fedBy?.id === i.id, xx = M + k * 92;
      txt(`${i.code} ${i.name}:`, xx, yy, 7.5, { bold: true });
      txt(failed.has(i.id) ? 'FAILED' : mine ? `${n0(g.loadKw)} kW · ${n1(g.amps)} A of ${i.capacityA} A (${n0(g.pct)}%)` : '-', xx + 40, yy, 7.5, { bold: true, color: failed.has(i.id) ? RED : mine && g.pct > 100 ? RED : GREEN }); });
    yy += 6; txt(`Priorities through the coupler: ${PRIOS.filter(p => keep.has(p)).join(' + ') || 'none'} (per-feeder choices shown under each feeder: C = Critical, E = Essential, N = Non-essential; grey = not connected)`, M, yy, 7, { color: [71, 85, 105] });

    // ── LV single-line diagrams: two transformers per page ──
    let nOn = 0, nOff = 0, slot = 0;
    const lvFeeders = cfg.feeders.filter(f => f.transformer && lv[f.transformer]);
    lvFeeders.forEach(f => {
      if (slot % 2 === 0) { doc.addPage(); pageHead('2. LV panels 415 V - outgoing feeder breakers', 'Keep the breakers shown green (ON) closed; switch OFF and keep OFF the breakers shown red (X) before the bus coupler is closed.'); }
      const top = slot % 2 === 0 ? 30 : 30 + (H - 40) / 2; slot++;
      const t = lv[f.transformer], g = st.busGroup[f.bus], live = lvOn(f), pk = keepOf(f), kwOf2 = (xx: { conn: number; est: number }) => basis === 'lvconn' ? xx.conn : xx.est;
      const onKw = t.feeders.filter(xx => live && pk.has(xx.priority)).reduce((s2, xx) => s2 + kwOf2(xx), 0);
      // transformer / incomer
      box(M, top, 70, 15, live ? GREEN : RED, live ? [240, 253, 244] : [254, 242, 242]);
      txt(`${f.transformer} · ${f.kva} kVA -> ${t.panel}`, M + 35, top + 5, 8, { bold: true, align: 'center' });
      txt(`from HV ${f.code} (${cfg.buses.find(b => b.id === f.bus)?.name}) · ${f.substation || ''}`, M + 35, top + 9.5, 6.5, { color: [71, 85, 105], align: 'center' });
      txt(live ? `${n0(onKw)} kW connected` : g?.status !== 'ok' ? 'HV bus dead - panel OFF' : 'HV feeder OFF - panel OFF', M + 35, top + 13.5, 7, { bold: true, color: live ? GREEN : RED, align: 'center' });
      const yb = top + 24, n = t.feeders.length, fw = (W - 2 * M - 76) / Math.max(n, 1), fx0 = M + 76;
      line(M + 35, top + 15, M + 35, yb - 2, live ? GREEN : GREY, 0.6); breaker(M + 35, yb - 4.5 + 0, live, 3.8);
      doc.setDrawColor(...(live ? GREEN : GREY)); doc.setLineWidth(1.4); doc.line(M + 30, yb, W - M, yb);
      txt('415 V bus', M + 38, yb - 1.5, 6.5, { bold: true, color: live ? GREEN : GREY });
      t.feeders.forEach((xx, k) => {
        const cx = fx0 + fw * (k + 0.5), on = live && pk.has(xx.priority); on ? nOn++ : nOff++;
        line(cx, yb, cx, yb + 5, live ? GREEN : GREY, 0.4); breaker(cx, yb + 7, on, 3.2); line(cx, yb + 8.6, cx, yb + 11, on ? GREEN : GREY, 0.4);
        box(cx - fw / 2 + 0.6, yb + 11, fw - 1.2, 40, on ? GREEN : RED, on ? [240, 253, 244] : [254, 242, 242]);
        txt(xx.code, cx, yb + 15, 6.8, { bold: true, align: 'center' });
        txt(on ? 'ON' : 'OFF', cx, yb + 20, 8, { bold: true, color: on ? GREEN : RED, align: 'center' });
        txt(`${n1(on ? kwOf2(xx) : 0)} kW`, cx, yb + 24.5, 6.5, { bold: true, align: 'center' });
        txt(xx.priority === 'Non-essential' ? 'Non-ess' : xx.priority, cx, yb + 28.5, 5.8, { bold: true, color: PRC[xx.priority], align: 'center' });
        wrap(xx.name, cx, yb + 32.5, fw - 2.4, 5.2, 4);
      });
    });

    // ── last page: switching sequence + sign-off ──
    doc.addPage(); pageHead('3. Switching sequence', `Failed incomer(s): ${cfg.incomers.filter(i => failed.has(i.id)).map(i => `${i.code} ${i.name}`).join(', ') || 'none'} · bus couplers ${cfg.couplers.map(c => `${c.id} ${closed.has(c.id) ? 'CLOSE' : 'OPEN'}`).join(', ')}`);
    let y = 31; doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5);
    steps.forEach((s2, k) => { const ws = doc.splitTextToSize(`${k + 1}. ${s2.replace(/↔/g, '<->').replace(/→/g, '->').replace(/⚠\s*/g, 'WARNING: ')}`, W - 2 * M); if (y + ws.length * 4 > H - 40) { doc.addPage(); y = 20; } doc.setTextColor(0); doc.text(ws, M, y); y += ws.length * 4 + 1.5; });
    if (notes.trim()) { y += 3; txt('Plan instructions', M, y, 10, { bold: true, color: PURPLE }); y += 4.5; doc.setFont('helvetica', 'normal'); doc.setFontSize(8.5); doc.setTextColor(0);
      const ws = doc.splitTextToSize(notes.replace(/↔/g, '<->').replace(/→/g, '->'), W - 2 * M); doc.text(ws, M, y); y += ws.length * 4 + 2; }
    y += 4; txt(`Summary: LV breakers ON ${nOn} · OFF ${nOff} · plant ${n0(total)} kW · supplied ${n0(st.supplied)} kW`, M, y, 10, { bold: true }); y += 10;
    [['Prepared by', user?.name || ''], ['Approved by (Manager / Deputy)', ''], ['Carried out by (shift engineer)', '']].forEach(([l, v], k) => { const xx = M + k * 90;
      txt(l, xx, y, 9); line(xx, y + 12, xx + 80, y + 12, DARK, 0.3); txt(v || 'Name / signature / time', xx, y + 16, 7.5, { color: [100, 116, 139] }); });
    const pages = doc.getNumberOfPages();
    for (let i = 1; i <= pages; i++) { doc.setPage(i); txt(`Emergency switching · ${when} · page ${i} of ${pages}`, W - M, H - 4, 7, { color: [120, 120, 120], align: 'right' }); }
    return doc;
  };
  const caseKey = planKeyOf(failed), existing = plans[caseKey];
  const caseName = cfg.incomers.filter(i => failed.has(i.id)).map(i => i.name.replace(/^EWE\s*/, '')).join(' & ');
  const savePlan = () => {
    if (!failed.size) return;
    if (existing && !confirm(`Replace the stored plan for ${caseName} failure (saved ${existing.savedAt ? new Date(existing.savedAt).toLocaleString('en-GB') : ''})?`)) return;
    let lvOn = 0, lvOff = 0;
    cfg.feeders.filter(f => f.transformer && lv[f.transformer]).forEach(f => { const g = st.busGroup[f.bus], live = g?.status === 'ok' && !shed.has(f.code), pk = keepOf(f);
      lv[f.transformer].feeders.forEach(x => (live && pk.has(x.priority) ? lvOn++ : lvOff++)); });
    onSavePlan({ key: caseKey, failed: [...failed], closed: [...closed], keep: [...keep], fKeep: Object.fromEntries(Object.entries(fKeep).map(([k, v]) => [k, [...v]])), shed: [...shed], basis, capA, notes,
      summary: { total, supplied: st.supplied, lost: st.lost, through: xferKept, couplers: cfg.couplers.filter(c => closed.has(c.id)).map(c => c.id),
        incomers: c2.incomers.map(i => { const g = st.busGroup[i.bus], mine = g?.fedBy?.id === i.id; return { code: i.code, name: i.name, failed: failed.has(i.id), kw: mine ? g.loadKw : 0, pct: mine ? g.pct : 0 }; }), lvOn, lvOff } });
  };
  const pdfName = () => `Emergency_switching_${cfg.incomers.filter(i => failed.has(i.id)).map(i => i.code).join('_') || 'normal'}_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.pdf`;
  const canShare = typeof navigator !== 'undefined' && !!(navigator as any).canShare && (() => { try { return (navigator as any).canShare({ files: [new File([new Blob(['x'])], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; } })();
  const sharePdf = async () => {
    const file = new File([buildPdf().output('blob')], pdfName(), { type: 'application/pdf' });
    try { await (navigator as any).share({ files: [file], title: 'Emergency switching instruction', text: `Incomer failure: ${cfg.incomers.filter(i => failed.has(i.id)).map(i => i.code).join(', ')}` }); } catch { /* cancelled */ }
  };
  return (
    <>
      <div className="glass-card" style={{ padding: '12px 16px', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
        <div><b>Failed incomer(s):</b> {cfg.incomers.map(i => <label key={i.id} style={{ marginLeft: 10, cursor: 'pointer', fontWeight: 700, color: failed.has(i.id) ? '#DC2626' : '#334155' }}><input type="checkbox" checked={failed.has(i.id)} onChange={() => { setFailed(toggle(failed, i.id)); setManual(null); setShed(new Set()); setFKeep({}); }}/> {i.code} {i.name}</label>)}</div>
        <div><b>Load basis:</b> <select value={basis} onChange={e => { setBasis(e.target.value as Basis); setShed(new Set()); }} style={{ ...inp, width: 'auto' }}>
          {readings.length > 0 && <><option value="latest">Latest reading{latest ? ` (${fmtDT(latest.at)})` : ''}</option><option value="peak">Peak of all readings</option></>}{hasLv && <><option value="lvest">LV load card — estimated (demand factors)</option><option value="lvconn">LV load card — connected</option></>}<option value="mdl">Design max. demand (MDL)</option><option value="tcl">Total connected load (TCL)</option></select></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}><b>All feeders of the failed incomer's bus:</b>
          {PRIOS.map(p => { const on = keep.has(p), [bg, c] = PRI_C[p] || PRI_C.Essential; return <button key={p} onClick={() => { const n = new Set(keep); on ? n.delete(p) : n.add(p); setKeep(n); setFKeep(x => Object.fromEntries(Object.entries(x).filter(([code]) => !cfg.feeders.some(f => f.code === code && transferred(f.bus))))); setManual(null); setShed(new Set()); }}
            style={{ padding: '4px 10px', borderRadius: 14, border: `1.5px solid ${on ? c : '#CBD5E1'}`, background: on ? bg : '#fff', color: on ? c : '#94A3B8', fontWeight: 800, fontSize: 11, cursor: 'pointer' }}>{on ? '✓ ' : ''}{PRI_SHORT[p]} <span style={{ fontWeight: 600 }}>{n0(cfg.feeders.filter(f => transferred(f.bus)).reduce((s2, f) => s2 + prioKw(f).kw[p], 0))} kW</span></button>; })}
        </div>
        <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
          {manual && <button style={btn('#EFF6FF', '#BFDBFE', '#1D4ED8')} onClick={() => setManual(null)}><RotateCcw size={11}/> Use suggested couplers</button>}
          <button style={btn('#FFF7ED', '#FED7AA', '#C2410C')} onClick={suggestShed} disabled={!st.groups.some(g => g.pct > 100)}>Suggest load shedding</button>
          <button style={btn('#B91C1C', '#B91C1C', '#fff')} disabled={!failed.size} title={failed.size ? 'PDF for the team: breakers ON / OFF, loads and switching sequence' : 'Tick a failed incomer first'} onClick={() => buildPdf().save(pdfName())}><FileText size={11}/> Emergency switching PDF</button>
          {isManager && <button style={btn('#fff', '#C4B5FD', '#6D28D9')} disabled={!failed.size} title="Store this arrangement as the emergency plan for this failure case" onClick={savePlan}><Save size={11}/> {existing ? 'Update' : 'Save as'} emergency plan</button>}
          {canShare && failed.size > 0 && <button style={btn('#fff', '#FCA5A5', '#B91C1C')} onClick={sharePdf}><Share2 size={11}/> Share</button>}
          {shed.size > 0 && <button style={btn('#fff', '#E2E8F0', '#334155')} onClick={() => setShed(new Set())}>Restore all feeders</button>}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        {[['Total plant load', `${n0(total)} kW`, `${n1(ampOf(total, cfg.voltageKv, cfg.pf))} A @ ${cfg.voltageKv} kV, PF ${cfg.pf}`, '#0369A1'],
          ['Load supplied', `${n0(st.supplied)} kW`, `${total ? n0(st.supplied / total * 100) : 0}% of plant load`, st.supplied >= total - 1 ? '#15803D' : '#D97706'],
          ['Load lost (dead bus)', `${n0(st.lost)} kW`, st.lost ? 'no healthy source' : 'all buses energised', st.lost ? '#DC2626' : '#15803D'],
          ['Load shed', `${n0(st.shed + cfg.feeders.filter(f => !shed.has(f.code)).reduce((s, f) => s + sumPrio(prioKw(f).kw) - load(f), 0))} kW`, `${shed.size ? `${shed.size} HV feeder(s) tripped · ` : ''}${cfg.feeders.filter(f => keepOf(f).size < 3).length} feeder(s) with loads disconnected`, shed.size || cfg.feeders.some(f => keepOf(f).size < 3) ? '#C2410C' : '#64748B'],
          ...(failed.size ? [['Taken through coupler', `${n0(xferKept)} kW`, `of ${n0(xferAll)} kW on the failed incomer's bus`, '#7C3AED']] : []),
          ['Healthy incomer capacity', `${n0(healthyCap)} kW`, `${cfg.incomers.length - failed.size} of ${cfg.incomers.length} incomers`, healthyCap >= total ? '#15803D' : '#DC2626'],
        ].map(([l, v, s, c]) => <div key={l} className="glass-card" style={{ padding: '10px 14px', borderLeft: `4px solid ${c}` }}><div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>{l}</div><div style={{ fontSize: 19, fontWeight: 800, color: '#0F172A' }}>{v}</div><div style={{ fontSize: 11, color: c, fontWeight: 700 }}>{s}</div></div>)}
      </div>
      {st.parallel && <div className="glass-card" style={{ padding: '10px 16px', background: '#FAF5FF', border: '1px solid #D8B4FE', color: '#7E22CE', fontWeight: 700, fontSize: 13 }}><AlertTriangle size={14} style={{ verticalAlign: -2 }}/> Interlock: this coupler arrangement parallels two healthy EWE incomers — not permitted. Open one coupler.</div>}
      <div className="glass-card" style={{ padding: 14 }}>
        <div style={{ fontSize: 11, color: '#64748B', marginBottom: 8 }}>Click an incomer to fail / restore it, a bus coupler to open / close it (the suggestion is pre-selected), a feeder to shed / restore it. Green bus = energised, red = dead. Under each feeder: its LV load by priority — click Critical / Essential / Non-ess. to connect (☑) or disconnect (☐) that part of the feeder's load; the buttons above set all feeders of the failed incomer's bus at once.</div>
        <Sld cfg={c2} st={st} failed={failed} closed={closed} shed={shed} lv={lv}
          inc={i => { const g = st.busGroup[i.bus]; return failed.has(i.id) ? {} : g?.fedBy?.id === i.id ? { kw: g.loadKw, a: g.amps } : { extra: 'parallel' }; }}
          fdr={f => { const x = loadInfo(f), pk = prioKw(f).kw, k = keepOf(f); return { kw: x.kw || (f.spare ? undefined : 0), a: x.kw ? ampOf(x.kw, cfg.voltageKv, cfg.pf) : undefined, design: x.design && basis !== 'mdl' && basis !== 'tcl' && !f.spare,
            prio: f.spare ? undefined : PRIOS.map(p => ({ p, kw: pk[p], on: k.has(p) })) }; }}
          onIncomer={i => { setFailed(toggle(failed, i.id)); setManual(null); setShed(new Set()); setFKeep({}); }} onCoupler={c => setManual(toggle(closed, c.id))} onFeeder={f => setShed(toggle(shed, f.code))} onPrio={togglePrio}/>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: 14 }}>
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          <div style={{ padding: '10px 14px', fontWeight: 800, fontSize: 13, borderBottom: '1px solid #E5E7EB' }}>Incomer loading — normal vs after transfer</div>
          <table className="data-table" style={{ fontSize: 12, width: '100%' }}>
            <thead><tr><th>Incomer</th><th style={{ textAlign: 'right' }}>Capacity A</th><th style={{ textAlign: 'right' }}>Normal kW / A</th><th style={{ textAlign: 'right' }}>After kW / A</th><th style={{ textAlign: 'right' }}>Loading</th></tr></thead>
            <tbody>{c2.incomers.map(i => { const gn = normal.busGroup[i.bus], g = st.busGroup[i.bus], mine = g?.fedBy?.id === i.id; return <tr key={i.id} style={{ background: failed.has(i.id) ? '#FEF2F2' : undefined }}>
              <td><b>{i.code}</b> {i.name}</td>
              <td style={{ textAlign: 'right' }}><input type="number" value={capA[i.id]} min={1} onChange={e => setCapA(x => ({ ...x, [i.id]: Number(e.target.value) || 0 }))} style={{ ...inp, width: 70, textAlign: 'right' }} title="Allowed current (CT / cable / EWE contract)"/></td>
              <td style={{ textAlign: 'right' }}>{n0(gn.loadKw)} / {n1(gn.amps)}</td>
              <td style={{ textAlign: 'right', fontWeight: 800 }}>{failed.has(i.id) ? <span style={{ color: '#DC2626' }}>FAILED</span> : mine ? `${n0(g.loadKw)} / ${n1(g.amps)}` : '—'}</td>
              <td style={{ textAlign: 'right', fontWeight: 800, color: mine ? pctC(g.pct) : '#94A3B8' }}>{mine ? `${n0(g.pct)}%` : ''}</td></tr>; })}</tbody>
          </table>
          <div style={{ padding: '8px 14px', fontSize: 11, color: '#64748B' }}>Bus rating {cfg.buses[0]?.ratingA} A, coupler CT {cfg.couplers[0]?.ctRatio}. Capacity defaults to the incomer CT primary ({cfg.incomers[0]?.ctRatio}); change it to the EWE agreed demand if lower.</div>
        </div>
        <div className="glass-card" style={{ padding: '10px 14px' }}>
          <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>{st.lost || st.overload ? <AlertTriangle size={15} color="#DC2626"/> : <CheckCircle2 size={15} color="#16A34A"/>} Switching sequence</div>
          {failed.size ? <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#334155', lineHeight: 1.6 }}>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
            : <div style={{ fontSize: 12, color: '#64748B' }}>All incomers healthy — couplers {cfg.couplers.map(c => c.id).join(' / ')} stay {cfg.couplers.map(c => c.normally).join(' / ')}. Tick an incomer above to study its failure.</div>}
          {failed.size > 0 && <div style={{ marginTop: 10 }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#6D28D9' }}>Emergency plan — {caseName} failure {existing ? <span style={{ fontWeight: 600, color: '#15803D' }}>· stored {existing.savedAt ? new Date(existing.savedAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''}</span> : <span style={{ fontWeight: 600, color: '#B45309' }}>· not stored yet</span>}</div>
            <textarea value={notes} onChange={e => setNotes(e.target.value)} readOnly={!isManager} rows={4} placeholder={isManager ? 'Instructions for the team: who to call (EWE / manager), DG start, process stop order, special checks…' : 'No instructions stored'}
              style={{ ...inp, marginTop: 4, resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.4 }}/>
          </div>}
        </div>
      </div>
    </>
  );
}

// ── Emergency plans: one card per failure case ──────────────────────
function PlanView({ cfg, plans, isManager, saving, onOpen, onDelete }: { cfg: Cfg; plans: Record<string, EmPlan>; isManager: boolean; saving: boolean; onOpen: (p: Partial<EmPlan>) => void; onDelete: (key: string) => void }) {
  const ids = cfg.incomers.map(i => i.id);
  const cases: string[][] = [...ids.map(i => [i]), ...ids.flatMap((a, k) => ids.slice(k + 1).map(b => [a, b]))];
  const extra = Object.keys(plans).filter(k => !cases.some(c => planKeyOf(c) === k)).map(k => k.split('+'));
  const nm = (id: string) => cfg.incomers.find(i => i.id === id);
  const card = (c: string[]) => {
    const key = planKeyOf(c), p = plans[key], s = p?.summary, worst = c.length > 1;
    return <div key={key} className="glass-card" style={{ padding: 14, borderTop: `4px solid ${p ? '#16A34A' : worst ? '#DC2626' : '#D97706'}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
        <div style={{ flex: 1 }}><div style={{ fontSize: 14, fontWeight: 800, color: '#1E293B' }}>{c.map(id => nm(id)?.name.replace(/^EWE\s*/, '')).join(' & ')} failure</div>
          <div style={{ fontSize: 11, color: '#64748B' }}>{c.map(id => `${nm(id)?.code} (${cfg.buses.find(b => b.id === nm(id)?.bus)?.name})`).join(' + ')}{worst ? ' · worst case' : ''}</div></div>
        {chip(p ? 'PLAN READY' : 'NOT PREPARED', p ? ['#DCFCE7', '#15803D'] : ['#FEF3C7', '#B45309'])}
      </div>
      {p && s ? <>
        <div style={{ fontSize: 12, color: '#334155', lineHeight: 1.6 }}>
          <div><b>Close coupler:</b> {s.couplers.length ? s.couplers.join(', ') : 'none'} · <b>through coupler:</b> {n0(s.through)} kW</div>
          <div><b>Supplied:</b> {n0(s.supplied)} of {n0(s.total)} kW{s.lost ? <span style={{ color: '#DC2626' }}> · {n0(s.lost)} kW on dead bus</span> : ''}</div>
          <div><b>LV breakers:</b> <span style={{ color: '#15803D', fontWeight: 700 }}>{s.lvOn} ON</span> · <span style={{ color: '#DC2626', fontWeight: 700 }}>{s.lvOff} OFF</span> · keep {p.keep.map(x => x === 'Non-essential' ? 'Non-ess' : x).join(' + ') || 'none'}{Object.keys(p.fKeep || {}).length ? ` (+${Object.keys(p.fKeep).length} feeder choices)` : ''}</div>
          <div>{s.incomers.map(i => <span key={i.code} style={{ marginRight: 10, color: i.failed ? '#DC2626' : pctC(i.pct), fontWeight: 700 }}>{i.code} {i.failed ? 'FAILED' : `${n0(i.pct)}%`}</span>)}</div>
        </div>
        {p.notes && <div style={{ fontSize: 12, background: '#FAF5FF', border: '1px solid #E9D5FF', borderRadius: 8, padding: '6px 8px', whiteSpace: 'pre-wrap', color: '#3B0764' }}>{p.notes}</div>}
        <div style={{ fontSize: 10, color: '#94A3B8' }}>Saved by {String(p.savedBy || '').replace(/\s*\(.*\)$/, '')} · {p.savedAt ? new Date(p.savedAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''}</div>
        <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
          <button className="btn-primary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }} onClick={() => onOpen(p)}><FolderOpen size={13}/> Open plan / PDF</button>
          {isManager && <button style={btn('#fff', '#FECACA', '#DC2626')} disabled={saving} onClick={() => onDelete(key)}><Trash2 size={11}/> Delete</button>}
        </div>
      </> : <>
        <div style={{ fontSize: 12, color: '#64748B' }}>No plan stored for this case yet.{isManager ? ' Prepare it in the failure study: set the couplers and the Critical / Essential / Non-ess loads per feeder, write the instructions, then press "Save as emergency plan".' : ' Ask the Manager / Deputy to prepare it.'}</div>
        <div style={{ marginTop: 'auto' }}><button className="btn-secondary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }} onClick={() => onOpen({ failed: c })}><AlertTriangle size={13}/> {isManager ? 'Prepare plan' : 'Open failure study'}</button></div>
      </>}
    </div>;
  };
  return (
    <>
      <div className="glass-card" style={{ padding: '12px 16px', fontSize: 12, color: '#334155' }}>
        <b style={{ fontSize: 14 }}>Emergency plans</b> — one stored plan per incomer-failure case. In an emergency open the case, check the diagram and press <b>Emergency switching PDF</b> (or Share) for the team.
        <span style={{ marginLeft: 6, color: '#64748B' }}>{Object.keys(plans).length} of {cases.length} cases prepared.</span>
      </div>
      <div style={{ fontSize: 12, fontWeight: 800, color: '#B45309', margin: '2px 2px -6px' }}>Single incomer failure</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>{cases.filter(c => c.length === 1).map(card)}</div>
      <div style={{ fontSize: 12, fontWeight: 800, color: '#DC2626', margin: '2px 2px -6px' }}>Two incomers failed (worst case)</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 }}>{[...cases.filter(c => c.length === 2), ...extra].map(card)}</div>
    </>
  );
}

// ── Feeders & load types (layout master) ─────────────────────────────
function FeedersView({ cfg, isManager, saving, onSave, onReset }: { cfg: Cfg; isManager: boolean; saving: boolean; onSave: (c: Cfg) => void; onReset: () => void }) {
  const [d, setD] = useState<Cfg>(cfg);
  useEffect(() => setD(cfg), [cfg]);
  const dirty = JSON.stringify(d) !== JSON.stringify(cfg);
  const setF = (i: number, k: keyof Feeder, v: any) => setD(x => ({ ...x, feeders: x.feeders.map((f, j) => j === i ? { ...f, [k]: v, ...(k === 'loadType' ? { spare: v === 'Spare' } : {}) } : f) }));
  const setI = (i: number, k: keyof Incomer, v: any) => setD(x => ({ ...x, incomers: x.incomers.map((f, j) => j === i ? { ...f, [k]: v } : f) }));
  const ro = !isManager;
  const [open, setOpen] = useState<string>('');
  const ka = d.buses[0]?.faultKa || 31.5;
  const cbtn = (key: string, comps: Comp[], saved: boolean) => <button style={btn(open === key ? '#EFF6FF' : '#fff', open === key ? '#93C5FD' : '#E2E8F0', saved ? '#1D4ED8' : '#B45309')} onClick={() => setOpen(open === key ? '' : key)}>{comps.length} items{saved ? '' : ' *'}</button>;
  const setCompsF = (i: number, cs: Comp[]) => setD(x => ({ ...x, feeders: x.feeders.map((f, j) => j === i ? { ...f, components: cs } : f) }));
  const setCompsI = (i: number, cs: Comp[]) => setD(x => ({ ...x, incomers: x.incomers.map((f, j) => j === i ? { ...f, components: cs } : f) }));
  const setCompsC = (i: number, cs: Comp[]) => setD(x => ({ ...x, couplers: x.couplers.map((f, j) => j === i ? { ...f, components: cs } : f) }));
  const cell = (v: any, on: (s: string) => void, type = 'text', w = 0) => ro ? <span>{v}</span> : <input type={type} value={v ?? ''} onChange={e => on(e.target.value)} style={{ ...inp, ...(w ? { width: w } : {}), ...(type === 'number' ? { textAlign: 'right' } : {}) }}/>;
  const addFeeder = () => setD(x => ({ ...x, feeders: [...x.feeders, { code: '', name: `Outgoing Feeder-${x.feeders.length + 1}`, bus: x.buses[0]?.id || 'B1', transformer: '', kva: 0, ratio: '11 / 0.433 kV', lvPanel: '', tclKw: 0, df: 0.7, mdlKw: 0, loadType: 'Mixed LV distribution', priority: 'Essential', area: '', spare: false, ctRatio: '600-300/1A' }] }));
  return (
    <>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <div style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid #E5E7EB', flexWrap: 'wrap' }}>
          <b style={{ fontSize: 13 }}>Outgoing feeders</b><span style={{ fontSize: 11, color: '#64748B' }}>Load type & priority are drop-downs (defaults from the SLD). Priority decides the load-shedding order in an incomer failure: Non-essential first, Critical never.</span>
          {isManager && <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button style={btn('#fff', '#E2E8F0', '#334155')} onClick={addFeeder}><Plus size={11}/> Add feeder</button>
            <button style={btn('#fff', '#E2E8F0', '#64748B')} onClick={onReset} disabled={saving}><RotateCcw size={11}/> SLD defaults</button>
            <button className="btn-primary" disabled={!dirty || saving} onClick={() => onSave(d)} style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}><Save size={13}/>{saving ? 'Saving…' : 'Save changes'}</button></div>}
        </div>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1250 }}>
          <thead><tr><th style={{ width: 70 }}>Panel</th><th>Feeder name</th><th style={{ width: 90 }}>Bus</th><th style={{ width: 200 }}>Load type</th><th style={{ width: 120 }}>Priority</th><th>Area / served load</th><th style={{ width: 80 }}>Transformer</th><th style={{ width: 75 }}>kVA</th><th>LV panel</th><th style={{ width: 80 }}>Substation</th><th style={{ width: 90 }}>TCL kW</th><th style={{ width: 90 }}>MDL kW</th><th style={{ width: 90 }}>Components</th>{isManager && <th/>}</tr></thead>
          <tbody>{d.feeders.map((f, i) => { const cs = compsOf(f, () => defaultHvComps('feeder', f, ka, d.voltageKv)); return [<tr key={i} style={{ opacity: f.spare ? 0.7 : 1 }}>
            <td>{cell(f.code, v => setF(i, 'code', v.toUpperCase()), 'text', 60)}</td>
            <td>{cell(f.name, v => setF(i, 'name', v))}</td>
            <td>{ro ? cfg.buses.find(b => b.id === f.bus)?.name : <select value={f.bus} onChange={e => setF(i, 'bus', e.target.value)} style={inp}>{d.buses.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</td>
            <td>{ro ? f.loadType : <select value={f.loadType} onChange={e => setF(i, 'loadType', e.target.value)} style={inp}>{[...new Set([...LOAD_TYPES, f.loadType])].map(t => <option key={t}>{t}</option>)}</select>}</td>
            <td>{ro ? chip(f.priority, PRI_C[f.priority] || PRI_C.Essential) : <select value={f.priority} onChange={e => setF(i, 'priority', e.target.value)} style={{ ...inp, color: (PRI_C[f.priority] || PRI_C.Essential)[1], fontWeight: 700 }}>{PRIORITIES.map(p => <option key={p}>{p}</option>)}</select>}</td>
            <td>{cell(f.area, v => setF(i, 'area', v))}</td>
            <td>{cell(f.transformer, v => setF(i, 'transformer', v))}</td>
            <td>{cell(f.kva, v => setF(i, 'kva', Number(v) || 0), 'number')}</td>
            <td>{cell(f.lvPanel, v => setF(i, 'lvPanel', v))}</td>
            <td>{ro ? `${f.substation || ''}${f.dg ? ' · DG' : ''}` : <select value={f.substation || ''} onChange={e => setF(i, 'substation', e.target.value)} style={inp}><option value="">—</option><option>SS-1</option><option>SS-2</option></select>}</td>
            <td style={{ textAlign: 'right' }}>{cell(f.tclKw, v => setF(i, 'tclKw', Number(v) || 0), 'number')}</td>
            <td style={{ textAlign: 'right' }}>{cell(f.mdlKw, v => setF(i, 'mdlKw', Number(v) || 0), 'number')}</td>
            <td>{cbtn('f' + i, cs, !!f.components?.length)}</td>
            {isManager && <td><button title="Remove feeder" style={btn('#fff', '#FECACA', '#DC2626')} onClick={() => confirm(`Remove ${f.code || 'this feeder'} from the layout?`) && setD(x => ({ ...x, feeders: x.feeders.filter((_, j) => j !== i) }))}><Trash2 size={11}/></button></td>}
          </tr>, open === 'f' + i && <tr key={'c' + i}><td colSpan={isManager ? 14 : 13}><ComponentEditor comps={cs} ro={ro} isDefault={!f.components?.length} onChange={x => setCompsF(i, x)}/></td></tr>]; })}
            <tr style={{ fontWeight: 800, background: '#F8FAFC' }}><td colSpan={10} style={{ textAlign: 'right' }}>Total</td><td style={{ textAlign: 'right' }}>{n0(d.feeders.reduce((s, f) => s + f.tclKw, 0))}</td><td style={{ textAlign: 'right' }}>{n0(d.feeders.reduce((s, f) => s + f.mdlKw, 0))}</td><td/>{isManager && <td/>}</tr>
          </tbody>
        </table>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <div style={{ padding: '10px 14px', fontWeight: 800, fontSize: 13, borderBottom: '1px solid #E5E7EB' }}>Incomers & bus couplers</div>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 900 }}>
          <thead><tr><th>Panel</th><th>Name</th><th>Incoming from</th><th>Bus</th><th>RMU</th><th>Cable</th><th>CT ratio</th><th style={{ width: 110 }}>Capacity A</th><th style={{ textAlign: 'right' }}>TCL kW</th><th style={{ textAlign: 'right' }}>MDL kW</th><th>Components</th></tr></thead>
          <tbody>{d.incomers.map((i, k) => { const cs = compsOf(i, () => defaultHvComps('incomer', i, ka, d.voltageKv)); return [<tr key={i.id}><td><b>{i.code}</b></td><td>{cell(i.name, v => setI(k, 'name', v))}</td><td>{cell(i.from || '', v => setI(k, 'from', v))}</td><td>{cfg.buses.find(b => b.id === i.bus)?.name}</td><td>{i.rmu}</td><td>{i.cable}</td><td>{i.ctRatio}</td>
            <td>{cell(i.capacityA, v => setI(k, 'capacityA', Number(v) || 0), 'number')}</td><td style={{ textAlign: 'right' }}>{n0(i.tclKw)}</td><td style={{ textAlign: 'right' }}>{n0(i.mdlKw)}</td><td>{cbtn('i' + k, cs, !!i.components?.length)}</td></tr>,
            open === 'i' + k && <tr key={'ci' + k}><td colSpan={11}><ComponentEditor comps={cs} ro={ro} isDefault={!i.components?.length} onChange={x => setCompsI(k, x)}/></td></tr>]; })}
            {d.couplers.map((c, k) => { const cs = compsOf(c, () => defaultHvComps('coupler', c, ka, d.voltageKv)); return [<tr key={c.id} style={{ background: '#F8FAFC' }}><td><b>{c.id}</b></td><td>{c.name}</td><td>{c.between.map(b => cfg.buses.find(x => x.id === b)?.name).join(' ↔ ')}</td><td/><td/><td>{c.ctRatio}</td><td>normally {c.normally.toLowerCase()}</td><td/><td/><td>{cbtn('c' + k, cs, !!c.components?.length)}</td></tr>,
              open === 'c' + k && <tr key={'cc' + k}><td colSpan={10}><ComponentEditor comps={cs} ro={ro} isDefault={!c.components?.length} onChange={x => setCompsC(k, x)}/></td></tr>]; })}</tbody>
        </table>
        <div style={{ padding: '8px 14px', fontSize: 11, color: '#64748B' }}>Couplers: {cfg.couplers.map(c => `${c.id} ${c.name} (${c.between.map(b => cfg.buses.find(x => x.id === b)?.name).join(' ↔ ')}, CT ${c.ctRatio}, normally ${c.normally})`).join(' · ')}. {cfg.updatedBy ? `Last changed by ${cfg.updatedBy.replace(/\s*\(.*\)$/, '')} on ${fmtDT(cfg.updatedAt)}.` : 'Layout from the SLD drawing.'}</div>
      </div>
    </>
  );
}


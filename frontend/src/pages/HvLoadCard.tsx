import { useEffect, useMemo, useState } from 'react';
import { Zap, Plus, Trash2, Download, RotateCcw, Save, AlertTriangle, CheckCircle2, Power, Settings2, History, Activity } from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';

// Energy → HV Load Card: 11 kV switching station (3 EWE incomers, 3 bus sections, 2 bus couplers, outgoing feeders)
// Readings per incomer / feeder, bus totals, incomer-failure → bus-coupler transfer study, feeder load types.

interface Bus { id: string; name: string; ratingA: number; faultKa: number }
interface Incomer { id: string; code: string; name: string; bus: string; rmu: string; cable: string; ctRatio: string; capacityA: number; tclKw: number; mdlKw: number }
interface Coupler { id: string; name: string; between: [string, string]; ctRatio: string; normally: string }
interface Feeder { code: string; name: string; bus: string; transformer: string; kva: number; ratio: string; lvPanel: string; tclKw: number; df: number; mdlKw: number; loadType: string; priority: string; area: string; spare: boolean; ctRatio: string; substation?: string; dg?: boolean }
interface Cfg { voltageKv: number; pf: number; drawing: string; totalTclKw: number; totalMdlKw: number; buses: Bus[]; incomers: Incomer[]; couplers: Coupler[]; feeders: Feeder[]; updatedBy?: string; updatedAt?: string }
export interface Val { a?: number; kw?: number; pf?: number; kwh?: number }
interface Reading { id: string; at: string; shift: string; takenBy: string; busKv: Record<string, number>; incomers: Record<string, Val>; feeders: Record<string, Val>; couplers: Record<string, string>; remarks: string; recordedBy: string; recordedById: string }

export const LOAD_TYPES = ['Mixed LV distribution', 'Process / production line', 'Furnace / melting', 'Glass processing machines', 'HVAC / chillers', 'Air compressors', 'Pumps / cooling water',
  'Lighting & small power', 'Utilities (mixed)', 'Office / admin building', 'Warehouse / stores', 'Auxiliary / station supply', 'HV motor (direct)', 'Capacitor bank', 'Spare', 'Other'];
export const PRIORITIES = ['Critical', 'Essential', 'Non-essential'];
export const PRI_C: Record<string, [string, string]> = { Critical: ['#FEE2E2', '#B91C1C'], Essential: ['#DBEAFE', '#1D4ED8'], 'Non-essential': ['#F1F5F9', '#475569'] };
export const SQ3 = Math.sqrt(3);
export const n0 = (x: number) => Math.round(x).toLocaleString('en-IN');
export const n1 = (x: number) => (Math.round(x * 10) / 10).toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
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
  inc: (i: Incomer) => { kw?: number; a?: number; extra?: string }; fdr: (f: Feeder) => { kw?: number; a?: number; extra?: string; design?: boolean };
  onIncomer?: (i: Incomer) => void; onCoupler?: (c: Coupler) => void; onFeeder?: (f: Feeder) => void;
}
function Sld({ cfg, st, failed, closed, shed, inc, fdr, onIncomer, onCoupler, onFeeder }: SldProps) {
  const cols = cfg.buses.flatMap((b, i) => i ? ['74px', `${Math.max(2, cfg.feeders.filter(f => f.bus === b.id).length)}fr`] : [`${Math.max(2, cfg.feeders.filter(f => f.bus === b.id).length)}fr`]).join(' ');
  const busColor = (b: string) => { const g = st?.busGroup[b]; return !st ? '#2563EB' : g?.status === 'dead' ? '#DC2626' : g?.status === 'parallel' ? '#9333EA' : '#16A34A'; };
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ display: 'grid', gridTemplateColumns: cols, minWidth: 980, alignItems: 'stretch' }}>
        {cfg.buses.map((b, bi) => {
          const incs = cfg.incomers.filter(i => i.bus === b.id), feeders = cfg.feeders.filter(f => f.bus === b.id), g = st?.busGroup[b.id];
          const cpl = bi ? cfg.couplers.find(c => c.between.includes(cfg.buses[bi - 1].id) && c.between.includes(b.id)) : undefined;
          return [
            bi > 0 && <div key={'c' + b.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <div style={{ height: 118 }}/>
              {cpl ? <button onClick={() => onCoupler?.(cpl)} disabled={!onCoupler} title={onCoupler ? 'Click to open / close' : ''}
                style={{ marginTop: -14, width: 66, padding: '4px 2px', borderRadius: 8, border: `2px solid ${closed.has(cpl.id) ? '#16A34A' : '#94A3B8'}`, background: closed.has(cpl.id) ? '#DCFCE7' : '#fff', cursor: onCoupler ? 'pointer' : 'default', zIndex: 1 }}>
                <div style={{ fontSize: 11, fontWeight: 800, color: '#1E293B' }}>{cpl.id}</div>
                <div style={{ fontSize: 9, color: '#64748B' }}>Bus coupler</div>
                <div style={{ fontSize: 10, fontWeight: 800, color: closed.has(cpl.id) ? '#15803D' : '#64748B' }}>{closed.has(cpl.id) ? '● CLOSED' : '○ OPEN'}</div>
                {st?.flows[cpl.id] !== undefined && <div style={{ fontSize: 9, color: '#15803D', fontWeight: 700 }}>{n0(st.flows[cpl.id])} kW</div>}
              </button> : <div/>}
            </div>,
            <div key={b.id} style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8, height: 104 }}>
                {incs.map(i => { const v = inc(i), down = failed?.has(i.id), pc = v.a !== undefined ? v.a / (i.capacityA || 1) * 100 : undefined; return (
                  <button key={i.id} onClick={() => onIncomer?.(i)} disabled={!onIncomer} title={onIncomer ? 'Click to mark failed / restore' : ''}
                    style={{ width: 168, borderRadius: 10, border: `2px solid ${down ? '#DC2626' : '#0EA5E9'}`, background: down ? '#FEF2F2' : '#F0F9FF', padding: '6px 8px', textAlign: 'left', cursor: onIncomer ? 'pointer' : 'default' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><span style={{ fontSize: 12, fontWeight: 800, color: '#0C4A6E' }}>{i.code} · {i.name}</span>{down ? <span style={{ fontSize: 9, fontWeight: 800, color: '#DC2626' }}>✕ FAILED</span> : <Power size={12} color="#16A34A"/>}</div>
                    <div style={{ fontSize: 9, color: '#64748B' }}>{i.rmu} · CT {i.ctRatio}</div>
                    <div style={{ fontSize: 15, fontWeight: 800, color: down ? '#DC2626' : '#0F172A', marginTop: 2 }}>{down ? '0 kW' : v.kw !== undefined ? `${n0(v.kw)} kW` : '—'}</div>
                    <div style={{ fontSize: 10, color: pc !== undefined ? pctC(pc) : '#64748B', fontWeight: 700 }}>{!down && v.a !== undefined ? `${n1(v.a)} A · ${n0(pc!)}% of ${i.capacityA} A` : v.extra || ''}</div>
                  </button>); })}
              </div>
              <div style={{ width: 2, height: 14, background: '#334155', margin: '0 auto' }}/>
              <div style={{ height: 8, borderRadius: 4, background: busColor(b.id), margin: bi === 0 ? '0 0 0 8px' : bi === cfg.buses.length - 1 ? '0 8px 0 0' : 0 }}/>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, padding: '3px 8px', color: '#334155' }}>
                <b>{b.name} · {cfg.voltageKv} kV · {b.ratingA} A</b>
                {g && <span style={{ fontWeight: 800, color: busColor(b.id) }}>{g.status === 'dead' ? 'DE-ENERGISED' : g.status === 'parallel' ? 'PARALLEL – NOT ALLOWED' : `fed by ${g.fedBy!.code}`}</span>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, feeders.length)}, 1fr)`, gap: 6, padding: '0 6px' }}>
                {feeders.map(f => { const v = fdr(f), off = shed?.has(f.code) || (g && g.status !== 'ok'), trPct = v.kw !== undefined && f.kva ? v.kw / cfg.pf / f.kva * 100 : undefined; return (
                  <div key={f.code} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div style={{ width: 2, height: 16, background: off ? '#CBD5E1' : '#334155' }}/>
                    <button onClick={() => onFeeder?.(f)} disabled={!onFeeder} title={onFeeder ? (shed?.has(f.code) ? 'Click to restore this feeder' : 'Click to shed (trip) this feeder') : ''}
                      style={{ width: '100%', minWidth: 0, borderRadius: 8, border: `1.5px solid ${f.spare ? '#CBD5E1' : off ? '#FCA5A5' : '#CBD5E1'}`, background: shed?.has(f.code) ? '#FEF2F2' : f.spare ? '#F8FAFC' : '#fff', padding: '5px 5px', cursor: onFeeder ? 'pointer' : 'default', textAlign: 'center', opacity: f.spare ? 0.7 : 1 }}>
                      <div style={{ fontSize: 11, fontWeight: 800, color: '#1E293B' }}>{f.code}</div>
                      <div style={{ fontSize: 9, color: '#64748B', lineHeight: 1.2 }}>{f.spare ? 'Spare' : `${f.transformer} · ${f.kva} kVA${f.substation ? ` · ${f.substation}` : ''}${f.dg ? ' · DG' : ''}`}</div>
                      <div style={{ fontSize: 9, color: '#0369A1', lineHeight: 1.2, minHeight: 22, overflow: 'hidden' }}>{f.loadType}</div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: shed?.has(f.code) ? '#DC2626' : off ? '#94A3B8' : '#0F172A', textDecoration: shed?.has(f.code) ? 'line-through' : 'none' }}>{v.kw !== undefined ? n0(v.kw) : '—'}<span style={{ fontSize: 9, fontWeight: 600 }}> kW</span></div>
                      <div style={{ fontSize: 9, color: '#64748B' }}>{v.a !== undefined ? `${n1(v.a)} A` : v.extra || ' '}{v.design ? ' (design)' : ''}</div>
                      {trPct !== undefined && <div style={{ height: 4, background: '#E2E8F0', borderRadius: 2, marginTop: 3 }}><div style={{ width: `${Math.min(100, trPct)}%`, height: 4, borderRadius: 2, background: pctC(trPct) }}/></div>}
                      {shed?.has(f.code) && <div style={{ fontSize: 9, fontWeight: 800, color: '#DC2626' }}>SHED</div>}
                    </button>
                    <div style={{ fontSize: 8, color: '#94A3B8', marginTop: 2 }}>{chip(f.priority, PRI_C[f.priority] || PRI_C.Essential)}</div>
                  </div>); })}
              </div>
            </div>,
          ];
        })}
      </div>
    </div>
  );
}

type Tab = 'live' | 'entry' | 'failure' | 'feeders' | 'history';

export default function HvLoadCard() {
  const { user } = useAuth();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const canEnter = isManager || user?.role === 'shift_engineer';
  const [cfg, setCfg] = useState<Cfg | null>(null);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<Tab>('live');
  const [selId, setSelId] = useState('');

  const load = async () => {
    setLoading(true); setError('');
    try { const [c, r] = await Promise.all([apiFetch('/api/hv/config'), apiFetch('/api/hv/readings')]); setCfg(c); setReadings(r); }
    catch (e: any) { setError(e?.message || 'Could not load the HV load card'); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const call = async (fn: () => Promise<void>) => { setSaving(true); try { await fn(); } catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); } };

  if (loading) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>Loading HV load card…</div>;
  if (error || !cfg) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#B91C1C' }}>{error}<div style={{ marginTop: 10 }}><button className="btn-secondary" onClick={load}>Retry</button></div></div>;

  const sel = readings.find(r => r.id === selId) || readings[0];
  const TABS: [Tab, string, JSX.Element][] = [['live', 'Load card', <Activity size={14}/>], ['entry', 'Enter reading', <Plus size={14}/>], ['failure', 'Incomer failure / Bus coupler', <AlertTriangle size={14}/>],
    ['feeders', 'Feeders & load types', <Settings2 size={14}/>], ['history', 'Reading history', <History size={14}/>]];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#FEF3C7', color: '#B45309', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Zap size={22}/></div>
        <div><div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>HV Load Card — {cfg.voltageKv} kV Switching Station</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>{cfg.incomers.length} EWE incomers · {cfg.buses.length} bus sections · couplers {cfg.couplers.map(c => c.id).join(' / ')} · {cfg.feeders.length} outgoing feeders · {cfg.drawing}</div></div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8, flexWrap: 'wrap' }}>
          {TABS.filter(([k]) => k !== 'entry' || canEnter).map(([k, t, ic]) => <button key={k} onClick={() => setTab(k)} style={{ padding: '6px 11px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, background: tab === k ? '#fff' : 'transparent', color: tab === k ? '#1E293B' : '#64748B', boxShadow: tab === k ? '0 1px 2px rgba(0,0,0,.08)' : 'none' }}>{ic}{t}</button>)}
        </div>
      </div>
      {tab === 'live' && <LiveView cfg={cfg} readings={readings} sel={sel} setSelId={setSelId} goEntry={canEnter ? () => setTab('entry') : undefined}/>}
      {tab === 'entry' && canEnter && <EntryView cfg={cfg} last={readings[0]} saving={saving} onSave={(body) => call(async () => { const r = await apiFetch('/api/hv/readings', { method: 'POST', body: JSON.stringify(body) }); setReadings(x => [r, ...x].sort((a, b) => +new Date(b.at) - +new Date(a.at))); setSelId(r.id); setTab('live'); })}/>}
      {tab === 'failure' && <FailureView cfg={cfg} readings={readings}/>}
      {tab === 'feeders' && <FeedersView cfg={cfg} isManager={isManager} saving={saving}
        onSave={(c) => call(async () => setCfg(await apiFetch('/api/hv/config', { method: 'PUT', body: JSON.stringify(c) })))}
        onReset={() => call(async () => { if (!confirm('Reset the layout, feeder load types and capacities back to the SLD defaults?')) return; setCfg(await apiFetch('/api/hv/config/reset', { method: 'POST' })); })}/>}
      {tab === 'history' && <HistoryView cfg={cfg} readings={readings} canDel={(r) => isManager || r.recordedById === user?.id}
        onView={(r) => { setSelId(r.id); setTab('live'); }}
        onDelete={(r) => call(async () => { if (!confirm(`Delete the reading of ${fmtDT(r.at)}?`)) return; await apiFetch(`/api/hv/readings/${r.id}`, { method: 'DELETE' }); setReadings(x => x.filter(y => y.id !== r.id)); })}/>}
    </div>
  );
}

// ── Load card (one reading on the diagram + totals) ──────────────────
function LiveView({ cfg, readings, sel, setSelId, goEntry }: { cfg: Cfg; readings: Reading[]; sel?: Reading; setSelId: (s: string) => void; goEntry?: () => void }) {
  if (!sel) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>No HV readings yet.{goEntry && <div style={{ marginTop: 10 }}><button className="btn-primary" onClick={goEntry}>Enter the first reading</button></div>}
    <div style={{ marginTop: 18 }}><Sld cfg={cfg} closed={new Set(cfg.couplers.filter(c => c.normally === 'Closed').map(c => c.id))} inc={i => ({ extra: `Design MDL ${n0(i.mdlKw)} kW` })} fdr={f => ({ kw: f.mdlKw || undefined, design: !!f.mdlKw })}/></div></div>;
  const kv = (b: string) => sel.busKv?.[b] || cfg.voltageKv;
  const prev = readings[readings.findIndex(r => r.id === sel.id) + 1];
  const fkw = (f: Feeder) => kwOf(sel.feeders[f.code], kv(f.bus), cfg.pf);
  const fa = (f: Feeder) => { const v = sel.feeders[f.code]; return v?.a ?? (fkw(f) !== undefined ? ampOf(fkw(f)!, kv(f.bus), v?.pf ?? cfg.pf) : undefined); };
  const ikw = (i: Incomer) => kwOf(sel.incomers[i.id], kv(i.bus), cfg.pf);
  const ia = (i: Incomer) => { const v = sel.incomers[i.id]; return v?.a ?? (ikw(i) !== undefined ? ampOf(ikw(i)!, kv(i.bus), v?.pf ?? cfg.pf) : undefined); };
  const closed = new Set(Object.entries(sel.couplers || {}).filter(([, v]) => v === 'Closed').map(([k]) => k));
  const st = study(cfg, new Set(cfg.incomers.filter(i => ikw(i) === 0).map(i => i.id)), closed, f => fkw(f) || 0, new Set());
  const totI = cfg.incomers.reduce((s, i) => s + (ikw(i) || 0), 0), totF = cfg.feeders.reduce((s, f) => s + (fkw(f) || 0), 0);
  const dKwh = (a?: Val, b?: Val) => a?.kwh !== undefined && b?.kwh !== undefined ? a.kwh - b.kwh : undefined;
  const hrs = prev ? (+new Date(sel.at) - +new Date(prev.at)) / 3600000 : 0;
  const totKwh = prev ? cfg.incomers.reduce((s, i) => s + (dKwh(sel.incomers[i.id], prev.incomers[i.id]) || 0), 0) : 0;
  return (
    <>
      <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
        <b>Reading:</b>
        <select value={sel.id} onChange={e => setSelId(e.target.value)} style={{ ...inp, width: 'auto' }}>{readings.map(r => <option key={r.id} value={r.id}>{fmtDT(r.at)}{r.shift ? ` · ${r.shift}` : ''}{r.takenBy ? ` · ${r.takenBy}` : ''}</option>)}</select>
        <span style={{ color: '#64748B' }}>Couplers: {cfg.couplers.map(c => `${c.id} ${sel.couplers?.[c.id] || c.normally}`).join(' · ')}</span>
        {sel.remarks && <span style={{ color: '#B45309' }}>Remarks: {sel.remarks}</span>}
        {goEntry && <button className="btn-primary" onClick={goEntry} style={{ marginLeft: 'auto', fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}><Plus size={13}/> New reading</button>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        {[['Total incoming load', `${n0(totI)} kW`, `${n1(ampOf(totI, cfg.voltageKv, cfg.pf))} A eq. @ ${cfg.voltageKv} kV`, '#0369A1'],
          ...cfg.incomers.map(i => [i.name, ikw(i) !== undefined ? `${n0(ikw(i)!)} kW` : '—', ia(i) !== undefined ? `${n1(ia(i)!)} A · ${n0(ia(i)! / i.capacityA * 100)}% of ${i.capacityA} A` : 'no reading', ia(i) !== undefined ? pctC(ia(i)! / i.capacityA * 100) : '#94A3B8']),
          ['Outgoing feeders total', `${n0(totF)} kW`, totI ? `Difference ${n0(totI - totF)} kW (${n1((totI - totF) / totI * 100)}%)` : '', Math.abs(totI - totF) > totI * 0.05 ? '#D97706' : '#15803D'],
          ...(prev ? [['Energy since last reading', `${n0(totKwh)} kWh`, `${n1(hrs)} h · avg ${hrs ? n0(totKwh / hrs) : 0} kW`, '#7C3AED']] : []),
        ].map(([l, v, s, c]) => <div key={l} className="glass-card" style={{ padding: '10px 14px', borderLeft: `4px solid ${c}` }}><div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>{l}</div><div style={{ fontSize: 19, fontWeight: 800, color: '#0F172A' }}>{v}</div><div style={{ fontSize: 11, color: c, fontWeight: 700 }}>{s}</div></div>)}
      </div>
      <div className="glass-card" style={{ padding: 14 }}>
        <Sld cfg={cfg} st={st} closed={closed} inc={i => ({ kw: ikw(i), a: ia(i), extra: 'no reading' })} fdr={f => ({ kw: fkw(f), a: fa(f) })}/>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1050 }}>
          <thead><tr><th>Panel</th><th>Incomer / feeder</th><th>Bus</th><th>Load type</th><th>Transformer</th><th style={{ textAlign: 'right' }}>kV</th><th style={{ textAlign: 'right' }}>Current A</th><th style={{ textAlign: 'right' }}>PF</th><th style={{ textAlign: 'right' }}>Load kW</th><th style={{ textAlign: 'right' }}>TR loading</th><th style={{ textAlign: 'right' }}>Design MDL kW</th><th style={{ textAlign: 'right' }}>kWh meter</th><th style={{ textAlign: 'right' }}>kWh since last</th></tr></thead>
          <tbody>
            {cfg.buses.map(b => {
              const incs = cfg.incomers.filter(i => i.bus === b.id), fs = cfg.feeders.filter(f => f.bus === b.id);
              const bi = incs.reduce((s, i) => s + (ikw(i) || 0), 0), bf = fs.reduce((s, f) => s + (fkw(f) || 0), 0);
              return [
                ...incs.map(i => { const v = sel.incomers[i.id]; const d = dKwh(v, prev?.incomers[i.id]); return <tr key={i.id} style={{ background: '#F0F9FF' }}>
                  <td><b>{i.code}</b></td><td><b>{i.name}</b> <span style={{ fontSize: 10, color: '#64748B' }}>(incomer)</span></td><td style={{ whiteSpace: 'nowrap' }}>{b.name}</td><td style={{ color: '#64748B' }}>EWE supply</td><td style={{ color: '#64748B' }}>{i.cable}</td>
                  <td style={{ textAlign: 'right' }}>{n1(kv(b.id))}</td><td style={{ textAlign: 'right', fontWeight: 700, color: ia(i) !== undefined ? pctC(ia(i)! / i.capacityA * 100) : undefined }}>{ia(i) !== undefined ? n1(ia(i)!) : '—'}</td><td style={{ textAlign: 'right' }}>{v?.pf ?? ''}</td>
                  <td style={{ textAlign: 'right', fontWeight: 800 }}>{ikw(i) !== undefined ? n0(ikw(i)!) : '—'}</td><td/><td style={{ textAlign: 'right', color: '#64748B' }}>{n0(i.mdlKw)}</td><td style={{ textAlign: 'right' }}>{v?.kwh !== undefined ? n0(v.kwh) : ''}</td><td style={{ textAlign: 'right' }}>{d !== undefined ? n0(d) : ''}</td></tr>; }),
                ...fs.map(f => { const v = sel.feeders[f.code], kw = fkw(f), d = dKwh(v, prev?.feeders[f.code]), tp = kw !== undefined && f.kva ? kw / cfg.pf / f.kva * 100 : undefined; return <tr key={f.code} style={{ opacity: f.spare ? 0.6 : 1 }}>
                  <td>{f.code}</td><td>{f.name}{f.area ? <div style={{ fontSize: 10, color: '#64748B' }}>{f.area}</div> : null}</td><td style={{ whiteSpace: 'nowrap' }}>{b.name}</td><td>{f.loadType} {chip(f.priority, PRI_C[f.priority] || PRI_C.Essential)}</td><td>{f.transformer ? `${f.transformer} · ${f.kva} kVA → ${f.lvPanel}` : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{n1(kv(b.id))}</td><td style={{ textAlign: 'right' }}>{fa(f) !== undefined ? n1(fa(f)!) : '—'}</td><td style={{ textAlign: 'right' }}>{v?.pf ?? ''}</td>
                  <td style={{ textAlign: 'right', fontWeight: 700 }}>{kw !== undefined ? n0(kw) : '—'}</td><td style={{ textAlign: 'right', fontWeight: 700, color: tp !== undefined ? pctC(tp) : undefined }}>{tp !== undefined ? `${n0(tp)}%` : ''}</td>
                  <td style={{ textAlign: 'right', color: '#64748B' }}>{f.mdlKw ? n0(f.mdlKw) : ''}</td><td style={{ textAlign: 'right' }}>{v?.kwh !== undefined ? n0(v.kwh) : ''}</td><td style={{ textAlign: 'right' }}>{d !== undefined ? n0(d) : ''}</td></tr>; }),
                <tr key={'t' + b.id} style={{ background: '#F8FAFC', fontWeight: 700 }}><td colSpan={8} style={{ textAlign: 'right' }}>{b.name} — incomer {n0(bi)} kW · feeders {n0(bf)} kW{bi && !cfg.couplers.some(c => c.between.includes(b.id) && closed.has(c.id)) ? ` · unaccounted ${n0(bi - bf)} kW` : ''}</td><td style={{ textAlign: 'right' }}>{n0(bf)}</td><td colSpan={4}/></tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ── Enter a reading round ────────────────────────────────────────────
type Row = { a: string; kw: string; pf: string; kwh: string };
const BLANK_ROW: Row = { a: '', kw: '', pf: '', kwh: '' };
function EntryView({ cfg, last, saving, onSave }: { cfg: Cfg; last?: Reading; saving: boolean; onSave: (b: any) => void }) {
  const [at, setAt] = useState(localNow());
  const [shift, setShift] = useState('');
  const [takenBy, setTakenBy] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busKv, setBusKv] = useState<Record<string, string>>(Object.fromEntries(cfg.buses.map(b => [b.id, String(cfg.voltageKv)])));
  const [couplers, setCouplers] = useState<Record<string, string>>(Object.fromEntries(cfg.couplers.map(c => [c.id, last?.couplers?.[c.id] || c.normally])));
  const [rows, setRows] = useState<Record<string, Row>>({});
  const r = (k: string) => rows[k] || BLANK_ROW;
  const set = (k: string, f: keyof Row, v: string) => setRows(x => ({ ...x, [k]: { ...(x[k] || BLANK_ROW), [f]: v } }));
  const toVal = (x: Row): Val => Object.fromEntries((['a', 'kw', 'pf', 'kwh'] as const).filter(f => x[f] !== '' && !isNaN(Number(x[f]))).map(f => [f, Number(x[f])]));
  const kvOf = (b: string) => Number(busKv[b]) || cfg.voltageKv;
  const calc = (k: string, b: string) => kwOf(toVal(r(k)), kvOf(b), cfg.pf);
  const submit = () => onSave({ at: new Date(at).toISOString(), shift, takenBy, remarks, couplers, busKv,
    incomers: Object.fromEntries(cfg.incomers.map(i => [i.id, toVal(r(i.id))])), feeders: Object.fromEntries(cfg.feeders.map(f => [f.code, toVal(r(f.code))])) });
  const num = (k: string, f: keyof Row, ph?: string) => <input type="number" step="any" min={0} value={r(k)[f]} placeholder={ph} onChange={e => set(k, f, e.target.value)} style={{ ...inp, textAlign: 'right' }}/>;
  const lastKwh = (k: string, inc: boolean) => { const v = inc ? last?.incomers?.[k] : last?.feeders?.[k]; return v?.kwh !== undefined ? `last ${n0(v.kwh)}` : ''; };
  return (
    <div className="glass-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, fontSize: 12 }}>
        <label>Date & time *<input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} style={inp}/></label>
        <label>Shift<select value={shift} onChange={e => setShift(e.target.value)} style={inp}><option value="">—</option>{['Morning', 'Evening', 'Night', 'Day', 'General'].map(s => <option key={s}>{s}</option>)}</select></label>
        <label>Taken by<input value={takenBy} onChange={e => setTakenBy(e.target.value)} placeholder="(me)" style={inp}/></label>
        {cfg.couplers.map(c => <label key={c.id}>{c.id} bus coupler<select value={couplers[c.id]} onChange={e => setCouplers(x => ({ ...x, [c.id]: e.target.value }))} style={inp}><option>Open</option><option>Closed</option></select></label>)}
      </div>
      <div style={{ fontSize: 11, color: '#64748B' }}>Enter the current (A) from the panel meter — kW is worked out as √3 × kV × A × PF (PF {cfg.pf} if blank). If the meter shows kW, type it and it is used as is. kWh = energy meter reading.</div>
      <div style={{ overflow: 'auto' }}>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 900 }}>
          <thead><tr><th>Panel</th><th>Incomer / feeder</th><th>Load type</th><th style={{ width: 95 }}>Current A</th><th style={{ width: 95 }}>kW (meter)</th><th style={{ width: 75 }}>PF</th><th style={{ width: 130 }}>kWh meter</th><th style={{ textAlign: 'right', width: 90 }}>Load kW</th></tr></thead>
          <tbody>
            {cfg.buses.map(b => {
              const incs = cfg.incomers.filter(i => i.bus === b.id), fs = cfg.feeders.filter(f => f.bus === b.id);
              const ti = incs.reduce((s, i) => s + (calc(i.id, b.id) || 0), 0), tf = fs.reduce((s, f) => s + (calc(f.code, b.id) || 0), 0);
              return [
                <tr key={'h' + b.id} style={{ background: '#EEF2FF' }}><td colSpan={8} style={{ fontWeight: 800 }}>{b.name} &nbsp; <span style={{ fontWeight: 600 }}>bus voltage kV</span> <input type="number" step="0.01" value={busKv[b.id]} onChange={e => setBusKv(x => ({ ...x, [b.id]: e.target.value }))} style={{ ...inp, width: 80, display: 'inline-block' }}/></td></tr>,
                ...incs.map(i => <tr key={i.id} style={{ background: '#F0F9FF' }}><td><b>{i.code}</b></td><td><b>{i.name}</b></td><td style={{ color: '#64748B' }}>EWE incomer · CT {i.ctRatio}</td><td>{num(i.id, 'a')}</td><td>{num(i.id, 'kw')}</td><td>{num(i.id, 'pf', String(cfg.pf))}</td><td>{num(i.id, 'kwh', lastKwh(i.id, true))}</td><td style={{ textAlign: 'right', fontWeight: 800 }}>{calc(i.id, b.id) !== undefined ? n0(calc(i.id, b.id)!) : ''}</td></tr>),
                ...fs.map(f => <tr key={f.code} style={{ opacity: f.spare ? 0.6 : 1 }}><td>{f.code}</td><td>{f.name}<div style={{ fontSize: 10, color: '#64748B' }}>{f.transformer ? `${f.transformer} ${f.kva} kVA` : ''}</div></td><td>{f.loadType}</td><td>{num(f.code, 'a')}</td><td>{num(f.code, 'kw')}</td><td>{num(f.code, 'pf', String(cfg.pf))}</td><td>{num(f.code, 'kwh', lastKwh(f.code, false))}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{calc(f.code, b.id) !== undefined ? n0(calc(f.code, b.id)!) : ''}</td></tr>),
                <tr key={'t' + b.id}><td colSpan={7} style={{ textAlign: 'right', fontWeight: 700, color: '#475569' }}>{b.name}: incomer {n0(ti)} kW · feeders {n0(tf)} kW{ti ? ` · difference ${n0(ti - tf)} kW` : ''}</td><td style={{ textAlign: 'right', fontWeight: 800 }}>{n0(tf)}</td></tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      <label style={{ fontSize: 12 }}>Remarks<input value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="e.g. Incomer-1 tripped 10:20, K06 closed" style={inp}/></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn-primary" disabled={saving} onClick={submit} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Save size={14}/>{saving ? 'Saving…' : 'Save reading'}</button></div>
    </div>
  );
}

// ── Incomer failure → bus-coupler transfer study ─────────────────────
type Basis = 'latest' | 'peak' | 'mdl' | 'tcl';
function FailureView({ cfg, readings }: { cfg: Cfg; readings: Reading[] }) {
  const [basis, setBasis] = useState<Basis>(readings.length ? 'latest' : 'mdl');
  const [failed, setFailed] = useState<Set<string>>(new Set([cfg.incomers[0]?.id].filter(Boolean)));
  const [shed, setShed] = useState<Set<string>>(new Set());
  const [manual, setManual] = useState<Set<string> | null>(null);
  const [capA, setCapA] = useState<Record<string, number>>(Object.fromEntries(cfg.incomers.map(i => [i.id, i.capacityA])));
  const c2: Cfg = useMemo(() => ({ ...cfg, incomers: cfg.incomers.map(i => ({ ...i, capacityA: capA[i.id] || i.capacityA })) }), [cfg, capA]);
  const latest = readings[0];
  const peak = useMemo(() => Object.fromEntries(cfg.feeders.map(f => [f.code, Math.max(0, ...readings.map(r => kwOf(r.feeders?.[f.code], r.busKv?.[f.bus] || cfg.voltageKv, cfg.pf) || 0))])), [cfg, readings]);
  const loadInfo = (f: Feeder): { kw: number; design: boolean } => {
    if (basis === 'tcl') return { kw: f.tclKw, design: true };
    if (basis === 'mdl') return { kw: f.mdlKw, design: true };
    const v = basis === 'peak' ? (peak[f.code] || undefined) : kwOf(latest?.feeders?.[f.code], latest?.busKv?.[f.bus] || cfg.voltageKv, cfg.pf);
    return v !== undefined ? { kw: v, design: false } : { kw: f.mdlKw, design: true };
  };
  const load = (f: Feeder) => loadInfo(f).kw;
  const auto = bestCouplers(c2, failed, load, shed);
  const closed = manual || auto;
  const st = study(c2, failed, closed, load, shed);
  const normal = study(c2, new Set(), new Set(), load, new Set());
  const total = cfg.feeders.reduce((s, f) => s + load(f), 0);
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
    cfg.couplers.filter(c => closed.has(c.id)).forEach(c => { const g = st.busGroup[c.between[0]]; steps.push(`Close bus coupler ${c.id} (${cfg.buses.find(b => b.id === c.between[0])?.name} ↔ ${cfg.buses.find(b => b.id === c.between[1])?.name}) — transfers ${n0(st.flows[c.id] || 0)} kW, fed from ${g?.fedBy?.code} ${g?.fedBy?.name}.`); });
    st.groups.filter(g => g.status === 'ok').forEach(g => steps.push(`Watch ${g.fedBy!.code} ${g.fedBy!.name}: ${n1(g.amps)} A of ${g.fedBy!.capacityA} A (${n0(g.pct)}%)${g.pct > 100 ? ' — OVERLOADED, shed more load' : g.pct > 85 ? ' — high, monitor closely' : ''}.`));
    steps.push('When the failed incomer is restored: open the bus coupler FIRST, then close the incomer (never parallel two EWE incomers), then restore shed feeders one by one.');
  }
  return (
    <>
      <div className="glass-card" style={{ padding: '12px 16px', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
        <div><b>Failed incomer(s):</b> {cfg.incomers.map(i => <label key={i.id} style={{ marginLeft: 10, cursor: 'pointer', fontWeight: 700, color: failed.has(i.id) ? '#DC2626' : '#334155' }}><input type="checkbox" checked={failed.has(i.id)} onChange={() => { setFailed(toggle(failed, i.id)); setManual(null); setShed(new Set()); }}/> {i.code} {i.name}</label>)}</div>
        <div><b>Load basis:</b> <select value={basis} onChange={e => { setBasis(e.target.value as Basis); setShed(new Set()); }} style={{ ...inp, width: 'auto' }}>
          <option value="latest">Latest reading{latest ? ` (${fmtDT(latest.at)})` : ''}</option><option value="peak">Peak of all readings</option><option value="mdl">Design max. demand (MDL)</option><option value="tcl">Total connected load (TCL)</option></select></div>
        <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
          {manual && <button style={btn('#EFF6FF', '#BFDBFE', '#1D4ED8')} onClick={() => setManual(null)}><RotateCcw size={11}/> Use suggested couplers</button>}
          <button style={btn('#FFF7ED', '#FED7AA', '#C2410C')} onClick={suggestShed} disabled={!st.groups.some(g => g.pct > 100)}>Suggest load shedding</button>
          {shed.size > 0 && <button style={btn('#fff', '#E2E8F0', '#334155')} onClick={() => setShed(new Set())}>Restore all feeders</button>}
        </div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        {[['Total plant load', `${n0(total)} kW`, `${n1(ampOf(total, cfg.voltageKv, cfg.pf))} A @ ${cfg.voltageKv} kV, PF ${cfg.pf}`, '#0369A1'],
          ['Load supplied', `${n0(st.supplied)} kW`, `${total ? n0(st.supplied / total * 100) : 0}% of plant load`, st.supplied >= total - 1 ? '#15803D' : '#D97706'],
          ['Load lost (dead bus)', `${n0(st.lost)} kW`, st.lost ? 'no healthy source' : 'all buses energised', st.lost ? '#DC2626' : '#15803D'],
          ['Load shed', `${n0(st.shed)} kW`, shed.size ? `${shed.size} feeder(s) tripped` : 'none', shed.size ? '#C2410C' : '#64748B'],
          ['Healthy incomer capacity', `${n0(healthyCap)} kW`, `${cfg.incomers.length - failed.size} of ${cfg.incomers.length} incomers`, healthyCap >= total ? '#15803D' : '#DC2626'],
        ].map(([l, v, s, c]) => <div key={l} className="glass-card" style={{ padding: '10px 14px', borderLeft: `4px solid ${c}` }}><div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>{l}</div><div style={{ fontSize: 19, fontWeight: 800, color: '#0F172A' }}>{v}</div><div style={{ fontSize: 11, color: c, fontWeight: 700 }}>{s}</div></div>)}
      </div>
      {st.parallel && <div className="glass-card" style={{ padding: '10px 16px', background: '#FAF5FF', border: '1px solid #D8B4FE', color: '#7E22CE', fontWeight: 700, fontSize: 13 }}><AlertTriangle size={14} style={{ verticalAlign: -2 }}/> Interlock: this coupler arrangement parallels two healthy EWE incomers — not permitted. Open one coupler.</div>}
      <div className="glass-card" style={{ padding: 14 }}>
        <div style={{ fontSize: 11, color: '#64748B', marginBottom: 8 }}>Click an incomer to fail / restore it, a bus coupler to open / close it (the suggestion is pre-selected), a feeder to shed / restore it. Green bus = energised, red = dead.</div>
        <Sld cfg={c2} st={st} failed={failed} closed={closed} shed={shed}
          inc={i => { const g = st.busGroup[i.bus]; return failed.has(i.id) ? {} : g?.fedBy?.id === i.id ? { kw: g.loadKw, a: g.amps } : { extra: 'parallel' }; }}
          fdr={f => { const x = loadInfo(f); return { kw: x.kw || (f.spare ? undefined : 0), a: x.kw ? ampOf(x.kw, cfg.voltageKv, cfg.pf) : undefined, design: x.design && basis !== 'mdl' && basis !== 'tcl' && !f.spare }; }}
          onIncomer={i => { setFailed(toggle(failed, i.id)); setManual(null); setShed(new Set()); }} onCoupler={c => setManual(toggle(closed, c.id))} onFeeder={f => setShed(toggle(shed, f.code))}/>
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
        </div>
      </div>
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
          <thead><tr><th style={{ width: 70 }}>Panel</th><th>Feeder name</th><th style={{ width: 90 }}>Bus</th><th style={{ width: 200 }}>Load type</th><th style={{ width: 120 }}>Priority</th><th>Area / served load</th><th style={{ width: 80 }}>Transformer</th><th style={{ width: 75 }}>kVA</th><th>LV panel</th><th style={{ width: 80 }}>Substation</th><th style={{ width: 90 }}>TCL kW</th><th style={{ width: 90 }}>MDL kW</th>{isManager && <th/>}</tr></thead>
          <tbody>{d.feeders.map((f, i) => <tr key={i} style={{ opacity: f.spare ? 0.7 : 1 }}>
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
            {isManager && <td><button title="Remove feeder" style={btn('#fff', '#FECACA', '#DC2626')} onClick={() => confirm(`Remove ${f.code || 'this feeder'} from the layout? (old readings stay)`) && setD(x => ({ ...x, feeders: x.feeders.filter((_, j) => j !== i) }))}><Trash2 size={11}/></button></td>}
          </tr>)}
            <tr style={{ fontWeight: 800, background: '#F8FAFC' }}><td colSpan={10} style={{ textAlign: 'right' }}>Total</td><td style={{ textAlign: 'right' }}>{n0(d.feeders.reduce((s, f) => s + f.tclKw, 0))}</td><td style={{ textAlign: 'right' }}>{n0(d.feeders.reduce((s, f) => s + f.mdlKw, 0))}</td>{isManager && <td/>}</tr>
          </tbody>
        </table>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <div style={{ padding: '10px 14px', fontWeight: 800, fontSize: 13, borderBottom: '1px solid #E5E7EB' }}>Incomers</div>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 900 }}>
          <thead><tr><th>Panel</th><th>Name</th><th>Bus</th><th>RMU</th><th>Cable</th><th>CT ratio</th><th style={{ width: 110 }}>Capacity A</th><th style={{ textAlign: 'right' }}>TCL kW</th><th style={{ textAlign: 'right' }}>MDL kW</th></tr></thead>
          <tbody>{d.incomers.map((i, k) => <tr key={i.id}><td><b>{i.code}</b></td><td>{cell(i.name, v => setI(k, 'name', v))}</td><td>{cfg.buses.find(b => b.id === i.bus)?.name}</td><td>{i.rmu}</td><td>{i.cable}</td><td>{i.ctRatio}</td>
            <td>{cell(i.capacityA, v => setI(k, 'capacityA', Number(v) || 0), 'number')}</td><td style={{ textAlign: 'right' }}>{n0(i.tclKw)}</td><td style={{ textAlign: 'right' }}>{n0(i.mdlKw)}</td></tr>)}</tbody>
        </table>
        <div style={{ padding: '8px 14px', fontSize: 11, color: '#64748B' }}>Couplers: {cfg.couplers.map(c => `${c.id} ${c.name} (${c.between.map(b => cfg.buses.find(x => x.id === b)?.name).join(' ↔ ')}, CT ${c.ctRatio}, normally ${c.normally})`).join(' · ')}. {cfg.updatedBy ? `Last changed by ${cfg.updatedBy.replace(/\s*\(.*\)$/, '')} on ${fmtDT(cfg.updatedAt)}.` : 'Layout from the SLD drawing.'}</div>
      </div>
    </>
  );
}

// ── Reading history + consumption ────────────────────────────────────
function HistoryView({ cfg, readings, canDel, onView, onDelete }: { cfg: Cfg; readings: Reading[]; canDel: (r: Reading) => boolean; onView: (r: Reading) => void; onDelete: (r: Reading) => void }) {
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const rows = readings.filter(r => (!from || r.at.slice(0, 10) >= from) && (!to || r.at.slice(0, 10) <= to));
  const kw = (r: Reading, v: Val | undefined, bus: string) => kwOf(v, r.busKv?.[bus] || cfg.voltageKv, cfg.pf);
  const pts = [...cfg.incomers.map(i => ({ key: i.id, label: `${i.code} ${i.name}`, inc: true, bus: i.bus })), ...cfg.feeders.filter(f => !f.spare).map(f => ({ key: f.code, label: `${f.code} ${f.transformer || f.name}`, inc: false, bus: f.bus }))];
  const cons = pts.map(p => { const with_ = rows.filter(r => (p.inc ? r.incomers : r.feeders)?.[p.key]?.kwh !== undefined); if (with_.length < 2) return { ...p, kwh: undefined as number | undefined };
    const a = (p.inc ? with_[with_.length - 1].incomers : with_[with_.length - 1].feeders)[p.key].kwh!, b = (p.inc ? with_[0].incomers : with_[0].feeders)[p.key].kwh!; return { ...p, kwh: b - a }; });
  const exportXl = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(r => {
      const o: any = { 'Date & time': fmtDT(r.at), Shift: r.shift, 'Taken by': r.takenBy };
      cfg.couplers.forEach(c => o[c.id] = r.couplers?.[c.id] || '');
      pts.forEach(p => { const v = (p.inc ? r.incomers : r.feeders)?.[p.key]; o[`${p.key} A`] = v?.a ?? ''; const k = kw(r, v, p.bus); o[`${p.key} kW`] = k !== undefined ? Math.round(k) : ''; o[`${p.key} kWh`] = v?.kwh ?? ''; });
      o['Remarks'] = r.remarks; o['Recorded by'] = r.recordedBy.replace(/\s*\(.*\)$/, ''); return o;
    })), 'HV readings');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cons.map(c => ({ Point: c.label, Type: c.inc ? 'Incomer' : 'Feeder', 'kWh in period': c.kwh ?? '' }))), 'Consumption');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cfg.feeders.map(f => ({ Panel: f.code, Feeder: f.name, Bus: cfg.buses.find(b => b.id === f.bus)?.name, 'Load type': f.loadType, Priority: f.priority, Area: f.area, Transformer: f.transformer, kVA: f.kva, 'LV panel': f.lvPanel, 'TCL kW': f.tclKw, 'MDL kW': f.mdlKw }))), 'Feeders');
    XLSX.writeFile(wb, `HV_Load_Card_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  return (
    <>
      <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
        <b>From</b><input type="date" value={from} onChange={e => setFrom(e.target.value)} style={{ ...inp, width: 'auto' }}/><b>To</b><input type="date" value={to} onChange={e => setTo(e.target.value)} style={{ ...inp, width: 'auto' }}/>
        <span style={{ color: '#64748B' }}>{rows.length} reading(s)</span>
        <button className="btn-secondary" onClick={exportXl} disabled={!rows.length} style={{ marginLeft: 'auto', fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}><Download size={13}/> Excel</button>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1000 }}>
          <thead><tr><th>Date & time</th><th>Shift</th><th>Taken by</th>{cfg.incomers.map(i => <th key={i.id} style={{ textAlign: 'right' }}>{i.code} kW</th>)}<th style={{ textAlign: 'right' }}>Incoming kW</th><th style={{ textAlign: 'right' }}>Feeders kW</th><th>Couplers</th><th>Remarks</th><th/></tr></thead>
          <tbody>{rows.length ? rows.map(r => { const ti = cfg.incomers.reduce((s, i) => s + (kw(r, r.incomers?.[i.id], i.bus) || 0), 0), tf = cfg.feeders.reduce((s, f) => s + (kw(r, r.feeders?.[f.code], f.bus) || 0), 0);
            const anyClosed = Object.values(r.couplers || {}).includes('Closed'); return <tr key={r.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{fmtDT(r.at)}</td><td>{r.shift}</td><td>{r.takenBy}</td>
              {cfg.incomers.map(i => { const k = kw(r, r.incomers?.[i.id], i.bus); return <td key={i.id} style={{ textAlign: 'right', color: k === 0 ? '#DC2626' : undefined }}>{k !== undefined ? n0(k) : '—'}</td>; })}
              <td style={{ textAlign: 'right', fontWeight: 800 }}>{n0(ti)}</td><td style={{ textAlign: 'right' }}>{n0(tf)}</td>
              <td>{anyClosed ? chip(cfg.couplers.filter(c => r.couplers?.[c.id] === 'Closed').map(c => `${c.id} closed`).join(', '), ['#FEF3C7', '#B45309']) : <span style={{ color: '#94A3B8' }}>normal</span>}</td>
              <td style={{ maxWidth: 240 }}>{r.remarks}</td>
              <td style={{ whiteSpace: 'nowrap' }}><button style={btn('#EFF6FF', '#BFDBFE', '#1D4ED8')} onClick={() => onView(r)}>View</button> {canDel(r) && <button title="Delete" style={btn('#fff', '#FECACA', '#DC2626')} onClick={() => onDelete(r)}><Trash2 size={11}/></button>}</td></tr>; })
            : <tr><td colSpan={9 + cfg.incomers.length} style={{ textAlign: 'center', color: '#94A3B8', padding: 20 }}>No readings in this period</td></tr>}</tbody>
        </table>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <div style={{ padding: '10px 14px', fontWeight: 800, fontSize: 13, borderBottom: '1px solid #E5E7EB' }}>Energy consumption in the period (kWh meter: last − first reading)</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8, padding: 12 }}>
          {cons.map(c => <div key={c.key} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: '6px 10px', background: c.inc ? '#F0F9FF' : '#fff' }}><div style={{ fontSize: 11, color: '#64748B' }}>{c.label}</div><div style={{ fontSize: 15, fontWeight: 800 }}>{c.kwh !== undefined ? `${n0(c.kwh)} kWh` : <span style={{ color: '#CBD5E1', fontSize: 12 }}>need 2 kWh readings</span>}</div></div>)}
        </div>
      </div>
    </>
  );
}

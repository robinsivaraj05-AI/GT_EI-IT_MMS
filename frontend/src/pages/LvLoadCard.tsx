import { useEffect, useMemo, useState } from 'react';
import { Zap, Plus, Trash2, Download, RotateCcw, Save, AlertTriangle, CheckCircle2, Settings2, History, Activity, Fuel, Building2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { PRIORITIES, PRI_C, SQ3, n0, n1, fmtDT, localNow, pctC, chip, btn, inp, kwOf, ampOf, type Val } from './HvLoadCard';

// Energy → LV Load Card: one 415 V panel per transformer (SS-1 / SS-2), transformer + DG incomers, bus sections, bus coupler, outgoing feeders

interface Section { id: string; name: string }
interface Inc { id: string; name: string; source: 'Transformer' | 'DG'; section: string; breaker: string; ratingA: number }
interface Cpl { id: string; name: string; between: [string, string]; breaker: string; ratingA: number; normally: 'Open' | 'Closed' }
interface Fdr { code: string; name: string; section: string; breaker: string; ratingA: number; cable: string; lengthM: number; vdPct: number; connectedKw: number; loadType: string; priority: string; area: string; spare: boolean; kvar?: number }
interface GenLoad { tcl: number; df: number; md: number; pf: number; kva: number }
interface Panel { id: string; name: string; transformer: string; kva: number; substation: string; dg: boolean; dgName?: string; dgKva: number; trDetails?: string; location?: string; drawingTotalKw?: number; genLoad?: GenLoad; volts: number; pf: number; configured: boolean; busbar: string; sections: Section[]; incomers: Inc[]; couplers: Cpl[]; feeders: Fdr[] }
interface Reading { id: string; panel: string; at: string; shift: string; takenBy: string; volts?: number; incomers: Record<string, Val>; feeders: Record<string, Val>; couplers: Record<string, string>; remarks: string; recordedBy: string; recordedById: string }

export const LV_LOAD_TYPES = ['Process / production line', 'Furnace / melting', 'Glass processing machines', 'Air compressors', 'HVAC / chillers', 'Pumps / cooling water', 'Cranes / hoists',
  'Workshop / small power', 'Lighting & small power', 'Emergency / essential DB', 'Fire / life safety', 'Office / admin building', 'Warehouse / stores', 'Utilities (mixed)', 'Capacitor bank', 'Spare', 'Other'];
const kv = (p: Panel, r?: Reading) => (r?.volts || p.volts || 415) / 1000;
const SS_C: Record<string, [string, string]> = { 'SS-1': ['#E0F2FE', '#0369A1'], 'SS-2': ['#EDE9FE', '#6D28D9'] };

// ── supply study: which incomer ACBs / couplers to close for the available sources ──
interface G { sections: string[]; on: Inc[]; loadKw: number; status: 'ok' | 'dead' | 'parallel'; src?: Inc; capKw: number; amps: number; pct: number }
interface St { groups: G[]; secGroup: Record<string, G>; supplied: number; lost: number; shed: number; overload: number; dgKw: number; parallel: boolean }
const capOf = (p: Panel, i: Inc) => { const brk = SQ3 * (p.volts / 1000) * (i.ratingA || 0) * p.pf; const src = (i.source === 'DG' ? p.dgKva : p.kva) * p.pf; return src > 0 ? Math.min(src, brk || src) : brk; };
function supply(p: Panel, on: Set<string>, closed: Set<string>, load: (f: Fdr) => number, shed: Set<string>): St {
  const adj: Record<string, string[]> = Object.fromEntries(p.sections.map(s => [s.id, []]));
  p.couplers.filter(c => closed.has(c.id)).forEach(c => { adj[c.between[0]]?.push(c.between[1]); adj[c.between[1]]?.push(c.between[0]); });
  const seen = new Set<string>(), groups: G[] = [], secGroup: Record<string, G> = {};
  for (const s of p.sections) {
    if (seen.has(s.id)) continue;
    const comp: string[] = [], q = [s.id]; seen.add(s.id);
    while (q.length) { const x = q.shift()!; comp.push(x); (adj[x] || []).forEach(y => { if (!seen.has(y)) { seen.add(y); q.push(y); } }); }
    const ons = p.incomers.filter(i => comp.includes(i.section) && on.has(i.id));
    const loadKw = p.feeders.filter(f => comp.includes(f.section) && !shed.has(f.code)).reduce((a, f) => a + load(f), 0);
    const src = ons.length === 1 ? ons[0] : undefined, capKw = src ? capOf(p, src) : 0, amps = ampOf(loadKw, p.volts / 1000, p.pf);
    const g: G = { sections: comp, on: ons, loadKw, status: ons.length === 0 ? 'dead' : ons.length > 1 ? 'parallel' : 'ok', src, capKw, amps, pct: capKw ? loadKw / capKw * 100 : 0 };
    groups.push(g); comp.forEach(x => secGroup[x] = g);
  }
  const ok = groups.filter(g => g.status === 'ok');
  return { groups, secGroup, supplied: ok.reduce((a, g) => a + g.loadKw, 0), lost: groups.filter(g => g.status === 'dead').reduce((a, g) => a + g.loadKw, 0),
    shed: p.feeders.filter(f => shed.has(f.code)).reduce((a, f) => a + load(f), 0), overload: ok.reduce((a, g) => a + Math.max(0, g.loadKw - g.capKw), 0),
    dgKw: ok.filter(g => g.src?.source === 'DG').reduce((a, g) => a + g.loadKw, 0), parallel: groups.some(g => g.status === 'parallel') };
}
/** best arrangement: no TR–DG / TR–TR paralleling, least load lost, least overload, least on DG, fewest changes from normal */
function bestArrangement(p: Panel, avail: Set<string>, load: (f: Fdr) => number, shed: Set<string>): { on: Set<string>; closed: Set<string> } {
  const ins = p.incomers.filter(i => avail.has(i.id)).map(i => i.id), cs = p.couplers.map(c => c.id);
  let best: { on: Set<string>; closed: Set<string>; key: number[] } | null = null;
  for (let a = 0; a < (1 << ins.length); a++) for (let b = 0; b < (1 << cs.length); b++) {
    const on = new Set(ins.filter((_, i) => a & (1 << i))), closed = new Set(cs.filter((_, i) => b & (1 << i)));
    const s = supply(p, on, closed, load, shed); if (s.parallel) continue;
    const changes = p.couplers.filter(c => (c.normally === 'Closed') !== closed.has(c.id)).length;
    const key = [Math.round(s.lost), Math.round(s.overload), Math.round(s.dgKw), changes, on.size];
    const d = best ? key.findIndex((k, i) => k !== best!.key[i]) : -1;
    if (!best || (d >= 0 && key[d] < best.key[d])) best = { on, closed, key };
  }
  return best ? { on: best.on, closed: best.closed } : { on: new Set(), closed: new Set() };
}

// ── LV single-line view ──
function LvSld({ p, st, on, closed, shed, inc, fdr, onIncomer, onCoupler, onFeeder, avail }: {
  p: Panel; st?: St; on: Set<string>; closed: Set<string>; shed?: Set<string>; avail?: Set<string>;
  inc: (i: Inc) => { kw?: number; a?: number; note?: string }; fdr: (f: Fdr) => { kw?: number; a?: number; note?: string };
  onIncomer?: (i: Inc) => void; onCoupler?: (c: Cpl) => void; onFeeder?: (f: Fdr) => void;
}) {
  const w = (s: Section) => Math.max(2, p.feeders.filter(f => f.section === s.id).length + 0.5);
  const cols = p.sections.flatMap((s, i) => i ? ['84px', `${w(s)}fr`] : [`${w(s)}fr`]).join(' ');
  const busC = (s: string) => { const g = st?.secGroup[s]; return !st ? '#2563EB' : g?.status === 'dead' ? '#DC2626' : g?.status === 'parallel' ? '#9333EA' : g?.src?.source === 'DG' ? '#D97706' : '#16A34A'; };
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={{ display: 'grid', gridTemplateColumns: cols, minWidth: Math.max(700, p.feeders.length * 92 + 120) }}>
        {p.sections.map((s, si) => {
          const incs = p.incomers.filter(i => i.section === s.id), fs = p.feeders.filter(f => f.section === s.id), g = st?.secGroup[s.id];
          const c = si ? p.couplers.find(x => x.between.includes(p.sections[si - 1].id) && x.between.includes(s.id)) : undefined;
          return [
            si > 0 && <div key={'c' + s.id} style={{ display: 'flex', justifyContent: 'center' }}>
              {c ? <button onClick={() => onCoupler?.(c)} disabled={!onCoupler} style={{ marginTop: 108, alignSelf: 'flex-start', width: 76, padding: '4px 2px', borderRadius: 8, border: `2px solid ${closed.has(c.id) ? '#16A34A' : '#94A3B8'}`, background: closed.has(c.id) ? '#DCFCE7' : '#fff', cursor: onCoupler ? 'pointer' : 'default' }}>
                <div style={{ fontSize: 11, fontWeight: 800 }}>{c.id}</div><div style={{ fontSize: 9, color: '#64748B' }}>Bus coupler</div>
                <div style={{ fontSize: 10, fontWeight: 800, color: closed.has(c.id) ? '#15803D' : '#64748B' }}>{closed.has(c.id) ? '● CLOSED' : '○ OPEN'}</div>
                <div style={{ fontSize: 8, color: '#94A3B8' }}>normally {c.normally.toLowerCase()}</div></button> : null}
            </div>,
            <div key={s.id} style={{ display: 'flex', flexDirection: 'column' }}>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 8, height: 104 }}>
                {incs.length ? incs.map(i => { const v = inc(i), isOn = on.has(i.id), na = avail && !avail.has(i.id), dg = i.source === 'DG'; return (
                  <button key={i.id} onClick={() => onIncomer?.(i)} disabled={!onIncomer} title={onIncomer ? 'Click: source available / failed' : ''}
                    style={{ width: 172, borderRadius: 10, border: `2px solid ${na ? '#DC2626' : isOn ? (dg ? '#D97706' : '#0EA5E9') : '#CBD5E1'}`, background: na ? '#FEF2F2' : isOn ? (dg ? '#FFFBEB' : '#F0F9FF') : '#F8FAFC', padding: '6px 8px', textAlign: 'left', cursor: onIncomer ? 'pointer' : 'default' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}><span style={{ fontSize: 12, fontWeight: 800, color: dg ? '#92400E' : '#0C4A6E' }}>{dg ? <Fuel size={11}/> : <Zap size={11}/>} {i.name}</span>
                      <span style={{ fontSize: 9, fontWeight: 800, color: na ? '#DC2626' : isOn ? '#15803D' : '#64748B' }}>{na ? '✕ FAILED' : isOn ? 'ACB ON' : 'ACB OFF'}</span></div>
                    <div style={{ fontSize: 9, color: '#64748B' }}>{dg ? `${p.dgName || 'DG'} ${p.dgKva ? p.dgKva + ' kVA' : '(set kVA)'}` : `${p.transformer} ${p.kva} kVA`} · {i.ratingA} A</div>
                    <div style={{ fontSize: 15, fontWeight: 800, marginTop: 2 }}>{v.kw !== undefined ? `${n0(v.kw)} kW` : '—'}</div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: v.a !== undefined ? pctC(v.a / (i.ratingA || 1) * 100) : '#64748B' }}>{v.a !== undefined ? `${n0(v.a)} A · ${n0(v.a / (i.ratingA || 1) * 100)}% of ACB` : v.note || ''}</div>
                  </button>); }) : <div style={{ alignSelf: 'flex-end', fontSize: 10, color: '#94A3B8' }}>no incomer on this section</div>}
              </div>
              <div style={{ width: 2, height: 12, background: '#334155', margin: '0 auto' }}/>
              <div style={{ height: 8, borderRadius: 4, background: busC(s.id) }}/>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, padding: '3px 6px', gap: 6 }}>
                <b>{s.name} · {p.volts} V</b>
                {g && <span style={{ fontWeight: 800, color: busC(s.id) }}>{g.status === 'dead' ? 'DEAD' : g.status === 'parallel' ? 'PARALLEL – NOT ALLOWED' : `on ${g.src!.source === 'DG' ? 'DG' : p.transformer}`}</span>}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, fs.length)}, minmax(84px, 1fr))`, gap: 5, padding: '0 4px' }}>
                {fs.map(f => { const v = fdr(f), sh = shed?.has(f.code), off = sh || (g && g.status !== 'ok'); return (
                  <div key={f.code} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                    <div style={{ width: 2, height: 14, background: off ? '#CBD5E1' : '#334155' }}/>
                    <button onClick={() => onFeeder?.(f)} disabled={!onFeeder} title={f.name}
                      style={{ width: '100%', borderRadius: 8, border: `1.5px solid ${sh ? '#FCA5A5' : '#CBD5E1'}`, background: sh ? '#FEF2F2' : '#fff', padding: 4, cursor: onFeeder ? 'pointer' : 'default', textAlign: 'center' }}>
                      <div style={{ fontSize: 10, fontWeight: 800 }}>{f.code}</div>
                      <div style={{ fontSize: 9, color: '#334155', lineHeight: 1.15, height: 31, overflow: 'hidden' }}>{f.name}</div>
                      <div style={{ fontSize: 8, color: '#0369A1', lineHeight: 1.15, height: 19, overflow: 'hidden' }}>{f.loadType}</div>
                      <div style={{ fontSize: 13, fontWeight: 800, color: sh ? '#DC2626' : off ? '#94A3B8' : '#0F172A', textDecoration: sh ? 'line-through' : 'none' }}>{v.kw !== undefined ? n0(v.kw) : '—'}<span style={{ fontSize: 9 }}> kW</span></div>
                      <div style={{ fontSize: 9, color: v.a !== undefined && f.ratingA ? pctC(v.a / f.ratingA * 100) : '#64748B' }}>{v.a !== undefined ? `${n0(v.a)} / ${f.ratingA} A` : v.note || `${f.ratingA} A`}</div>
                      {sh && <div style={{ fontSize: 9, fontWeight: 800, color: '#DC2626' }}>SHED</div>}
                    </button>
                    <div style={{ marginTop: 2 }}>{chip(f.priority, PRI_C[f.priority] || PRI_C.Essential)}</div>
                  </div>); })}
              </div>
            </div>,
          ];
        })}
      </div>
    </div>
  );
}

type Tab = 'live' | 'entry' | 'dg' | 'feeders' | 'history';
export default function LvLoadCard() {
  const { user } = useAuth();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const canEnter = isManager || user?.role === 'shift_engineer';
  const [panels, setPanels] = useState<Panel[]>([]);
  const [readings, setReadings] = useState<Reading[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pid, setPid] = useState('LV1');
  const [tab, setTab] = useState<Tab>('live');
  const [selId, setSelId] = useState('');
  const load = async () => {
    setLoading(true); setError('');
    try { const [c, r] = await Promise.all([apiFetch('/api/lv/config'), apiFetch('/api/lv/readings')]); setPanels(c.panels); setReadings(r); }
    catch (e: any) { setError(e?.message || 'Could not load the LV load card'); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const call = async (fn: () => Promise<void>) => { setSaving(true); try { await fn(); } catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); } };
  if (loading) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>Loading LV load card…</div>;
  const p = panels.find(x => x.id === pid) || panels[0];
  if (error || !p) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#B91C1C' }}>{error || 'No LV panels'}<div style={{ marginTop: 10 }}><button className="btn-secondary" onClick={load}>Retry</button></div></div>;
  const pr = readings.filter(r => r.panel === p.id);
  const sel = pr.find(r => r.id === selId) || pr[0];
  const latestKw = (x: Panel) => { const r = readings.find(y => y.panel === x.id); return r ? x.incomers.reduce((a, i) => a + (kwOf(r.incomers[i.id], kv(x, r), x.pf) || 0), 0) : undefined; };
  const TABS: [Tab, string, JSX.Element][] = [['live', 'Load card', <Activity size={14}/>], ['entry', 'Enter reading', <Plus size={14}/>], ['dg', p.dg ? 'Transformer / DG changeover' : 'Incomer / coupler study', <Fuel size={14}/>],
    ['feeders', 'Feeders & load types', <Settings2 size={14}/>], ['history', 'Reading history', <History size={14}/>]];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '14px 18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, background: '#DCFCE7', color: '#15803D', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Building2 size={21}/></div>
          <div><div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>LV Load Card — 415 V Panels</div><div style={{ fontSize: 12, color: '#64748B' }}>Sub Station-1: TR-1, 2, 3, 7 · Sub Station-2: remaining transformers · TR-1 & TR-2 have DG back-up</div></div>
        </div>
        {['SS-1', 'SS-2'].map(ss => <div key={ss} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <span style={{ width: 92, fontSize: 11, fontWeight: 800, color: SS_C[ss][1] }}>Sub Station-{ss.slice(3)}</span>
          {panels.filter(x => x.substation === ss).map(x => { const k = latestKw(x); return <button key={x.id} onClick={() => { setPid(x.id); setSelId(''); }}
            style={{ padding: '5px 10px', borderRadius: 8, cursor: 'pointer', border: `1.5px solid ${x.id === p.id ? SS_C[ss][1] : '#E2E8F0'}`, background: x.id === p.id ? SS_C[ss][0] : '#fff', textAlign: 'left' }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#1E293B' }}>{x.transformer} {x.dg && <span style={{ fontSize: 9, color: '#B45309', fontWeight: 800 }}>+{x.dgName || 'DG'}</span>}</div>
            <div style={{ fontSize: 10, color: x.configured ? '#64748B' : '#D97706' }}>{x.configured ? (k !== undefined ? `${n0(k)} kW` : `${x.feeders.length} feeders`) : 'SLD pending'}</div></button>; })}
        </div>)}
      </div>
      <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div><div style={{ fontSize: 15, fontWeight: 800 }}>{p.name} — {p.transformer} {p.kva} kVA {p.dg && chip('DG back-up', ['#FEF3C7', '#B45309'])} {chip(p.substation, SS_C[p.substation] || SS_C['SS-1'])}</div>
          <div style={{ fontSize: 11, color: '#64748B' }}>{p.busbar || 'Busbar details not entered'} · {p.feeders.length} outgoing feeders · connected {n0(p.feeders.reduce((a, f) => a + f.connectedKw, 0))} kW{p.drawingTotalKw ? ` (drawing total ${n1(p.drawingTotalKw)} kW)` : ''}{p.location ? ` · ${p.location}` : ''}</div>
          {(p.trDetails || p.dg) && <div style={{ fontSize: 11, color: '#64748B' }}>{p.trDetails}{p.dg ? `${p.trDetails ? ' · ' : ''}${p.dgName || 'DG'} ${p.dgKva ? p.dgKva + ' kVA' : ''} 415 V` : ''}{p.genLoad ? ` · Generator load: TCL ${n1(p.genLoad.tcl)} kW × DF ${p.genLoad.df} = MD ${n1(p.genLoad.md)} kW, PF ${p.genLoad.pf} → ${n1(p.genLoad.kva)} kVA` : ''}</div>}</div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8, flexWrap: 'wrap' }}>
          {TABS.filter(([k]) => k !== 'entry' || canEnter).map(([k, t, ic]) => <button key={k} onClick={() => setTab(k)} style={{ padding: '6px 11px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, background: tab === k ? '#fff' : 'transparent', color: tab === k ? '#1E293B' : '#64748B' }}>{ic}{t}</button>)}
        </div>
      </div>
      {!p.configured && tab !== 'feeders' && <div className="glass-card" style={{ padding: '10px 16px', background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: 12 }}>
        The LV single-line diagram for {p.transformer} is not entered yet.{isManager ? ' Add its sections, incomers and feeders in “Feeders & load types”.' : ''}</div>}
      {tab === 'live' && <Live p={p} pr={pr} sel={sel} setSelId={setSelId} goEntry={canEnter && p.feeders.length ? () => setTab('entry') : undefined}/>}
      {tab === 'entry' && canEnter && <Entry key={p.id} p={p} last={pr[0]} saving={saving} onSave={b => call(async () => { const r = await apiFetch('/api/lv/readings', { method: 'POST', body: JSON.stringify(b) }); setReadings(x => [r, ...x].sort((a, c) => +new Date(c.at) - +new Date(a.at))); setSelId(r.id); setTab('live'); })}/>}
      {tab === 'dg' && <Study key={p.id} p={p} pr={pr}/>}
      {tab === 'feeders' && <Layout key={p.id} p={p} isManager={isManager} saving={saving}
        onSave={x => call(async () => setPanels((await apiFetch(`/api/lv/config/${p.id}`, { method: 'PUT', body: JSON.stringify(x) })).panels))}
        onReset={() => call(async () => { if (!confirm(`Reset ${p.name} to its default layout?`)) return; setPanels((await apiFetch(`/api/lv/config/${p.id}/reset`, { method: 'POST' })).panels); })}/>}
      {tab === 'history' && <Hist p={p} pr={pr} canDel={r => isManager || r.recordedById === user?.id} onView={r => { setSelId(r.id); setTab('live'); }}
        onDelete={r => call(async () => { if (!confirm(`Delete the reading of ${fmtDT(r.at)}?`)) return; await apiFetch(`/api/lv/readings/${r.id}`, { method: 'DELETE' }); setReadings(x => x.filter(y => y.id !== r.id)); })}/>}
    </div>
  );
}

const normalOn = (p: Panel) => new Set(p.incomers.filter(i => i.source === 'Transformer').map(i => i.id));
const normalClosed = (p: Panel) => new Set(p.couplers.filter(c => c.normally === 'Closed').map(c => c.id));
const kpi = (l: string, v: string, s: string, c: string) => <div key={l} className="glass-card" style={{ padding: '10px 14px', borderLeft: `4px solid ${c}` }}><div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>{l}</div><div style={{ fontSize: 19, fontWeight: 800 }}>{v}</div><div style={{ fontSize: 11, color: c, fontWeight: 700 }}>{s}</div></div>;
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 };

function Live({ p, pr, sel, setSelId, goEntry }: { p: Panel; pr: Reading[]; sel?: Reading; setSelId: (s: string) => void; goEntry?: () => void }) {
  if (!sel) return <div className="glass-card" style={{ padding: 18 }}>
    <div style={{ textAlign: 'center', color: '#64748B', marginBottom: 12 }}>No readings for {p.name} yet — showing connected load from the drawing.{goEntry && <> <button className="btn-primary" onClick={goEntry} style={{ marginLeft: 8 }}>Enter the first reading</button></>}</div>
    {p.feeders.length > 0 && <LvSld p={p} on={normalOn(p)} closed={normalClosed(p)} inc={() => ({ note: 'no reading' })} fdr={f => ({ kw: f.connectedKw || undefined, note: 'connected' })}/>}</div>;
  const K = kv(p, sel), prev = pr[pr.findIndex(r => r.id === sel.id) + 1];
  const fk = (f: Fdr) => kwOf(sel.feeders[f.code], K, p.pf), fa = (f: Fdr) => { const v = sel.feeders[f.code]; return v?.a ?? (fk(f) !== undefined ? ampOf(fk(f)!, K, v?.pf ?? p.pf) : undefined); };
  const ik = (i: Inc) => kwOf(sel.incomers[i.id], K, p.pf), ia = (i: Inc) => { const v = sel.incomers[i.id]; return v?.a ?? (ik(i) !== undefined ? ampOf(ik(i)!, K, v?.pf ?? p.pf) : undefined); };
  const on = new Set(p.incomers.filter(i => (ik(i) || 0) > 0).map(i => i.id));
  const closed = new Set(p.couplers.filter(c => (sel.couplers?.[c.id] || c.normally) === 'Closed').map(c => c.id));
  const st = supply(p, on, closed, f => fk(f) || 0, new Set());
  const ti = p.incomers.reduce((a, i) => a + (ik(i) || 0), 0), tf = p.feeders.reduce((a, f) => a + (fk(f) || 0), 0);
  const trI = p.incomers.filter(i => i.source === 'Transformer').reduce((a, i) => a + (ik(i) || 0), 0), dgI = ti - trI;
  const dk = (a?: Val, b?: Val) => a?.kwh !== undefined && b?.kwh !== undefined ? a.kwh - b.kwh : undefined;
  return (
    <>
      <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
        <b>Reading:</b><select value={sel.id} onChange={e => setSelId(e.target.value)} style={{ ...inp, width: 'auto' }}>{pr.map(r => <option key={r.id} value={r.id}>{fmtDT(r.at)}{r.shift ? ` · ${r.shift}` : ''}{r.takenBy ? ` · ${r.takenBy}` : ''}</option>)}</select>
        <span style={{ color: '#64748B' }}>{n0(K * 1000)} V{p.couplers.map(c => ` · ${c.id} ${sel.couplers?.[c.id] || c.normally}`).join('')}</span>
        {sel.remarks && <span style={{ color: '#B45309' }}>Remarks: {sel.remarks}</span>}
        {goEntry && <button className="btn-primary" onClick={goEntry} style={{ marginLeft: 'auto', fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}><Plus size={13}/> New reading</button>}
      </div>
      <div style={grid}>
        {kpi('Total load', `${n0(ti)} kW`, `${n0(ampOf(ti, K, p.pf))} A @ ${n0(K * 1000)} V`, '#0369A1')}
        {kpi(`${p.transformer} loading`, `${n0(trI / p.pf / p.kva * 100)}%`, `${n0(trI)} kW of ${p.kva} kVA`, pctC(trI / p.pf / p.kva * 100))}
        {p.dg && kpi('On DG', `${n0(dgI)} kW`, p.dgKva ? `${n0(dgI / p.pf / p.dgKva * 100)}% of ${p.dgKva} kVA` : 'DG kVA not set', dgI ? '#D97706' : '#64748B')}
        {kpi('Feeders total', `${n0(tf)} kW`, ti ? `difference ${n0(ti - tf)} kW (${n1((ti - tf) / ti * 100)}%)` : '', Math.abs(ti - tf) > ti * 0.05 ? '#D97706' : '#15803D')}
        {kpi('Connected load', `${n0(p.feeders.reduce((a, f) => a + f.connectedKw, 0))} kW`, `running ${n0(tf / (p.feeders.reduce((a, f) => a + f.connectedKw, 0) || 1) * 100)}% of connected`, '#7C3AED')}
      </div>
      <div className="glass-card" style={{ padding: 14 }}><LvSld p={p} st={st} on={on} closed={closed} inc={i => ({ kw: ik(i), a: ia(i), note: 'no reading' })} fdr={f => ({ kw: fk(f), a: fa(f) })}/></div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1100 }}>
          <thead><tr><th>Feeder</th><th>Name</th><th>Section</th><th>Load type</th><th>Breaker</th><th style={{ textAlign: 'right' }}>Current A</th><th style={{ textAlign: 'right' }}>Breaker %</th><th style={{ textAlign: 'right' }}>PF</th><th style={{ textAlign: 'right' }}>Load kW</th><th style={{ textAlign: 'right' }}>Connected kW</th><th style={{ textAlign: 'right' }}>kWh meter</th><th style={{ textAlign: 'right' }}>kWh since last</th></tr></thead>
          <tbody>
            {p.incomers.map(i => { const v = sel.incomers[i.id], a = ia(i), d = dk(v, prev?.incomers[i.id]); return <tr key={i.id} style={{ background: i.source === 'DG' ? '#FFFBEB' : '#F0F9FF' }}>
              <td><b>{i.id}</b></td><td><b>{i.name}</b></td><td>{p.sections.find(s => s.id === i.section)?.name}</td><td>{i.source === 'DG' ? 'DG supply' : 'Transformer supply'}</td><td>{i.breaker}</td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{a !== undefined ? n0(a) : '—'}</td><td style={{ textAlign: 'right', color: a !== undefined ? pctC(a / i.ratingA * 100) : undefined, fontWeight: 700 }}>{a !== undefined ? `${n0(a / i.ratingA * 100)}%` : ''}</td><td style={{ textAlign: 'right' }}>{v?.pf ?? ''}</td>
              <td style={{ textAlign: 'right', fontWeight: 800 }}>{ik(i) !== undefined ? n0(ik(i)!) : '—'}</td><td/><td style={{ textAlign: 'right' }}>{v?.kwh !== undefined ? n0(v.kwh) : ''}</td><td style={{ textAlign: 'right' }}>{d !== undefined ? n0(d) : ''}</td></tr>; })}
            {p.feeders.map(f => { const v = sel.feeders[f.code], a = fa(f), d = dk(v, prev?.feeders[f.code]); return <tr key={f.code}>
              <td>{f.code}</td><td>{f.name}{f.area && <div style={{ fontSize: 10, color: '#64748B' }}>{f.area}</div>}</td><td style={{ whiteSpace: 'nowrap' }}>{p.sections.find(s => s.id === f.section)?.name}</td><td>{f.loadType} {chip(f.priority, PRI_C[f.priority] || PRI_C.Essential)}</td><td>{f.breaker}</td>
              <td style={{ textAlign: 'right' }}>{a !== undefined ? n0(a) : '—'}</td><td style={{ textAlign: 'right', color: a !== undefined && f.ratingA ? pctC(a / f.ratingA * 100) : undefined, fontWeight: 700 }}>{a !== undefined && f.ratingA ? `${n0(a / f.ratingA * 100)}%` : ''}</td><td style={{ textAlign: 'right' }}>{v?.pf ?? ''}</td>
              <td style={{ textAlign: 'right', fontWeight: 700 }}>{fk(f) !== undefined ? n0(fk(f)!) : '—'}</td><td style={{ textAlign: 'right', color: '#64748B' }}>{f.connectedKw ? n1(f.connectedKw) : ''}</td><td style={{ textAlign: 'right' }}>{v?.kwh !== undefined ? n0(v.kwh) : ''}</td><td style={{ textAlign: 'right' }}>{d !== undefined ? n0(d) : ''}</td></tr>; })}
          </tbody>
        </table>
      </div>
    </>
  );
}

type Row = { a: string; kw: string; pf: string; kwh: string };
const BR: Row = { a: '', kw: '', pf: '', kwh: '' };
function Entry({ p, last, saving, onSave }: { p: Panel; last?: Reading; saving: boolean; onSave: (b: any) => void }) {
  const [at, setAt] = useState(localNow()); const [shift, setShift] = useState(''); const [takenBy, setTakenBy] = useState(''); const [remarks, setRemarks] = useState('');
  const [volts, setVolts] = useState(String(p.volts || 415));
  const [cpl, setCpl] = useState<Record<string, string>>(Object.fromEntries(p.couplers.map(c => [c.id, last?.couplers?.[c.id] || c.normally])));
  const [rows, setRows] = useState<Record<string, Row>>({});
  const r = (k: string) => rows[k] || BR;
  const set = (k: string, f: keyof Row, v: string) => setRows(x => ({ ...x, [k]: { ...(x[k] || BR), [f]: v } }));
  const toVal = (x: Row): Val => Object.fromEntries((['a', 'kw', 'pf', 'kwh'] as const).filter(f => x[f] !== '' && !isNaN(Number(x[f]))).map(f => [f, Number(x[f])]));
  const calc = (k: string) => kwOf(toVal(r(k)), (Number(volts) || 415) / 1000, p.pf);
  const num = (k: string, f: keyof Row, ph?: string) => <input type="number" step="any" min={0} value={r(k)[f]} placeholder={ph} onChange={e => set(k, f, e.target.value)} style={{ ...inp, textAlign: 'right' }}/>;
  const lastKwh = (v?: Val) => v?.kwh !== undefined ? `last ${n0(v.kwh)}` : '';
  const ti = p.incomers.reduce((a, i) => a + (calc(i.id) || 0), 0), tf = p.feeders.reduce((a, f) => a + (calc(f.code) || 0), 0);
  if (!p.feeders.length) return <div className="glass-card" style={{ padding: 24, textAlign: 'center', color: '#64748B' }}>Add the feeders of {p.name} first (Feeders & load types).</div>;
  return (
    <div className="glass-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ ...grid, fontSize: 12 }}>
        <label>Date & time *<input type="datetime-local" value={at} onChange={e => setAt(e.target.value)} style={inp}/></label>
        <label>Shift<select value={shift} onChange={e => setShift(e.target.value)} style={inp}><option value="">—</option>{['Morning', 'Evening', 'Night', 'Day', 'General'].map(s => <option key={s}>{s}</option>)}</select></label>
        <label>Taken by<input value={takenBy} onChange={e => setTakenBy(e.target.value)} placeholder="(me)" style={inp}/></label>
        <label>Bus voltage (V)<input type="number" value={volts} onChange={e => setVolts(e.target.value)} style={inp}/></label>
        {p.couplers.map(c => <label key={c.id}>{c.id} bus coupler<select value={cpl[c.id]} onChange={e => setCpl(x => ({ ...x, [c.id]: e.target.value }))} style={inp}><option>Open</option><option>Closed</option></select></label>)}
      </div>
      <div style={{ fontSize: 11, color: '#64748B' }}>Enter the current (A) — kW = √3 × V × A × PF (PF {p.pf} if blank). If the meter shows kW, type it. Leave the DG incomer blank when it is off.</div>
      <div style={{ overflow: 'auto' }}>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 880 }}>
          <thead><tr><th>Feeder</th><th>Name</th><th>Load type</th><th style={{ width: 90 }}>Current A</th><th style={{ width: 90 }}>kW (meter)</th><th style={{ width: 70 }}>PF</th><th style={{ width: 130 }}>kWh meter</th><th style={{ textAlign: 'right', width: 80 }}>Load kW</th></tr></thead>
          <tbody>
            {p.incomers.map(i => <tr key={i.id} style={{ background: i.source === 'DG' ? '#FFFBEB' : '#F0F9FF' }}><td><b>{i.id}</b></td><td><b>{i.name}</b></td><td>{i.source} · {i.ratingA} A</td><td>{num(i.id, 'a')}</td><td>{num(i.id, 'kw')}</td><td>{num(i.id, 'pf', String(p.pf))}</td><td>{num(i.id, 'kwh', lastKwh(last?.incomers?.[i.id]))}</td><td style={{ textAlign: 'right', fontWeight: 800 }}>{calc(i.id) !== undefined ? n0(calc(i.id)!) : ''}</td></tr>)}
            {p.feeders.map(f => <tr key={f.code}><td>{f.code}</td><td>{f.name}</td><td>{f.loadType}</td><td>{num(f.code, 'a')}</td><td>{num(f.code, 'kw')}</td><td>{num(f.code, 'pf', String(p.pf))}</td><td>{num(f.code, 'kwh', lastKwh(last?.feeders?.[f.code]))}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{calc(f.code) !== undefined ? n0(calc(f.code)!) : ''}</td></tr>)}
            <tr><td colSpan={7} style={{ textAlign: 'right', fontWeight: 700, color: '#475569' }}>Incomers {n0(ti)} kW · feeders {n0(tf)} kW{ti ? ` · difference ${n0(ti - tf)} kW` : ''}</td><td style={{ textAlign: 'right', fontWeight: 800 }}>{n0(tf)}</td></tr>
          </tbody>
        </table>
      </div>
      <label style={{ fontSize: 12 }}>Remarks<input value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="e.g. Running on DG 14:05–14:40" style={inp}/></label>
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn-primary" disabled={saving} style={{ display: 'flex', alignItems: 'center', gap: 6 }}
        onClick={() => onSave({ panel: p.id, at: new Date(at).toISOString(), shift, takenBy, remarks, volts: Number(volts) || undefined, couplers: cpl,
          incomers: Object.fromEntries(p.incomers.map(i => [i.id, toVal(r(i.id))])), feeders: Object.fromEntries(p.feeders.map(f => [f.code, toVal(r(f.code))])) })}><Save size={14}/>{saving ? 'Saving…' : 'Save reading'}</button></div>
    </div>
  );
}

type Basis = 'latest' | 'peak' | 'design';
function Study({ p, pr }: { p: Panel; pr: Reading[] }) {
  const [basis, setBasis] = useState<Basis>(pr.length ? 'latest' : 'design');
  const [df, setDf] = useState(0.7);
  const [dgKva, setDgKva] = useState(p.dgKva || 0);
  const [avail, setAvail] = useState<Set<string>>(new Set(p.incomers.filter(i => !p.incomers.some(x => x.source === 'DG') || i.source === 'DG').map(i => i.id)));   // default study: transformer failed → DG
  const [shed, setShed] = useState<Set<string>>(new Set());
  const [manual, setManual] = useState<{ on: Set<string>; closed: Set<string> } | null>(null);
  const q: Panel = useMemo(() => ({ ...p, dgKva }), [p, dgKva]);
  const latest = pr[0];
  const peak = useMemo(() => Object.fromEntries(p.feeders.map(f => [f.code, Math.max(0, ...pr.map(r => kwOf(r.feeders?.[f.code], kv(p, r), p.pf) || 0))])), [p, pr]);
  const li = (f: Fdr): { kw: number; design: boolean } => {
    if (basis === 'design') return { kw: f.connectedKw * df, design: true };
    const v = basis === 'peak' ? (peak[f.code] || undefined) : kwOf(latest?.feeders?.[f.code], kv(p, latest), p.pf);
    return v !== undefined ? { kw: v, design: false } : { kw: f.connectedKw * df, design: true };
  };
  const load = (f: Fdr) => li(f).kw;
  const auto = bestArrangement(q, avail, load, shed), arr = manual || auto;
  const st = supply(q, arr.on, arr.closed, load, shed);
  const total = p.feeders.reduce((a, f) => a + load(f), 0);
  const tog = <T,>(s: Set<T>, v: T) => { const n = new Set(s); n.has(v) ? n.delete(v) : n.add(v); return n; };
  const suggestShed = () => {
    const s = new Set(shed);
    for (const g of st.groups.filter(x => x.status === 'ok' && x.loadKw > x.capKw)) {
      let kw = g.loadKw;
      const c = p.feeders.filter(f => g.sections.includes(f.section) && !s.has(f.code) && f.priority !== 'Critical' && load(f) > 0)
        .sort((a, b) => (a.priority === 'Non-essential' ? 0 : 1) - (b.priority === 'Non-essential' ? 0 : 1) || load(b) - load(a));
      for (const f of c) { if (kw <= g.capKw) break; s.add(f.code); kw -= load(f); }
    }
    setShed(s); setManual(null);
  };
  const dgIn = p.incomers.filter(i => i.source === 'DG'), trIn = p.incomers.filter(i => i.source === 'Transformer');
  const steps: string[] = [];
  p.incomers.filter(i => !avail.has(i.id)).forEach(i => steps.push(`${i.name} not available — keep its ACB OPEN${i.source === 'Transformer' ? ' (under-voltage trip) before closing the DG ACB; TR and DG must never run in parallel' : ''}.`));
  if (dgIn.some(i => arr.on.has(i.id))) steps.push(`Start the DG, check voltage / frequency are normal, then close the DG ACB.`);
  if (shed.size) steps.push(`Keep these feeders OFF while on this supply: ${[...shed].join(', ')}.`);
  p.couplers.forEach(c => steps.push(`${c.id} bus coupler: ${arr.closed.has(c.id) ? 'CLOSED' : 'OPEN'}${(c.normally === 'Closed') !== arr.closed.has(c.id) ? ` (normally ${c.normally.toLowerCase()} — change it)` : ''}.`));
  const critOnly = (g: G) => p.feeders.filter(f => g.sections.includes(f.section) && f.priority === 'Critical' && !shed.has(f.code)).reduce((a, f) => a + load(f), 0);
  st.groups.forEach(g => steps.push(g.status === 'ok' ? `${g.sections.map(s => p.sections.find(x => x.id === s)?.name).join(' + ')} on ${g.src!.name}: ${n0(g.loadKw)} kW of ${n0(g.capKw)} kW (${n0(g.pct)}%)${g.pct > 100 ? (critOnly(g) > g.capKw ? ` — OVERLOADED: Critical feeders alone need ${n0(critOnly(g))} kW, more than this source can give — reduce load inside the critical feeders or change the priorities` : ' — OVERLOADED, shed more load') : g.pct > 85 ? ' — high, monitor' : ''}.` : g.status === 'dead' ? `⚠ ${g.sections.map(s => p.sections.find(x => x.id === s)?.name).join(' + ')} has no supply — ${n0(g.loadKw)} kW off.` : 'Interlock: two sources in parallel — not allowed.'));
  if (dgIn.length && trIn.length) steps.push(`When ${p.transformer} supply is back: open the DG ACB first, then close the ${p.transformer} incomer ACB, restore shed feeders one by one, then stop the DG after cool-down.`);
  return (
    <>
      <div className="glass-card" style={{ padding: '12px 16px', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
        <div><b>Sources available:</b> {p.incomers.map(i => <label key={i.id} style={{ marginLeft: 10, cursor: 'pointer', fontWeight: 700, color: avail.has(i.id) ? '#15803D' : '#DC2626' }}><input type="checkbox" checked={avail.has(i.id)} onChange={() => { setAvail(tog(avail, i.id)); setManual(null); setShed(new Set()); }}/> {i.name}</label>)}</div>
        {p.dg && <label><b>DG rating kVA</b> <input type="number" min={0} value={dgKva || ''} placeholder="enter" onChange={e => setDgKva(Number(e.target.value) || 0)} style={{ ...inp, width: 90, display: 'inline-block' }}/></label>}
        <div><b>Load basis:</b> <select value={basis} onChange={e => { setBasis(e.target.value as Basis); setShed(new Set()); }} style={{ ...inp, width: 'auto' }}>
          <option value="latest">Latest reading{latest ? ` (${fmtDT(latest.at)})` : ''}</option><option value="peak">Peak of all readings</option><option value="design">Connected load × demand factor</option></select></div>
        {basis !== 'latest' && <label><b>Demand factor</b> <input type="number" step="0.05" min={0.1} max={1} value={df} onChange={e => setDf(Number(e.target.value) || 0.7)} style={{ ...inp, width: 70, display: 'inline-block' }}/></label>}
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          {manual && <button style={btn('#EFF6FF', '#BFDBFE', '#1D4ED8')} onClick={() => setManual(null)}><RotateCcw size={11}/> Use suggestion</button>}
          <button style={btn('#FFF7ED', '#FED7AA', '#C2410C')} onClick={suggestShed} disabled={!st.groups.some(g => g.status === 'ok' && g.loadKw > g.capKw)}>Suggest load shedding</button>
          {shed.size > 0 && <button style={btn('#fff', '#E2E8F0', '#334155')} onClick={() => setShed(new Set())}>Restore all</button>}
        </div>
      </div>
      {p.dg && !dgKva && dgIn.some(i => avail.has(i.id)) && <div className="glass-card" style={{ padding: '8px 16px', background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: 12 }}>DG kVA rating is not set — capacity is taken from the DG incomer ACB ({dgIn[0]?.ratingA} A). Enter the DG nameplate kVA for a correct result{''}.</div>}
      <div style={grid}>
        {kpi('Total load', `${n0(total)} kW`, `${n0(ampOf(total, p.volts / 1000, p.pf))} A @ ${p.volts} V`, '#0369A1')}
        {kpi('Supplied', `${n0(st.supplied)} kW`, `${total ? n0(st.supplied / total * 100) : 0}% of load`, st.supplied >= total - 1 ? '#15803D' : '#D97706')}
        {kpi('On DG', `${n0(st.dgKw)} kW`, dgKva ? `${n0(st.dgKw / p.pf / dgKva * 100)}% of ${dgKva} kVA` : '', st.dgKw ? '#D97706' : '#64748B')}
        {kpi('No supply', `${n0(st.lost)} kW`, st.lost ? 'section dead' : 'all sections on', st.lost ? '#DC2626' : '#15803D')}
        {kpi('Shed', `${n0(st.shed)} kW`, shed.size ? `${shed.size} feeder(s)` : 'none', shed.size ? '#C2410C' : '#64748B')}
      </div>
      {p.genLoad && dgIn.length > 0 && <div className="glass-card" style={{ padding: '8px 16px', fontSize: 12, color: '#334155' }}><b>Generator load schedule (drawing):</b> TCL {n1(p.genLoad.tcl)} kW × DF {p.genLoad.df} = max demand <b>{n1(p.genLoad.md)} kW</b> → {n1(p.genLoad.md / p.genLoad.pf)} kVA at PF {p.genLoad.pf} = <b style={{ color: pctC(p.genLoad.md / p.genLoad.pf / (dgKva || 1) * 100) }}>{n0(p.genLoad.md / p.genLoad.pf / (dgKva || 1) * 100)}% of {p.dgName || 'DG'} {dgKva} kVA</b>{` · TCL as kVA ${n1(p.genLoad.kva)} kVA (${n0(p.genLoad.kva / (dgKva || 1) * 100)}%)`}</div>}
      {st.parallel && <div className="glass-card" style={{ padding: '10px 16px', background: '#FAF5FF', border: '1px solid #D8B4FE', color: '#7E22CE', fontWeight: 700, fontSize: 13 }}><AlertTriangle size={14} style={{ verticalAlign: -2 }}/> Interlock: two sources would run in parallel — not permitted.</div>}
      <div className="glass-card" style={{ padding: 14 }}>
        <div style={{ fontSize: 11, color: '#64748B', marginBottom: 8 }}>Click a source to mark it failed / available, the bus coupler to open / close it, a feeder to shed / restore it. Green bus = on transformer, amber = on DG, red = no supply.</div>
        <LvSld p={q} st={st} on={arr.on} closed={arr.closed} shed={shed} avail={avail}
          inc={i => { const g = st.secGroup[i.section]; return g?.src?.id === i.id ? { kw: g.loadKw, a: g.amps } : { note: avail.has(i.id) ? 'standby' : '' }; }}
          fdr={f => { const x = li(f); return { kw: x.kw, a: x.kw ? ampOf(x.kw, p.volts / 1000, p.pf) : undefined, note: x.design ? 'design' : '' }; }}
          onIncomer={i => { setAvail(tog(avail, i.id)); setManual(null); setShed(new Set()); }} onCoupler={c => setManual({ on: arr.on, closed: tog(arr.closed, c.id) })} onFeeder={f => setShed(tog(shed, f.code))}/>
      </div>
      <div className="glass-card" style={{ padding: '10px 14px' }}>
        <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>{st.lost || st.overload ? <AlertTriangle size={15} color="#DC2626"/> : <CheckCircle2 size={15} color="#16A34A"/>} Operation</div>
        <ol style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#334155', lineHeight: 1.6 }}>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      </div>
    </>
  );
}

function Layout({ p, isManager, saving, onSave, onReset }: { p: Panel; isManager: boolean; saving: boolean; onSave: (p: Panel) => void; onReset: () => void }) {
  const [d, setD] = useState<Panel>(p);
  useEffect(() => setD(p), [p]);
  const dirty = JSON.stringify(d) !== JSON.stringify(p), ro = !isManager;
  const up = (k: keyof Panel, v: any) => setD(x => ({ ...x, [k]: v }));
  const upArr = <K extends 'feeders' | 'incomers' | 'sections' | 'couplers'>(k: K, i: number, f: string, v: any) => setD(x => ({ ...x, [k]: (x[k] as any[]).map((o, j) => j === i ? { ...o, [f]: v, ...(f === 'loadType' ? { spare: v === 'Spare' } : {}) } : o) }));
  const del = (k: 'feeders' | 'incomers' | 'sections' | 'couplers', i: number) => setD(x => ({ ...x, [k]: (x[k] as any[]).filter((_, j) => j !== i) }));
  const T = (v: any, on: (s: string) => void, type = 'text', w?: number) => ro ? <span>{v}</span> : <input type={type} value={v ?? ''} onChange={e => on(e.target.value)} style={{ ...inp, ...(w ? { width: w } : {}), ...(type === 'number' ? { textAlign: 'right' } : {}) }}/>;
  const S = (v: string, opts: [string, string][], on: (s: string) => void) => ro ? <span>{opts.find(o => o[0] === v)?.[1] || v}</span> : <select value={v} onChange={e => on(e.target.value)} style={inp}>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
  const secOpts: [string, string][] = d.sections.map(s => [s.id, s.name]);
  const nextSec = String.fromCharCode(65 + d.sections.length);
  const head = (t: string, add?: () => void) => <div style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid #E5E7EB' }}><b style={{ fontSize: 13 }}>{t}</b>{isManager && add && <button style={{ ...btn('#fff', '#E2E8F0', '#334155'), marginLeft: 'auto' }} onClick={add}><Plus size={11}/> Add</button>}</div>;
  const X = (k: 'feeders' | 'incomers' | 'sections' | 'couplers', i: number) => isManager && <td><button style={btn('#fff', '#FECACA', '#DC2626')} onClick={() => del(k, i)}><Trash2 size={11}/></button></td>;
  return (
    <>
      <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <b style={{ fontSize: 13 }}>{p.name} — panel details</b>
          {isManager && <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button style={btn('#fff', '#E2E8F0', '#64748B')} onClick={onReset} disabled={saving}><RotateCcw size={11}/> Default</button>
            <button className="btn-primary" disabled={!dirty || saving} onClick={() => onSave(d)} style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}><Save size={13}/>{saving ? 'Saving…' : 'Save changes'}</button></div>}
        </div>
        <div style={{ ...grid, fontSize: 12 }}>
          <label>Panel name{T(d.name, v => up('name', v))}</label>
          <label>Transformer{T(d.transformer, v => up('transformer', v))}</label>
          <label>Transformer kVA{T(d.kva, v => up('kva', Number(v) || 0), 'number')}</label>
          <label>Substation{S(d.substation, [['SS-1', 'Sub Station-1'], ['SS-2', 'Sub Station-2']], v => up('substation', v))}</label>
          <label>DG back-up{S(d.dg ? 'y' : 'n', [['y', 'Yes'], ['n', 'No']], v => up('dg', v === 'y'))}</label>
          {d.dg && <label>DG name{T(d.dgName || '', v => up('dgName', v))}</label>}
          {d.dg && <label>DG kVA{T(d.dgKva || '', v => up('dgKva', Number(v) || 0), 'number')}</label>}
          <label>Location{T(d.location || '', v => up('location', v))}</label>
          <label>Voltage (V){T(d.volts, v => up('volts', Number(v) || 415), 'number')}</label>
          <label>Typical PF{T(d.pf, v => up('pf', Number(v) || 0.9), 'number')}</label>
        </div>
        <label style={{ fontSize: 12 }}>Busbar{T(d.busbar, v => up('busbar', v))}</label>
        <label style={{ fontSize: 12 }}>Transformer details{T(d.trDetails || '', v => up('trDetails', v))}</label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(420px, 1fr))', gap: 14 }}>
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          {head('Bus sections & couplers', () => setD(x => ({ ...x, sections: [...x.sections, { id: nextSec, name: `Section-${nextSec}` }] })))}
          <table className="data-table" style={{ fontSize: 12, width: '100%' }}><tbody>
            {d.sections.map((s, i) => <tr key={i}><td style={{ width: 40 }}><b>{s.id}</b></td><td>{T(s.name, v => upArr('sections', i, 'name', v))}</td>{X('sections', i)}</tr>)}
          </tbody></table>
          {head('Bus couplers', d.sections.length > 1 ? () => setD(x => ({ ...x, couplers: [...x.couplers, { id: `BC-${x.couplers.length + 1}`, name: 'Bus coupler', between: [x.sections[0].id, x.sections[1].id], breaker: '', ratingA: 0, normally: 'Closed' }] })) : undefined)}
          <table className="data-table" style={{ fontSize: 12, width: '100%' }}><thead><tr><th>No.</th><th>From</th><th>To</th><th>Breaker</th><th>A</th><th>Normally</th>{isManager && <th/>}</tr></thead><tbody>
            {d.couplers.map((c, i) => <tr key={i}><td>{T(c.id, v => upArr('couplers', i, 'id', v), 'text', 70)}</td><td>{S(c.between[0], secOpts, v => upArr('couplers', i, 'between', [v, c.between[1]]))}</td><td>{S(c.between[1], secOpts, v => upArr('couplers', i, 'between', [c.between[0], v]))}</td>
              <td>{T(c.breaker, v => upArr('couplers', i, 'breaker', v))}</td><td>{T(c.ratingA, v => upArr('couplers', i, 'ratingA', Number(v) || 0), 'number', 70)}</td><td>{S(c.normally, [['Closed', 'Closed'], ['Open', 'Open']], v => upArr('couplers', i, 'normally', v))}</td>{X('couplers', i)}</tr>)}
          </tbody></table>
        </div>
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          {head('Incomers', () => setD(x => ({ ...x, incomers: [...x.incomers, { id: `IN${x.incomers.length + 1}`, name: `Incomer-${x.incomers.length + 1}`, source: 'Transformer', section: x.sections[0]?.id || 'A', breaker: '', ratingA: 0 }] })))}
          <table className="data-table" style={{ fontSize: 12, width: '100%' }}><thead><tr><th>Name</th><th>Source</th><th>Section</th><th>Breaker</th><th>A</th>{isManager && <th/>}</tr></thead><tbody>
            {d.incomers.map((c, i) => <tr key={i}><td>{T(c.name, v => upArr('incomers', i, 'name', v))}</td><td>{S(c.source, [['Transformer', 'Transformer'], ['DG', 'DG']], v => upArr('incomers', i, 'source', v))}</td><td>{S(c.section, secOpts, v => upArr('incomers', i, 'section', v))}</td>
              <td>{T(c.breaker, v => upArr('incomers', i, 'breaker', v))}</td><td>{T(c.ratingA, v => upArr('incomers', i, 'ratingA', Number(v) || 0), 'number', 75)}</td>{X('incomers', i)}</tr>)}
          </tbody></table>
        </div>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        {head('Outgoing feeders — load type & priority drop-downs (priority sets the load-shedding order: Non-essential first, Critical never)', () => setD(x => ({ ...x, feeders: [...x.feeders, { code: `RYB-${String(x.feeders.length + 1).padStart(2, '0')}`, name: '', section: x.sections[x.sections.length - 1]?.id || 'A', breaker: '', ratingA: 0, cable: '', lengthM: 0, vdPct: 0, connectedKw: 0, loadType: 'Other', priority: 'Essential', area: '', spare: false }] })))}
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1450 }}>
          <thead><tr><th style={{ width: 80 }}>Feeder</th><th>Name / load</th><th style={{ width: 100 }}>Section</th><th style={{ width: 190 }}>Load type</th><th style={{ width: 120 }}>Priority</th><th>Breaker</th><th style={{ width: 70 }}>A</th><th>Cable</th><th style={{ width: 70 }}>Length m</th><th style={{ width: 65 }}>VD %</th><th style={{ width: 85 }}>Connected kW</th><th>Area</th>{isManager && <th/>}</tr></thead>
          <tbody>{d.feeders.map((f, i) => <tr key={i}>
            <td>{T(f.code, v => upArr('feeders', i, 'code', v.toUpperCase()), 'text', 75)}</td><td>{T(f.name, v => upArr('feeders', i, 'name', v))}</td><td>{S(f.section, secOpts, v => upArr('feeders', i, 'section', v))}</td>
            <td>{ro ? f.loadType : <select value={f.loadType} onChange={e => upArr('feeders', i, 'loadType', e.target.value)} style={inp}>{[...new Set([...LV_LOAD_TYPES, f.loadType])].map(t => <option key={t}>{t}</option>)}</select>}</td>
            <td>{ro ? chip(f.priority, PRI_C[f.priority] || PRI_C.Essential) : <select value={f.priority} onChange={e => upArr('feeders', i, 'priority', e.target.value)} style={{ ...inp, color: (PRI_C[f.priority] || PRI_C.Essential)[1], fontWeight: 700 }}>{PRIORITIES.map(x => <option key={x}>{x}</option>)}</select>}</td>
            <td>{T(f.breaker, v => upArr('feeders', i, 'breaker', v))}</td><td>{T(f.ratingA, v => upArr('feeders', i, 'ratingA', Number(v) || 0), 'number')}</td><td>{T(f.cable, v => upArr('feeders', i, 'cable', v))}</td>
            <td>{T(f.lengthM, v => upArr('feeders', i, 'lengthM', Number(v) || 0), 'number')}</td><td>{T(f.vdPct, v => upArr('feeders', i, 'vdPct', Number(v) || 0), 'number')}</td><td>{T(f.connectedKw, v => upArr('feeders', i, 'connectedKw', Number(v) || 0), 'number')}</td><td>{T(f.area, v => upArr('feeders', i, 'area', v))}</td>{X('feeders', i)}</tr>)}
            <tr style={{ fontWeight: 800, background: '#F8FAFC' }}><td colSpan={10} style={{ textAlign: 'right' }}>Total connected</td><td style={{ textAlign: 'right' }}>{n1(d.feeders.reduce((a, f) => a + (f.connectedKw || 0), 0))}</td><td colSpan={isManager ? 2 : 1}/></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

function Hist({ p, pr, canDel, onView, onDelete }: { p: Panel; pr: Reading[]; canDel: (r: Reading) => boolean; onView: (r: Reading) => void; onDelete: (r: Reading) => void }) {
  const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const rows = pr.filter(r => (!from || r.at.slice(0, 10) >= from) && (!to || r.at.slice(0, 10) <= to));
  const pts = [...p.incomers.map(i => ({ key: i.id, label: i.name, inc: true })), ...p.feeders.map(f => ({ key: f.code, label: `${f.code} ${f.name}`, inc: false }))];
  const g = (r: Reading, x: { key: string; inc: boolean }) => (x.inc ? r.incomers : r.feeders)?.[x.key];
  const cons = pts.map(x => { const w = rows.filter(r => g(r, x)?.kwh !== undefined); return { ...x, kwh: w.length < 2 ? undefined : g(w[0], x)!.kwh! - g(w[w.length - 1], x)!.kwh! }; });
  const exportXl = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.map(r => { const o: any = { 'Date & time': fmtDT(r.at), Shift: r.shift, 'Taken by': r.takenBy, Volts: r.volts ?? '' };
      p.couplers.forEach(c => o[c.id] = r.couplers?.[c.id] || ''); pts.forEach(x => { const v = g(r, x); o[`${x.key} A`] = v?.a ?? ''; const k = kwOf(v, kv(p, r), p.pf); o[`${x.key} kW`] = k !== undefined ? Math.round(k) : ''; o[`${x.key} kWh`] = v?.kwh ?? ''; });
      o.Remarks = r.remarks; return o; })), 'Readings');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cons.map(c => ({ Point: c.label, 'kWh in period': c.kwh ?? '' }))), 'Consumption');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(p.feeders.map(f => ({ Feeder: f.code, Name: f.name, Section: f.section, 'Load type': f.loadType, Priority: f.priority, Breaker: f.breaker, 'Rating A': f.ratingA, Cable: f.cable, 'Length m': f.lengthM, 'VD %': f.vdPct, 'Connected kW': f.connectedKw }))), 'Feeders');
    XLSX.writeFile(wb, `LV_Load_Card_${p.transformer}_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };
  return (
    <>
      <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 12 }}>
        <b>From</b><input type="date" value={from} onChange={e => setFrom(e.target.value)} style={{ ...inp, width: 'auto' }}/><b>To</b><input type="date" value={to} onChange={e => setTo(e.target.value)} style={{ ...inp, width: 'auto' }}/>
        <span style={{ color: '#64748B' }}>{rows.length} reading(s)</span>
        <button className="btn-secondary" onClick={exportXl} disabled={!rows.length} style={{ marginLeft: 'auto', fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}><Download size={13}/> Excel</button>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 900 }}>
          <thead><tr><th>Date & time</th><th>Shift</th><th>Taken by</th>{p.incomers.map(i => <th key={i.id} style={{ textAlign: 'right' }}>{i.name} kW</th>)}<th style={{ textAlign: 'right' }}>Feeders kW</th><th>Remarks</th><th/></tr></thead>
          <tbody>{rows.length ? rows.map(r => <tr key={r.id}><td style={{ whiteSpace: 'nowrap' }}>{fmtDT(r.at)}</td><td>{r.shift}</td><td>{r.takenBy}</td>
            {p.incomers.map(i => { const k = kwOf(r.incomers?.[i.id], kv(p, r), p.pf); return <td key={i.id} style={{ textAlign: 'right', fontWeight: 700 }}>{k !== undefined ? n0(k) : '—'}</td>; })}
            <td style={{ textAlign: 'right' }}>{n0(p.feeders.reduce((a, f) => a + (kwOf(r.feeders?.[f.code], kv(p, r), p.pf) || 0), 0))}</td><td>{r.remarks}</td>
            <td style={{ whiteSpace: 'nowrap' }}><button style={btn('#EFF6FF', '#BFDBFE', '#1D4ED8')} onClick={() => onView(r)}>View</button> {canDel(r) && <button style={btn('#fff', '#FECACA', '#DC2626')} onClick={() => onDelete(r)}><Trash2 size={11}/></button>}</td></tr>)
            : <tr><td colSpan={6 + p.incomers.length} style={{ textAlign: 'center', color: '#94A3B8', padding: 20 }}>No readings in this period</td></tr>}</tbody>
        </table>
      </div>
      <div className="glass-card" style={{ padding: 0 }}>
        <div style={{ padding: '10px 14px', fontWeight: 800, fontSize: 13, borderBottom: '1px solid #E5E7EB' }}>Energy consumption in the period (kWh meter: last − first)</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8, padding: 12 }}>
          {cons.map(c => <div key={c.key} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: '6px 10px', background: c.inc ? '#F0F9FF' : '#fff' }}><div style={{ fontSize: 11, color: '#64748B' }}>{c.label}</div><div style={{ fontSize: 15, fontWeight: 800 }}>{c.kwh !== undefined ? `${n0(c.kwh)} kWh` : <span style={{ color: '#CBD5E1', fontSize: 12 }}>need 2 kWh readings</span>}</div></div>)}
        </div>
      </div>
    </>
  );
}

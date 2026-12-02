import { useIsMobile } from '../hooks/useIsMobile';
import { useEffect, useMemo, useState } from 'react';
import { Zap, Plus, Trash2, RotateCcw, Save, AlertTriangle, CheckCircle2, Settings2, Activity, Fuel, Building2 } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { compsOf, defaultLvComps, splitCable, joinCable, powerSpec, earthSpec, type Comp } from '../utils/electricalBom';
import ComponentEditor, { compSummary } from '../components/energy/ComponentEditor';
import { PRIORITIES, PRI_C, SQ3, n0, n1, fmtDT, pctC, chip, btn, inp, kwOf, ampOf, type Val } from './HvLoadCard';

// Energy → LV Load Card: one 415 V panel per transformer (SS-1 / SS-2), transformer + DG incomers, bus sections, bus coupler, outgoing feeders

interface Section { id: string; name: string }
interface Inc { id: string; name: string; source: 'Transformer' | 'DG'; section: string; breaker: string; ratingA: number; components?: Comp[] }
interface Cpl { id: string; name: string; between: [string, string]; breaker: string; ratingA: number; normally: 'Open' | 'Closed'; components?: Comp[] }
interface Fdr { code: string; name: string; section: string; breaker: string; ratingA: number; cable: string; lengthM: number; vdPct: number; connectedKw: number; loadType: string; priority: string; area: string; spare: boolean; kvar?: number; components?: Comp[]; imaxA?: number }
interface GenLoad { tcl: number; df: number; md: number; pf: number; kva: number }
interface Panel { id: string; name: string; transformer: string; kva: number; substation: string; dg: boolean; dgName?: string; dgKva: number; trDetails?: string; location?: string; drawingTotalKw?: number; genLoad?: GenLoad; volts: number; pf: number; configured: boolean; busbar: string; sections: Section[]; incomers: Inc[]; couplers: Cpl[]; feeders: Fdr[] }
interface Reading { id: string; panel: string; at: string; shift: string; takenBy: string; volts?: number; incomers: Record<string, Val>; feeders: Record<string, Val>; couplers: Record<string, string>; remarks: string; recordedBy: string; recordedById: string }

export const LV_AREAS = ['Batch Plant', 'Furnace', 'Rolling Machine', 'Lehr', 'Cutting Line', 'Solar Line', 'Green House', 'Utilities', 'General - Light', 'General - AC', 'General - Utilities', 'UPS', 'UPS+N1', 'Capacitor Bank', 'Other Load'];
export const LV_LOAD_TYPES = ['Process Load', 'Motor Load', 'Heating Load', 'HVAC Load', 'Utility Load', 'Lighting Load', 'Building Load', 'IT & Control Load', 'Safety Load', 'Capacitor Bank', 'Other'];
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
function LvSld({ p, st, on, closed, shed, inc, fdr, onIncomer, onCoupler, onFeeder, avail, incomerSlot }: {
  p: Panel; st?: St; on: Set<string>; closed: Set<string>; shed?: Set<string>; avail?: Set<string>;
  inc: (i: Inc) => { kw?: number; a?: number; note?: string }; fdr: (f: Fdr) => { kw?: number; a?: number; note?: string };
  onIncomer?: (i: Inc) => void; onCoupler?: (c: Cpl) => void; onFeeder?: (f: Fdr) => void;
  incomerSlot?: JSX.Element;      // custom supply drawing above the first section (e.g. UPS + UPS+N1)
}) {
  const w = (s: Section) => Math.max(2, p.feeders.filter(f => f.section === s.id).length + 0.5);
  const cols = p.sections.flatMap((s, i) => i ? ['84px', `${w(s)}fr`] : [`${w(s)}fr`]).join(' ');
  // Phones: stacked — each section with its incomers, bus bar and feeders (2 per row), couplers in between
  const m = useIsMobile();
  const busC = (s: string) => { const g = st?.secGroup[s]; return !st ? '#2563EB' : g?.status === 'dead' ? '#DC2626' : g?.status === 'parallel' ? '#9333EA' : g?.src?.source === 'DG' ? '#D97706' : '#16A34A'; };
  return (
    <div style={{ overflowX: 'auto' }}>
      <div style={m ? { display: 'flex', flexDirection: 'column', gap: 4 } : { display: 'grid', gridTemplateColumns: cols, minWidth: Math.max(700, p.feeders.length * 92 + 120) }}>
        {p.sections.map((s, si) => {
          const incs = p.incomers.filter(i => i.section === s.id), fs = p.feeders.filter(f => f.section === s.id), g = st?.secGroup[s.id];
          const c = si ? p.couplers.find(x => x.between.includes(p.sections[si - 1].id) && x.between.includes(s.id)) : undefined;
          return [
            si > 0 && <div key={'c' + s.id} style={{ display: 'flex', justifyContent: 'center', ...(m ? { padding: '6px 0' } : {}) }}>
              {c ? <button onClick={() => onCoupler?.(c)} disabled={!onCoupler} style={{ marginTop: m ? 0 : 108, alignSelf: 'flex-start', width: m ? 150 : 76, padding: '4px 2px', borderRadius: 8, border: `2px solid ${closed.has(c.id) ? '#16A34A' : '#94A3B8'}`, background: closed.has(c.id) ? '#DCFCE7' : '#fff', cursor: onCoupler ? 'pointer' : 'default' }}>
                <div style={{ fontSize: 11, fontWeight: 800 }}>{c.id}</div><div style={{ fontSize: 9, color: '#64748B' }}>Bus coupler</div>
                <div style={{ fontSize: 10, fontWeight: 800, color: closed.has(c.id) ? '#15803D' : '#64748B' }}>{closed.has(c.id) ? '● CLOSED' : '○ OPEN'}</div>
                <div style={{ fontSize: 8, color: '#94A3B8' }}>normally {c.normally.toLowerCase()}</div></button> : null}
            </div>,
            <div key={s.id} style={{ display: 'flex', flexDirection: 'column' }}>
              {incomerSlot && si === 0 ? <div style={{ display: 'flex', justifyContent: 'center' }}>{incomerSlot}</div> : <div style={{ display: 'flex', justifyContent: 'center', gap: 8, height: m ? 'auto' : 104, flexWrap: m ? 'wrap' : 'nowrap' }}>
                {incs.length ? incs.map(i => { const v = inc(i), isOn = on.has(i.id), na = avail && !avail.has(i.id), dg = i.source === 'DG'; return (
                  <button key={i.id} onClick={() => onIncomer?.(i)} disabled={!onIncomer} title={onIncomer ? 'Click: source available / failed' : ''}
                    style={{ width: m ? '100%' : 172, maxWidth: m ? 360 : undefined, borderRadius: 10, border: `2px solid ${na ? '#DC2626' : isOn ? (dg ? '#D97706' : '#0EA5E9') : '#CBD5E1'}`, background: na ? '#FEF2F2' : isOn ? (dg ? '#FFFBEB' : '#F0F9FF') : '#F8FAFC', padding: '6px 8px', textAlign: 'left', cursor: onIncomer ? 'pointer' : 'default' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}><span style={{ fontSize: 12, fontWeight: 800, color: dg ? '#92400E' : '#0C4A6E' }}>{dg ? <Fuel size={11}/> : <Zap size={11}/>} {i.name}</span>
                      <span style={{ fontSize: 9, fontWeight: 800, color: na ? '#DC2626' : isOn ? '#15803D' : '#64748B' }}>{na ? '✕ FAILED' : isOn ? 'ACB ON' : 'ACB OFF'}</span></div>
                    <div style={{ fontSize: 9, color: '#64748B' }}>{dg ? `${p.dgName || 'DG'} ${p.dgKva ? p.dgKva + ' kVA' : '(set kVA)'}` : `${p.transformer}${p.kva ? ` ${p.kva} kVA` : ''}`} · {i.ratingA} A</div>
                    <div style={{ fontSize: 15, fontWeight: 800, marginTop: 2 }}>{v.kw !== undefined ? `${n0(v.kw)} kW` : '—'}</div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: v.a !== undefined ? pctC(v.a / (i.ratingA || 1) * 100) : '#64748B' }}>{v.a !== undefined ? `${n0(v.a)} A · ${n0(v.a / (i.ratingA || 1) * 100)}% of ACB` : v.note || ''}</div>
                  </button>); }) : <div style={{ alignSelf: 'flex-end', fontSize: 10, color: '#94A3B8' }}>no incomer on this section</div>}
              </div>}
              <div style={{ width: 2, height: 12, background: '#334155', margin: '0 auto' }}/>
              <div style={{ height: 8, borderRadius: 4, background: busC(s.id) }}/>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, padding: '3px 6px', gap: 6 }}>
                <b>{s.name} · {p.volts} V</b>
                {g && <span style={{ fontWeight: 800, color: busC(s.id) }}>{g.status === 'dead' ? 'DEAD' : g.status === 'parallel' ? 'PARALLEL – NOT ALLOWED' : `on ${g.src!.source === 'DG' ? 'DG' : p.transformer}`}</span>}
              </div>
              {/* phones: 2 feeders per row (flex wrap — the global mobile CSS turns every inline grid into one column) */}
              <div style={m ? { display: 'flex', flexWrap: 'wrap', gap: 5, padding: '0 2px' } : { display: 'grid', gridTemplateColumns: `repeat(${Math.max(1, fs.length)}, minmax(84px, 1fr))`, gap: 5, padding: '0 4px' }}>
                {fs.map(f => { const v = fdr(f), sh = shed?.has(f.code), off = sh || (g && g.status !== 'ok'); return (
                  <div key={f.code} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', ...(m ? { width: 'calc(50% - 3px)', minWidth: 0 } : {}) }}>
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

type Tab = 'live' | 'dg' | 'feeders';
export default function LvLoadCard() {
  const { user } = useAuth();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const [panels, setPanels] = useState<Panel[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pid, setPid] = useState('LV1');
  const [ups, setUps] = useState<UpsBoard[]>([]);
  const [upsId, setUpsId] = useState('');
  const [tab, setTab] = useState<Tab>('live');
  const load = async () => {
    setLoading(true); setError('');
    try { const [c, u] = await Promise.all([apiFetch('/api/lv/config'), apiFetch('/api/lv/ups-boards').catch(() => [])]); setPanels(c.panels); setUps(u || []); }
    catch (e: any) { setError(e?.message || 'Could not load the LV load card'); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const call = async (fn: () => Promise<void>) => { setSaving(true); try { await fn(); } catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); } };
  if (loading) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>Loading LV load card…</div>;
  const p = panels.find(x => x.id === pid) || panels[0];
  if (error || !p) return <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#B91C1C' }}>{error || 'No LV panels'}<div style={{ marginTop: 10 }}><button className="btn-secondary" onClick={load}>Retry</button></div></div>;
  const TABS: [Tab, string, JSX.Element][] = [['live', 'SLD & feeder details', <Activity size={14}/>], ['dg', p.dg ? 'Transformer / DG changeover' : 'Incomer / coupler study', <Fuel size={14}/>],
    ['feeders', 'Feeders & components', <Settings2 size={14}/>]];
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '14px 18px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, background: '#DCFCE7', color: '#15803D', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Building2 size={21}/></div>
          <div><div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>LV Load Card — 415 V Panels</div><div style={{ fontSize: 12, color: '#64748B' }}>Sub Station-1: TR-1, 2, 3, 7 · Sub Station-2: remaining transformers · TR-1 & TR-2 have DG back-up</div></div>
        </div>
        {['SS-1', 'SS-2'].map(ss => <div key={ss} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <span style={{ width: 92, fontSize: 11, fontWeight: 800, color: SS_C[ss][1] }}>Sub Station-{ss.slice(3)}</span>
          {panels.filter(x => x.substation === ss).map(x => { return <button key={x.id} onClick={() => { setPid(x.id); setUpsId(''); }}
            style={{ padding: '5px 10px', borderRadius: 8, cursor: 'pointer', border: `1.5px solid ${!upsId && x.id === p.id ? SS_C[ss][1] : '#E2E8F0'}`, background: !upsId && x.id === p.id ? SS_C[ss][0] : '#fff', textAlign: 'left' }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#1E293B' }}>{x.transformer} {x.dg && <span style={{ fontSize: 9, color: '#B45309', fontWeight: 800 }}>+{x.dgName || 'DG'}</span>}</div>
            <div style={{ fontSize: 10, color: x.configured ? '#64748B' : '#D97706' }}>{x.configured ? `${x.feeders.length} feeders · ${n0(x.feeders.reduce((a, f) => a + f.connectedKw, 0))} kW` : 'SLD pending'}</div></button>; })}
        </div>)}
        {([['UPS', 'UPS boards', '#6D28D9', '#F5F3FF', '#C4B5FD'], ['SMDB', 'SMDB boards', '#0F766E', '#F0FDFA', '#5EEAD4']] as const).map(([kind, label, c, bg, bd]) => <div key={kind} style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
          <span style={{ width: 92, fontSize: 11, fontWeight: 800, color: c }}>{label}<div style={{ fontSize: 9, fontWeight: 600, color: '#94A3B8' }}>record only</div></span>
          {ups.filter(u => (u.kind || 'UPS') === kind).map(u => <button key={u.id} onClick={() => setUpsId(u.id)} style={{ padding: '5px 10px', borderRadius: 8, cursor: 'pointer', border: `1.5px solid ${upsId === u.id ? c : '#E2E8F0'}`, background: upsId === u.id ? bg : '#fff', textAlign: 'left' }}>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#1E293B' }}>{u.name}</div>
            <div style={{ fontSize: 10, color: '#64748B' }}>{u.feeders.length} feeders · {n1(u.feeders.reduce((a, f) => a + (Number(f.connectedKw) || 0), 0))} kW</div></button>)}
          {isManager && <button disabled={saving} onClick={() => { const id = `${kind}${Date.now()}`; const nb: UpsBoard = { id, kind, name: `${kind === 'UPS' ? 'UPS board' : 'SMDB'}-${ups.filter(u => (u.kind || 'UPS') === kind).length + 1}`, fedFrom: '', incomer: '', incomerA: 0, cable: '', lengthM: 0, busbar: '', drawingTcl: 0, df: 0, location: '', feeders: [] };
            call(async () => { setUps(await apiFetch('/api/lv/ups-boards', { method: 'PUT', body: JSON.stringify({ boards: [...ups, nb] }) })); setUpsId(id); }); }}
            style={{ padding: '5px 10px', borderRadius: 8, cursor: 'pointer', border: `1.5px dashed ${bd}`, background: '#fff', color: c, fontSize: 12, fontWeight: 700 }}>+ Add {kind === 'UPS' ? 'UPS board' : 'SMDB'}</button>}
        </div>)}
      </div>
      {upsId && ups.find(u => u.id === upsId) ? <UpsBoardView key={upsId} b={ups.find(u => u.id === upsId)!} isManager={isManager} saving={saving}
        onSave={nb => call(async () => setUps(await apiFetch('/api/lv/ups-boards', { method: 'PUT', body: JSON.stringify({ boards: ups.map(u => u.id === nb.id ? nb : u) }) })))}
        onDelete={() => call(async () => { if (!confirm('Delete this board record?')) return; setUps(await apiFetch('/api/lv/ups-boards', { method: 'PUT', body: JSON.stringify({ boards: ups.filter(u => u.id !== upsId) }) })); setUpsId(''); })}/> : <>
      <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div><div style={{ fontSize: 15, fontWeight: 800 }}>{p.name} — {p.transformer} {p.kva} kVA {p.dg && chip('DG back-up', ['#FEF3C7', '#B45309'])} {chip(p.substation, SS_C[p.substation] || SS_C['SS-1'])}</div>
          <div style={{ fontSize: 11, color: '#64748B' }}>{p.busbar || 'Busbar details not entered'} · {p.feeders.length} outgoing feeders · connected {n0(p.feeders.reduce((a, f) => a + f.connectedKw, 0))} kW{p.drawingTotalKw ? ` (drawing total ${n1(p.drawingTotalKw)} kW)` : ''}{p.location ? ` · ${p.location}` : ''}</div>
          {(p.trDetails || p.dg) && <div style={{ fontSize: 11, color: '#64748B' }}>{p.trDetails}{p.dg ? `${p.trDetails ? ' · ' : ''}${p.dgName || 'DG'} ${p.dgKva ? p.dgKva + ' kVA' : ''} 415 V` : ''}{p.genLoad ? ` · Generator load: TCL ${n1(p.genLoad.tcl)} kW × DF ${p.genLoad.df} = MD ${n1(p.genLoad.md)} kW, PF ${p.genLoad.pf} → ${n1(p.genLoad.kva)} kVA` : ''}</div>}</div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8, flexWrap: 'wrap' }}>
          {TABS.map(([k, t, ic]) => <button key={k} onClick={() => setTab(k)} style={{ padding: '6px 11px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, background: tab === k ? '#fff' : 'transparent', color: tab === k ? '#1E293B' : '#64748B' }}>{ic}{t}</button>)}
        </div>
      </div>
      {!p.configured && tab !== 'feeders' && <div className="glass-card" style={{ padding: '10px 16px', background: '#FFFBEB', border: '1px solid #FDE68A', color: '#92400E', fontSize: 12 }}>
        The LV single-line diagram for {p.transformer} is not entered yet.{isManager ? ' Add its sections, incomers and feeders in “Feeders & components”.' : ''}</div>}
      {tab === 'live' && <LvDetails p={p}/>}
      {tab === 'dg' && <Study key={p.id} p={p} pr={[]}/>}
      {tab === 'feeders' && <Layout key={p.id} p={p} isManager={isManager} saving={saving}
        onSave={x => call(async () => setPanels((await apiFetch(`/api/lv/config/${p.id}`, { method: 'PUT', body: JSON.stringify(x) })).panels))}
        onReset={() => call(async () => { if (!confirm(`Reset ${p.name} to its default layout?`)) return; setPanels((await apiFetch(`/api/lv/config/${p.id}/reset`, { method: 'POST' })).panels); })}/>}
      </>}
    </div>
  );
}

interface UpsUnit { name: string; kva: number; fedFrom: string }
interface UpsBoard { id: string; kind?: 'UPS' | 'SMDB'; units?: UpsUnit[]; name: string; fedFrom: string; incomer: string; incomerA: number; cable: string; lengthM: number; vdPct?: number; busbar: string; drawingTcl: number; df?: number; location?: string; feeders: Fdr[] }
/** UPS distribution board: record only — its load is already counted on the UPS feeder of the LV panel */
function UpsBoardView({ b, isManager, saving, onSave, onDelete }: { b: UpsBoard; isManager: boolean; saving: boolean; onSave: (b: UpsBoard) => void; onDelete: () => void }) {
  const [d, setD] = useState<UpsBoard>(b);
  useEffect(() => setD(b), [b]);
  const dirty = JSON.stringify(d) !== JSON.stringify(b), ro = !isManager;
  const tcl = d.feeders.reduce((a, f) => a + (Number(f.connectedKw) || 0), 0);
  const up = (k: keyof UpsBoard, v: any) => setD(x => ({ ...x, [k]: v }));
  const upF = (i: number, k: keyof Fdr, v: any) => setD(x => ({ ...x, feeders: x.feeders.map((f, j) => j === i ? { ...f, [k]: v } : f) }));
  const T = (v: any, on: (s: string) => void, type = 'text', w?: number) => ro ? <span>{v}</span> : <input type={type} value={v ?? ''} title={String(v ?? '')} onChange={e => on(e.target.value)} style={{ ...inp, ...(w ? { minWidth: w } : {}), ...(type === 'number' ? { textAlign: 'right' } : {}) }}/>;
  const isUps = d.kind !== 'SMDB';
  const units: UpsUnit[] = d.units?.length ? d.units : [{ name: 'UPS', kva: 0, fedFrom: d.fedFrom || '' }, { name: 'UPS+N1', kva: 0, fedFrom: '' }];
  const upU = (k: number, f: keyof UpsUnit, v: any) => setD(x => ({ ...x, units: units.map((u, j) => j === k ? { ...u, [f]: v } : u) }));
  const upsSlot = (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', width: 400 }}>
      <div style={{ display: 'flex', gap: 40 }}>
        {units.map((u, k) => <div key={k} style={{ width: 170, borderRadius: 10, border: `2px solid ${k ? '#A78BFA' : '#7C3AED'}`, background: k ? '#FAF5FF' : '#F5F3FF', padding: '6px 8px', textAlign: 'center' }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: '#5B21B6' }}>{u.name || (k ? 'UPS+N1' : 'UPS')}</div>
          <div style={{ fontSize: 9, color: '#6D28D9', fontWeight: 700 }}>{k ? 'N+1 redundant unit' : 'main unit'}{u.kva ? ` · ${u.kva} kVA` : ''}</div>
          <div style={{ fontSize: 9, color: '#64748B', minHeight: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={u.fedFrom}>{u.fedFrom ? `from ${u.fedFrom}` : 'input source not entered'}</div>
        </div>)}
      </div>
      <svg width="400" height="30" style={{ display: 'block' }}><path d="M 95 0 V 14 H 305 V 0 M 200 14 V 30" stroke="#7C3AED" strokeWidth="2.2" fill="none"/><circle cx="200" cy="14" r="3.5" fill="#7C3AED"/></svg>
      <div style={{ fontSize: 10, fontWeight: 800, color: '#5B21B6', background: '#EDE9FE', borderRadius: 10, padding: '2px 10px' }}>combined UPS output (parallel, N+1)</div>
      <div style={{ width: 2, height: 10, background: '#334155' }}/>
      <div style={{ width: 210, borderRadius: 8, border: '2px solid #0EA5E9', background: '#F0F9FF', padding: '4px 8px', textAlign: 'center' }}>
        <div style={{ fontSize: 11, fontWeight: 800, color: '#0C4A6E' }}>Incomer {d.incomer || ''}</div>
        <div style={{ fontSize: 14, fontWeight: 800 }}>{n1(tcl)} kW{d.df ? <span style={{ fontSize: 10, color: '#6D28D9' }}> · MD {n1(tcl * d.df)} kW</span> : null}</div>
      </div>
    </div>);
  const pseudo: Panel = { id: d.id, name: d.name, transformer: d.kind === 'SMDB' ? 'SMDB' : 'UPS', kva: 0, substation: '', dg: false, dgKva: 0, volts: 415, pf: 0.9, configured: true, busbar: d.busbar, sections: [{ id: 'A', name: d.name }],
    incomers: [{ id: 'IN', name: d.kind === 'SMDB' ? `Incomer${d.fedFrom ? ` from ${d.fedFrom}` : ''}` : `Incomer from UPS${d.fedFrom ? ` (${d.fedFrom})` : ''}`, source: 'Transformer', section: 'A', breaker: d.incomer, ratingA: d.incomerA }], couplers: [], feeders: d.feeders };
  return (
    <>
      <div className="glass-card" style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10, borderTop: `4px solid ${d.kind === 'SMDB' ? '#0F766E' : '#7C3AED'}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <div><div style={{ fontSize: 15, fontWeight: 800 }}>{d.name} {chip(`${d.kind === 'SMDB' ? 'SMDB' : 'UPS board'} · record only`, d.kind === 'SMDB' ? ['#F0FDFA', '#0F766E'] : ['#F5F3FF', '#6D28D9'])}</div>
            <div style={{ fontSize: 11, color: '#64748B' }}>Total connected load <b style={{ color: '#1E293B' }}>{n1(tcl)} kW</b>{d.drawingTcl ? ` (drawing ${n1(d.drawingTcl)} kW${Math.abs(d.drawingTcl - tcl) > 0.05 ? ' — differs' : ' ✓'})` : ''}{d.df ? <> · DF {d.df} → max. demand <b style={{ color: '#1E293B' }}>{n1(tcl * d.df)} kW</b></> : null}{d.location ? ` · ${d.location}` : ''} · {d.feeders.length} feeders · not added to the panel / area / HV totals (already counted on the {d.kind === 'SMDB' ? 'LV feeder that supplies it' : 'UPS feeder'})</div></div>
          {isManager && <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
            <button style={btn('#fff', '#FECACA', '#DC2626')} disabled={saving} onClick={onDelete}><Trash2 size={11}/> Delete board</button>
            <button className="btn-primary" disabled={!dirty || saving} onClick={() => onSave(d)} style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}><Save size={13}/>{saving ? 'Saving…' : 'Save changes'}</button></div>}
        </div>
        <div style={{ ...grid, fontSize: 12 }}>
          <label>Board name{T(d.name, v => up('name', v))}</label>
          <label>Fed from ({d.kind === 'SMDB' ? 'panel / feeder' : 'UPS / panel / feeder'}){T(d.fedFrom, v => up('fedFrom', v))}</label>
          <label>Incomer breaker{T(d.incomer, v => up('incomer', v))}</label>
          <label>Incomer A{T(d.incomerA, v => up('incomerA', Number(v) || 0), 'number')}</label>
          <label>Incomer cable{T(d.cable, v => up('cable', v))}</label>
          <label>Cable length m{T(d.lengthM, v => up('lengthM', Number(v) || 0), 'number')}</label>
          <label>Drawing total kW{T(d.drawingTcl, v => up('drawingTcl', Number(v) || 0), 'number')}</label>
          <label>Demand factor{T(d.df || '', v => up('df', Number(v) || 0), 'number')}</label>
          <label>Location{T(d.location || '', v => up('location', v))}</label>
          <label>Incomer VD %{T(d.vdPct || '', v => up('vdPct', Number(v) || 0), 'number')}</label>
        </div>
        {isUps && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 10, fontSize: 12, background: '#FAF5FF', border: '1px solid #E9D5FF', borderRadius: 8, padding: 10 }}>
          {units.map((u, k) => <div key={k} style={{ display: 'grid', gridTemplateColumns: '1fr 80px', gap: 6 }}>
            <b style={{ gridColumn: '1 / -1', color: '#6D28D9' }}>{k ? 'UPS+N1 (redundant unit)' : 'UPS (main unit)'}</b>
            <label>Name{T(u.name, v => upU(k, 'name', v))}</label><label>kVA{T(u.kva || '', v => upU(k, 'kva', Number(v) || 0), 'number')}</label>
            <label style={{ gridColumn: '1 / -1' }}>Input fed from{T(u.fedFrom, v => upU(k, 'fedFrom', v))}</label>
          </div>)}
        </div>}
        <label style={{ fontSize: 12 }}>Busbar{T(d.busbar, v => up('busbar', v))}</label>
      </div>
      {d.feeders.length > 0 && <div className="glass-card" style={{ padding: 14 }}><LvSld p={pseudo} incomerSlot={isUps ? upsSlot : undefined} on={new Set(['IN'])} closed={new Set()} inc={() => ({ kw: tcl, note: d.incomer || (d.kind === 'SMDB' ? 'incomer' : 'from UPS') })} fdr={f => ({ kw: f.connectedKw || undefined, note: 'connected' })}/></div>}
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <div style={{ padding: '10px 14px', display: 'flex', alignItems: 'center', borderBottom: '1px solid #E5E7EB' }}><b style={{ fontSize: 13 }}>Outgoing feeders</b>
          {isManager && <button style={{ ...btn('#fff', '#E2E8F0', '#334155'), marginLeft: 'auto' }} onClick={() => setD(x => ({ ...x, feeders: [...x.feeders, { code: `RYB-${String(x.feeders.length + 1).padStart(2, '0')}`, name: '', section: 'A', breaker: '', ratingA: 0, cable: '', lengthM: 0, vdPct: 0, connectedKw: 0, loadType: 'Other', priority: 'Critical', area: '', spare: false }] }))}><Plus size={11}/> Add feeder</button>}</div>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: ro ? 1200 : 1680 }}>
          <thead><tr><th>Feeder</th><th>Load</th><th>Breaker</th><th>A</th><th>Cable (power / earth)</th><th>Length m</th><th>VD %</th><th>kW</th><th>Imax A</th><th>Location</th><th>Load type</th>{isManager && <th/>}</tr></thead>
          <tbody>{d.feeders.map((f, i) => <tr key={i}>
            <td>{T(f.code, v => upF(i, 'code', v.toUpperCase()), 'text', 80)}</td><td>{T(f.name, v => upF(i, 'name', v), 'text', 280)}</td><td>{T(f.breaker, v => upF(i, 'breaker', v), 'text', 280)}</td>
            <td>{T(f.ratingA, v => upF(i, 'ratingA', Number(v) || 0), 'number', 70)}</td>
            <td>{ro ? <div style={{ fontSize: 11 }}>{splitCable(f.cable).power && <div>{powerSpec(splitCable(f.cable).power)}</div>}{splitCable(f.cable).earth && <div style={{ color: '#15803D' }}>{earthSpec(splitCable(f.cable).earth)}</div>}</div>
              : (() => { const sc = splitCable(f.cable); return <div style={{ display: 'grid', gridTemplateColumns: '110px auto', gap: '3px 6px', alignItems: 'center' }}>
                <input value={sc.power} placeholder="e.g. 4C×16" onChange={e => upF(i, 'cable', joinCable(e.target.value, sc.earth))} style={inp}/><span style={{ fontSize: 10, color: '#64748B' }}>mm² XLPE/PVC/SWA/CU</span>
                <input value={sc.earth} placeholder="e.g. 1C×16" onChange={e => upF(i, 'cable', joinCable(sc.power, e.target.value))} style={inp}/><span style={{ fontSize: 10, color: '#64748B' }}>mm² CU, YG, ECC</span></div>; })()}</td>
            <td>{T(f.lengthM, v => upF(i, 'lengthM', Number(v) || 0), 'number', 70)}</td><td>{T(f.vdPct, v => upF(i, 'vdPct', Number(v) || 0), 'number', 65)}</td><td>{T(f.connectedKw, v => upF(i, 'connectedKw', Number(v) || 0), 'number', 80)}</td><td>{T(f.imaxA ?? '', v => upF(i, 'imaxA', v === '' ? undefined : Number(v)), 'number', 70)}</td><td>{T(f.area || '', v => upF(i, 'area', v), 'text', 110)}</td>
            <td>{ro ? f.loadType : <select value={f.loadType} onChange={e => upF(i, 'loadType', e.target.value)} style={{ ...inp, minWidth: 170 }}>{[...new Set([...LV_LOAD_TYPES, f.loadType])].map(t => <option key={t}>{t}</option>)}</select>}</td>
            {isManager && <td><button style={btn('#fff', '#FECACA', '#DC2626')} onClick={() => setD(x => ({ ...x, feeders: x.feeders.filter((_, j) => j !== i) }))}><Trash2 size={11}/></button></td>}
          </tr>)}
            <tr style={{ fontWeight: 800, background: '#F5F3FF' }}><td colSpan={7} style={{ textAlign: 'right' }}>Total connected load (record only)</td><td style={{ textAlign: 'right' }}>{n1(tcl)}</td><td style={{ textAlign: 'right' }}>{d.feeders.some(f => f.imaxA) ? n1(d.feeders.reduce((a, f) => a + (Number(f.imaxA) || 0), 0)) : ''}</td><td colSpan={isManager ? 3 : 2}/></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

const normalOn = (p: Panel) => new Set(p.incomers.filter(i => i.source === 'Transformer').map(i => i.id));
const normalClosed = (p: Panel) => new Set(p.couplers.filter(c => c.normally === 'Closed').map(c => c.id));
const kpi = (l: string, v: string, s: string, c: string) => <div key={l} className="glass-card" style={{ padding: '10px 14px', borderLeft: `4px solid ${c}` }}><div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>{l}</div><div style={{ fontSize: 19, fontWeight: 800 }}>{v}</div><div style={{ fontSize: 11, color: c, fontWeight: 700 }}>{s}</div></div>;
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 };

/** cable as on the SLD: power cable line + earth cable line */
function CableSpec({ cable }: { cable: string }) {
  const sc = splitCable(cable);
  if (!sc.power && !sc.earth) return <span style={{ color: '#CBD5E1' }}>—</span>;
  return <div style={{ lineHeight: 1.4 }}>{sc.power && <div>{powerSpec(sc.power)}</div>}{sc.earth && <div style={{ color: '#15803D' }}>{earthSpec(sc.earth)}</div>}</div>;
}

function LvDetails({ p }: { p: Panel }) {
  const conn = p.feeders.reduce((a, f) => a + f.connectedKw, 0), kvar = p.feeders.reduce((a, f) => a + (f.kvar || 0), 0);
  const md = p.genLoad?.md ?? conn * 0.7;
  const fc = (f: Fdr) => compsOf(f, () => defaultLvComps(f));
  const cableM = p.feeders.reduce((a, f) => a + (f.lengthM || 0), 0);
  if (!p.feeders.length) return null;
  return (
    <>
      <div style={grid}>
        {kpi('Connected load', `${n0(conn)} kW`, `${p.feeders.length} outgoing feeders`, '#0369A1')}
        {kpi('Max. demand (est.)', `${n0(md)} kW`, `${p.genLoad ? 'from generator schedule' : 'connected × 0.7'} · ${n0(md / p.pf / p.kva * 100)}% of ${p.kva} kVA`, pctC(md / p.pf / p.kva * 100))}
        {p.dg && kpi(`${p.dgName || 'DG'} rating`, `${p.dgKva || '?'} kVA`, p.dgKva ? `max. demand = ${n0(md / p.pf / p.dgKva * 100)}% of DG` : 'enter DG kVA', '#D97706')}
        {kpi('Capacitor bank', kvar ? `${n0(kvar)} kVAr` : '—', 'detuned, harmonic filter', '#7C3AED')}
        {kpi('Feeder cable route', `${n0(cableM)} m`, 'sum of feeder lengths', '#15803D')}
      </div>
      <div className="glass-card" style={{ padding: 14 }}><LvSld p={p} on={normalOn(p)} closed={normalClosed(p)} inc={i => ({ note: i.source === 'DG' ? 'standby' : 'normal supply' })} fdr={f => ({ kw: f.connectedKw || undefined, note: 'connected' })}/></div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1250 }}>
          <thead><tr><th>Feeder</th><th>Name</th><th>Section</th><th>Load type</th><th>Breaker</th><th>Cable</th><th style={{ textAlign: 'right' }}>Length m</th><th style={{ textAlign: 'right' }}>VD %</th><th style={{ textAlign: 'right' }}>Connected kW</th><th>Components (make)</th></tr></thead>
          <tbody>
            {p.incomers.map(i => <tr key={i.id} style={{ background: i.source === 'DG' ? '#FFFBEB' : '#F0F9FF' }}><td><b>{i.id}</b></td><td><b>{i.name}</b></td><td style={{ whiteSpace: 'nowrap' }}>{p.sections.find(s => s.id === i.section)?.name}</td><td>{i.source === 'DG' ? 'DG supply' : 'Transformer supply'}</td><td>{i.breaker}</td><td/><td/><td/><td/><td style={{ fontSize: 11, color: '#475569' }}>{compSummary(compsOf(i, () => defaultLvComps(i)))}</td></tr>)}
            {p.couplers.map(c => <tr key={c.id} style={{ background: '#F8FAFC' }}><td><b>{c.id}</b></td><td>{c.name} (normally {c.normally.toLowerCase()})</td><td>{c.between.join(' ↔ ')}</td><td>Bus coupler</td><td>{c.breaker}</td><td/><td/><td/><td/><td style={{ fontSize: 11, color: '#475569' }}>{compSummary(compsOf(c, () => defaultLvComps(c)))}</td></tr>)}
            {p.feeders.map(f => <tr key={f.code}><td>{f.code}</td><td>{f.name}{f.area && <div style={{ fontSize: 10, color: '#64748B' }}>{f.area}</div>}</td><td style={{ whiteSpace: 'nowrap' }}>{p.sections.find(s => s.id === f.section)?.name}</td><td>{f.loadType} {chip(f.priority, PRI_C[f.priority] || PRI_C.Essential)}</td>
              <td>{f.breaker}</td><td style={{ whiteSpace: 'nowrap' }}><CableSpec cable={f.cable}/></td><td style={{ textAlign: 'right' }}>{f.lengthM || ''}</td><td style={{ textAlign: 'right', color: f.vdPct > 3.5 ? '#D97706' : undefined }}>{f.vdPct || ''}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{f.connectedKw ? n1(f.connectedKw) : f.kvar ? `${f.kvar} kVAr` : ''}</td>
              <td style={{ fontSize: 11, color: '#475569' }}>{compSummary(fc(f))}</td></tr>)}
          </tbody>
        </table>
      </div>
    </>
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
          {pr.length > 0 && <><option value="latest">Latest reading{latest ? ` (${fmtDT(latest.at)})` : ''}</option><option value="peak">Peak of all readings</option></>}<option value="design">Connected load × demand factor</option></select></div>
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
  const upArr = <K extends 'feeders' | 'incomers' | 'sections' | 'couplers'>(k: K, i: number, f: string, v: any) => setD(x => ({ ...x, [k]: (x[k] as any[]).map((o, j) => j === i ? { ...o, [f]: v, ...(f === 'loadType' ? { spare: false } : {}) } : o) }));
  const del = (k: 'feeders' | 'incomers' | 'sections' | 'couplers', i: number) => setD(x => ({ ...x, [k]: (x[k] as any[]).filter((_, j) => j !== i) }));
  const T = (v: any, on: (s: string) => void, type = 'text', w?: number) => ro ? <span>{v}</span> : <input type={type} value={v ?? ''} title={String(v ?? '')} onChange={e => on(e.target.value)} style={{ ...inp, ...(w ? { minWidth: w } : {}), ...(type === 'number' ? { textAlign: 'right' } : {}) }}/>;
  const S = (v: string, opts: [string, string][], on: (s: string) => void, w?: number) => ro ? <span>{opts.find(o => o[0] === v)?.[1] || v}</span> : <select value={v} onChange={e => on(e.target.value)} style={{ ...inp, ...(w ? { minWidth: w } : {}) }}>{opts.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>;
  const secOpts: [string, string][] = d.sections.map(s => [s.id, s.name]);
  const [open, setOpen] = useState('');
  const cbtn = (key: string, comps: Comp[], saved: boolean) => <button style={btn(open === key ? '#EFF6FF' : '#fff', open === key ? '#93C5FD' : '#E2E8F0', saved ? '#1D4ED8' : '#B45309')} onClick={() => setOpen(open === key ? '' : key)}>{comps.length} items{saved ? '' : ' *'}</button>;
  const setComps = (k: 'feeders' | 'incomers' | 'couplers', i: number, cs: Comp[]) => setD(x => ({ ...x, [k]: (x[k] as any[]).map((o, j) => j === i ? { ...o, components: cs } : o) }));
  const editor = (k: 'feeders' | 'incomers' | 'couplers', i: number, o: any, span: number) => open === k[0] + i && <tr key={'cmp' + k + i}><td colSpan={span}><ComponentEditor comps={compsOf(o, () => defaultLvComps(o))} ro={ro} isDefault={!o.components?.length} onChange={x => setComps(k, i, x)}/></td></tr>;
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
      <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 14 }}>
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          {head('Bus sections & couplers', () => setD(x => ({ ...x, sections: [...x.sections, { id: nextSec, name: `Section-${nextSec}` }] })))}
          <table className="data-table" style={{ fontSize: 12, width: '100%' }}><tbody>
            {d.sections.map((s, i) => <tr key={i}><td style={{ width: 40 }}><b>{s.id}</b></td><td>{T(s.name, v => upArr('sections', i, 'name', v))}</td>{X('sections', i)}</tr>)}
          </tbody></table>
          {head('Bus couplers', d.sections.length > 1 ? () => setD(x => ({ ...x, couplers: [...x.couplers, { id: `BC-${x.couplers.length + 1}`, name: 'Bus coupler', between: [x.sections[0].id, x.sections[1].id], breaker: '', ratingA: 0, normally: 'Closed' }] })) : undefined)}
          <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 900 }}><thead><tr><th>No.</th><th>From</th><th>To</th><th>Breaker</th><th>A</th><th>Normally</th><th>Parts</th>{isManager && <th/>}</tr></thead><tbody>
            {d.couplers.map((c, i) => [<tr key={i}><td>{T(c.id, v => upArr('couplers', i, 'id', v), 'text', 70)}</td><td>{S(c.between[0], secOpts, v => upArr('couplers', i, 'between', [v, c.between[1]]), 120)}</td><td>{S(c.between[1], secOpts, v => upArr('couplers', i, 'between', [c.between[0], v]), 120)}</td>
              <td>{T(c.breaker, v => upArr('couplers', i, 'breaker', v), 'text', 300)}</td><td>{T(c.ratingA, v => upArr('couplers', i, 'ratingA', Number(v) || 0), 'number', 80)}</td><td>{S(c.normally, [['Closed', 'Closed'], ['Open', 'Open']], v => upArr('couplers', i, 'normally', v), 100)}</td><td>{cbtn('c' + i, compsOf(c, () => defaultLvComps(c)), !!c.components?.length)}</td>{X('couplers', i)}</tr>, editor('couplers', i, c, 8)])}
          </tbody></table>
        </div>
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          {head('Incomers', () => setD(x => ({ ...x, incomers: [...x.incomers, { id: `IN${x.incomers.length + 1}`, name: `Incomer-${x.incomers.length + 1}`, source: 'Transformer', section: x.sections[0]?.id || 'A', breaker: '', ratingA: 0 }] })))}
          <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1000 }}><thead><tr><th>Name</th><th>Source</th><th>Section</th><th>Breaker</th><th>A</th><th>Parts</th>{isManager && <th/>}</tr></thead><tbody>
            {d.incomers.map((c, i) => [<tr key={i}><td>{T(c.name, v => upArr('incomers', i, 'name', v), 'text', 200)}</td><td>{S(c.source, [['Transformer', 'Transformer'], ['DG', 'DG']], v => upArr('incomers', i, 'source', v), 120)}</td><td>{S(c.section, secOpts, v => upArr('incomers', i, 'section', v), 120)}</td>
              <td>{T(c.breaker, v => upArr('incomers', i, 'breaker', v), 'text', 340)}</td><td>{T(c.ratingA, v => upArr('incomers', i, 'ratingA', Number(v) || 0), 'number', 80)}</td><td>{cbtn('i' + i, compsOf(c, () => defaultLvComps(c)), !!c.components?.length)}</td>{X('incomers', i)}</tr>, editor('incomers', i, c, 7)])}
          </tbody></table>
        </div>
      </div>
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        {head('Outgoing feeders — load type & priority drop-downs, components per breaker (* = worked out from the SLD, make not entered yet)', () => setD(x => ({ ...x, feeders: [...x.feeders, { code: `RYB-${String(x.feeders.length + 1).padStart(2, '0')}`, name: '', section: x.sections[x.sections.length - 1]?.id || 'A', breaker: '', ratingA: 0, cable: '', lengthM: 0, vdPct: 0, connectedKw: 0, loadType: 'Other', priority: 'Essential', area: '', spare: false }] })))}
        <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: ro ? 1500 : 2050 }}>
          <thead><tr><th>Feeder</th><th>Name / load</th><th>Load type</th><th>Priority</th><th>Area</th><th>Breaker</th><th>A</th><th>Cable</th><th>Length m</th><th>VD %</th><th>Connected kW</th><th>Components</th><th>Section</th>{isManager && <th/>}</tr></thead>
          <tbody>{d.feeders.map((f, i) => [<tr key={i}>
            <td>{T(f.code, v => upArr('feeders', i, 'code', v.toUpperCase()), 'text', 85)}</td>
            <td>{ro ? f.name : <textarea value={f.name} title={f.name} rows={Math.max(1, Math.ceil((f.name || '').length / 40))} onChange={e => upArr('feeders', i, 'name', e.target.value.replace(/\n/g, ' '))} style={{ ...inp, minWidth: 300, resize: 'vertical', fontFamily: 'inherit', lineHeight: 1.35 }}/>}</td>
            <td>{ro ? f.loadType : <select value={f.loadType} onChange={e => upArr('feeders', i, 'loadType', e.target.value)} style={{ ...inp, minWidth: 210 }}>{[...new Set([...LV_LOAD_TYPES, f.loadType])].map(t => <option key={t}>{t}</option>)}</select>}</td>
            <td>{ro ? chip(f.priority, PRI_C[f.priority] || PRI_C.Essential) : <select value={f.priority} onChange={e => upArr('feeders', i, 'priority', e.target.value)} style={{ ...inp, minWidth: 130, color: (PRI_C[f.priority] || PRI_C.Essential)[1], fontWeight: 700 }}>{PRIORITIES.map(x => <option key={x}>{x}</option>)}</select>}</td>
            <td>{ro ? (f.area || <span style={{ color: '#CBD5E1' }}>—</span>) : <select value={f.area || ''} onChange={e => upArr('feeders', i, 'area', e.target.value)} style={{ ...inp, minWidth: 170 }}><option value="">— select —</option>{[...new Set([...LV_AREAS, ...(f.area ? [f.area] : [])])].map(t => <option key={t}>{t}</option>)}</select>}</td>
            <td>{T(f.breaker, v => upArr('feeders', i, 'breaker', v), 'text', 300)}</td>
            <td>{T(f.ratingA, v => upArr('feeders', i, 'ratingA', Number(v) || 0), 'number', 80)}</td>
            <td>{ro ? <CableSpec cable={f.cable}/> : (() => { const sc = splitCable(f.cable); return <div style={{ display: 'grid', gridTemplateColumns: '130px auto', gap: '3px 6px', alignItems: 'center', minWidth: 300 }}>
              <input value={sc.power} placeholder="e.g. 2×4C×185" title="Power cable (runs × cores × mm²)" onChange={e => upArr('feeders', i, 'cable', joinCable(e.target.value, sc.earth))} style={inp}/><span style={{ fontSize: 10, color: '#64748B', whiteSpace: 'nowrap' }}>mm² {sc.power ? powerSpec(sc.power).replace(/^.*mm²\s*/, '') : 'XLPE/PVC/SWA/CU'}</span>
              <input value={sc.earth} placeholder="e.g. 1C×95" title="Earth cable (ECC)" onChange={e => upArr('feeders', i, 'cable', joinCable(sc.power, e.target.value))} style={inp}/><span style={{ fontSize: 10, color: '#64748B', whiteSpace: 'nowrap' }}>mm² CU, YG, ECC</span>
            </div>; })()}</td>
            <td>{T(f.lengthM, v => upArr('feeders', i, 'lengthM', Number(v) || 0), 'number', 85)}</td>
            <td>{T(f.vdPct, v => upArr('feeders', i, 'vdPct', Number(v) || 0), 'number', 75)}</td>
            <td>{T(f.connectedKw, v => upArr('feeders', i, 'connectedKw', Number(v) || 0), 'number', 100)}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{cbtn('f' + i, compsOf(f, () => defaultLvComps(f)), !!f.components?.length)}</td>
            <td>{S(f.section, secOpts, v => upArr('feeders', i, 'section', v), 120)}</td>{X('feeders', i)}</tr>, editor('feeders', i, f, 14)])}
            <tr style={{ fontWeight: 800, background: '#F8FAFC' }}><td colSpan={10} style={{ textAlign: 'right' }}>Total connected</td><td style={{ textAlign: 'right' }}>{n1(d.feeders.reduce((a, f) => a + (f.connectedKw || 0), 0))}</td><td colSpan={isManager ? 3 : 2}/></tr>
          </tbody>
        </table>
      </div>
    </>
  );
}


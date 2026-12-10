import { useEffect, useMemo, useState, Fragment } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { TrendingUp, Download, Search, Printer, Undo2, Ban, X, Package, ChevronDown, ChevronRight, Check, Hourglass } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, LabelList } from 'recharts';
import * as XLSX from 'xlsx';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { SPARE_USE_AREAS, SPARE_PURPOSES, printIssueSlip } from '../config/spares';

// Spare consumption: every issue slip made from the Spare Inventory, with returns of unused quantity.
// A slip made by an engineer waits for the Manager / Deputy to approve it; only approved (issued) slips count in the cost.

interface Ret { qty: number; date: string; by: string; remarks: string; }
interface Issue {
  id: string; slipNo: string; spareId: string; spareCode: string; itemName: string; category: string; storeName: string; unit: string; unitPrice: number;
  quantity: number; returnedQty: number; issueDate: string; issuedToName: string; issuedToEmpId: string; area: string; equipment: string; purpose: string; jobRef: string;
  remarks: string; stockBefore: number; stockAfter: number; status: 'Pending approval' | 'Issued' | 'Partly returned' | 'Returned' | 'Cancelled' | 'Rejected'; issuedBy: string; returns: Ret[];
  cancelledBy: string; cancelReason: string; createdAt: string; approvedBy?: string; approvedAt?: string; rejectedBy?: string; rejectReason?: string; mine?: boolean;
}
type Period = 'month' | 'lastmonth' | 'year' | 'all' | 'custom';

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => iso(new Date());
const fmtD = (s?: string) => { if (!s) return ''; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };
const aed = (n: number) => `AED ${Math.round(n).toLocaleString('en-US')}`;
const aedK = (n: number) => n >= 1000 ? `AED ${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K` : aed(n);
const nameOnly = (s: string) => (s || '').replace(/\s*\(.*\)$/, '');
const PENDING = 'Pending approval';
const counts = (i: Issue) => ['Issued', 'Partly returned', 'Returned'].includes(i.status);   // approved slips only: pending / rejected / cancelled cost nothing
const net = (i: Issue) => counts(i) ? i.quantity - (i.returnedQty || 0) : 0;
const val = (i: Issue) => net(i) * (i.unitPrice || 0);
const ST: Record<string, { c: string; bg: string }> = { Issued: { c: '#C2410C', bg: '#FFEDD5' }, 'Partly returned': { c: '#1D4ED8', bg: '#DBEAFE' }, Returned: { c: '#15803D', bg: '#DCFCE7' }, Cancelled: { c: '#64748B', bg: '#F1F5F9' },
  [PENDING]: { c: '#A16207', bg: '#FEF9C3' }, Rejected: { c: '#B91C1C', bg: '#FEE2E2' } };

export default function SpareConsumption() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const canWrite = !!user && user.role !== 'guest';
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const [list, setList] = useState<Issue[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState<Period>('month');
  const [from, setFrom] = useState(todayIso().slice(0, 8) + '01');
  const [to, setTo] = useState(todayIso());
  const [area, setArea] = useState('');
  const [purpose, setPurpose] = useState('');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [ret, setRet] = useState<{ i: Issue; qty: string; date: string; remarks: string } | null>(null);
  const [cancel, setCancel] = useState<{ i: Issue; reason: string } | null>(null);
  const [reject, setReject] = useState<{ i: Issue; reason: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const load = async () => {
    setLoading(true); setError('');
    try { setList(await apiFetch('/api/spare-issues')); } catch (e: any) { setError(e?.message || 'Could not load spare consumption'); } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  // Deep link from Notifications / Team requests: /spare-consumption?q=SI-2026-012
  useEffect(() => { const lq = params.get('q'); if (lq) { setQ(lq); setPeriod('all'); } }, [params]);

  const range = useMemo(() => {
    const t = new Date();
    if (period === 'month') return [iso(new Date(t.getFullYear(), t.getMonth(), 1)), todayIso()];
    if (period === 'lastmonth') return [iso(new Date(t.getFullYear(), t.getMonth() - 1, 1)), iso(new Date(t.getFullYear(), t.getMonth(), 0))];
    if (period === 'year') return [`${t.getFullYear()}-01-01`, todayIso()];
    if (period === 'custom') return [from, to];
    return ['', '9999'];
  }, [period, from, to]);
  const inRange = list.filter(i => i.issueDate >= range[0] && i.issueDate <= range[1]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return inRange.filter(i => (!area || i.area === area) && (!purpose || i.purpose === purpose)
      && (!t || `${i.slipNo} ${i.spareCode} ${i.itemName} ${i.issuedToName} ${i.equipment} ${i.jobRef} ${i.remarks} ${i.storeName}`.toLowerCase().includes(t)));
  }, [inRange, area, purpose, q]);
  const live = shown.filter(counts);
  const pending = list.filter(i => i.status === PENDING && (isManager || i.mine));
  const kpi = {
    slips: live.length, qty: live.reduce((s, i) => s + net(i), 0), value: live.reduce((s, i) => s + val(i), 0),
    spares: new Set(live.map(i => i.spareId)).size, returned: live.reduce((s, i) => s + (i.returnedQty || 0), 0),
  };
  const byArea = useMemo(() => {
    const m = new Map<string, number>(); live.forEach(i => m.set(i.area || 'Not set', (m.get(i.area || 'Not set') || 0) + val(i)));
    return [...m.entries()].map(([name, value]) => ({ name, value: Math.round(value) })).sort((a, b) => b.value - a.value);
  }, [live]);
  const topSpares = useMemo(() => {
    const m = new Map<string, { name: string; value: number; qty: number; unit: string }>();
    live.forEach(i => { const k = i.spareId; const x = m.get(k) || { name: `${i.spareCode} ${i.itemName}`.slice(0, 34), value: 0, qty: 0, unit: i.unit }; x.value += val(i); x.qty += net(i); m.set(k, x); });
    return [...m.values()].map(x => ({ ...x, value: Math.round(x.value) })).sort((a, b) => b.value - a.value || b.qty - a.qty).slice(0, 10);
  }, [live]);
  const monthly = useMemo(() => {
    const t = new Date(); const out: { name: string; value: number; key: string }[] = [];
    for (let k = 11; k >= 0; k--) { const d = new Date(t.getFullYear(), t.getMonth() - k, 1); out.push({ key: iso(d).slice(0, 7), name: d.toLocaleDateString('en-GB', { month: 'short' }), value: 0 }); }
    list.filter(counts).forEach(i => { const o = out.find(x => x.key === i.issueDate.slice(0, 7)); if (o) o.value += val(i); });
    return out.map(o => ({ ...o, value: Math.round(o.value) }));
  }, [list]);

  const replace = (i: Issue) => setList(l => l.map(x => x.id === i.id ? i : x));
  const saveReturn = async () => {
    if (!ret) return;
    const qn = Number(ret.qty), max = ret.i.quantity - (ret.i.returnedQty || 0);
    if (!(qn > 0) || qn > max) return alert(`Return quantity must be 1 – ${max}.`);
    setSaving(true);
    try { replace(await apiFetch(`/api/spare-issues/${ret.i.id}/return`, { method: 'POST', body: JSON.stringify({ qty: qn, date: ret.date, remarks: ret.remarks }) })); setRet(null); }
    catch (e: any) { alert(e?.message || 'Could not record the return'); } finally { setSaving(false); }
  };
  const saveCancel = async () => {
    if (!cancel) return;
    if (!cancel.reason.trim()) return alert('Give the reason for cancelling.');
    setSaving(true);
    try { replace(await apiFetch(`/api/spare-issues/${cancel.i.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: cancel.reason }) })); setCancel(null); }
    catch (e: any) { alert(e?.message || 'Could not cancel'); } finally { setSaving(false); }
  };
  const approve = async (i: Issue) => {
    if (!confirm(`Approve ${i.slipNo}: ${i.quantity} ${i.unit} ${i.itemName} for ${i.issuedToName}? The stock is reduced now.`)) return;
    setSaving(true);
    try { replace(await apiFetch(`/api/spare-issues/${i.id}/approve`, { method: 'POST' })); window.dispatchEvent(new Event('notif-changed')); }
    catch (e: any) { alert(e?.message || 'Could not approve'); } finally { setSaving(false); }
  };
  const saveReject = async () => {
    if (!reject) return;
    if (!reject.reason.trim()) return alert('Give the reason for rejecting.');
    setSaving(true);
    try { replace(await apiFetch(`/api/spare-issues/${reject.i.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: reject.reason }) })); setReject(null); window.dispatchEvent(new Event('notif-changed')); }
    catch (e: any) { alert(e?.message || 'Could not reject'); } finally { setSaving(false); }
  };
  const withdraw = async (i: Issue) => {
    if (!confirm(`Withdraw ${i.slipNo}? It will not go to the Manager for approval.`)) return;
    setSaving(true);
    try { replace(await apiFetch(`/api/spare-issues/${i.id}/withdraw`, { method: 'POST' })); }
    catch (e: any) { alert(e?.message || 'Could not withdraw'); } finally { setSaving(false); }
  };
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shown.map(i => ({
      'Slip no.': i.slipNo, Date: i.issueDate, 'Spare code': i.spareCode, Description: i.itemName, Store: i.storeName, Unit: i.unit,
      'Qty issued': i.quantity, 'Qty returned': i.returnedQty || 0, 'Net consumed': net(i), 'Unit price (AED)': i.unitPrice, 'Value (AED)': Math.round(val(i) * 100) / 100,
      'Issued to': i.issuedToName, Area: i.area, Equipment: i.equipment, Purpose: i.purpose, 'Job / WO': i.jobRef, Remarks: i.remarks, 'Slip by': nameOnly(i.issuedBy), Status: i.status,
    }))), 'Consumption');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(byArea.map(a => ({ Area: a.name, 'Value (AED)': a.value }))), 'By area');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(topSpares.map(s => ({ Spare: s.name, Qty: s.qty, Unit: s.unit, 'Value (AED)': s.value }))), 'Top spares');
    XLSX.writeFile(wb, `Spare_Consumption_${range[0] || 'all'}_${range[1] === '9999' ? todayIso() : range[1]}.xlsx`);
  };

  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
  const sel: React.CSSProperties = { ...inp, width: 'auto', height: 34, padding: '0 8px', fontSize: 12 };
  const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
  const pill = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '4px 8px', borderRadius: 6, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' });
  const card = (title: string, body: React.ReactNode) => <div className="glass-card" style={{ padding: 16 }}><div style={{ fontSize: 13, fontWeight: 800, color: '#1E293B', marginBottom: 8 }}>{title}</div>{body}</div>;
  const periodLabel = { month: 'This month', lastmonth: 'Last month', year: 'This year', all: 'All time', custom: 'Custom' }[period];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#FFF7ED', color: '#EA580C', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><TrendingUp size={22}/></div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>Spare Consumption</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Every spare issued from the store (issue slips) · returns of unused quantity · cost by area &amp; equipment</div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button className="btn-secondary" onClick={exportXlsx} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Download size={14}/> Excel</button>
          <button className="btn-primary" onClick={() => navigate('/spare-parts')} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Package size={14}/> Spare Inventory — issue a spare</button>
        </div>
      </div>

      {/* Period + filters */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 9 }}>
          {(['month', 'lastmonth', 'year', 'all', 'custom'] as Period[]).map(p => (
            <button key={p} onClick={() => setPeriod(p)} style={{ padding: '6px 12px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, background: period === p ? '#fff' : 'transparent', color: period === p ? '#1E293B' : '#64748B', boxShadow: period === p ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>
              {{ month: 'This month', lastmonth: 'Last month', year: 'This year', all: 'All', custom: 'Custom' }[p]}
            </button>))}
        </div>
        {period === 'custom' && <><input type="date" value={from} onChange={e => setFrom(e.target.value)} style={{ ...sel, width: 140 }}/><span style={{ color: '#94A3B8' }}>to</span><input type="date" value={to} onChange={e => setTo(e.target.value)} style={{ ...sel, width: 140 }}/></>}
        <select value={area} onChange={e => setArea(e.target.value)} style={sel}><option value="">All areas</option>{SPARE_USE_AREAS.map(a => <option key={a}>{a}</option>)}</select>
        <select value={purpose} onChange={e => setPurpose(e.target.value)} style={sel}><option value="">All purposes</option>{SPARE_PURPOSES.map(a => <option key={a}>{a}</option>)}</select>
        <div style={{ position: 'relative', marginLeft: 'auto', minWidth: 250 }}>
          <Search size={13} style={{ position: 'absolute', left: 10, top: 10, color: '#94A3B8' }}/>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search slip, spare, person, equipment…" style={{ ...inp, height: 34, padding: '0 10px 0 28px' }}/>
        </div>
      </div>

      {pending.length > 0 && (
        <div className="glass-card" data-pending-slips style={{ padding: 0, overflow: 'hidden', border: '1px solid #FDE68A' }}>
          <div style={{ padding: '10px 16px', background: '#FEFCE8', display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid #FDE68A' }}>
            <Hourglass size={15} color="#A16207"/>
            <div style={{ fontSize: 13, fontWeight: 800, color: '#854D0E' }}>{pending.length} issue slip{pending.length > 1 ? 's' : ''} waiting for approval</div>
            <div style={{ fontSize: 11.5, color: '#A16207' }}>{isManager ? '· approve to take the stock and count it in the consumption cost, or reject with a reason' : '· the Manager / Deputy approves before the spare is taken from the store'}</div>
          </div>
          {pending.map(i => (
            <div key={i.id} data-pending-slip={i.slipNo} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderTop: '1px solid #FEF3C7', flexWrap: 'wrap' }}>
              <div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#EA580C', minWidth: 96 }}>{i.slipNo}</div>
              <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                <div style={{ fontWeight: 700, color: '#1E293B', fontSize: 13 }}>{i.quantity} {i.unit} · {i.itemName} <span style={{ fontFamily: 'monospace', fontSize: 11, color: '#3B82F6' }}>{i.spareCode}</span></div>
                <div style={{ fontSize: 11.5, color: '#64748B' }}>For {i.issuedToName} · {[i.area, i.equipment, i.purpose, i.jobRef].filter(Boolean).join(' · ')} · {fmtD(i.issueDate)} · slip by {nameOnly(i.issuedBy)}{i.unitPrice ? ` · ${aed(i.quantity * i.unitPrice)}` : ''}</div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {isManager && <button data-approve={i.slipNo} disabled={saving} onClick={() => approve(i)} style={pill('#16A34A', '#16A34A', '#fff')}><Check size={12}/> Approve</button>}
                {isManager && <button data-reject={i.slipNo} disabled={saving} onClick={() => setReject({ i, reason: '' })} style={pill('#fff', '#FECACA', '#DC2626')}><Ban size={11}/> Reject</button>}
                {!isManager && i.mine && <button data-withdraw={i.slipNo} disabled={saving} onClick={() => withdraw(i)} style={pill('#fff', '#CBD5E1', '#475569')}><X size={11}/> Withdraw</button>}
              </div>
            </div>))}
        </div>
      )}

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        {([[aed(kpi.value), 'Consumption value', `${periodLabel} · net of returns`, '#EA580C'], [kpi.slips, 'Issue slips', periodLabel, '#2563EB'], [kpi.qty, 'Units consumed', `${kpi.spares} different spares`, '#7C3AED'],
          [kpi.returned, 'Units returned', 'unused, back to stock', '#16A34A'], [byArea[0]?.name || 'Nil', 'Highest-cost area', byArea[0] ? aed(byArea[0].value) : '', '#DC2626']] as [any, string, string, string][]).map(([v, l, s, c]) => (
          <div key={l} className="glass-card" style={{ padding: '12px 16px', borderTop: `3px solid ${c}` }}>
            <div style={{ fontSize: String(v).length > 10 ? 18 : 24, fontWeight: 900, color: c, lineHeight: 1.25 }}>{v}</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>{l}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{s}</div>
          </div>))}
      </div>

      {/* Charts */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 12 }}>
        {card('Consumption by area (AED)', byArea.length ? (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={byArea} layout="vertical" margin={{ left: 10, right: 50 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" horizontal={false}/>
              <XAxis type="number" hide/><YAxis type="category" dataKey="name" width={130} tick={{ fontSize: 11, fill: '#334155' }} axisLine={false} tickLine={false}/>
              <Tooltip formatter={(v: any) => aed(Number(v))}/>
              <Bar dataKey="value" fill="#F97316" radius={[0, 4, 4, 0]} barSize={16}><LabelList dataKey="value" position="right" formatter={(v: any) => aedK(Number(v))} style={{ fontSize: 10, fill: '#475569' }}/></Bar>
            </BarChart>
          </ResponsiveContainer>) : <div style={{ fontSize: 12, color: '#94A3B8', padding: 20 }}>No consumption in this period.</div>)}
        {card('Top spares consumed (AED)', topSpares.length ? (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={topSpares} layout="vertical" margin={{ left: 10, right: 50 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" horizontal={false}/>
              <XAxis type="number" hide/><YAxis type="category" dataKey="name" width={170} tick={{ fontSize: 10, fill: '#334155' }} axisLine={false} tickLine={false}/>
              <Tooltip formatter={(v: any, _n: any, p: any) => [`${aed(Number(v))} · ${p.payload.qty} ${p.payload.unit}`, 'Value']}/>
              <Bar dataKey="value" fill="#7C3AED" radius={[0, 4, 4, 0]} barSize={14}><LabelList dataKey="value" position="right" formatter={(v: any) => aedK(Number(v))} style={{ fontSize: 10, fill: '#475569' }}/></Bar>
            </BarChart>
          </ResponsiveContainer>) : <div style={{ fontSize: 12, color: '#94A3B8', padding: 20 }}>No consumption in this period.</div>)}
        {card('Monthly consumption — last 12 months (AED)', (
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={monthly} margin={{ top: 18 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#F1F5F9" vertical={false}/>
              <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false}/><YAxis hide/>
              <Tooltip formatter={(v: any) => aed(Number(v))}/>
              <Bar dataKey="value" fill="#2563EB" radius={[4, 4, 0, 0]}><LabelList dataKey="value" position="top" formatter={(v: any) => Number(v) ? aedK(Number(v)) : ''} style={{ fontSize: 9, fill: '#475569' }}/></Bar>
            </BarChart>
          </ResponsiveContainer>))}
      </div>

      {/* Slips */}
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        {loading ? <div style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>Loading…</div>
        : error ? <div style={{ padding: 32, textAlign: 'center', color: '#B91C1C' }}>{error}</div> : (
          <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1100 }}>
            <thead><tr><th style={{ width: 24 }}></th><th>Slip / Date</th><th>Spare</th><th style={{ textAlign: 'center' }}>Qty</th><th style={{ textAlign: 'right' }}>Value</th><th>Issued to</th><th>Area · Equipment</th><th>Purpose · Job</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {shown.map(i => { const isOpen = open === i.id; const st = ST[i.status]; const left = i.quantity - (i.returnedQty || 0); return (
                <Fragment key={i.id}>
                  <tr data-slip={i.slipNo} style={{ opacity: ['Cancelled', 'Rejected'].includes(i.status) ? 0.55 : 1, background: i.status === PENDING ? '#FEFCE8' : undefined }}>
                    <td><button onClick={() => setOpen(isOpen ? null : i.id)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94A3B8', padding: 0 }}>{isOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</button></td>
                    <td><div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#EA580C', whiteSpace: 'nowrap' }}>{i.slipNo}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{fmtD(i.issueDate)}</div></td>
                    <td style={{ minWidth: 170 }}><div style={{ fontWeight: 700, color: '#1E293B' }}>{i.itemName}</div><div style={{ fontSize: 11, color: '#64748B' }}><span style={{ fontFamily: 'monospace', color: '#3B82F6' }}>{i.spareCode}</span> · {i.storeName}</div></td>
                    <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}><b style={{ fontSize: 14, color: '#1E293B' }}>{i.quantity}</b> <span style={{ color: '#64748B' }}>{i.unit}</span>{i.returnedQty ? <div style={{ fontSize: 10, color: '#16A34A' }}>{i.returnedQty} returned</div> : null}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontWeight: 700, color: '#334155' }}>{i.unitPrice ? aed(val(i)) : <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                    <td><div style={{ fontWeight: 700, color: '#1E293B' }}>{i.issuedToName}</div><div style={{ fontSize: 10, color: '#94A3B8' }}>slip by {nameOnly(i.issuedBy)}</div></td>
                    <td style={{ minWidth: 120 }}><div style={{ color: '#334155' }}>{i.area || 'Nil'}</div><div style={{ fontSize: 11, color: '#64748B' }}>{i.equipment}</div></td>
                    <td style={{ minWidth: 110 }}><div style={{ color: '#334155' }}>{i.purpose || 'Nil'}</div><div style={{ fontSize: 11, color: '#64748B' }}>{i.jobRef}</div></td>
                    <td><span style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 10, background: st.bg, color: st.c, whiteSpace: 'nowrap' }}>{i.status}</span></td>
                    <td><div style={{ display: 'flex', gap: 4 }}>
                      {canWrite && counts(i) && left > 0 && <button title="Return unused quantity to stock" onClick={() => setRet({ i, qty: String(left), date: todayIso(), remarks: '' })} style={pill('#F0FDF4', '#86EFAC', '#15803D')}><Undo2 size={11}/> Return</button>}
                      <button title="Print issue slip" onClick={() => printIssueSlip(i)} style={pill('#fff', '#E2E8F0', '#475569')}><Printer size={11}/></button>
                      {isManager && i.status === PENDING && <button title="Approve — the stock is taken now" disabled={saving} onClick={() => approve(i)} style={pill('#F0FDF4', '#86EFAC', '#15803D')}><Check size={11}/></button>}
                      {isManager && i.status === PENDING && <button title="Reject" onClick={() => setReject({ i, reason: '' })} style={pill('#fff', '#FECACA', '#DC2626')}><X size={11}/></button>}
                      {!isManager && i.mine && i.status === PENDING && <button title="Withdraw my slip" disabled={saving} onClick={() => withdraw(i)} style={pill('#fff', '#CBD5E1', '#475569')}><X size={11}/></button>}
                      {isManager && counts(i) && <button title="Cancel a wrong slip (stock goes back)" onClick={() => setCancel({ i, reason: '' })} style={pill('#fff', '#FECACA', '#DC2626')}><Ban size={11}/></button>}
                    </div></td>
                  </tr>
                  {isOpen && (
                    <tr><td></td><td colSpan={9} style={{ background: '#F8FAFC', padding: '8px 12px', fontSize: 12, color: '#475569' }}>
                      {i.status === PENDING ? `Waiting for approval — ${i.stockBefore} ${i.unit} in stock when asked` : i.status === 'Rejected' ? 'Not issued' : `Stock ${i.stockBefore} → ${i.stockAfter} ${i.unit} at issue`}{i.remarks ? ` · Remarks: ${i.remarks}` : ''}
                      {i.approvedBy && counts(i) && <div>Approved by {nameOnly(i.approvedBy)}{i.approvedAt ? ` on ${fmtD(i.approvedAt)}` : ''}</div>}
                      {i.status === 'Rejected' && <div style={{ color: '#DC2626' }}>Rejected by {nameOnly(i.rejectedBy || '')} — {i.rejectReason}</div>}
                      {(i.returns || []).map((r, k) => <div key={k}>Returned {r.qty} {i.unit} on {fmtD(r.date)} by {nameOnly(r.by)}{r.remarks ? ` — ${r.remarks}` : ''}</div>)}
                      {i.status === 'Cancelled' && <div style={{ color: '#DC2626' }}>Cancelled by {nameOnly(i.cancelledBy)} — {i.cancelReason}</div>}
                    </td></tr>)}
                </Fragment>); })}
              {shown.length === 0 && <tr><td colSpan={10} style={{ padding: 32, textAlign: 'center', color: '#94A3B8' }}>No spares issued in this period. Issue a spare from the Spare Inventory with the “Issue” button.</td></tr>}
            </tbody>
            {live.length > 0 && <tfoot><tr style={{ background: '#F8FAFC', fontWeight: 800 }}><td colSpan={3} style={{ padding: '8px 12px', color: '#475569' }}>{live.length} slips</td><td style={{ textAlign: 'center' }}>{kpi.qty}</td><td style={{ textAlign: 'right', color: '#EA580C' }}>{aed(kpi.value)}</td><td colSpan={5}></td></tr></tfoot>}
          </table>
        )}
      </div>

      {ret && (
        <div className="modal-overlay" onClick={() => !saving && setRet(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(460px, 94vw)', padding: 22 }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>Return to stock — {ret.i.slipNo}</div>
              <button onClick={() => setRet(null)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button></div>
            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>{ret.i.itemName} · issued {ret.i.quantity} {ret.i.unit}{ret.i.returnedQty ? `, ${ret.i.returnedQty} already returned` : ''}</div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label><span style={lbl}>Quantity returned (max {ret.i.quantity - (ret.i.returnedQty || 0)})</span><input style={inp} type="number" min={1} value={ret.qty} onChange={e => setRet(r => r && { ...r, qty: e.target.value })}/></label>
              <label><span style={lbl}>Date</span><input style={inp} type="date" max={todayIso()} value={ret.date} onChange={e => setRet(r => r && { ...r, date: e.target.value })}/></label>
              <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Remarks</span><input style={inp} value={ret.remarks} onChange={e => setRet(r => r && { ...r, remarks: e.target.value })} placeholder="e.g. only 1 used, balance returned unopened"/></label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn-secondary" onClick={() => setRet(null)} disabled={saving} style={{ fontSize: 13 }}>Cancel</button>
              <button className="btn-primary" onClick={saveReturn} disabled={saving} style={{ fontSize: 13 }}>{saving ? 'Saving…' : 'Return to stock'}</button>
            </div>
          </div>
        </div>
      )}
      {reject && (
        <div className="modal-overlay" onClick={() => !saving && setReject(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(460px, 94vw)', padding: 22 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#B91C1C', marginBottom: 4 }}>Reject {reject.i.slipNo}</div>
            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>{reject.i.quantity} {reject.i.unit} {reject.i.itemName} for {reject.i.issuedToName}. Nothing leaves the store; {nameOnly(reject.i.issuedBy)} is told the reason.</div>
            <label><span style={lbl}>Reason *</span><input style={inp} autoFocus value={reject.reason} onChange={e => setReject(c => c && { ...c, reason: e.target.value })} placeholder="e.g. use the repaired unit from workshop"/></label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn-secondary" onClick={() => setReject(null)} disabled={saving} style={{ fontSize: 13 }}>Back</button>
              <button data-confirm-reject onClick={saveReject} disabled={saving} style={{ fontSize: 13, padding: '8px 16px', borderRadius: 8, border: 'none', background: '#DC2626', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>{saving ? 'Saving…' : 'Reject slip'}</button>
            </div>
          </div>
        </div>
      )}
      {cancel && (
        <div className="modal-overlay" onClick={() => !saving && setCancel(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(460px, 94vw)', padding: 22 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#B91C1C', marginBottom: 4 }}>Cancel {cancel.i.slipNo}</div>
            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>{cancel.i.quantity - (cancel.i.returnedQty || 0)} {cancel.i.unit} of {cancel.i.itemName} go back to stock. The slip stays in the list as cancelled.</div>
            <label><span style={lbl}>Reason *</span><input style={inp} autoFocus value={cancel.reason} onChange={e => setCancel(c => c && { ...c, reason: e.target.value })} placeholder="e.g. wrong spare selected"/></label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn-secondary" onClick={() => setCancel(null)} disabled={saving} style={{ fontSize: 13 }}>Back</button>
              <button onClick={saveCancel} disabled={saving} style={{ fontSize: 13, padding: '8px 16px', borderRadius: 8, border: 'none', background: '#DC2626', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>{saving ? 'Saving…' : 'Cancel slip'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

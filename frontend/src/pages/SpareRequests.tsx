import { useEffect, useMemo, useState, Fragment } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ClipboardCheck, Search, Plus, Check, X, Ban, Printer, ChevronDown, ChevronRight, Hourglass, CheckCircle2, XCircle, Undo2, Download, ExternalLink } from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { printIssueSlip } from '../config/spares';
import { IssueModal } from './SpareParts';

// Spare Requests — every spare-issue request raised by an engineer, followed through its workflow:
// Raised → Approved / Rejected / Withdrawn → Used (returns of unused quantity).
// Manager / Deputy approve or reject here; engineers follow their own requests and can withdraw while pending.
// Manager / Deputy slips are issued directly (no request); they can be shown with "Include direct issues".

interface Ret { qty: number; date: string; by: string; remarks: string; at?: string }
interface Slip {
  id: string; slipNo: string; spareId: string; spareCode: string; itemName: string; category: string; storeName: string; unit: string; unitPrice: number;
  quantity: number; returnedQty: number; issueDate: string; issuedToName: string; area: string; equipment: string; purpose: string; jobRef: string; remarks: string;
  stockBefore: number; stockAfter: number; status: string; issuedBy: string; returns: Ret[]; createdAt: string;
  approvedBy?: string; approvedAt?: string; rejectedBy?: string; rejectReason?: string; rejectedAt?: string; cancelledBy?: string; cancelReason?: string; cancelledAt?: string;
  requested?: boolean; mine?: boolean;
}
type Stage = 'waiting' | 'approved' | 'rejected' | 'withdrawn' | 'all';
const PENDING = 'Pending approval';
const stageOf = (s: Slip): Exclude<Stage, 'all'> =>
  s.status === PENDING ? 'waiting' : s.status === 'Rejected' ? 'rejected' : s.status === 'Cancelled' ? 'withdrawn' : 'approved';
const STAGE: Record<Exclude<Stage, 'all'>, { label: string; c: string; bg: string }> = {
  waiting:   { label: 'Waiting approval', c: '#A16207', bg: '#FEF9C3' },
  approved:  { label: 'Approved',         c: '#15803D', bg: '#DCFCE7' },
  rejected:  { label: 'Rejected',         c: '#B91C1C', bg: '#FEE2E2' },
  withdrawn: { label: 'Withdrawn / cancelled', c: '#64748B', bg: '#F1F5F9' },
};
const nameOnly = (s?: string) => String(s || '').replace(/\s*\(.*\)$/, '');
const fmtDT = (s?: string) => { if (!s) return ''; const d = new Date(s); return isNaN(d.getTime()) ? s : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const fmtD = (s?: string) => { if (!s) return ''; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };
const hrs = (a?: string, b?: string | Date) => { const x = new Date(a || ''), y = new Date(b || Date.now()); return isNaN(x.getTime()) ? 0 : Math.max(0, (y.getTime() - x.getTime()) / 3600000); };
const dur = (h: number) => h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`;
const aed = (n: number) => `AED ${Math.round(n).toLocaleString('en-US')}`;
const decidedAt = (s: Slip) => s.approvedAt || s.rejectedAt || s.cancelledAt || '';

export default function SpareRequests() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const canWrite = !!user && user.role !== 'guest';
  const [list, setList] = useState<Slip[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stage, setStage] = useState<Stage>('waiting');
  const [q, setQ] = useState('');
  const [mineOnly, setMineOnly] = useState(!isManager);
  const [direct, setDirect] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reject, setReject] = useState<{ s: Slip; reason: string } | null>(null);
  const [pick, setPick] = useState<{ q: string; spares: any[] } | null>(null);
  const [issueItem, setIssueItem] = useState<any>(null);
  const [done, setDone] = useState<Slip | null>(null);

  const load = async () => {
    setError('');
    try { setList(await apiFetch('/api/spare-issues')); } catch (e: any) { setError(e?.message || 'Could not load the requests'); } finally { setLoading(false); }
  };
  useEffect(() => { load(); const h = () => load(); window.addEventListener('focus', h); return () => window.removeEventListener('focus', h); }, []);
  // Deep link from Notifications / Team requests: /spare-requests?q=SI-2026-012 → show that slip whatever its stage
  useEffect(() => { const lq = params.get('q'); if (lq) { setQ(lq); setStage('all'); setMineOnly(false); } }, [params]);

  const requests = useMemo(() => list.filter(s => (direct || s.requested || s.status === PENDING || s.status === 'Rejected') && (!mineOnly || s.mine)), [list, direct, mineOnly]);
  const count = (k: Stage) => k === 'all' ? requests.length : requests.filter(s => stageOf(s) === k).length;
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return requests.filter(s => (stage === 'all' || stageOf(s) === stage)
      && (!t || `${s.slipNo} ${s.spareCode} ${s.itemName} ${s.issuedToName} ${s.issuedBy} ${s.equipment} ${s.area} ${s.purpose} ${s.jobRef} ${s.status}`.toLowerCase().includes(t)))
      .sort((a, b) => stage === 'waiting' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt));   // waiting: oldest first
  }, [requests, stage, q]);
  const kpi = useMemo(() => {
    const monthKey = new Date().toISOString().slice(0, 7);
    const decided = requests.filter(s => s.requested && s.approvedAt);
    const avg = decided.length ? decided.reduce((a, s) => a + hrs(s.createdAt, s.approvedAt), 0) / decided.length : 0;
    const waiting = requests.filter(s => s.status === PENDING);
    return {
      waiting: waiting.length, oldest: waiting.length ? Math.max(...waiting.map(s => hrs(s.createdAt))) : 0,
      waitingValue: waiting.reduce((a, s) => a + s.quantity * (s.unitPrice || 0), 0),
      approvedMonth: requests.filter(s => stageOf(s) === 'approved' && String(s.approvedAt || s.createdAt).slice(0, 7) === monthKey).length,
      rejected: requests.filter(s => s.status === 'Rejected').length, avg, decidedCount: decided.length,
    };
  }, [requests]);

  const replace = (s: Slip) => setList(l => l.map(x => x.id === s.id ? { ...x, ...s } : x));
  const act = async (s: Slip, what: 'approve' | 'withdraw', ask: string) => {
    if (!confirm(ask)) return;
    setSaving(true);
    try { replace(await apiFetch(`/api/spare-issues/${s.id}/${what}`, { method: 'POST' })); window.dispatchEvent(new Event('notif-changed')); }
    catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); }
  };
  const saveReject = async () => {
    if (!reject) return;
    if (!reject.reason.trim()) return alert('Give the reason for rejecting.');
    setSaving(true);
    try { replace(await apiFetch(`/api/spare-issues/${reject.s.id}/reject`, { method: 'POST', body: JSON.stringify({ reason: reject.reason }) })); setReject(null); window.dispatchEvent(new Event('notif-changed')); }
    catch (e: any) { alert(e?.message || 'Could not reject'); } finally { setSaving(false); }
  };
  // New request: pick a spare (in stock), then the usual issue-slip form
  const openPick = async () => {
    setPick({ q: '', spares: [] });
    try { const d = await apiFetch('/api/spare-parts?limit=5000'); setPick(p => p && { ...p, spares: (d.items || []).filter((s: any) => (Number(s.currentStock) || 0) > 0) }); }
    catch (e: any) { alert(e?.message || 'Could not load spares'); setPick(null); }
  };
  const handleIssue = async (data: any) => {
    try {
      const d: Slip = await apiFetch('/api/spare-issues', { method: 'POST', body: JSON.stringify(data) });
      setIssueItem(null); setDone(d); await load(); setStage(d.status === PENDING ? 'waiting' : 'approved'); setQ('');
      window.dispatchEvent(new Event('notif-changed'));
    } catch (e: any) { alert(e?.message || 'Could not raise the request'); }
  };
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shown.map(s => ({
      'Slip no.': s.slipNo, 'Raised on': fmtDT(s.createdAt), 'Raised by': nameOnly(s.issuedBy), 'For': s.issuedToName, 'Spare code': s.spareCode, Description: s.itemName,
      Qty: s.quantity, Unit: s.unit, 'Value (AED)': Math.round(s.quantity * (s.unitPrice || 0) * 100) / 100, Area: s.area, Equipment: s.equipment, Purpose: s.purpose, 'Job / WO': s.jobRef,
      Stage: STAGE[stageOf(s)].label, 'Decided by': nameOnly(s.approvedBy || s.rejectedBy || s.cancelledBy), 'Decided on': fmtDT(decidedAt(s)),
      'Hours to decide': decidedAt(s) ? Math.round(hrs(s.createdAt, decidedAt(s)) * 10) / 10 : '', 'Reject / cancel reason': s.rejectReason || s.cancelReason || '', 'Returned qty': s.returnedQty || 0,
    }))), 'Spare requests');
    XLSX.writeFile(wb, `Spare_Requests_${new Date().toISOString().slice(0, 10)}.xlsx`);
  };

  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
  const pill = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '4px 9px', borderRadius: 6, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' });

  // Workflow steps of one request
  const steps = (s: Slip) => {
    const st = stageOf(s);
    const out: { k: string; label: string; sub: string; state: 'done' | 'now' | 'bad' | 'todo' }[] = [
      { k: 'raised', label: s.requested ? 'Raised' : 'Issued directly', sub: `${fmtDT(s.createdAt)} · ${nameOnly(s.issuedBy)}`, state: 'done' },
    ];
    if (st === 'waiting') out.push({ k: 'decision', label: 'Waiting approval', sub: `for ${dur(hrs(s.createdAt))}`, state: 'now' });
    else if (st === 'rejected') out.push({ k: 'decision', label: 'Rejected', sub: `${fmtDT(s.rejectedAt)} · ${nameOnly(s.rejectedBy)} — ${s.rejectReason || ''}`, state: 'bad' });
    else if (st === 'withdrawn') out.push({ k: 'decision', label: s.cancelReason === 'Withdrawn before approval' ? 'Withdrawn' : 'Cancelled', sub: `${fmtDT(s.cancelledAt)} · ${nameOnly(s.cancelledBy)}${s.cancelReason && s.cancelReason !== 'Withdrawn before approval' ? ` — ${s.cancelReason}` : ''}`, state: 'bad' });
    else if (s.requested) out.push({ k: 'decision', label: 'Approved', sub: `${fmtDT(s.approvedAt)} · ${nameOnly(s.approvedBy)}${s.approvedAt ? ` · in ${dur(hrs(s.createdAt, s.approvedAt))}` : ''}`, state: 'done' });
    const used = st === 'approved';
    out.push({ k: 'store', label: used ? 'Issued from store' : 'Issue from store', sub: used ? `stock ${s.stockBefore} → ${s.stockAfter} ${s.unit}` : '', state: used ? 'done' : 'todo' });
    if ((s.returns || []).length) out.push({ k: 'ret', label: s.status === 'Returned' ? 'Fully returned' : 'Partly returned', sub: s.returns.map(r => `${r.qty} on ${fmtD(r.date)}`).join(', '), state: 'done' });
    return out;
  };
  const dot = (state: string) => state === 'done' ? <CheckCircle2 size={14} color="#16A34A"/> : state === 'now' ? <Hourglass size={14} color="#CA8A04"/> : state === 'bad' ? <XCircle size={14} color="#DC2626"/> : <span style={{ width: 12, height: 12, borderRadius: 6, border: '2px solid #CBD5E1', display: 'inline-block' }}/>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 40, height: 40, borderRadius: 10, background: 'linear-gradient(135deg,#F59E0B,#EA580C)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><ClipboardCheck size={20} color="#fff"/></div>
        <div style={{ minWidth: 0, flex: '1 1 240px' }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>Spare Requests</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Spare consumption requests by the team · raised → approved / rejected → issued from store → returns</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn-secondary" onClick={exportXlsx} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Download size={14}/> Excel</button>
          {canWrite && <button data-new-request className="btn-primary" onClick={openPick} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Plus size={14}/> New request</button>}
        </div>
      </div>

      {done && (
        <div data-request-done style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 10, background: done.status === PENDING ? '#FEFCE8' : '#F0FDF4', border: `1px solid ${done.status === PENDING ? '#FDE68A' : '#86EFAC'}`, color: done.status === PENDING ? '#854D0E' : '#15803D', fontSize: 13, flexWrap: 'wrap' }}>
          {done.status === PENDING ? <Hourglass size={16}/> : <Check size={16}/>}
          <span><b>{done.slipNo}</b> — {done.quantity} {done.unit} {done.itemName} for {done.issuedToName}{done.status === PENDING ? ' sent to the Manager / Deputy for approval.' : ' issued.'}</span>
          <button onClick={() => setDone(null)} style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}><X size={15}/></button>
        </div>
      )}

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
        {([
          ['waiting', kpi.waiting, 'Waiting approval', kpi.waiting ? `oldest ${dur(kpi.oldest)} · ${aed(kpi.waitingValue)}` : 'nothing pending', '#CA8A04'],
          ['approved', kpi.approvedMonth, 'Approved this month', 'issued from store', '#16A34A'],
          ['rejected', kpi.rejected, 'Rejected', 'with reason', '#DC2626'],
          ['all', kpi.decidedCount ? dur(kpi.avg) : '—', 'Average approval time', kpi.decidedCount ? `${kpi.decidedCount} approved requests` : 'no approvals yet', '#2563EB'],
        ] as [Stage, any, string, string, string][]).map(([k, v, l, sub, c]) => (
          <button key={l} data-kpi={l} onClick={() => setStage(k)} className="glass-card" style={{ padding: '12px 16px', borderTop: `3px solid ${c}`, textAlign: 'left', cursor: 'pointer', border: 'none', borderTopWidth: 3, borderTopStyle: 'solid', borderTopColor: c }}>
            <div style={{ fontSize: 24, fontWeight: 900, color: c, lineHeight: 1.2 }}>{v}</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>{l}</div>
            <div style={{ fontSize: 11, color: '#94A3B8' }}>{sub}</div>
          </button>))}
      </div>

      {/* Stage tabs + filters */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 9, flexWrap: 'wrap' }}>
          {(['waiting', 'approved', 'rejected', 'withdrawn', 'all'] as Stage[]).map(k => (
            <button key={k} data-stage={k} onClick={() => setStage(k)} style={{ padding: '6px 11px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, background: stage === k ? '#fff' : 'transparent', color: stage === k ? '#1E293B' : '#64748B', boxShadow: stage === k ? '0 1px 3px rgba(0,0,0,.08)' : 'none' }}>
              {k === 'all' ? 'All' : STAGE[k].label.replace(' / cancelled', '')} <span style={{ fontSize: 11, color: k === 'waiting' && count(k) ? '#CA8A04' : '#94A3B8' }}>({count(k)})</span>
            </button>))}
        </div>
        <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 4 }}><input data-mine type="checkbox" checked={mineOnly} onChange={e => setMineOnly(e.target.checked)}/> My requests only</label>
        <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 4 }} title="Slips the Manager / Deputy issued directly, without a request"><input data-direct type="checkbox" checked={direct} onChange={e => setDirect(e.target.checked)}/> Include direct issues</label>
        <div style={{ position: 'relative', marginLeft: 'auto', minWidth: 230, flex: '0 1 300px' }}>
          <Search size={13} style={{ position: 'absolute', left: 10, top: 10, color: '#94A3B8' }}/>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search slip, spare, person, equipment…" style={{ ...inp, height: 34, padding: '0 10px 0 28px' }}/>
        </div>
      </div>

      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        {loading ? <div style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>Loading…</div>
        : error ? <div style={{ padding: 32, textAlign: 'center', color: '#B91C1C' }}>{error}</div> : (
          <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1000 }}>
            <thead><tr><th style={{ width: 24 }}></th><th>Slip / Raised</th><th>Spare</th><th style={{ textAlign: 'center' }}>Qty</th><th>For · Where</th><th>Raised by</th><th>Stage</th><th>Actions</th></tr></thead>
            <tbody>
              {shown.map(s => { const st = stageOf(s); const isOpen = open === s.id; const waitH = st === 'waiting' ? hrs(s.createdAt) : 0; return (
                <Fragment key={s.id}>
                  <tr data-request={s.slipNo} style={{ background: st === 'waiting' ? '#FEFCE8' : undefined, opacity: st === 'withdrawn' ? 0.6 : 1, cursor: 'pointer' }} onClick={() => setOpen(isOpen ? null : s.id)}>
                    <td style={{ color: '#94A3B8' }}>{isOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</td>
                    <td><div style={{ fontFamily: 'monospace', fontWeight: 800, color: '#EA580C', whiteSpace: 'nowrap' }}>{s.slipNo}</div><div style={{ fontSize: 11, color: '#94A3B8', whiteSpace: 'nowrap' }}>{fmtDT(s.createdAt)}</div></td>
                    <td style={{ minWidth: 180 }}><div style={{ fontWeight: 700, color: '#1E293B' }}>{s.itemName}</div><div style={{ fontSize: 11, color: '#64748B' }}><span style={{ fontFamily: 'monospace', color: '#3B82F6' }}>{s.spareCode}</span> · {s.storeName}</div></td>
                    <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}><b style={{ fontSize: 14 }}>{s.quantity}</b> <span style={{ color: '#64748B' }}>{s.unit}</span>{s.unitPrice ? <div style={{ fontSize: 10, color: '#94A3B8' }}>{aed(s.quantity * s.unitPrice)}</div> : null}</td>
                    <td style={{ minWidth: 160 }}><div style={{ fontWeight: 700, color: '#1E293B' }}>{s.issuedToName}</div><div style={{ fontSize: 11, color: '#64748B' }}>{[s.area, s.equipment, s.purpose, s.jobRef].filter(Boolean).join(' · ')}</div></td>
                    <td style={{ whiteSpace: 'nowrap', color: '#334155' }}>{nameOnly(s.issuedBy)}{s.mine && <span style={{ marginLeft: 4, fontSize: 10, color: '#2563EB', fontWeight: 700 }}>(me)</span>}</td>
                    <td>
                      <span data-stage-chip style={{ fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 10, background: STAGE[st].bg, color: STAGE[st].c, whiteSpace: 'nowrap' }}>{st === 'withdrawn' ? (s.cancelReason === 'Withdrawn before approval' ? 'Withdrawn' : 'Cancelled') : st === 'approved' && s.status !== 'Issued' ? s.status : STAGE[st].label}</span>
                      <div style={{ fontSize: 10.5, color: st === 'waiting' && waitH > 24 ? '#DC2626' : '#94A3B8', marginTop: 2, whiteSpace: 'nowrap' }}>
                        {st === 'waiting' ? `waiting ${dur(waitH)}` : decidedAt(s) ? `${nameOnly(s.approvedBy || s.rejectedBy || s.cancelledBy)} · ${fmtD(decidedAt(s))}` : ''}
                      </div>
                    </td>
                    <td onClick={e => e.stopPropagation()}><div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      {isManager && st === 'waiting' && <button data-approve={s.slipNo} disabled={saving} onClick={() => act(s, 'approve', `Approve ${s.slipNo}: ${s.quantity} ${s.unit} ${s.itemName} for ${s.issuedToName}? The stock is reduced now.`)} style={pill('#16A34A', '#16A34A', '#fff')}><Check size={12}/> Approve</button>}
                      {isManager && st === 'waiting' && <button data-reject={s.slipNo} disabled={saving} onClick={() => setReject({ s, reason: '' })} style={pill('#fff', '#FECACA', '#DC2626')}><Ban size={11}/> Reject</button>}
                      {!isManager && s.mine && st === 'waiting' && <button data-withdraw={s.slipNo} disabled={saving} onClick={() => act(s, 'withdraw', `Withdraw ${s.slipNo}?`)} style={pill('#fff', '#CBD5E1', '#475569')}><Undo2 size={11}/> Withdraw</button>}
                      {st === 'approved' && <button title="Print issue slip" onClick={() => printIssueSlip(s)} style={pill('#fff', '#E2E8F0', '#475569')}><Printer size={11}/></button>}
                      {st === 'approved' && <button title="Open in Spare Consumption (returns)" onClick={() => navigate(`/spare-consumption?q=${encodeURIComponent(s.slipNo)}`)} style={pill('#fff', '#E2E8F0', '#475569')}><ExternalLink size={11}/></button>}
                    </div></td>
                  </tr>
                  {isOpen && (
                    <tr><td></td><td colSpan={7} style={{ background: '#F8FAFC', padding: '10px 14px' }}>
                      <div data-timeline style={{ display: 'flex', gap: 0, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                        {steps(s).map((p, i, arr) => (
                          <div key={p.k} style={{ display: 'flex', alignItems: 'flex-start', gap: 6, minWidth: 170, flex: '1 1 170px', paddingRight: 8 }}>
                            <div style={{ marginTop: 1 }}>{dot(p.state)}</div>
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 12, fontWeight: 800, color: p.state === 'bad' ? '#B91C1C' : p.state === 'now' ? '#A16207' : p.state === 'todo' ? '#94A3B8' : '#1E293B' }}>{i + 1}. {p.label}</div>
                              {p.sub && <div style={{ fontSize: 11, color: '#64748B' }}>{p.sub}</div>}
                            </div>
                            {i < arr.length - 1 && <div style={{ flex: 1, height: 2, background: '#E2E8F0', marginTop: 8, minWidth: 12 }}/>}
                          </div>))}
                      </div>
                      {s.remarks && <div style={{ fontSize: 11.5, color: '#475569', marginTop: 6 }}>Remarks: {s.remarks}</div>}
                    </td></tr>)}
                </Fragment>); })}
              {shown.length === 0 && <tr><td colSpan={8} style={{ padding: 32, textAlign: 'center', color: '#94A3B8' }}>{stage === 'waiting' ? 'No requests waiting for approval.' : 'No requests here.'}{canWrite && ' Raise one with “New request”.'}</td></tr>}
            </tbody>
          </table>
        )}
      </div>

      {pick && (
        <div className="modal-overlay" onClick={() => setPick(null)}>
          <div data-pick className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(620px, 94vw)', padding: 20, maxHeight: '86vh', display: 'flex', flexDirection: 'column' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 8 }}><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>New spare request — choose the spare</div>
              <button onClick={() => setPick(null)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button></div>
            <input data-pick-search autoFocus value={pick.q} onChange={e => setPick(p => p && { ...p, q: e.target.value })} placeholder="Search spare code, name, category…" style={inp}/>
            <div style={{ overflowY: 'auto', marginTop: 8, flex: 1 }}>
              {(() => { const t = pick.q.trim().toLowerCase(); const rows = pick.spares.filter(s => !t || `${s.spareCode} ${s.itemName} ${s.category} ${s.area || ''}`.toLowerCase().includes(t)).slice(0, 60);
                return rows.length ? rows.map(s => (
                  <button key={s._id} data-pick-spare={s.spareCode} onClick={() => { setPick(null); setIssueItem(s); }} style={{ display: 'flex', width: '100%', textAlign: 'left', gap: 10, alignItems: 'center', padding: '8px 10px', border: 'none', borderBottom: '1px solid #F1F5F9', background: '#fff', cursor: 'pointer' }}>
                    <span style={{ fontFamily: 'monospace', fontSize: 11, color: '#3B82F6', fontWeight: 700, minWidth: 130 }}>{s.spareCode}</span>
                    <span style={{ flex: 1, fontSize: 13, color: '#1E293B' }}>{s.itemName}<span style={{ fontSize: 11, color: '#94A3B8' }}> · {s.category}</span></span>
                    <span style={{ fontSize: 12, fontWeight: 700, color: '#16A34A', whiteSpace: 'nowrap' }}>{s.currentStock} {s.unit}</span>
                  </button>)) : <div style={{ padding: 20, textAlign: 'center', color: '#94A3B8', fontSize: 13 }}>{pick.spares.length ? 'No spare matches.' : 'Loading spares…'}</div>; })()}
            </div>
          </div>
        </div>
      )}
      {issueItem && <IssueModal item={issueItem} user={user} onIssue={handleIssue} onClose={() => setIssueItem(null)}/>}

      {reject && (
        <div className="modal-overlay" onClick={() => !saving && setReject(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(460px, 94vw)', padding: 22 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#B91C1C', marginBottom: 4 }}>Reject {reject.s.slipNo}</div>
            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>{reject.s.quantity} {reject.s.unit} {reject.s.itemName} for {reject.s.issuedToName}. Nothing leaves the store; {nameOnly(reject.s.issuedBy)} is told the reason.</div>
            <label><span style={{ fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' }}>Reason *</span><input style={inp} autoFocus value={reject.reason} onChange={e => setReject(c => c && { ...c, reason: e.target.value })} placeholder="e.g. use the repaired unit from workshop"/></label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn-secondary" onClick={() => setReject(null)} disabled={saving} style={{ fontSize: 13 }}>Back</button>
              <button data-confirm-reject onClick={saveReject} disabled={saving} style={{ fontSize: 13, padding: '8px 16px', borderRadius: 8, border: 'none', background: '#DC2626', color: '#fff', fontWeight: 700, cursor: 'pointer' }}>{saving ? 'Saving…' : 'Reject request'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

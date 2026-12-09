import { useEffect, useMemo, useState } from 'react';
import toast from 'react-hot-toast';
import { Truck, Plus, Download, Search, Send, CheckCircle2, XCircle, Printer, PackageCheck, MessageSquare, FileText, Ban, Trash2, Pencil, Lock, PenLine, AlertTriangle, Clock, X, Wrench, Copy, ShieldCheck } from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { levelOf } from '../config/modules';
import { exportGatePassPDF } from '../utils/gatePassPDF';

// Service & Gate Pass — material sent out for service / repair.
// Request → gate pass approval (Manager / Deputy) → print gate pass → sent out at the gate → at vendor (quotation, repair approved, follow-ups)
// → received back (inspected, partly or fully) → closed with the final cost. Not repairable / cancelled end it early.
// Signatures: the requester signs "Prepared by" when sending for approval, the Manager / Deputy signs "Approved by" when
// approving — each with their own e-signature and password. Both are saved on the record and printed on every copy,
// whoever prints it. A Manager / Deputy can raise and approve their own request in one step (self-approved).

type Status = 'draft' | 'pending_approval' | 'approved' | 'sent' | 'at_vendor' | 'partially_received' | 'received' | 'closed' | 'not_repairable' | 'cancelled';
interface Item { description: string; make: string; serialNo: string; assetTag: string; qty: number; unit: string; fault: string; estValue: number; receivedQty?: number; returnCondition?: string }
interface SignStamp { name: string; byLine: string; at: string; signed: boolean; image?: string }
interface Rec {
  id: string; srNo: string; status: Status; purpose: string; priority: 'Normal' | 'Urgent'; returnable: boolean;
  vendor: string; vendorContact: string; vendorPhone: string; vendorAddress: string; section: string; requestedBy: string; reason: string;
  items: Item[]; expectedReturn: string; gatePassNo: string; approvedBy: string; approvedAt?: string;
  requestedById?: string; mine?: boolean; preparedSign?: SignStamp; approvedSign?: SignStamp; selfApproved?: boolean;
  sentAt?: string; vehicleNo: string; carrier: string; securityName: string;
  quoteAmount: number; quoteRef: string; poNumber: string; receipts: { at: string; by: string; dcNo: string; items: { idx: number; qty: number; condition: string }[]; inspection: string; note: string }[];
  receivedAt?: string; finalCost: number; warrantyMonths: number; closedAt?: string;
  followUps: { _id?: string; at: string; by: string; note: string; nextDate: string }[]; nextFollowUp: string;
  history: { at: string; by: string; action: string; note: string }[]; createdBy: string; createdAt: string;
}

const PURPOSES = ['Repair', 'Rewinding', 'Calibration', 'Overhaul', 'Testing', 'Warranty claim', 'Modification', 'Other'];
const CONDITIONS = ['Repaired OK', 'Repaired — test pending', 'Replaced by vendor', 'Not repairable', 'Returned without repair'];
const STATUS: Record<Status, { label: string; bg: string; bd: string; c: string }> = {
  draft:              { label: 'Draft',                bg: '#F8FAFC', bd: '#CBD5E1', c: '#475569' },
  pending_approval:   { label: 'Awaiting approval',    bg: '#FFFBEB', bd: '#FCD34D', c: '#92400E' },
  approved:           { label: 'Gate pass approved',   bg: '#EFF6FF', bd: '#93C5FD', c: '#1D4ED8' },
  sent:               { label: 'Sent out',             bg: '#F5F3FF', bd: '#C4B5FD', c: '#6D28D9' },
  at_vendor:          { label: 'At vendor',            bg: '#F5F3FF', bd: '#C4B5FD', c: '#6D28D9' },
  partially_received: { label: 'Partly received',      bg: '#ECFEFF', bd: '#67E8F9', c: '#0E7490' },
  received:           { label: 'Received — to close',  bg: '#F0FDF4', bd: '#86EFAC', c: '#15803D' },
  closed:             { label: 'Closed',               bg: '#F1F5F9', bd: '#CBD5E1', c: '#334155' },
  not_repairable:     { label: 'Not repairable',       bg: '#FEF2F2', bd: '#FCA5A5', c: '#B91C1C' },
  cancelled:          { label: 'Cancelled',            bg: '#F8FAFC', bd: '#E2E8F0', c: '#94A3B8' },
};
const OUT: Status[] = ['sent', 'at_vendor', 'partially_received'];
const STEPS: Array<[string, Status[]]> = [['Request', ['draft']], ['Approval', ['pending_approval']], ['Gate pass', ['approved']], ['Sent out', ['sent']], ['At vendor', ['at_vendor', 'partially_received']], ['Received', ['received', 'not_repairable']], ['Closed', ['closed']]];

const card: React.CSSProperties = { padding: 16 };
const th: React.CSSProperties = { padding: '7px 8px', fontSize: 11, fontWeight: 700, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '7px 8px', fontSize: 12, borderBottom: '1px solid #F1F5F9', color: '#1E293B', verticalAlign: 'top' };
const inp: React.CSSProperties = { padding: '6px 8px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 12.5, width: '100%', boxSizing: 'border-box', background: '#fff' };
const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' });
const lbl: React.CSSProperties = { fontSize: 11.5, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3 };

const today = () => new Date().toISOString().slice(0, 10);
const addDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const fmt = (v: number) => Math.round(v || 0).toLocaleString('en-US');
const dt = (s?: string, time = false) => { if (!s) return '—'; const d = new Date(s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }) + (time ? ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''); };
const daysOut = (r: Rec) => (r.sentAt ? Math.floor((Date.now() - new Date(r.sentAt).getTime()) / 86400000) : 0);
const overdueDays = (r: Rec) => (OUT.includes(r.status) && r.returnable && r.expectedReturn && r.expectedReturn < today() ? Math.floor((Date.now() - new Date(r.expectedReturn).getTime()) / 86400000) : 0);
const followDue = (r: Rec) => !!r.nextFollowUp && r.nextFollowUp <= today() && !['closed', 'cancelled', 'received'].includes(r.status);
const emptyItem = (): Item => ({ description: '', make: '', serialNo: '', assetTag: '', qty: 1, unit: 'No', fault: '', estValue: 0 });
const changed = () => window.dispatchEvent(new Event('svc-changed'));   // refreshes the menu badge
const delMsg = (r: Rec) => `Delete ${r.srNo}${r.gatePassNo ? ` (gate pass ${r.gatePassNo})` : ''} permanently?` + (['draft', 'cancelled'].includes(r.status) ? '' : `\n\nIt is "${STATUS[r.status].label}" — its gate pass, follow-ups, receipts${r.finalCost ? ' and cost' : ''} will be removed from the register. This cannot be undone.`);

// ── signing a step (send for approval / approve) with the user's own e-signature ──
type Sign = { sign: boolean; pw: string };
async function signHeader(s: Sign): Promise<Record<string, string>> {
  if (!s.sign) return {};
  if (!s.pw) throw new Error('Enter your login password to sign');
  const u: any = await apiFetch('/api/signature/unlock', { method: 'POST', body: JSON.stringify({ password: s.pw }) });
  if (!u.signature) throw new Error('No signature saved — add it in the e-Signature module first, or choose "without signature"');
  return { 'x-signature-token': u.token };
}
function SignChoice({ s, setS, box, onEnter }: { s: Sign; setS: (p: Partial<Sign>) => void; box: string; onEnter?: () => void }) {
  const [has, setHas] = useState<boolean | null>(null);
  useEffect(() => { apiFetch('/api/signature').then((x: any) => { setHas(!!x.hasSignature); setS({ sign: !!x.hasSignature }); }).catch(() => { setHas(false); setS({ sign: false }); }); }, []);
  return (
    <div data-sign style={{ display: 'flex', flexDirection: 'column', gap: 6, border: '1px dashed #C7D2FE', borderRadius: 8, padding: '8px 10px', background: '#fff' }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>Sign the “{box}” box on the gate pass</div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5 }}>
        <label style={{ display: 'flex', gap: 5, alignItems: 'center', opacity: has ? 1 : 0.5 }}><input type="radio" name={`sg-${box}`} checked={s.sign} disabled={!has} onChange={() => setS({ sign: true })}/><PenLine size={13}/> With my e-signature{has === false ? ' (none saved — add it in e-Signature)' : ''}</label>
        <label style={{ display: 'flex', gap: 5, alignItems: 'center' }}><input type="radio" name={`sg-${box}`} checked={!s.sign} onChange={() => setS({ sign: false })}/> Without signature (sign on paper)</label>
      </div>
      {s.sign && <label style={lbl}><span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><Lock size={12}/> Login password (to sign)</span><input type="password" value={s.pw} autoComplete="current-password" onChange={e => setS({ pw: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') onEnter?.(); }} style={{ ...inp, maxWidth: 320 }}/></label>}
    </div>
  );
}
const signLine = (x?: SignStamp, extra = '') => !x ? '—' : <>{x.name}{x.signed ? <span title="Signed with e-signature" style={{ color: '#15803D', fontWeight: 700 }}> · ✓ signed</span> : <span style={{ color: '#94A3B8' }}> · not signed (sign on paper)</span>}{extra}<div style={{ fontSize: 11.5, color: '#64748B' }}>{[x.byLine, dt(x.at, true)].filter(Boolean).join(' · ')}</div></>;
const approvalMessage = (r: Rec) => [
  `Gate pass approval request — ${r.srNo}${r.priority === 'Urgent' ? ' (URGENT)' : ''}`,
  `Vendor: ${r.vendor}`,
  `Purpose: ${r.purpose} · ${r.returnable ? `returnable, expected back ${r.expectedReturn ? dt(r.expectedReturn) : '—'}` : 'non-returnable'}`,
  `Items: ${r.items.map(i => `${i.qty} ${i.unit} ${i.description}${i.serialNo ? ` (S/N ${i.serialNo})` : ''}`).join('; ')}`,
  r.reason ? `Reason: ${r.reason}` : '',
  `Requested by: ${r.preparedSign?.name || r.requestedBy}`,
  `Please approve in MMS → Purchase → Service & Gate Pass:`,
  `${window.location.origin}/purchase/service?open=${encodeURIComponent(r.srNo)}`,
].filter(Boolean).join('\n');

function Badge({ s }: { s: Status }) { const x = STATUS[s]; return <span style={{ padding: '2px 8px', borderRadius: 20, background: x.bg, border: `1px solid ${x.bd}`, color: x.c, fontSize: 11, fontWeight: 800, whiteSpace: 'nowrap' }}>{x.label}</span>; }
function Kpi({ label, value, sub, color, active, onClick }: { label: string; value: string | number; sub?: string; color: string; active?: boolean; onClick?: () => void }) {
  return (
    <button onClick={onClick} className="glass-card" style={{ padding: '12px 14px', flex: '1 1 150px', minWidth: 140, textAlign: 'left', cursor: onClick ? 'pointer' : 'default', border: active ? `2px solid ${color}` : undefined, background: '#fff' }}>
      <div style={{ fontSize: 11.5, fontWeight: 700, color: '#64748B' }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: '#94A3B8' }}>{sub}</div>}
    </button>
  );
}

type Filter = 'open' | 'approval' | 'ready' | 'out' | 'overdue' | 'followup' | 'toclose' | 'closed' | 'all';

export default function ServiceOrders() {
  const { user } = useAuth();
  const canWrite = !!user && user.role !== 'guest' && levelOf(user.role, 'purchase') >= 2;
  const approver = !!user && (['manager', 'deputy_manager'].includes(user.role) || levelOf(user.role, 'purchase') >= 3);
  const [rows, setRows] = useState<Rec[]>([]), [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('open'), [q, setQ] = useState('');
  const [form, setForm] = useState<Rec | 'new' | null>(null), [openId, setOpenId] = useState('');
  const [pos, setPos] = useState<{ poNo: string; vendor: string }[]>([]);

  const load = async () => {
    try {
      const r = await apiFetch('/api/service-orders'); const list: Rec[] = Array.isArray(r) ? r : []; setRows(list);
      // link from the approval message: /purchase/service?open=SRV-2026-0001
      const want = new URLSearchParams(window.location.search).get('open'); const hit = want && list.find(x => x.srNo === want);
      if (hit) { setOpenId(hit.id); setFilter('all'); window.history.replaceState(null, '', window.location.pathname); }
    } catch (e: any) { toast.error(e.message || 'Could not load'); }
    setLoading(false);
  };
  useEffect(() => { load(); apiFetch('/api/purchase-po').then((r: any) => setPos(Array.isArray(r) ? r.filter((p: any) => p.poNo && p.status !== 'cancelled').map((p: any) => ({ poNo: p.poNo, vendor: p.vendor || '' })) : [])).catch(() => {}); }, []);
  const put = (r: Rec) => { setRows(x => x.some(y => y.id === r.id) ? x.map(y => y.id === r.id ? r : y) : [r, ...x]); changed(); };
  const vendors = useMemo(() => [...new Set([...rows.map(r => r.vendor), ...pos.map(p => p.vendor)].filter(Boolean))].sort(), [rows, pos]);

  const year = String(new Date().getFullYear());
  const counts = {
    approval: rows.filter(r => r.status === 'pending_approval').length,
    ready: rows.filter(r => r.status === 'approved').length,
    out: rows.filter(r => OUT.includes(r.status)).length,
    overdue: rows.filter(r => overdueDays(r) > 0).length,
    followup: rows.filter(followDue).length,
    toclose: rows.filter(r => ['received', 'not_repairable'].includes(r.status)).length,
    cost: rows.filter(r => r.status === 'closed' && String(r.closedAt || '').startsWith(year)).reduce((s, r) => s + (r.finalCost || 0), 0),
  };
  const shown = rows.filter(r => {
    const f = filter === 'open' ? !['closed', 'cancelled'].includes(r.status) : filter === 'approval' ? r.status === 'pending_approval' : filter === 'ready' ? r.status === 'approved'
      : filter === 'out' ? OUT.includes(r.status) : filter === 'overdue' ? overdueDays(r) > 0 : filter === 'followup' ? followDue(r) : filter === 'toclose' ? ['received', 'not_repairable'].includes(r.status)
      : filter === 'closed' ? ['closed', 'cancelled'].includes(r.status) : true;
    if (!f) return false;
    const t = q.trim().toLowerCase(); if (!t) return true;
    return [r.srNo, r.gatePassNo, r.vendor, r.purpose, r.poNumber, r.section, ...r.items.flatMap(i => [i.description, i.serialNo, i.assetTag, i.make])].some(v => String(v || '').toLowerCase().includes(t));
  });
  const opened = rows.find(r => r.id === openId);
  const removeRow = async (r: Rec) => {
    if (!window.confirm(delMsg(r))) return;
    try { await apiFetch(`/api/service-orders/${r.id}`, { method: 'DELETE' }); setRows(x => x.filter(y => y.id !== r.id)); changed(); toast.success(`${r.srNo} deleted`); } catch (e: any) { toast.error(e.message); }
  };

  const exportXlsx = () => {
    const data = [['Service no.', 'Gate pass no.', 'Status', 'Purpose', 'Returnable', 'Vendor', 'Section', 'Item', 'Make / model', 'Serial no.', 'Asset / tag', 'Qty', 'Received qty', 'Condition', 'Fault', 'Requested by', 'Approved by', 'Sent on', 'Vehicle', 'Expected return', 'Days out', 'Overdue days', 'Quotation', 'PO no.', 'Received on', 'Final cost', 'Warranty (months)', 'Next follow-up', 'Last follow-up']];
    for (const r of rows) for (const i of r.items) data.push([r.srNo, r.gatePassNo, STATUS[r.status].label, r.purpose, r.returnable ? 'Yes' : 'No', r.vendor, r.section, i.description, i.make, i.serialNo, i.assetTag, i.qty, i.receivedQty || 0, i.returnCondition || '', i.fault, r.requestedBy, r.approvedBy, r.sentAt ? dt(r.sentAt) : '', r.vehicleNo, r.expectedReturn, OUT.includes(r.status) ? daysOut(r) : '', overdueDays(r) || '', r.quoteAmount || '', r.poNumber, r.receivedAt ? dt(r.receivedAt) : '', r.finalCost || '', r.warrantyMonths || '', r.nextFollowUp, r.followUps.at(-1)?.note || ''] as any);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(data), 'Service register'); XLSX.writeFile(wb, `Service_Register_${today()}.xlsx`);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#F5F3FF', color: '#6D28D9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Truck size={22}/></div>
        <div style={{ marginRight: 'auto' }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>Service &amp; Gate Pass</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Material sent out for service / repair — gate pass, follow-up with the vendor and receipt back</div>
        </div>
        <button onClick={exportXlsx} disabled={!rows.length} style={btn('#fff', '#CBD5E1', '#334155')}><Download size={13}/> Excel</button>
        {canWrite && <button onClick={() => setForm('new')} style={btn('#1D4ED8', '#1D4ED8', '#fff')}><Plus size={13}/> New service request</button>}
      </div>

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <Kpi label="Awaiting approval" value={counts.approval} sub="gate pass to approve" color="#B45309" active={filter === 'approval'} onClick={() => setFilter('approval')}/>
        <Kpi label="Ready to send" value={counts.ready} sub="gate pass approved" color="#1D4ED8" active={filter === 'ready'} onClick={() => setFilter('ready')}/>
        <Kpi label="At vendor" value={counts.out} sub="out for service" color="#6D28D9" active={filter === 'out'} onClick={() => setFilter('out')}/>
        <Kpi label="Overdue" value={counts.overdue} sub="past expected return" color="#DC2626" active={filter === 'overdue'} onClick={() => setFilter('overdue')}/>
        <Kpi label="Follow-up due" value={counts.followup} sub="call the vendor today" color="#C2410C" active={filter === 'followup'} onClick={() => setFilter('followup')}/>
        <Kpi label="Received — to close" value={counts.toclose} sub="enter final cost" color="#15803D" active={filter === 'toclose'} onClick={() => setFilter('toclose')}/>
        <Kpi label={`Service cost ${year}`} value={fmt(counts.cost)} sub="closed jobs, AED" color="#0F172A"/>
      </div>

      <div className="glass-card" style={card}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          {([['open', 'All open'], ['approval', 'Awaiting approval'], ['ready', 'Ready to send'], ['out', 'At vendor'], ['overdue', 'Overdue'], ['followup', 'Follow-up due'], ['toclose', 'To close'], ['closed', 'Closed / cancelled'], ['all', 'All']] as [Filter, string][]).map(([k, t]) => (
            <button key={k} onClick={() => setFilter(k)} style={{ ...btn(filter === k ? '#1E3A8A' : '#fff', filter === k ? '#1E3A8A' : '#CBD5E1', filter === k ? '#fff' : '#334155'), padding: '4px 10px', fontSize: 11.5 }}>{t}</button>))}
          <label style={{ marginLeft: 'auto', position: 'relative', flex: '1 1 220px', maxWidth: 320 }}><Search size={13} style={{ position: 'absolute', left: 8, top: 8, color: '#94A3B8' }}/>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search no., vendor, item, serial…" style={{ ...inp, paddingLeft: 26 }}/></label>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 940 }}>
            <thead><tr><th style={th}>Service / gate pass</th><th style={th}>Item(s)</th><th style={th}>Vendor</th><th style={th}>Purpose</th><th style={th}>Sent</th><th style={th}>Expected back</th><th style={th}>Status</th><th style={th}>Next follow-up</th><th style={th}/></tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={9} style={{ ...td, color: '#94A3B8', textAlign: 'center', padding: 18 }}>Loading…</td></tr>
                : !shown.length ? <tr><td colSpan={9} style={{ ...td, color: '#94A3B8', textAlign: 'center', padding: 18 }}>{rows.length ? 'Nothing in this view' : 'No material sent for service yet — use "New service request"'}</td></tr>
                : shown.map(r => { const od = overdueDays(r), fd = followDue(r); return (
                  <tr key={r.id} data-sr={r.srNo} onClick={() => setOpenId(r.id)} style={{ cursor: 'pointer' }}>
                    <td style={td}><b>{r.srNo}</b>{r.priority === 'Urgent' && <span style={{ marginLeft: 5, fontSize: 10, fontWeight: 800, color: '#DC2626' }}>URGENT</span>}<div style={{ fontSize: 11, color: r.gatePassNo ? '#1D4ED8' : '#94A3B8' }}>{r.gatePassNo || 'no gate pass yet'}{!r.returnable && ' · non-returnable'}</div></td>
                    <td style={{ ...td, maxWidth: 260 }}>{r.items[0]?.description}{r.items[0]?.serialNo ? <span style={{ color: '#64748B' }}> · S/N {r.items[0].serialNo}</span> : null}{r.items.length > 1 && <div style={{ fontSize: 11, color: '#64748B' }}>+{r.items.length - 1} more item(s)</div>}</td>
                    <td style={td}>{r.vendor}</td>
                    <td style={td}>{r.purpose}</td>
                    <td style={td}>{r.sentAt ? <>{dt(r.sentAt)}<div style={{ fontSize: 11, color: '#64748B' }}>{OUT.includes(r.status) ? `${daysOut(r)} days out` : ''}</div></> : '—'}</td>
                    <td style={{ ...td, color: od ? '#DC2626' : undefined, fontWeight: od ? 700 : 400 }}>{r.returnable ? (r.expectedReturn ? dt(r.expectedReturn) : '—') : 'n/a'}{od > 0 && <div style={{ fontSize: 11, display: 'flex', alignItems: 'center', gap: 3 }}><AlertTriangle size={11}/> {od} days overdue</div>}</td>
                    <td style={td}><Badge s={r.status}/></td>
                    <td style={{ ...td, color: fd ? '#C2410C' : '#475569', fontWeight: fd ? 700 : 400 }}>{r.nextFollowUp && !['closed', 'cancelled'].includes(r.status) ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>{fd && <Clock size={11}/>}{dt(r.nextFollowUp)}</span> : '—'}</td>
                    <td style={{ ...td, whiteSpace: 'nowrap' }}><div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                      <button onClick={e => { e.stopPropagation(); setOpenId(r.id); }} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '3px 9px', fontSize: 11 }}>Open</button>
                      {approver && <button title="Edit" aria-label={`Edit ${r.srNo}`} onClick={e => { e.stopPropagation(); if (['pending_approval', 'approved'].includes(r.status) && !window.confirm('Changing this request takes it back to draft and removes the signatures. It must be signed and approved again. Continue?')) return; setForm(r); }} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '3px 7px' }}><Pencil size={12}/></button>}
                      {approver && <button title="Delete" aria-label={`Delete ${r.srNo}`} onClick={e => { e.stopPropagation(); removeRow(r); }} style={{ ...btn('#fff', '#FCA5A5', '#B91C1C'), padding: '3px 7px' }}><Trash2 size={12}/></button>}
                    </div></td>
                  </tr>); })}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 8 }}>Steps: <b>request</b> → <b>gate pass approval</b> (Manager / Deputy) → <b>print gate pass</b> → <b>sent out</b> at the gate → <b>at vendor</b> (quotation, repair approval, follow-ups) → <b>received back</b> and inspected → <b>closed</b> with the final cost.</div>
      </div>

      {form && <RequestForm rec={form === 'new' ? null : form} vendors={vendors} userName={user?.name || ''} approver={approver} onClose={() => setForm(null)} onSaved={r => { put(r); setForm(null); setOpenId(r.id); }}/>}
      {opened && !form && <Detail r={opened} canWrite={canWrite} approver={approver} pos={pos} userName={user?.name || ''} onClose={() => setOpenId('')} onChange={put} onEdit={() => setForm(opened)} onDeleted={() => { setRows(x => x.filter(y => y.id !== opened.id)); setOpenId(''); changed(); }}/>}
    </div>
  );
}

// ────────────────────────── new / edit request ──────────────────────────
function RequestForm({ rec, vendors, userName, approver, onClose, onSaved }: { rec: Rec | null; vendors: string[]; userName: string; approver: boolean; onClose: () => void; onSaved: (r: Rec) => void }) {
  const [f, setF] = useState(() => rec ? { ...rec, items: rec.items.map(i => ({ ...i })) } : { purpose: 'Repair', priority: 'Normal', returnable: true, vendor: '', vendorContact: '', vendorPhone: '', vendorAddress: '', section: '', requestedBy: userName, reason: '', expectedReturn: addDays(14), items: [emptyItem()] } as any);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [sg, setSg] = useState<Sign>({ sign: false, pw: '' }); const setSign = (p: Partial<Sign>) => setSg(x => ({ ...x, ...p }));
  const sent = rec && !['draft', 'pending_approval', 'approved'].includes(rec.status);
  const canSubmit = !sent;   // a saved change before dispatch always goes (back) to draft, so it can be sent again
  const set = (p: any) => setF((x: any) => ({ ...x, ...p }));
  const setItem = (k: number, p: Partial<Item>) => setF((x: any) => ({ ...x, items: x.items.map((i: Item, j: number) => j === k ? { ...i, ...p } : i) }));
  // mode: draft = save only · submit = send for approval (signs Prepared by) · approve = Manager / Deputy: send and approve own request
  const save = async (mode: 'draft' | 'submit' | 'approve') => {
    setErr('');
    if (!f.vendor.trim()) return setErr('Enter the vendor / service company');
    if (!f.items.some((i: Item) => i.description.trim())) return setErr('Add at least one item with a description');
    setBusy(true);
    try {
      const headers = mode === 'draft' ? {} : await signHeader(sg);
      const sign = mode !== 'draft' && sg.sign;
      const body = { ...f, items: f.items.filter((i: Item) => i.description.trim()) };
      const post = (url: string, b: any) => apiFetch(url, { method: 'POST', headers, body: JSON.stringify(b) });
      let r: Rec;
      if (!rec) r = await post('/api/service-orders', { ...body, submit: mode !== 'draft', approve: mode === 'approve', sign });
      else {
        r = await apiFetch(`/api/service-orders/${rec.id}`, { method: 'PUT', body: JSON.stringify(body) });
        if (mode !== 'draft' && r.status === 'draft') r = await post(`/api/service-orders/${rec.id}/action`, { action: 'submit', sign });
        if (mode === 'approve' && r.status === 'pending_approval') r = await post(`/api/service-orders/${rec.id}/action`, { action: 'approve', sign });
      }
      toast.success(mode === 'approve' ? `Gate pass ${r.gatePassNo} approved — ready to print` : mode === 'submit' ? `${r.srNo} sent for approval` : rec ? 'Saved' : `${r.srNo} saved as draft`);
      onSaved(r);
    } catch (e: any) { setErr(e.message || 'Could not save'); }
    setBusy(false);
  };
  const row: React.CSSProperties = { display: 'flex', gap: 10, flexWrap: 'wrap' };
  const fld = (w = '1 1 200px'): React.CSSProperties => ({ ...lbl, flex: w });
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ background: '#fff', padding: 20, width: '100%', maxWidth: 980, maxHeight: '92vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B', marginRight: 'auto' }}>{rec ? `Edit ${rec.srNo}` : 'New service request'}</div><button onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={18}/></button></div>
        {rec && ['pending_approval', 'approved'].includes(rec.status) && <div style={{ fontSize: 12, color: '#92400E', background: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: 8, padding: '6px 10px' }}>{rec.status === 'approved' ? 'The gate pass is already approved.' : 'This request is waiting for approval.'} Saving a change takes it back to draft and removes the signatures — it must be signed and approved again.</div>}
        {sent && <div style={{ fontSize: 12, color: '#92400E', background: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: 8, padding: '6px 10px' }}>The material has already left — as Manager / Deputy you can correct any detail. The status stays as it is and the change is recorded in the history. Received quantities are kept.</div>}
        <div style={row}>
          <label style={fld('2 1 260px')}>Vendor / service company *<input list="svc-vendors" value={f.vendor} onChange={e => set({ vendor: e.target.value })} style={inp} placeholder="e.g. ABC Electrical Rewinding LLC"/></label>
          <datalist id="svc-vendors">{vendors.map(v => <option key={v} value={v}/>)}</datalist>
          <label style={fld()}>Contact person<input value={f.vendorContact} onChange={e => set({ vendorContact: e.target.value })} style={inp}/></label>
          <label style={fld()}>Phone<input value={f.vendorPhone} onChange={e => set({ vendorPhone: e.target.value })} style={inp}/></label>
        </div>
        <label style={lbl}>Vendor address<input value={f.vendorAddress} onChange={e => set({ vendorAddress: e.target.value })} style={inp} placeholder="Workshop location (printed on the gate pass)"/></label>
        <div style={row}>
          <label style={fld('1 1 150px')}>Purpose<select value={f.purpose} onChange={e => set({ purpose: e.target.value })} style={inp}>{PURPOSES.map(p => <option key={p}>{p}</option>)}</select></label>
          <label style={fld('1 1 120px')}>Priority<select value={f.priority} onChange={e => set({ priority: e.target.value })} style={inp}><option>Normal</option><option>Urgent</option></select></label>
          <label style={fld('1 1 170px')}>Gate pass type<select value={f.returnable ? 'yes' : 'no'} onChange={e => set({ returnable: e.target.value === 'yes' })} style={inp}><option value="yes">Returnable</option><option value="no">Non-returnable</option></select></label>
          {f.returnable && <label style={fld('1 1 150px')}>Expected return<input type="date" value={f.expectedReturn} onChange={e => set({ expectedReturn: e.target.value })} style={inp}/></label>}
          <label style={fld('1 1 150px')}>Section / area<input value={f.section} onChange={e => set({ section: e.target.value })} style={inp} placeholder="e.g. Furnace, Batch house"/></label>
          <label style={fld('1 1 150px')}>Requested by<input value={f.requestedBy} onChange={e => set({ requestedBy: e.target.value })} style={inp}/></label>
        </div>
        <label style={lbl}>Reason / fault summary<textarea value={f.reason} rows={2} onChange={e => set({ reason: e.target.value })} style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} placeholder="e.g. Motor winding burnt — insulation test failed (IR 0.2 MΩ)"/></label>
        {sent && <div style={row}>
          {([['vehicleNo', 'Vehicle no.'], ['carrier', 'Carried by'], ['securityName', 'Security guard'], ['quoteAmount', 'Quotation (AED)'], ['quoteRef', 'Quotation ref.'], ['poNumber', 'PO number'],
            ...(rec?.status === 'closed' ? [['finalCost', 'Final cost (AED)'], ['warrantyMonths', 'Warranty (months)']] : [])] as [string, string][]).map(([k, t]) =>
            <label key={k} style={fld('1 1 150px')}>{t}<input type={['quoteAmount', 'finalCost', 'warrantyMonths'].includes(k) ? 'number' : 'text'} min={0} value={f[k] ?? ''} onChange={e => set({ [k]: e.target.value })} style={inp}/></label>)}
        </div>}
        {sent && <label style={lbl}>Reason for the change<input value={f.editNote || ''} onChange={e => set({ editNote: e.target.value })} style={inp} placeholder="e.g. Serial no. corrected as per vendor DC"/></label>}
        {<div>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#1E293B', marginBottom: 6 }}>Items going out{sent ? <span style={{ fontWeight: 500, color: '#64748B' }}> — a quantity cannot be less than already received</span> : null}</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 900 }}>
              <thead><tr>{['Description *', 'Make / model', 'Serial no.', 'Asset / tag', 'Qty', 'Unit', 'Fault / work required', 'Approx. value', ''].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
              <tbody>{f.items.map((i: Item, k: number) => (
                <tr key={k} data-item={k}>
                  <td style={{ ...td, minWidth: 190 }}><input value={i.description} onChange={e => setItem(k, { description: e.target.value })} style={inp} placeholder="e.g. 75 kW induction motor"/></td>
                  <td style={{ ...td, minWidth: 120 }}><input value={i.make} onChange={e => setItem(k, { make: e.target.value })} style={inp} placeholder="e.g. ABB M3BP"/></td>
                  <td style={{ ...td, minWidth: 110 }}><input value={i.serialNo} onChange={e => setItem(k, { serialNo: e.target.value })} style={inp}/></td>
                  <td style={{ ...td, minWidth: 100 }}><input value={i.assetTag} onChange={e => setItem(k, { assetTag: e.target.value })} style={inp} placeholder="e.g. FUR-M-12"/></td>
                  <td style={{ ...td, width: 64 }}><input type="number" min={1} value={i.qty} onChange={e => setItem(k, { qty: Math.max(1, Number(e.target.value) || 1) })} style={{ ...inp, textAlign: 'right' }}/></td>
                  <td style={{ ...td, width: 70 }}><select value={i.unit} onChange={e => setItem(k, { unit: e.target.value })} style={inp}>{['No', 'Set', 'Pc', 'Lot', 'm', 'kg'].map(u => <option key={u}>{u}</option>)}</select></td>
                  <td style={{ ...td, minWidth: 180 }}><input value={i.fault} onChange={e => setItem(k, { fault: e.target.value })} style={inp} placeholder="e.g. Rewinding + bearing change"/></td>
                  <td style={{ ...td, width: 100 }}><input type="number" min={0} value={i.estValue || ''} onChange={e => setItem(k, { estValue: Math.max(0, Number(e.target.value) || 0) })} style={{ ...inp, textAlign: 'right' }} placeholder="0"/></td>
                  <td style={td}>{f.items.length > 1 && <button title="Remove item" onClick={() => setF((x: any) => ({ ...x, items: x.items.filter((_: Item, j: number) => j !== k) }))} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#DC2626' }}><Trash2 size={14}/></button>}</td>
                </tr>))}</tbody>
            </table>
          </div>
          <button onClick={() => setF((x: any) => ({ ...x, items: [...x.items, emptyItem()] }))} style={{ ...btn('#fff', '#C7D2FE', '#4338CA'), marginTop: 8 }}><Plus size={13}/> Add item</button>
        </div>}
        {canSubmit && <SignChoice s={sg} setS={setSign} box="Prepared by" onEnter={() => save('submit')}/>}
        {canSubmit && <div style={{ fontSize: 11.5, color: '#64748B' }}>
          {approver ? 'As Manager / Deputy you can approve your own request straight away — the gate pass is then ready to print, with your signature in both “Prepared by” and “Approved by”.'
            : 'After you send it, a Manager / Deputy Manager approves it (with their signature). Use “Copy message for approver” on the request to send them the details on WhatsApp / e-mail.'}
        </div>}
        {err && <div role="alert" style={{ fontSize: 12.5, color: '#B91C1C', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '6px 10px' }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          <button onClick={onClose} style={btn('#fff', '#CBD5E1', '#334155')}>Cancel</button>
          <button onClick={() => save('draft')} disabled={busy} style={btn('#fff', '#1D4ED8', '#1D4ED8')}>{rec && sent ? 'Save' : 'Save as draft'}</button>
          {canSubmit && <button onClick={() => save('submit')} disabled={busy} style={btn(approver ? '#fff' : '#1D4ED8', '#1D4ED8', approver ? '#1D4ED8' : '#fff')}><Send size={13}/> {busy ? 'Saving…' : 'Save & send for approval'}</button>}
          {canSubmit && approver && <button onClick={() => save('approve')} disabled={busy} style={btn('#15803D', '#15803D', '#fff')}><ShieldCheck size={13}/> {busy ? 'Saving…' : 'Save & approve gate pass (self)'}</button>}
        </div>
      </div>
    </div>
  );
}

// ────────────────────────── one record: steps, actions, follow-ups, history ──────────────────────────
type Act = '' | 'submit' | 'approve' | 'reject' | 'send' | 'quotation' | 'repair_approved' | 'followup' | 'receive' | 'not_repairable' | 'close' | 'cancel' | 'print';
function Detail({ r, canWrite, approver, pos, userName, onClose, onChange, onEdit, onDeleted }: { r: Rec; canWrite: boolean; approver: boolean; pos: { poNo: string; vendor: string }[]; userName: string; onClose: () => void; onChange: (r: Rec) => void; onEdit: () => void; onDeleted: () => void }) {
  const [act, setAct] = useState<Act>(''), [v, setV] = useState<any>({}), [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [sg, setSg] = useState<Sign>({ sign: false, pw: '' }); const setSign = (p: Partial<Sign>) => setSg(x => ({ ...x, ...p }));
  const open = (a: Act, init: any = {}) => { setAct(a); setV(init); setErr(''); };
  const mine = !!r.mine;
  // edit: Manager / Deputy at any stage; an engineer only their own draft (before sending). Delete: Manager / Deputy only.
  const canEdit = approver || (canWrite && r.status === 'draft' && (!r.requestedById || mine));
  const run = async (action: string, body: any = {}, then?: string) => {
    setBusy(true); setErr('');
    try {
      const signing = action === 'submit' || action === 'approve';
      const headers = signing ? await signHeader(sg) : {};
      const call = (a: string) => apiFetch(`/api/service-orders/${r.id}/action`, { method: 'POST', headers, body: JSON.stringify({ action: a, ...body, ...(signing ? { sign: sg.sign } : {}) }) });
      let n: Rec = await call(action);
      if (then) { n = await call(then); action = then; }
      onChange(n); setAct(''); setSg(x => ({ ...x, pw: '' }));
      toast.success({ submit: 'Sent for gate pass approval', approve: `Gate pass ${n.gatePassNo} approved`, reject: 'Returned to draft', send: 'Marked as sent out', quotation: 'Quotation recorded', repair_approved: 'Repair approval recorded', followup: 'Follow-up saved', receive: n.status === 'received' ? 'All items received' : 'Receipt saved', not_repairable: 'Marked not repairable', close: 'Closed', cancel: 'Cancelled' }[action] || 'Saved');
    } catch (e: any) { setErr(e.message || 'Could not save'); }
    setBusy(false);
  };
  const editBack = () => { if (['pending_approval', 'approved'].includes(r.status) && !window.confirm('Changing this request takes it back to draft and removes the signatures. It must be signed and approved again. Continue?')) return; onEdit(); };
  const copyMsg = async () => { const t = approvalMessage(r); try { await navigator.clipboard.writeText(t); toast.success('Message copied — paste it in WhatsApp / e-mail to the Manager or Deputy'); } catch { window.prompt('Copy this message', t); } };
  const del = async () => { if (!window.confirm(delMsg(r))) return; try { await apiFetch(`/api/service-orders/${r.id}`, { method: 'DELETE' }); toast.success('Deleted'); onDeleted(); } catch (e: any) { toast.error(e.message); } };
  const stepIdx = STEPS.findIndex(s => s[1].includes(r.status));
  const od = overdueDays(r), isOut = OUT.includes(r.status);
  const small = { ...btn('#fff', '#CBD5E1', '#334155'), padding: '5px 10px', fontSize: 11.5 };
  const info: Array<[string, React.ReactNode]> = [
    ['Vendor', <>{r.vendor}{(r.vendorContact || r.vendorPhone) && <div style={{ fontSize: 11.5, color: '#64748B' }}>{[r.vendorContact, r.vendorPhone].filter(Boolean).join(' · ')}</div>}</>],
    ['Purpose', `${r.purpose}${r.priority === 'Urgent' ? ' · URGENT' : ''}`], ['Gate pass', r.gatePassNo ? `${r.gatePassNo} · ${r.returnable ? 'returnable' : 'non-returnable'}` : '— (after approval)'],
    ['Requested by', `${r.requestedBy || '—'}${r.section ? ' · ' + r.section : ''}`],
    ['Prepared by (gate pass)', r.preparedSign ? signLine(r.preparedSign) : r.status === 'draft' ? 'signed when sent for approval' : '—'],
    ['Approved by', r.approvedSign ? signLine(r.approvedSign, r.selfApproved ? ' · self-approved' : '') : r.approvedBy ? `${r.approvedBy} · ${dt(r.approvedAt)}` : r.status === 'pending_approval' ? <span style={{ color: '#B45309', fontWeight: 700 }}>waiting for Manager / Deputy</span> : '—'],
    ['Sent out', r.sentAt ? `${dt(r.sentAt, true)}${r.vehicleNo ? ' · ' + r.vehicleNo : ''}${r.carrier ? ' · ' + r.carrier : ''}` : '—'],
    ['Expected back', r.returnable ? <span style={{ color: od ? '#DC2626' : undefined, fontWeight: od ? 700 : 400 }}>{r.expectedReturn ? dt(r.expectedReturn) : '—'}{od ? ` · ${od} days overdue` : isOut ? ` · ${daysOut(r)} days out` : ''}</span> : 'n/a'],
    ['Quotation / PO', [r.quoteAmount ? `AED ${fmt(r.quoteAmount)}` : '', r.quoteRef, r.poNumber && `PO ${r.poNumber}`].filter(Boolean).join(' · ') || '—'],
    ...(r.status === 'closed' && r.returnable ? [['Final cost', `AED ${fmt(r.finalCost)}${r.warrantyMonths ? ` · warranty ${r.warrantyMonths} months` : ''}`] as [string, React.ReactNode]] : []),
  ];
  const field = (k: string, label: string, type = 'text', extra: any = {}) => <label style={{ ...lbl, flex: '1 1 170px' }}>{label}<input type={type} value={v[k] ?? ''} onChange={e => setV((x: any) => ({ ...x, [k]: e.target.value }))} style={inp} {...extra}/></label>;
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="glass-card" data-detail={r.srNo} onClick={e => e.stopPropagation()} style={{ background: '#fff', padding: 20, width: '100%', maxWidth: 980, maxHeight: '92vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Wrench size={18} color="#6D28D9"/><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>{r.srNo}</div><Badge s={r.status}/>
          {od > 0 && <span style={{ fontSize: 11.5, fontWeight: 800, color: '#DC2626', display: 'inline-flex', alignItems: 'center', gap: 3 }}><AlertTriangle size={12}/> {od} days overdue</span>}
          <button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer' }}><X size={18}/></button>
        </div>

        {/* steps */}
        {!['cancelled'].includes(r.status) && <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{STEPS.filter(s => r.returnable || !['At vendor', 'Received'].includes(s[0])).map(([t], i) => { const k = STEPS.findIndex(s => s[0] === t), done = k < stepIdx || r.status === 'closed', cur = k === stepIdx && r.status !== 'closed'; return (
          <div key={t} style={{ flex: '1 1 90px', padding: '5px 8px', borderRadius: 8, fontSize: 11, fontWeight: 700, textAlign: 'center', background: cur ? '#1E3A8A' : done ? '#DCFCE7' : '#F1F5F9', color: cur ? '#fff' : done ? '#166534' : '#94A3B8' }}>{done ? '✓ ' : `${i + 1}. `}{t}</div>); })}</div>}

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 18px' }}>{info.map(([k, val]) => <div key={k} style={{ flex: '1 1 210px', fontSize: 12.5 }}><div style={{ fontSize: 11, fontWeight: 700, color: '#64748B' }}>{k}</div>{val}</div>)}</div>
        {r.reason && <div style={{ fontSize: 12.5, color: '#334155', background: '#F8FAFC', borderRadius: 8, padding: '6px 10px' }}><b>Reason / fault:</b> {r.reason}</div>}

        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 720 }}>
            <thead><tr>{['#', 'Item', 'Make / model', 'Serial no.', 'Asset / tag', 'Qty', 'Received', 'Condition', 'Fault / work'].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
            <tbody>{r.items.map((i, k) => <tr key={k}><td style={td}>{k + 1}</td><td style={{ ...td, fontWeight: 600 }}>{i.description}</td><td style={td}>{i.make || '—'}</td><td style={td}>{i.serialNo || '—'}</td><td style={td}>{i.assetTag || '—'}</td><td style={td}>{i.qty} {i.unit}</td>
              <td style={{ ...td, color: (i.receivedQty || 0) >= i.qty ? '#15803D' : (i.receivedQty || 0) > 0 ? '#0E7490' : '#94A3B8', fontWeight: 700 }}>{r.returnable ? `${i.receivedQty || 0} / ${i.qty}` : 'n/a'}</td><td style={td}>{i.returnCondition || '—'}</td><td style={td}>{i.fault || '—'}</td></tr>)}</tbody>
          </table>
        </div>

        {r.status === 'pending_approval' && !approver && <div style={{ fontSize: 12.5, color: '#92400E', background: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: 8, padding: '7px 10px' }}>
          Waiting for the Manager / Deputy Manager to approve. They see it under “Awaiting approval” (and as a number on the menu). To remind them, use <b>Copy message for approver</b> and send it on WhatsApp / e-mail. After approval the gate pass can be printed and the material sent out.
        </div>}
        {r.status === 'approved' && <div style={{ fontSize: 12.5, color: '#1E3A8A', background: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: 8, padding: '7px 10px' }}>
          Gate pass {r.gatePassNo} approved — print it (Office, Security and Vendor copies), give it to security at the gate, then <b>Mark as sent out</b>.
        </div>}
        {/* actions */}
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', paddingTop: 4, borderTop: '1px solid #F1F5F9' }}>
          {(r.gatePassNo || r.status === 'pending_approval') && <button onClick={() => open('print', { copies: ['Office copy', 'Security copy', 'Vendor copy'] })} style={btn('#fff', '#C7D2FE', '#4338CA')}><Printer size={13}/> {r.gatePassNo && r.status !== 'pending_approval' ? 'Print gate pass' : 'Preview gate pass'}</button>}
          {canWrite && r.status === 'draft' && <><button onClick={() => open('submit')} disabled={busy} style={btn('#1D4ED8', '#1D4ED8', '#fff')}><Send size={13}/> Send for gate pass approval</button></>}
          {approver && r.status === 'pending_approval' && <><button onClick={() => open('approve')} disabled={busy} style={btn('#15803D', '#15803D', '#fff')}><CheckCircle2 size={13}/> Approve gate pass</button><button onClick={() => open('reject')} style={small}><XCircle size={12}/> Return to draft</button></>}
          {r.status === 'pending_approval' && <button onClick={copyMsg} style={small}><Copy size={12}/> Copy message for approver</button>}
          {canWrite && r.status === 'approved' && <><button onClick={() => open('send', { sentAt: new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) })} style={btn('#6D28D9', '#6D28D9', '#fff')}><Truck size={13}/> Mark as sent out (gate)</button></>}
          {canWrite && isOut && <>
            {r.returnable && <button onClick={() => open('receive', { items: r.items.map((i, k) => ({ idx: k, qty: Math.max(0, i.qty - (i.receivedQty || 0)), condition: 'Repaired OK' })), inspection: 'OK', receivedAt: today() })} style={btn('#15803D', '#15803D', '#fff')}><PackageCheck size={13}/> Receive back</button>}
            <button onClick={() => open('followup', { nextDate: addDays(3), expectedReturn: r.expectedReturn })} style={btn('#fff', '#FDBA74', '#C2410C')}><MessageSquare size={13}/> Follow-up</button>
            {r.status !== 'partially_received' && <button onClick={() => open('quotation', { amount: r.quoteAmount || '', quoteRef: r.quoteRef })} style={small}><FileText size={12}/> Quotation received</button>}
            {r.status !== 'partially_received' && <button onClick={() => open('repair_approved', { poNumber: r.poNumber, amount: r.quoteAmount || '' })} style={small}><CheckCircle2 size={12}/> Repair approved / PO</button>}
            <button onClick={() => open('not_repairable')} style={{ ...small, color: '#B91C1C', borderColor: '#FCA5A5' }}><Ban size={12}/> Not repairable</button>
          </>}
          {approver && ['received', 'not_repairable', 'partially_received'].includes(r.status) && <button onClick={() => open('close', { finalCost: r.quoteAmount || '', warrantyMonths: '' })} style={btn('#0F172A', '#0F172A', '#fff')}><Lock size={13}/> Close</button>}
          {canWrite && ['draft', 'pending_approval', 'approved'].includes(r.status) && <button onClick={() => open('cancel')} style={{ ...small, color: '#B91C1C', borderColor: '#FCA5A5' }}><Ban size={12}/> Cancel</button>}
          {canEdit && <button onClick={editBack} style={small}><Pencil size={12}/> Edit</button>}
          {approver && <button onClick={del} style={{ ...small, color: '#B91C1C', borderColor: '#FCA5A5' }}><Trash2 size={12}/> Delete</button>}
        </div>

        {act && act !== 'print' && <div data-act={act} style={{ border: '1px solid #C7D2FE', background: '#F8FAFF', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#1E3A8A' }}>{{ submit: 'Send for gate pass approval', approve: `Approve gate pass${mine ? ' — your own request (self-approval)' : ''}`, reject: 'Return to draft', send: 'Material leaving the gate', quotation: 'Quotation from the vendor', repair_approved: 'Repair approved', followup: 'Follow-up with the vendor', receive: 'Receive back from the vendor', not_repairable: 'Vendor reports: not repairable', close: 'Close the job', cancel: 'Cancel this request' }[act]}</div>
          {act === 'submit' && <div style={{ fontSize: 12, color: '#475569' }}>You sign as <b>Prepared by</b>. {approver ? 'As Manager / Deputy you can also approve it at once.' : 'A Manager / Deputy Manager then approves it with their signature.'}</div>}
          {act === 'approve' && <div style={{ fontSize: 12, color: '#475569' }}>
            {r.preparedSign ? <>Prepared by <b>{r.preparedSign.name}</b>{r.preparedSign.signed ? ' (signed)' : ' (not signed — signs on paper)'}. </> : null}
            You sign as <b>Approved by</b>; the gate pass number is given now.{mine ? ' You raised this request yourself — it will be marked self-approved.' : ''}
          </div>}
          {(act === 'submit' || act === 'approve') && <SignChoice s={sg} setS={setSign} box={act === 'submit' ? 'Prepared by' : 'Approved by'} onEnter={() => run(act)}/>}
          {act === 'send' && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{field('sentAt', 'Date & time out', 'datetime-local')}{field('vehicleNo', 'Vehicle no.', 'text', { placeholder: 'e.g. RAK 12345' })}{field('carrier', 'Carried by (driver / courier)')}{field('securityName', 'Security guard')}</div>}
          {act === 'quotation' && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{field('amount', 'Quoted amount (AED)', 'number', { min: 0 })}{field('quoteRef', 'Quotation ref.')}</div>}
          {act === 'repair_approved' && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{field('poNumber', 'PO number', 'text', { list: 'svc-pos' })}<datalist id="svc-pos">{pos.map(p => <option key={p.poNo} value={p.poNo}>{p.vendor}</option>)}</datalist>{field('amount', 'Approved amount (AED)', 'number', { min: 0 })}</div>}
          {act === 'followup' && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{field('nextDate', 'Next follow-up', 'date')}{r.returnable && field('expectedReturn', 'Expected return (revised)', 'date')}</div>}
          {act === 'receive' && <>
            <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 560 }}>
              <thead><tr><th style={th}>Item</th><th style={th}>Still out</th><th style={th}>Received now</th><th style={th}>Condition</th></tr></thead>
              <tbody>{v.items?.map((x: any, k: number) => { const it = r.items[x.idx], left = it.qty - (it.receivedQty || 0); return left <= 0 ? null : (
                <tr key={k}><td style={td}>{it.description}{it.serialNo ? ` · S/N ${it.serialNo}` : ''}</td><td style={td}>{left} {it.unit}</td>
                  <td style={{ ...td, width: 110 }}><input type="number" min={0} max={left} value={x.qty} onChange={e => setV((p: any) => ({ ...p, items: p.items.map((y: any, j: number) => j === k ? { ...y, qty: Math.min(left, Math.max(0, Number(e.target.value) || 0)) } : y) }))} style={{ ...inp, textAlign: 'right' }}/></td>
                  <td style={{ ...td, minWidth: 180 }}><select value={x.condition} onChange={e => setV((p: any) => ({ ...p, items: p.items.map((y: any, j: number) => j === k ? { ...y, condition: e.target.value } : y) }))} style={inp}>{CONDITIONS.map(c => <option key={c}>{c}</option>)}</select></td></tr>); })}</tbody>
            </table></div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{field('receivedAt', 'Received on', 'date')}{field('dcNo', 'Vendor delivery note (DC) no.')}
              <label style={{ ...lbl, flex: '1 1 170px' }}>Inspection / test<select value={v.inspection} onChange={e => setV((x: any) => ({ ...x, inspection: e.target.value }))} style={inp}><option>OK</option><option>OK after trial run</option><option>Not OK — send back</option></select></label></div>
          </>}
          {act === 'close' && <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>{field('finalCost', 'Final cost (AED)', 'number', { min: 0 })}{r.status !== 'not_repairable' && field('warrantyMonths', 'Warranty after repair (months)', 'number', { min: 0, max: 60 })}</div>}
          {!['approve', 'submit'].includes(act) && <label style={lbl}>{act === 'followup' ? 'What the vendor said *' : ['reject', 'not_repairable', 'cancel'].includes(act) ? 'Reason *' : 'Note'}<textarea rows={2} value={v.note ?? ''} onChange={e => setV((x: any) => ({ ...x, note: e.target.value }))} style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} placeholder={act === 'followup' ? 'e.g. Rewinding done, testing tomorrow — ready by Thursday' : ''}/></label>}
          {err && <div role="alert" style={{ fontSize: 12.5, color: '#B91C1C' }}>{err}</div>}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
            <button onClick={() => setAct('')} style={small}>Back</button>
            {act === 'submit' && approver && <button disabled={busy} onClick={() => run('submit', {}, 'approve')} style={btn('#15803D', '#15803D', '#fff')}><ShieldCheck size={13}/> {busy ? 'Saving…' : 'Send & approve (self)'}</button>}
            <button disabled={busy} onClick={() => run(act, act === 'send' ? { ...v, sentAt: v.sentAt ? new Date(v.sentAt).toISOString() : undefined } : ['submit', 'approve'].includes(act) ? {} : v)} style={btn(act === 'approve' ? '#15803D' : '#1D4ED8', act === 'approve' ? '#15803D' : '#1D4ED8', '#fff')}>{busy ? 'Saving…' : act === 'submit' ? 'Send for approval' : act === 'approve' ? 'Approve gate pass' : 'Save'}</button>
          </div>
        </div>}
        {act === 'print' && <PrintGatePass r={r} v={v} setV={setV} onDone={() => setAct('')}/>}
        {err && !act && <div role="alert" style={{ fontSize: 12.5, color: '#B91C1C' }}>{err}</div>}

        {r.followUps.length > 0 && <div>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#1E293B', marginBottom: 4 }}>Follow-ups with the vendor ({r.followUps.length})</div>
          {[...r.followUps].reverse().map((f, k) => <div key={k} style={{ fontSize: 12.5, padding: '6px 0', borderTop: '1px solid #F1F5F9' }}><b>{dt(f.at, true)}</b> · {f.by}{f.nextDate ? <span style={{ color: '#C2410C' }}> · next {dt(f.nextDate)}</span> : null}<div style={{ color: '#334155' }}>{f.note}</div></div>)}
        </div>}
        {r.receipts.length > 0 && <div>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#1E293B', marginBottom: 4 }}>Receipts</div>
          {r.receipts.map((x, k) => <div key={k} style={{ fontSize: 12.5, padding: '6px 0', borderTop: '1px solid #F1F5F9' }}><b>{dt(x.at)}</b> · {x.by}{x.dcNo ? ` · DC ${x.dcNo}` : ''} · inspection {x.inspection}<div style={{ color: '#334155' }}>{x.items.map(i => `${r.items[i.idx]?.description || 'item'} × ${i.qty} (${i.condition})`).join('; ')}{x.note ? ` — ${x.note}` : ''}</div></div>)}
        </div>}
        <details><summary style={{ fontSize: 12.5, fontWeight: 800, color: '#1E293B', cursor: 'pointer' }}>History ({r.history.length})</summary>
          {[...r.history].reverse().map((h, k) => <div key={k} style={{ fontSize: 12, padding: '5px 0', borderTop: '1px solid #F1F5F9', color: '#334155' }}><b>{dt(h.at, true)}</b> · {h.by} · {h.action}{h.note ? ` — ${h.note}` : ''}</div>)}
        </details>
      </div>
    </div>
  );
}

// gate pass print: copies only — the signatures come from the record (put on when sent for approval / approved)
function PrintGatePass({ r, v, setV, onDone }: { r: Rec; v: any; setV: (f: (x: any) => any) => void; onDone: () => void }) {
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const make = async () => {
    setErr(''); setBusy(true);
    try {
      const full: Rec = await apiFetch(`/api/service-orders/${r.id}`);   // carries the signature images
      const file = await exportGatePassPDF(full as any, { copies: v.copies });
      toast.success(`${file} downloaded`); onDone();
    } catch (e: any) { setErr(e?.message || 'Could not create the gate pass'); }
    setBusy(false);
  };
  const tog = (c: string) => setV((x: any) => ({ ...x, copies: x.copies.includes(c) ? x.copies.filter((y: string) => y !== c) : [...x.copies, c] }));
  const st = (label: string, x?: SignStamp, wait?: string) => <div style={{ flex: '1 1 220px', fontSize: 12.5 }}><div style={{ fontSize: 11, fontWeight: 700, color: '#64748B' }}>{label}</div>{x ? signLine(x) : <span style={{ color: '#B45309' }}>{wait}</span>}</div>;
  return (
    <div data-act="print" style={{ border: '1px solid #C7D2FE', background: '#F8FAFF', borderRadius: 10, padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ fontSize: 13, fontWeight: 800, color: '#1E3A8A' }}>Gate pass {r.status === 'pending_approval' || !r.gatePassNo ? '(preview — not approved yet)' : r.gatePassNo}</div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5 }}>{['Office copy', 'Security copy', 'Vendor copy'].map(c => <label key={c} style={{ display: 'flex', gap: 5, alignItems: 'center' }}><input type="checkbox" checked={v.copies?.includes(c)} onChange={() => tog(c)}/>{c}</label>)}</div>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', background: '#fff', borderRadius: 8, padding: '8px 10px', border: '1px solid #E2E8F0' }}>
        {st('Prepared by', r.preparedSign, 'not sent for approval yet')}
        {st('Approved by', r.approvedSign, 'not approved yet — sign on paper or approve first')}
      </div>
      <div style={{ fontSize: 11.5, color: '#64748B' }}>Security (gate out) and the vendor sign on the printed copy.</div>
      {err && <div role="alert" style={{ fontSize: 12.5, color: '#B91C1C' }}>{err}</div>}
      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
        <button onClick={onDone} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '5px 10px', fontSize: 11.5 }}>Back</button>
        <button onClick={make} disabled={busy || !v.copies?.length} style={btn('#1D4ED8', '#1D4ED8', '#fff')}><Printer size={13}/> {busy ? 'Creating…' : 'Download gate pass PDF'}</button>
      </div>
    </div>
  );
}

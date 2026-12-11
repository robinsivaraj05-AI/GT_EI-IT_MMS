import { useEffect, useMemo, useState, Fragment } from 'react';
import { PackagePlus, Plus, CheckCircle2, XCircle, Clock, Search, ChevronDown, ChevronRight, Edit2, Ban, Trash2, X, FileText, Layers } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { RFQ_UNITS, RFQ_CATEGORIES, RFQ_DEFAULT_FROM, RFQ_DEFAULT_EMAIL, RFQ_DEFAULT_PHONE, RFQ_DEFAULT_DEADLINE, toRfqUnit } from '../config/rfq';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { isViewOnly } from '../config/access';
import { useEmployees } from '../context/EmployeeContext';

// Material Request: team members request material that is not in the store;
// Manager / Deputy Manager approves or rejects with a comment, then generates an RFQ
// from approved requests (same item from several requests can be combined into one RFQ line).

interface MRHistory { action: string; by: string; at: string; comment: string; }
interface MR {
  id: string; mrNo: string; employeeName?: string; employeeEmpId?: string; category?: string; make?: string; itemDescription: string; specification: string; quantity: number; unit: string;
  area: string; requiredBy: string; priority: string; purpose: string; relatedJob: string;
  status: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
  requestedBy: string; requestedById: string; decisionBy: string; decisionAt?: string; decisionComment: string;
  history: MRHistory[]; createdAt: string;
  rfqId?: string; rfqNo?: string; rfqAt?: string;
}
interface RfqLine { category: string; description: string; make: string; quantity: number; unit: string; criticalRemarks: string; mrNos: string[]; }

const AREAS = ['Batch Plant', 'Furnace', 'Rolling Machine', 'Lehr', 'Cutting Line', 'Cullet Return', 'Solar Line', 'Green House', 'Utility', 'Diesel Engine', 'UPS', 'Electrical Panel', 'Raw Material', 'General', 'Power Plant', 'IT', 'Project'];
const UNITS = RFQ_UNITS;
const PRIORITIES = ['Low', 'Medium', 'High', 'Urgent'];
const STATUS_STYLE: Record<string, { bg: string; tc: string; icon: React.ReactNode }> = {
  Pending:   { bg: '#FEF3C7', tc: '#B45309', icon: <Clock size={12}/> },
  Approved:  { bg: '#DCFCE7', tc: '#15803D', icon: <CheckCircle2 size={12}/> },
  Rejected:  { bg: '#FEE2E2', tc: '#B91C1C', icon: <XCircle size={12}/> },
  Cancelled: { bg: '#F1F5F9', tc: '#64748B', icon: <Ban size={12}/> },
};
const PRIO_COLOR: Record<string, string> = { Urgent: '#DC2626', High: '#EA580C', Medium: '#D97706', Low: '#16A34A' };
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const fmtD = (s?: string) => { if (!s) return 'Nil'; const d = new Date(s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };
const fmtDT = (s?: string) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const nameOnly = (s: string) => (s || '').replace(/\s*\(.*\)$/, '');
const nameKey = (s: string) => (s || '').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/, '').replace(/[^a-z]/g, '');
const BLANK = { employeeName: '', employeeEmpId: '', category: '', itemDescription: '', make: '', specification: '', quantity: '1', unit: 'Nos', area: '', requiredBy: '', priority: 'Medium', purpose: '', relatedJob: '' };
const itemKey = (s?: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const lineKey = (r: MR) => `${itemKey(r.itemDescription)}|${itemKey(r.make)}|${itemKey(toRfqUnit(r.unit))}`;

// One RFQ line per request, or (combine) one line per identical item + make + unit with quantities added up
function buildLines(mrs: MR[], combine: boolean): RfqLine[] {
  const groups = new Map<string, MR[]>();
  mrs.forEach(r => { const k = combine ? lineKey(r) : r.id; groups.set(k, [...(groups.get(k) || []), r]); });
  return [...groups.values()].map(g => {
    const specs = [...new Set(g.map(r => (r.specification || '').trim()).filter(Boolean))];
    const refs = g.map(r => `${r.mrNo}${g.length > 1 ? ` – ${r.quantity}` : ''}`).join(', ');
    return {
      category: g.find(r => r.category)?.category || '',
      description: g[0].itemDescription,
      make: g.find(r => r.make)?.make || '',
      quantity: g.reduce((t, r) => t + (Number(r.quantity) || 0), 0),
      unit: toRfqUnit(g[0].unit),
      criticalRemarks: [specs.join('; '), `Ref: ${refs}`].filter(Boolean).join(' | '),
      mrNos: g.map(r => r.mrNo),
    };
  });
}

export default function MaterialRequests() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  // anyone with at least Read & Write on Material Request (a Team member too); a guest login raises only for themselves
  const canRaise = !!user && !isViewOnly(user.role, '/material-requests');
  const selfOnly = (user?.baseRole || user?.role) === 'guest';
  // Employee who needs the material — chosen from the employee list
  const { employees } = useEmployees();
  const activeEmps = useMemo(() => employees.filter(e => e.status !== 'resigned' && e.status !== 'not_joined')
    .sort((a, b) => a.name.localeCompare(b.name)), [employees]);
  const empById = (empId: string) => employees.find(e => e.empId === empId);
  const meAsEmployee = () => activeEmps.find(e => !!user?.employeeId && e.empId === user.employeeId) || activeEmps.find(e => nameKey(e.name) === nameKey(user?.name || ''));

  const [list, setList] = useState<MR[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<'Pending' | 'Approved' | 'Rejected' | 'All'>('Pending');
  const [mine, setMine] = useState(false);
  const [q, setQ] = useState('');
  // link from Notifications → Team requests: ?q=MR-… shows that request
  const [params, setParams] = useSearchParams();
  useEffect(() => { const qq = params.get('q'); if (qq) { setQ(qq); setTab('All'); setParams({}, { replace: true }); } }, [params]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [open, setOpen] = useState<string | null>(null);
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [decide, setDecide] = useState<{ mr: MR; decision: 'Approved' | 'Rejected'; comment: string } | null>(null);
  // Generate RFQ (Manager / Deputy) — selected approved requests without an RFQ
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [gen, setGen] = useState<null | { ids: string[]; combine: boolean; lines: RfqLine[]; subject: string; purposeOfRFQ: string; scopeOfWork: string; requiredBy: string;
    contactPerson: string; contactEmail: string; contactPhone: string; vendors: string; estimatedBudget: string }>(null);
  const [done, setDone] = useState<{ rfqNo: string; count: number } | null>(null);

  const load = async () => {
    setLoading(true); setError('');
    try { setList(await apiFetch('/api/material-requests')); }
    catch (e: any) { setError(e?.message || 'Could not load material requests'); }
    finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);

  const isMine = (r: MR) => !!user && (r.requestedBy || '').includes(`(${user.email})`);
  const counts = useMemo(() => ({
    Pending: list.filter(r => r.status === 'Pending').length,
    Approved: list.filter(r => r.status === 'Approved').length,
    Rejected: list.filter(r => r.status === 'Rejected').length,
    All: list.length,
    AwaitingRfq: list.filter(r => r.status === 'Approved' && !r.rfqId).length,
  }), [list]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return list.filter(r => (tab === 'All' || r.status === tab) && (!mine || isMine(r))
      && (!t || `${r.mrNo} ${r.rfqNo || ''} ${r.employeeName || ''} ${r.employeeEmpId || ''} ${r.category || ''} ${r.itemDescription} ${r.make || ''} ${r.specification} ${r.area} ${r.requestedBy} ${r.purpose}`.toLowerCase().includes(t)));
  }, [list, tab, mine, q]);   // eslint-disable-line react-hooks/exhaustive-deps

  const replace = (mr: MR) => setList(l => l.map(x => x.id === mr.id ? mr : x));

  const saveForm = async () => {
    if (!form) return;
    if (!form.employeeName.trim()) return alert('Select the employee who needs the material.');
    if (!form.itemDescription.trim()) return alert('Enter the item description.');
    if (!(Number(form.quantity) > 0)) return alert('Enter the quantity.');
    if (!form.purpose.trim()) return alert('Enter the reason / purpose.');
    setSaving(true);
    try {
      const body = JSON.stringify({ ...form, quantity: Number(form.quantity) });
      if (editId) replace(await apiFetch(`/api/material-requests/${editId}`, { method: 'PUT', body }));
      else { const mr = await apiFetch('/api/material-requests', { method: 'POST', body }); setList(l => [mr, ...l]); setTab('Pending'); }
      setForm(null); setEditId(null);
    } catch (e: any) { alert(e?.message || 'Could not save the request'); }
    finally { setSaving(false); }
  };

  const saveDecision = async () => {
    if (!decide) return;
    if (decide.decision === 'Rejected' && !decide.comment.trim()) return alert('Please give a reason for rejecting.');
    setSaving(true);
    try {
      replace(await apiFetch(`/api/material-requests/${decide.mr.id}/decision`, { method: 'POST', body: JSON.stringify({ decision: decide.decision, comment: decide.comment }) }));
      setDecide(null);
    } catch (e: any) { alert(e?.message || 'Could not save the decision'); }
    finally { setSaving(false); }
  };

  const cancel = async (mr: MR) => {
    if (!window.confirm(`Cancel ${mr.mrNo}?`)) return;
    try { replace(await apiFetch(`/api/material-requests/${mr.id}/cancel`, { method: 'POST', body: '{}' })); }
    catch (e: any) { alert(e?.message || 'Could not cancel'); }
  };
  const remove = async (mr: MR) => {
    if (!window.confirm(`Delete ${mr.mrNo} permanently?`)) return;
    try { await apiFetch(`/api/material-requests/${mr.id}`, { method: 'DELETE' }); setList(l => l.filter(x => x.id !== mr.id)); }
    catch (e: any) { alert(e?.message || 'Could not delete'); }
  };

  const canRfq = (r: MR) => isManager && r.status === 'Approved' && !r.rfqId;
  const toggleSel = (id: string) => setSel(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  // Other approved requests (no RFQ yet) for the same item — offered for combining
  const sameItem = (r: MR) => list.filter(x => x.id !== r.id && canRfq(x) && lineKey(x) === lineKey(r));

  const openGenerate = (ids: string[]) => {
    const mrs = list.filter(r => ids.includes(r.id) && canRfq(r)).sort((x, y) => x.mrNo.localeCompare(y.mrNo));
    if (!mrs.length) return;
    const me = meAsEmployee();
    const BL = /^(nil|n\/a|none|--|—|-|na)$/i;
    const email = me && [me.companyEmail, me.personalEmail].find((v: any) => v && !BL.test(String(v).trim()));
    const phone = me && [me.companyPhone, me.uaePhone, me.indiaPhone].find((v: any) => v && !BL.test(String(v).trim()));
    const items = [...new Set(mrs.map(r => r.itemDescription.trim()))];
    const areas = [...new Set(mrs.map(r => r.area).filter(Boolean))];
    const dates = mrs.map(r => r.requiredBy).filter(Boolean).sort();
    setGen({
      ids: mrs.map(r => r.id), combine: true, lines: buildLines(mrs, true),
      subject: items.length === 1 ? `Supply of ${items[0]}` : `Supply of E&I materials (${items.length} items)`,
      purposeOfRFQ: areas.join(', ') || 'Maintenance',
      scopeOfWork: [...new Set(mrs.map(r => r.purpose.trim()).filter(Boolean))].join('; '),
      requiredBy: dates[0] || '',
      contactPerson: me?.name || user?.name || '', contactEmail: email || RFQ_DEFAULT_EMAIL, contactPhone: phone || RFQ_DEFAULT_PHONE,
      vendors: '', estimatedBudget: '',
    });
  };
  const setCombine = (combine: boolean) => setGen(g => g ? { ...g, combine, lines: buildLines(list.filter(r => g.ids.includes(r.id)).sort((x, y) => x.mrNo.localeCompare(y.mrNo)), combine) } : g);
  const setLine = (i: number, k: keyof RfqLine, v: any) => setGen(g => g ? { ...g, lines: g.lines.map((l, j) => j === i ? { ...l, [k]: v } : l) } : g);

  const generateRfq = async () => {
    if (!gen) return;
    if (!gen.subject.trim()) return alert('Enter the RFQ subject.');
    if (gen.lines.some(l => !l.description.trim() || !(Number(l.quantity) > 0))) return alert('Every line needs an item description and quantity.');
    setSaving(true);
    try {
      const { ids, lines, combine, estimatedBudget, ...head } = gen;
      const res = await apiFetch('/api/material-requests/generate-rfq', { method: 'POST', body: JSON.stringify({
        ids, rfq: { ...head, estimatedBudget: Number(estimatedBudget) || 0, from: RFQ_DEFAULT_FROM, submissionDeadline: RFQ_DEFAULT_DEADLINE,
          items: lines.map(({ mrNos, ...l }) => ({ ...l, quantity: Number(l.quantity) })) } }) });
      const upd: Record<string, MR> = Object.fromEntries((res.requests || []).map((m: MR) => [m.id, m]));
      setList(l => l.map(x => upd[x.id] || x));
      setSel(new Set()); setGen(null); setDone({ rfqNo: res.rfq?.rfqNo, count: ids.length });
    } catch (e: any) { alert(e?.message || 'Could not generate the RFQ'); }
    finally { setSaving(false); }
  };

  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
  const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
  const setF = (k: keyof typeof BLANK, v: string) => setForm(f => f ? { ...f, [k]: v } : f);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header */}
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#EEF2FF', color: '#4F46E5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><PackagePlus size={22}/></div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>Material Request</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Request material that is not available in the store · {isManager ? 'approve or reject with comments' : 'Manager / Deputy Manager approves'}</div>
        </div>
        {canRaise && (
          <button className="btn-primary" onClick={() => { const me = meAsEmployee(); setEditId(null); setForm({ ...BLANK, employeeName: me?.name || (selfOnly ? user?.name || '' : ''), employeeEmpId: me?.empId || (selfOnly ? user?.employeeId || '' : '') }); }} style={{ marginLeft: 'auto', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
            <Plus size={15}/> New Material Request
          </button>
        )}
      </div>

      {/* Counts */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
        {([['Pending', 'Waiting for approval', '#D97706'], ['Approved', counts.AwaitingRfq ? `${counts.AwaitingRfq} awaiting RFQ` : 'Approved requests', '#16A34A'], ['Rejected', 'Rejected requests', '#DC2626'], ['All', 'All requests', '#4F46E5']] as [typeof tab, string, string][]).map(([k, sub, c]) => (
          <div key={k} className="glass-card" onClick={() => setTab(k)} style={{ padding: '12px 16px', borderTop: `3px solid ${c}`, cursor: 'pointer', outline: tab === k ? `2px solid ${c}40` : 'none' }}>
            <div style={{ fontSize: 26, fontWeight: 900, color: c, lineHeight: 1.1 }}>{counts[k]}</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>{k === 'All' ? 'Total' : k}</div>
            <div style={{ fontSize: 11, color: '#94A3B8' }}>{sub}</div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 9 }}>
          {(['Pending', 'Approved', 'Rejected', 'All'] as const).map(k => (
            <button key={k} onClick={() => setTab(k)} style={{ padding: '6px 14px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700,
              background: tab === k ? '#fff' : 'transparent', color: tab === k ? '#1E293B' : '#64748B', boxShadow: tab === k ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>
              {k} <span style={{ color: '#94A3B8' }}>{counts[k]}</span>
            </button>
          ))}
        </div>
        <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 5 }}>
          <input type="checkbox" checked={mine} onChange={e => setMine(e.target.checked)}/> My requests only
        </label>
        <div style={{ position: 'relative', marginLeft: 'auto', minWidth: 240 }}>
          <Search size={13} style={{ position: 'absolute', left: 10, top: 10, color: '#94A3B8' }}/>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search MR no., employee, item, area…" style={{ ...inp, paddingLeft: 28, height: 34, padding: '0 10px 0 28px' }}/>
        </div>
      </div>

      {done && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderRadius: 10, background: '#F0FDF4', border: '1px solid #86EFAC', color: '#15803D', fontSize: 13 }}>
          <CheckCircle2 size={16}/> <span><b>{done.rfqNo}</b> created as Draft from {done.count} material request{done.count > 1 ? 's' : ''}. Add vendors and send it from the RFQ page.</span>
          <button className="btn-primary" onClick={() => navigate('/purchase/rfq')} style={{ marginLeft: 'auto', fontSize: 12, padding: '5px 12px' }}>Open RFQ page</button>
          <button onClick={() => setDone(null)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#15803D' }}><X size={15}/></button>
        </div>
      )}
      {isManager && sel.size > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', borderRadius: 10, background: '#EEF2FF', border: '1px solid #C7D2FE', fontSize: 13, color: '#3730A3' }}>
          <Layers size={15}/> <b>{sel.size}</b> approved request{sel.size > 1 ? 's' : ''} selected — same items are combined into one RFQ line
          <button onClick={() => setSel(new Set())} style={{ marginLeft: 'auto', fontSize: 12, border: 'none', background: 'none', color: '#4F46E5', cursor: 'pointer', fontWeight: 700 }}>Clear</button>
          <button className="btn-primary" onClick={() => openGenerate([...sel])} style={{ fontSize: 12, padding: '6px 14px', display: 'flex', alignItems: 'center', gap: 5 }}><FileText size={13}/> Generate RFQ</button>
        </div>
      )}

      {/* Table */}
      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        {loading ? <div style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>Loading…</div>
        : error ? <div style={{ padding: 32, textAlign: 'center', color: '#B91C1C' }}>{error}</div>
        : (
          <table className="data-table" style={{ fontSize: 12, minWidth: 1100, tableLayout: 'fixed', width: '100%' }}>
            <colgroup>
              <col style={{ width: isManager ? 48 : 28 }}/><col style={{ width: 125 }}/><col/><col style={{ width: 80 }}/><col style={{ width: 110 }}/>
              <col style={{ width: 95 }}/><col style={{ width: 75 }}/><col style={{ width: 180 }}/><col style={{ width: 110 }}/><col style={{ width: 200 }}/>
            </colgroup>
            <thead><tr>
              <th></th><th>MR No. / Date</th><th>Item &amp; Specification</th><th style={{ textAlign: 'center' }}>Qty</th><th>Area</th>
              <th>Required by</th><th>Priority</th><th>Employee</th><th>Status</th><th>Action / Comment</th>
            </tr></thead>
            <tbody>
              {shown.map(r => {
                const st = STATUS_STYLE[r.status]; const isOpen = open === r.id;
                const overdue = r.status === 'Pending' && r.requiredBy && r.requiredBy < todayIso();
                return (
                  <Fragment key={r.id}>
                    <tr style={{ background: isOpen ? '#F8FAFC' : undefined }}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {canRfq(r) && <input type="checkbox" title="Select for RFQ" checked={sel.has(r.id)} onChange={() => toggleSel(r.id)} style={{ marginRight: 4, verticalAlign: 'middle', cursor: 'pointer' }}/>}
                        <button onClick={() => setOpen(isOpen ? null : r.id)} title="History" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94A3B8', padding: 0, verticalAlign: 'middle' }}>{isOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</button></td>
                      <td><div style={{ fontWeight: 800, color: '#4F46E5', fontFamily: 'monospace', whiteSpace: 'nowrap', fontSize: 12 }}>{r.mrNo}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{fmtD(r.createdAt)}</div></td>
                      <td style={{ wordBreak: 'break-word' }}>
                        {r.category && <span style={{ display: 'inline-block', fontSize: 10, fontWeight: 700, color: '#B45309', background: '#FEF3C7', borderRadius: 4, padding: '0 5px', marginBottom: 2 }}>{r.category}</span>}
                        <div style={{ fontWeight: 700, color: '#1E293B' }}>{r.itemDescription}{r.make && <span style={{ fontWeight: 500, color: '#64748B' }}> · {r.make}</span>}</div>
                        {r.specification && <div style={{ fontSize: 11, color: '#64748B' }}>{r.specification}</div>}
                        {r.purpose && <div style={{ fontSize: 11, color: '#94A3B8', fontStyle: 'italic' }}>Reason: {r.purpose}</div>}
                      </td>
                      <td style={{ textAlign: 'center', fontWeight: 800, color: '#1E293B' }}>{r.quantity} <span style={{ fontWeight: 500, color: '#64748B' }}>{r.unit}</span></td>
                      <td style={{ color: '#475569' }}>{r.area || 'Nil'}</td>
                      <td style={{ color: overdue ? '#DC2626' : '#475569', fontWeight: overdue ? 700 : 400 }}>{fmtD(r.requiredBy)}</td>
                      <td><span style={{ fontWeight: 700, color: PRIO_COLOR[r.priority] || '#64748B' }}>{r.priority}</span></td>
                      <td style={{ overflow: 'hidden' }} title={`Raised by ${r.requestedBy}`}>
                        {r.employeeName ? <>
                          <div style={{ fontWeight: 700, color: '#1E293B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.employeeName}</div>
                          <div style={{ fontSize: 11, color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{[r.employeeEmpId, empById(r.employeeEmpId || '')?.designation].filter(Boolean).join(' · ')}</div>
                          {nameKey(r.employeeName) !== nameKey(nameOnly(r.requestedBy)) && <div style={{ fontSize: 10, color: '#94A3B8' }}>raised by {nameOnly(r.requestedBy)}</div>}
                        </> : <div style={{ color: '#334155' }}>{nameOnly(r.requestedBy)}</div>}
                      </td>
                      <td><span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: st.bg, color: st.tc }}>{st.icon}{r.status}</span>
                        {r.status === 'Approved' && (r.rfqNo
                          ? <div title={`RFQ generated ${fmtD(r.rfqAt)}`} style={{ marginTop: 4, fontSize: 11, fontWeight: 800, color: '#4F46E5', fontFamily: 'monospace' }}>→ {r.rfqNo}</div>
                          : <div style={{ marginTop: 4, fontSize: 10, fontWeight: 700, color: '#B45309' }}>RFQ not raised</div>)}</td>
                      <td>
                        {r.status === 'Pending' ? (
                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                            {isManager && <>
                              <button onClick={() => setDecide({ mr: r, decision: 'Approved', comment: '' })} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #86EFAC', background: '#F0FDF4', color: '#15803D', fontWeight: 700, fontSize: 11, cursor: 'pointer' }}>✓ Approve</button>
                              <button onClick={() => setDecide({ mr: r, decision: 'Rejected', comment: '' })} style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#B91C1C', fontWeight: 700, fontSize: 11, cursor: 'pointer' }}>✕ Reject</button>
                            </>}
                            {(isManager || isMine(r)) && <>
                              {!selfOnly && <button title="Edit" onClick={() => { setEditId(r.id); setForm({ employeeName: r.employeeName || '', employeeEmpId: r.employeeEmpId || '', category: r.category || '', itemDescription: r.itemDescription, make: r.make || '', specification: r.specification, quantity: String(r.quantity), unit: r.unit, area: r.area, requiredBy: r.requiredBy, priority: r.priority, purpose: r.purpose, relatedJob: r.relatedJob }); }} style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid #E2E8F0', background: '#fff', color: '#64748B', cursor: 'pointer' }}><Edit2 size={12}/></button>}
                              {isMine(r) && <button title="Cancel request" onClick={() => cancel(r)} style={{ padding: '4px 7px', borderRadius: 6, border: '1px solid #E2E8F0', background: '#fff', color: '#64748B', cursor: 'pointer' }}><Ban size={12}/></button>}
                            </>}
                            {!isManager && !isMine(r) && <span style={{ color: '#94A3B8' }}>Waiting for approval</span>}
                          </div>
                        ) : (
                          <div>
                            {r.decisionComment && <div style={{ color: '#334155', wordBreak: 'break-word' }}>“{r.decisionComment}”</div>}
                            <div style={{ fontSize: 11, color: '#94A3B8' }}>{r.status === 'Cancelled' ? 'Cancelled' : `${nameOnly(r.decisionBy)} · ${fmtD(r.decisionAt)}`}</div>
                            {canRfq(r) && (() => { const twins = sameItem(r); return (
                              <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', margin: '4px 0' }}>
                                <button onClick={() => openGenerate([r.id])} style={{ padding: '4px 9px', borderRadius: 6, border: '1px solid #C7D2FE', background: '#EEF2FF', color: '#4338CA', fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}><FileText size={11}/> Generate RFQ</button>
                                {twins.length > 0 && <button title={`Also requested in ${twins.map(t => t.mrNo).join(', ')}`} onClick={() => openGenerate([r.id, ...twins.map(t => t.id)])} style={{ padding: '4px 9px', borderRadius: 6, border: '1px solid #FCD34D', background: '#FFFBEB', color: '#B45309', fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 }}><Layers size={11}/> Combine {twins.length + 1} requests</button>}
                              </div>); })()}
                            {isManager && <button title="Delete" onClick={() => remove(r)} style={{ marginTop: 3, padding: '2px 6px', borderRadius: 5, border: '1px solid #FECACA', background: '#fff', color: '#DC2626', cursor: 'pointer' }}><Trash2 size={11}/></button>}
                          </div>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr><td></td><td colSpan={9} style={{ background: '#F8FAFC', padding: '8px 12px' }}>
                        <div style={{ fontSize: 11, fontWeight: 800, color: '#475569', marginBottom: 4 }}>History</div>
                        {(r.history || []).slice().reverse().map((h, i) => (
                          <div key={i} style={{ fontSize: 12, color: '#334155', padding: '2px 0' }}>
                            <span style={{ color: '#94A3B8', display: 'inline-block', minWidth: 130 }}>{fmtDT(h.at)}</span>
                            <b style={{ color: STATUS_STYLE[h.action]?.tc || '#334155' }}>{h.action}</b> by {nameOnly(h.by)}{h.comment ? ` — “${h.comment}”` : ''}
                          </div>
                        ))}
                        {r.relatedJob && <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>Related job: {r.relatedJob}</div>}
                      </td></tr>
                    )}
                  </Fragment>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={10} style={{ padding: 32, textAlign: 'center', color: '#94A3B8' }}>{tab === 'Pending' ? 'No requests waiting for approval.' : 'No material requests here.'}</td></tr>}
            </tbody>
          </table>
        )}
      </div>

      {/* New / edit request */}
      {form && (
        <div className="modal-overlay" onClick={() => !saving && setForm(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(640px, 94vw)', padding: 22, maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 14 }}>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>{editId ? 'Edit Material Request' : 'New Material Request'}</div>
              <button onClick={() => setForm(null)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Employee (who needs the material) *</span>
                <select style={{ ...inp, ...(selfOnly ? { background: '#F1F5F9', cursor: 'not-allowed' } : {}) }} data-mr-employee disabled={selfOnly} title={selfOnly ? 'A request you raise is for yourself' : undefined} value={form.employeeEmpId || (form.employeeName ? `name:${form.employeeName}` : '')}
                  onChange={e => { const emp = empById(e.target.value); setForm(f => f ? { ...f, employeeEmpId: emp?.empId || '', employeeName: emp?.name || '' } : f); }}>
                  <option value="">Select employee</option>
                  {form.employeeName && !form.employeeEmpId && <option value={`name:${form.employeeName}`}>{form.employeeName}</option>}
                  {activeEmps.map(e => <option key={e.id} value={e.empId}>{e.name} — {e.designation || 'Employee'} ({e.empId})</option>)}
                </select></label>
              <div style={{ gridColumn: '1 / -1', fontSize: 11, fontWeight: 800, color: '#DC2626', borderBottom: '1px solid #FECACA', paddingBottom: 3, marginTop: 2 }}>Technical specification <span style={{ fontWeight: 500, color: '#94A3B8' }}>— same as the RFQ line</span></div>
              <label><span style={lbl}>Category</span>
                <input style={inp} list="mr-categories" value={form.category} onChange={e => setF('category', e.target.value)} placeholder="e.g. Electrical"/>
                <datalist id="mr-categories">{RFQ_CATEGORIES.map(c => <option key={c} value={c}/>)}</datalist></label>
              <label><span style={lbl}>Make</span>
                <input style={inp} value={form.make} onChange={e => setF('make', e.target.value)} placeholder="e.g. Siemens / ABB / any"/></label>
              <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Item description *</span>
                <input style={inp} autoFocus value={form.itemDescription} onChange={e => setF('itemDescription', e.target.value)} placeholder="e.g. Contactor 3-pole 40A"/></label>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                <label><span style={lbl}>Quantity *</span><input style={inp} type="number" min={0} value={form.quantity} onChange={e => setF('quantity', e.target.value)}/></label>
                <label><span style={lbl}>Unit</span><select style={inp} value={form.unit} onChange={e => setF('unit', e.target.value)}>{(UNITS.includes(form.unit) ? UNITS : [form.unit, ...UNITS]).map(u => <option key={u}>{u}</option>)}</select></label>
              </div>
              <label><span style={lbl}>Critical remarks / details</span>
                <input style={inp} value={form.specification} onChange={e => setF('specification', e.target.value)} placeholder="Part no., rating, e.g. 3RT2026-1AP00, 230V coil"/></label>
              <div style={{ gridColumn: '1 / -1', fontSize: 11, fontWeight: 800, color: '#16A34A', borderBottom: '1px solid #BBF7D0', paddingBottom: 3, marginTop: 2 }}>Requirement</div>
              <label><span style={lbl}>Area / location</span>
                <select style={inp} value={form.area} onChange={e => setF('area', e.target.value)}><option value="">Select area</option>{AREAS.map(a => <option key={a}>{a}</option>)}</select></label>
              <label><span style={lbl}>Required by</span><input style={inp} type="date" min={todayIso()} value={form.requiredBy} onChange={e => setF('requiredBy', e.target.value)}/></label>
              <label><span style={lbl}>Priority</span>
                <select style={inp} value={form.priority} onChange={e => setF('priority', e.target.value)}>{PRIORITIES.map(p => <option key={p}>{p}</option>)}</select></label>
              <label><span style={lbl}>Related job (optional)</span>
                <input style={inp} value={form.relatedJob} onChange={e => setF('relatedJob', e.target.value)} placeholder="e.g. JOB-2026-145"/></label>
              <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Reason / purpose *</span>
                <textarea rows={3} style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} value={form.purpose} onChange={e => setF('purpose', e.target.value)} placeholder="Why is it needed? e.g. Lehr fan contactor burnt, no spare in store"/></label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn-secondary" onClick={() => setForm(null)} disabled={saving} style={{ fontSize: 13 }}>Cancel</button>
              <button className="btn-primary" onClick={saveForm} disabled={saving} style={{ fontSize: 13 }}>{saving ? 'Saving…' : editId ? 'Save changes' : 'Submit request'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Generate RFQ from approved requests — Manager / Deputy */}
      {gen && (
        <div className="modal-overlay" onClick={() => !saving && setGen(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(980px, 96vw)', padding: 22, maxHeight: '92vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B', display: 'flex', alignItems: 'center', gap: 7 }}><FileText size={18} color="#4F46E5"/> Generate RFQ</div>
              <button onClick={() => setGen(null)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button>
            </div>
            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>
              From {gen.ids.length} approved request{gen.ids.length > 1 ? 's' : ''}: {list.filter(r => gen.ids.includes(r.id)).map(r => r.mrNo).sort().join(', ')} · the RFQ is saved as <b>Draft</b> with the next RFQ number.
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr', gap: 10 }}>
              <label style={{ gridColumn: '1 / 2' }}><span style={lbl}>Subject *</span><input style={inp} value={gen.subject} onChange={e => setGen(g => g && { ...g, subject: e.target.value })}/></label>
              <label><span style={lbl}>Required by</span><input style={inp} type="date" value={gen.requiredBy} onChange={e => setGen(g => g && { ...g, requiredBy: e.target.value })}/></label>
              <label><span style={lbl}>Est. budget (AED)</span><input style={inp} type="number" min={0} value={gen.estimatedBudget} onChange={e => setGen(g => g && { ...g, estimatedBudget: e.target.value })} placeholder="optional"/></label>
              <label><span style={lbl}>1 · Purpose of the RFQ</span><input style={inp} value={gen.purposeOfRFQ} onChange={e => setGen(g => g && { ...g, purposeOfRFQ: e.target.value })}/></label>
              <label style={{ gridColumn: '2 / 4' }}><span style={lbl}>2 · Scope of work</span><input style={inp} value={gen.scopeOfWork} onChange={e => setGen(g => g && { ...g, scopeOfWork: e.target.value })}/></label>
              <label><span style={lbl}>Contact person</span><input style={inp} value={gen.contactPerson} onChange={e => setGen(g => g && { ...g, contactPerson: e.target.value })}/></label>
              <label><span style={lbl}>Email</span><input style={inp} value={gen.contactEmail} onChange={e => setGen(g => g && { ...g, contactEmail: e.target.value })}/></label>
              <label><span style={lbl}>Phone</span><input style={inp} value={gen.contactPhone} onChange={e => setGen(g => g && { ...g, contactPhone: e.target.value })}/></label>
              <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Vendor(s) to send RFQ</span><input style={inp} value={gen.vendors} onChange={e => setGen(g => g && { ...g, vendors: e.target.value })} placeholder="optional — can be added later on the RFQ page"/></label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0 6px' }}>
              <div style={{ fontSize: 12, fontWeight: 800, color: '#DC2626' }}>Technical specifications ({gen.lines.length} line{gen.lines.length > 1 ? 's' : ''})</div>
              <label style={{ marginLeft: 'auto', fontSize: 12, color: '#334155', display: 'flex', alignItems: 'center', gap: 5, fontWeight: 600 }}>
                <input type="checkbox" checked={gen.combine} onChange={e => setCombine(e.target.checked)}/> Combine same item (description + make + unit) into one line
              </label>
            </div>
            <div style={{ border: '1px solid #E2E8F0', borderRadius: 8, overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, minWidth: 860 }}>
                <thead><tr style={{ background: '#F1F5F9' }}>
                  {['Sl.', 'Category', 'Item description', 'Make', 'Qty', 'Unit', 'Critical remarks / details', 'From'].map(h => <th key={h} style={{ padding: '7px 6px', textAlign: 'left', fontSize: 11, color: '#475569', fontWeight: 700 }}>{h}</th>)}
                </tr></thead>
                <tbody>
                  {gen.lines.map((l, i) => {
                    const c: React.CSSProperties = { ...inp, padding: '5px 6px', fontSize: 12 };
                    return (
                      <tr key={i} style={{ borderTop: '1px solid #F1F5F9', background: l.mrNos.length > 1 ? '#FFFBEB' : undefined }}>
                        <td style={{ padding: '4px 6px', color: '#64748B', width: 30 }}>{i + 1}</td>
                        <td style={{ padding: 3, width: 120 }}><input style={c} list="mr-categories" value={l.category} onChange={e => setLine(i, 'category', e.target.value)}/></td>
                        <td style={{ padding: 3 }}><input style={c} value={l.description} onChange={e => setLine(i, 'description', e.target.value)}/></td>
                        <td style={{ padding: 3, width: 100 }}><input style={c} value={l.make} onChange={e => setLine(i, 'make', e.target.value)}/></td>
                        <td style={{ padding: 3, width: 64 }}><input style={c} type="number" min={0} value={l.quantity} onChange={e => setLine(i, 'quantity', e.target.value)}/></td>
                        <td style={{ padding: 3, width: 78 }}><select style={c} value={l.unit} onChange={e => setLine(i, 'unit', e.target.value)}>{(UNITS.includes(l.unit) ? UNITS : [l.unit, ...UNITS]).map(u => <option key={u}>{u}</option>)}</select></td>
                        <td style={{ padding: 3 }}><input style={c} value={l.criticalRemarks} onChange={e => setLine(i, 'criticalRemarks', e.target.value)}/></td>
                        <td style={{ padding: '4px 6px', width: 110, fontSize: 11, color: l.mrNos.length > 1 ? '#B45309' : '#64748B', fontWeight: l.mrNos.length > 1 ? 700 : 500 }}>
                          {l.mrNos.length > 1 && <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}><Layers size={11}/> {l.mrNos.length} combined</div>}
                          {l.mrNos.map(n => <div key={n} style={{ fontFamily: 'monospace' }}>{n}</div>)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <datalist id="mr-categories">{RFQ_CATEGORIES.map(c => <option key={c} value={c}/>)}</datalist>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn-secondary" onClick={() => setGen(null)} disabled={saving} style={{ fontSize: 13 }}>Cancel</button>
              <button className="btn-primary" onClick={generateRfq} disabled={saving} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><FileText size={14}/>{saving ? 'Generating…' : 'Generate RFQ'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Approve / reject with comment */}
      {decide && (
        <div className="modal-overlay" onClick={() => !saving && setDecide(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(520px, 94vw)', padding: 22 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: decide.decision === 'Approved' ? '#15803D' : '#B91C1C', marginBottom: 4 }}>
              {decide.decision === 'Approved' ? '✓ Approve' : '✕ Reject'} {decide.mr.mrNo}
            </div>
            <div style={{ fontSize: 13, color: '#334155', marginBottom: 12 }}>
              <b>{decide.mr.itemDescription}</b> — {decide.mr.quantity} {decide.mr.unit} · for {decide.mr.employeeName || nameOnly(decide.mr.requestedBy)}
              {decide.mr.purpose && <div style={{ fontSize: 12, color: '#64748B', marginTop: 4 }}>Reason: {decide.mr.purpose}</div>}
            </div>
            <label><span style={lbl}>Comment {decide.decision === 'Rejected' ? '* (required)' : '(optional)'}</span>
              <textarea rows={3} autoFocus style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} value={decide.comment}
                onChange={e => setDecide(d => d ? { ...d, comment: e.target.value } : d)}
                placeholder={decide.decision === 'Approved' ? 'e.g. Approved — raise RFQ with 2 quotations' : 'e.g. Use the spare from Furnace panel store'}/></label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button className="btn-secondary" onClick={() => setDecide(null)} disabled={saving} style={{ fontSize: 13 }}>Cancel</button>
              <button onClick={saveDecision} disabled={saving} style={{ fontSize: 13, padding: '8px 16px', borderRadius: 8, border: 'none', cursor: 'pointer', fontWeight: 700, color: '#fff', background: decide.decision === 'Approved' ? '#16A34A' : '#DC2626' }}>
                {saving ? 'Saving…' : decide.decision === 'Approved' ? 'Approve' : 'Reject'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

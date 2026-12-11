import { useEffect, useMemo, useState, Fragment } from 'react';
import { UserCheck, Search, ShieldAlert, Printer, X, Hammer, LogOut, Trash2, ChevronDown, ChevronRight, AlertTriangle, Download, PackagePlus, ClipboardCheck, Undo2 } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useEmployees } from '../context/EmployeeContext';
import { TOOL_STORE_PLACES, type Tool } from '../config/tools';
import { byHierarchy } from '../utils/designationRank';
import { printReport } from '../utils/reportSignature';

// Tool custody: which tools each employee holds (permanent shift kit + temporary issues),
// damage / replacement slips (approved by Manager / Deputy) and clearance when an employee resigns or leaves.

interface Hist { action: string; by: string; at: string; comment: string; }
interface Loan {
  id: string; loanNo: string; toolId: string; toolCode: string; toolName: string; quantity: number; accessories: string; conditionOut: string;
  issuedToType: string; issuedToName: string; issuedToEmpId: string; issuedByName: string; purpose: string; workLocation: string;
  issueDate: string; expectedReturn: string; handover?: string; shift?: string; status: string; returnDate?: string; conditionIn?: string; clearanceNo?: string; damageReportNo?: string;
}
interface Damage {
  id: string; reportNo: string; loanId: string; loanNo: string; toolId: string; toolCode: string; toolName: string; quantity: number;
  employeeName: string; employeeEmpId: string; damageDate: string; cause: string; description: string; workLocation: string; replacementNeeded: boolean;
  status: 'Pending' | 'Approved' | 'Replaced' | 'Closed' | 'Rejected'; decidedBy: string; decidedAt: string; decisionComment: string; disposition: string;
  replacementToolCode: string; replacementToolName: string; replacementLoanNo: string; replacedAt: string; raisedBy: string; raisedById: string; history: Hist[]; createdAt: string;
}
interface Clearance {
  id: string; clearanceNo: string; employeeName: string; employeeEmpId: string; reason: string; lastWorkingDay: string; clearanceDate: string;
  receivedByName: string; inspectedByName: string; storageLocation: string; result: string; remarks: string; recordedBy: string; createdAt: string;
  items: { loanNo: string; toolCode: string; toolName: string; quantity: number; handover: string; conditionIn: string; quantityReturned: number; remarks: string }[];
}

const CAUSES = ['Normal wear & tear', 'Accidental damage', 'Electrical fault / burnt', 'Misuse', 'Lost / stolen', 'Other'];
const REASONS = ['Resignation', 'Termination', 'Transfer', 'End of contract', 'Long leave / vacation', 'Other'];
const COND_IN = ['Good', 'Needs repair', 'Damaged', 'Missing parts', 'Lost'];
const COND_COLOR: Record<string, string> = { Good: '#15803D', 'Needs repair': '#B45309', Damaged: '#DC2626', 'Missing parts': '#C2410C', Lost: '#7F1D1D' };
const DSTAT: Record<string, { t: string; bg: string; c: string }> = {
  Pending: { t: 'Waiting approval', bg: '#FEF3C7', c: '#B45309' }, Approved: { t: 'Approved — new tool pending', bg: '#DBEAFE', c: '#1D4ED8' },
  Replaced: { t: 'Replaced', bg: '#DCFCE7', c: '#15803D' }, Closed: { t: 'Closed', bg: '#F1F5F9', c: '#475569' }, Rejected: { t: 'Rejected', bg: '#FEE2E2', c: '#B91C1C' },
};

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => iso(new Date());
const daysBetween = (a: string, b: string) => Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000);
const fmtD = (s?: string) => { if (!s) return '—'; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };
const fmtDT = (s?: string) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const nameOnly = (s: string) => (s || '').replace(/\s*\(.*\)$/, '');
const nameKey = (s: string) => (s || '').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/, '').replace(/[^a-z]/g, '');
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
const isPerm = (l: { handover?: string }) => l.handover === 'Permanent';
const holderKey = (empId: string, name: string) => empId || `name:${(name || '').trim().toLowerCase()}`;

interface SelfAudit {
  id: string; auditNo: string; employeeName: string; employeeEmpId: string; month: string; auditDate: string; selfDone: boolean; submittedBy: string; submittedById: string;
  status: 'Pending' | 'Approved' | 'Rejected'; decidedBy: string; decidedAt: string; decisionComment: string; createdAt: string;
  items: { loanId: string; loanNo: string; toolCode: string; toolName: string; quantity: number; handover: string; status: 'OK' | 'Damaged' | 'Missing'; remarks: string; damageReportNo: string }[];
}
type Tab = 'custody' | 'audit' | 'damage' | 'clearance';
interface Holder { key: string; name: string; empId: string; loans: Loan[]; designation?: string; empStatus?: string; }
const ASTAT: Record<string, { t: string; bg: string; c: string }> = { Pending: { t: 'Waiting approval', bg: '#FEF3C7', c: '#B45309' }, Approved: { t: 'Approved', bg: '#DCFCE7', c: '#15803D' }, Rejected: { t: 'Rejected — redo', bg: '#FEE2E2', c: '#B91C1C' } };
const AUDIT_OPTS: [string, string, string, string][] = [['OK', 'With me — good', '#15803D', '#F0FDF4'], ['Damaged', 'Damaged', '#B45309', '#FFFBEB'], ['Missing', 'Missing', '#B91C1C', '#FEF2F2']];
const STORE_COND = ['Good', 'Needs repair', 'Damaged', 'Missing parts', 'Lost'];

function printDoc(title: string, body: string) {
  const html = `<html><head><title>${esc(title)}</title><style>
    body{font-family:Arial,sans-serif;font-size:11pt;margin:24px;color:#111} h2{margin:6px 0 2px} .sub{color:#555;font-size:10pt;margin-bottom:12px}
    table{width:100%;border-collapse:collapse;margin-bottom:12px} th,td{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top} th{background:#f1f5f9}
    table.kv th{width:30%} .sig{display:flex;gap:16px;margin-top:40px} .sig div{flex:1;border-top:1px solid #333;padding-top:4px;font-size:10pt;text-align:center}
    .sec{font-weight:bold;margin:14px 0 6px;color:#1e3a8a} .note{font-size:10pt;color:#333;margin:8px 0}
  </style></head><body><img src="${window.location.origin}/logo.svg" style="height:40px" onerror="this.style.display='none'"/>${body}
  <script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
  printReport(html, title);
}

export default function ToolCustody() {
  const { user } = useAuth();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const canWrite = !!user && user.role !== 'guest';
  // Team member / older "User" login: sees only their own tools and may report damage on them (Guest "view all" sees everyone, changes nothing)
  const ownOnly = (user?.baseRole || user?.role) === 'guest' && user?.accessLevel !== 'guest';
  const canReport = canWrite || ownOnly;
  const { employees } = useEmployees();
  const activeEmps = useMemo(() => employees.filter(e => e.status !== 'resigned' && e.status !== 'not_joined').sort((a, b) => a.name.localeCompare(b.name)), [employees]);
  const empOf = (empId: string, name: string) => employees.find(e => (empId && e.empId === empId) || (!empId && nameKey(e.name) === nameKey(name)));
  const me = () => activeEmps.find(e => (!!user?.employeeId && e.empId === user.employeeId)) || activeEmps.find(e => nameKey(e.name) === nameKey(user?.name || ''));
  const isMe = (h: { empId: string; name: string }) => { const m = me(); return !!m && ((!!h.empId && m.empId === h.empId) || nameKey(m.name) === nameKey(h.name)); };
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();

  const [tools, setTools] = useState<Tool[]>([]);
  const [loans, setLoans] = useState<Loan[]>([]);
  const [damages, setDamages] = useState<Damage[]>([]);
  const [clears, setClears] = useState<Clearance[]>([]);
  const [audits, setAudits] = useState<SelfAudit[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('custody');
  const [q, setQ] = useState('');
  // link from Notifications → Team requests: ?tab=damage|audit&q=… opens that tab, searched
  useEffect(() => { const tt = params.get('tab') as Tab | null, qq = params.get('q');
    if (!tt || !['custody', 'audit', 'damage', 'clearance'].includes(tt)) return;
    setTab(tt); if (qq) setQ(qq); setParams({}, { replace: true }); }, [params]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [holdingOnly, setHoldingOnly] = useState(false);
  const [openEmp, setOpenEmp] = useState<string | null>(null);
  const [openRow, setOpenRow] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [raise, setRaise] = useState<{ loanId: string; damageDate: string; cause: string; description: string; workLocation: string; replacementNeeded: boolean } | null>(null);
  const [approve, setApprove] = useState<{ d: Damage; disposition: string; toolId: string; comment: string } | null>(null);
  const [reject, setReject] = useState<{ d: Damage; comment: string } | null>(null);
  const [replace, setReplace] = useState<{ d: Damage; toolId: string } | null>(null);
  const [closeD, setCloseD] = useState<{ d: Damage; comment: string } | null>(null);
  const [clr, setClr] = useState<{ h: Holder; reason: string; lastWorkingDay: string; clearanceDate: string; receivedByName: string; inspectedByName: string; storageLocation: string; remarks: string;
    items: Record<string, { conditionIn: string; remarks: string }> } | null>(null);
  const [sa, setSa] = useState<{ h: Holder; auditDate: string; confirm: boolean; items: Record<string, { status: string; remarks: string }> } | null>(null);
  const [saDec, setSaDec] = useState<{ a: SelfAudit; decision: 'Approved' | 'Rejected'; comment: string } | null>(null);
  const [ret, setRet] = useState<{ l: Loan; returnDate: string; receivedByName: string; inspectedByName: string; conditionIn: string; quantityReturned: string; storageLocation: string; inspectionRemarks: string } | null>(null);

  const load = async () => {
    setLoading(true); setError('');
    // Each list loads on its own: one failed request (e.g. server restarting → 502) must not blank the page.
    // (apiFetch itself waits and retries 502/503/504 while Render wakes up or redeploys)
    const get = (url: string) => apiFetch(url);
    const parts: [string, string, (v: any) => void][] = [['/api/tools', 'Tools Master', setTools], ['/api/tool-loans', 'tool issues', setLoans], ['/api/tool-damage', 'damage slips', setDamages],
      ['/api/tool-clearance', 'clearances', setClears], ['/api/tool-self-audits', 'self-audits', setAudits]];
    const res = await Promise.allSettled(parts.map(([u]) => get(u)));
    const failed: string[] = [];
    res.forEach((r, i) => { if (r.status === 'fulfilled') parts[i][2](Array.isArray(r.value) ? r.value : []); else failed.push(parts[i][1]); });
    if (failed.length) setError(failed.length === parts.length ? 'Could not reach the server — it may be starting up. Wait a moment and press Retry.' : `Could not load: ${failed.join(', ')}. The rest is shown — press Retry.`);
    setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const openLoans = useMemo(() => loans.filter(l => l.status === 'Issued' && (l.issuedToType || 'Employee') === 'Employee'), [loans]);
  const openRaise = (loanId = '') => {
    const l = loans.find(x => x.id === loanId);
    setRaise({ loanId, damageDate: todayIso(), cause: '', description: '', workLocation: l?.workLocation || '', replacementNeeded: true });
  };
  // ?damage=<loanId> from the Tools Log opens the damage slip for that tool
  useEffect(() => {
    if (loading) return;
    const d = params.get('damage');
    if (d && canReport) { openRaise(openLoans.some(l => l.id === d) ? d : ''); setTab('damage'); }
    if (d) setParams({}, { replace: true });
  }, [loading]);   // eslint-disable-line react-hooks/exhaustive-deps

  const holders = useMemo(() => {
    const m = new Map<string, Holder>();
    for (const l of openLoans) {
      const e = empOf(l.issuedToEmpId, l.issuedToName);
      const k = e ? holderKey(e.empId, e.name) : holderKey(l.issuedToEmpId, l.issuedToName);
      if (!m.has(k)) m.set(k, { key: k, name: e?.name || l.issuedToName, empId: e?.empId || l.issuedToEmpId, designation: e?.designation, empStatus: e?.status, loans: [] });
      m.get(k)!.loans.push(l);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [openLoans, employees]);   // eslint-disable-line react-hooks/exhaustive-deps
  // Everyone from the employee profile list (active) + anyone else still holding tools (resigned, not in the list)
  const people = useMemo(() => {
    const m = new Map<string, Holder>(holders.map(h => [h.key, h]));
    for (const e of activeEmps) { const k = holderKey(e.empId, e.name); if (!m.has(k)) m.set(k, { key: k, name: e.name, empId: e.empId, designation: e.designation, empStatus: e.status, loans: [] }); }
    // same order as the employee profile list (hierarchy, then experience); people not in the active list (resigned / outside) at the end
    const pos = new Map([...activeEmps].sort(byHierarchy).map((e, i) => [holderKey(e.empId, e.name), i]));
    return [...m.values()].sort((a, b) => (pos.get(a.key) ?? 1e6) - (pos.get(b.key) ?? 1e6) || a.name.localeCompare(b.name));
  }, [holders, activeEmps]);
  const auditsOf = (h: { empId: string; name: string }) => audits.filter(a => holderKey(a.employeeEmpId, a.employeeName) === holderKey(h.empId, h.name) || (!a.employeeEmpId && nameKey(a.employeeName) === nameKey(h.name)));
  const thisMonth = todayIso().slice(0, 7);
  const auditState = (h: Holder) => {
    const a = auditsOf(h).filter(x => x.month === thisMonth && x.status !== 'Rejected')[0];
    if (a) return a.status === 'Approved' ? { t: `Self-audit ✓ ${fmtD(a.auditDate)}`, bg: '#DCFCE7', c: '#15803D', a } : { t: 'Self-audit waiting approval', bg: '#FEF3C7', c: '#B45309', a };
    return h.loans.length ? { t: `Self-audit due (${new Date().toLocaleString('en-GB', { month: 'short' })})`, bg: '#FFEDD5', c: '#C2410C', a: undefined } : null;
  };
  const damagesOf = (h: { empId: string; name: string }) => damages.filter(d => holderKey(d.employeeEmpId, d.employeeName) === holderKey(h.empId, h.name));
  const resignedHolders = holders.filter(h => h.empStatus === 'resigned');

  const stats = useMemo(() => ({
    holders: holders.length,
    perm: openLoans.filter(isPerm).length,
    temp: openLoans.filter(l => !isPerm(l)).length,
    pending: damages.filter(d => d.status === 'Pending').length,
    awaitingNew: damages.filter(d => d.status === 'Approved').length,
    damagedYear: damages.filter(d => d.status !== 'Rejected' && (d.damageDate || '').startsWith(todayIso().slice(0, 4))).length,
    auditPending: audits.filter(a => a.status === 'Pending').length,
    auditDue: holders.filter(h => !audits.some(a => a.month === thisMonth && a.status !== 'Rejected' && holderKey(a.employeeEmpId, a.employeeName) === h.key)).length,
  }), [holders, openLoans, damages, audits, thisMonth]);

  const shownHolders = useMemo(() => {
    const t = q.trim().toLowerCase();
    return people.filter(h => (!ownOnly || isMe(h)) && (!holdingOnly || h.loans.length) && (!t || `${h.name} ${h.empId} ${h.designation || ''} ${h.loans.map(l => `${l.toolCode} ${l.toolName} ${l.shift || ''}`).join(' ')}`.toLowerCase().includes(t)));   // keeps the hierarchy order of `people`
  }, [people, q, holdingOnly]);   // eslint-disable-line react-hooks/exhaustive-deps
  const shownAudits = useMemo(() => {
    const t = q.trim().toLowerCase();
    return audits.filter(a => !t || `${a.auditNo} ${a.employeeName} ${a.employeeEmpId} ${a.items.map(i => i.toolName).join(' ')}`.toLowerCase().includes(t))
      .sort((a, b) => Number(b.status === 'Pending') - Number(a.status === 'Pending') || b.createdAt.localeCompare(a.createdAt));
  }, [audits, q]);
  const shownDamages = useMemo(() => {
    const t = q.trim().toLowerCase();
    const rank = (s: string) => ['Pending', 'Approved'].includes(s) ? 0 : 1;
    return damages.filter(d => !t || `${d.reportNo} ${d.toolCode} ${d.toolName} ${d.employeeName} ${d.cause} ${d.description} ${d.replacementToolName}`.toLowerCase().includes(t))
      .sort((a, b) => rank(a.status) - rank(b.status) || b.createdAt.localeCompare(a.createdAt));
  }, [damages, q]);
  const shownClears = useMemo(() => {
    const t = q.trim().toLowerCase();
    return clears.filter(c => !t || `${c.clearanceNo} ${c.employeeName} ${c.employeeEmpId} ${c.reason} ${c.items.map(i => i.toolName).join(' ')}`.toLowerCase().includes(t));
  }, [clears, q]);

  const goodTools = tools.filter(t => t.condition === 'Good' && t.available > 0);
  const suggest = (d: Damage) => {
    const old = tools.find(t => t.id === d.toolId);
    const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length > 2));
    const ow = words(d.toolName);
    const score = (t: Tool) => (old && t.category === old.category ? 2 : 0) + [...words(t.name)].filter(w => ow.has(w)).length;
    return goodTools.filter(t => t.id !== d.toolId).sort((a, b) => score(b) - score(a));
  };

  // ── actions ──
  const call = async (fn: () => Promise<void>) => { setSaving(true); try { await fn(); } catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); } };
  const saveRaise = () => raise && call(async () => {
    if (!raise.loanId) return alert('Select the tool that is damaged.');
    if (!raise.cause) return alert('Select the cause.');
    if (!raise.description.trim()) return alert('Describe the damage.');
    const d = await apiFetch('/api/tool-damage', { method: 'POST', body: JSON.stringify(raise) });
    setDamages(x => [d, ...x]); setRaise(null); setTab('damage');
  });
  const saveApprove = () => approve && call(async () => {
    if (approve.d.cause !== 'Lost / stolen' && !approve.disposition) return alert('Choose: send for repair or scrap.');
    const r = await apiFetch(`/api/tool-damage/${approve.d.id}/decision`, { method: 'POST', body: JSON.stringify({ decision: 'Approved', disposition: approve.disposition, replacementToolId: approve.toolId, comment: approve.comment.trim() }) });
    if (r.warning) alert(r.warning);
    setApprove(null); await load();
  });
  const saveReject = () => reject && call(async () => {
    if (!reject.comment.trim()) return alert('Give a reason.');
    const r = await apiFetch(`/api/tool-damage/${reject.d.id}/decision`, { method: 'POST', body: JSON.stringify({ decision: 'Rejected', comment: reject.comment.trim() }) });
    setDamages(x => x.map(d => d.id === r.id ? r : d)); setReject(null);
  });
  const saveReplace = () => replace && call(async () => {
    if (!replace.toolId) return alert('Select the new tool.');
    await apiFetch(`/api/tool-damage/${replace.d.id}/replace`, { method: 'POST', body: JSON.stringify({ toolId: replace.toolId }) });
    setReplace(null); await load();
  });
  const saveClose = () => closeD && call(async () => {
    if (!closeD.comment.trim()) return alert('Give a reason.');
    const r = await apiFetch(`/api/tool-damage/${closeD.d.id}/close`, { method: 'POST', body: JSON.stringify({ comment: closeD.comment.trim() }) });
    setDamages(x => x.map(d => d.id === r.id ? r : d)); setCloseD(null);
  });
  const delDamage = (d: Damage) => window.confirm(`Delete damage slip ${d.reportNo}?`) && call(async () => {
    await apiFetch(`/api/tool-damage/${d.id}`, { method: 'DELETE' }); setDamages(x => x.filter(y => y.id !== d.id));
  });
  const openClearance = (h: Holder) => {
    const e = empOf(h.empId, h.name); const m = me();
    const all = holders.find(x => x.key === h.key) || h;
    setClr({ h: all, reason: e?.status === 'resigned' ? 'Resignation' : 'Resignation', lastWorkingDay: todayIso(), clearanceDate: todayIso(), receivedByName: m?.name || user?.name || '',
      inspectedByName: m?.name || user?.name || '', storageLocation: 'E&I Store', remarks: '', items: Object.fromEntries(all.loans.map(l => [l.id, { conditionIn: 'Good', remarks: '' }])) });
  };
  const saveClearance = () => clr && call(async () => {
    const bad = clr.h.loans.find(l => clr.items[l.id].conditionIn !== 'Good' && !clr.items[l.id].remarks.trim());
    if (bad) return alert(`Describe the problem with ${bad.toolName}.`);
    if (!clr.receivedByName || !clr.inspectedByName) return alert('Select who received and who inspected the tools.');
    if (!window.confirm(`Record clearance for ${clr.h.name}: ${clr.h.loans.length} tool(s) handed back?`)) return;
    const c = await apiFetch('/api/tool-clearance', { method: 'POST', body: JSON.stringify({
      employeeEmpId: clr.h.empId, employeeName: clr.h.name, reason: clr.reason, lastWorkingDay: clr.lastWorkingDay, clearanceDate: clr.clearanceDate,
      receivedByName: clr.receivedByName, inspectedByName: clr.inspectedByName, storageLocation: clr.storageLocation, remarks: clr.remarks,
      items: clr.h.loans.map(l => ({ loanId: l.id, conditionIn: clr.items[l.id].conditionIn, remarks: clr.items[l.id].remarks.trim() })),
    }) });
    setClr(null); await load(); setTab('clearance'); printClearance(c);
  });
  const delClearance = (c: Clearance) => window.confirm(`Delete clearance record ${c.clearanceNo}? (The tool returns stay in the Tools Log.)`) && call(async () => {
    await apiFetch(`/api/tool-clearance/${c.id}`, { method: 'DELETE' }); setClears(x => x.filter(y => y.id !== c.id));
  });

  const openSelfAudit = (h: Holder) => setSa({ h, auditDate: todayIso(), confirm: false, items: Object.fromEntries(h.loans.map(l => [l.id, { status: '', remarks: '' }])) });
  const saveSelfAudit = () => sa && call(async () => {
    const miss = sa.h.loans.find(l => !sa.items[l.id].status); if (miss) return alert(`Mark ${miss.toolName}: with me / damaged / missing.`);
    const bad = sa.h.loans.find(l => sa.items[l.id].status !== 'OK' && !sa.items[l.id].remarks.trim()); if (bad) return alert(`Explain what happened to ${bad.toolName}.`);
    if (!sa.confirm) return alert('Tick the declaration to confirm.');
    const a = await apiFetch('/api/tool-self-audits', { method: 'POST', body: JSON.stringify({ employeeEmpId: sa.h.empId, employeeName: sa.h.name, auditDate: sa.auditDate, confirm: true,
      items: sa.h.loans.map(l => ({ loanId: l.id, status: sa.items[l.id].status, remarks: sa.items[l.id].remarks.trim() })) }) });
    setAudits(x => [a, ...x]); setSa(null);
  });
  const saveSaDecision = () => saDec && call(async () => {
    if (saDec.decision === 'Rejected' && !saDec.comment.trim()) return alert('Give a reason.');
    await apiFetch(`/api/tool-self-audits/${saDec.a.id}/decision`, { method: 'POST', body: JSON.stringify({ decision: saDec.decision, comment: saDec.comment.trim() }) });
    setSaDec(null); await load();
  });
  const delAudit = (a: SelfAudit) => window.confirm(`Delete self-audit ${a.auditNo}?`) && call(async () => { await apiFetch(`/api/tool-self-audits/${a.id}`, { method: 'DELETE' }); setAudits(x => x.filter(y => y.id !== a.id)); });
  const openReturn = (l: Loan) => { const m = me(); setRet({ l, returnDate: todayIso(), receivedByName: m?.name || user?.name || '', inspectedByName: m?.name || user?.name || '', conditionIn: 'Good', quantityReturned: String(l.quantity), storageLocation: tools.find(t => t.id === l.toolId)?.homeLocation || 'E&I Store', inspectionRemarks: '' }); };
  const saveReturn = () => ret && call(async () => {
    if (!ret.receivedByName || !ret.inspectedByName) return alert('Select who received and who inspected the tool.');
    if (ret.conditionIn !== 'Lost' && !ret.storageLocation.trim()) return alert('Enter where the tool is kept now.');
    if (ret.conditionIn !== 'Good' && !ret.inspectionRemarks.trim()) return alert('Describe what was found.');
    await apiFetch(`/api/tool-loans/${ret.l.id}/return`, { method: 'POST', body: JSON.stringify({ ...ret, l: undefined, returnedByName: ret.l.issuedToName, quantityReturned: ret.conditionIn === 'Lost' ? 0 : Number(ret.quantityReturned) }) });
    setRet(null); await load();
  });

  // ── prints ──
  const printCustody = (h: Holder) => {
    const e = empOf(h.empId, h.name);
    printDoc(`Tool custody — ${h.name}`, `<h2>Tool Custody Acknowledgement</h2><div class="sub">E&amp;I Department · printed ${fmtDT(new Date().toISOString())}</div>
      <table class="kv"><tr><th>Employee</th><td>${esc(h.name)}${h.empId ? ` (${esc(h.empId)})` : ''}</td></tr><tr><th>Designation</th><td>${esc(e?.designation || '')}</td></tr>
      <tr><th>Shift</th><td>${esc([...new Set(h.loans.map(l => l.shift).filter(Boolean))].join(', '))}</td></tr></table>
      <table><tr><th>#</th><th>Code</th><th>Tool</th><th>Qty</th><th>Accessories</th><th>Type</th><th>Issued on</th><th>Ref</th></tr>
      ${h.loans.map((l, i) => `<tr><td>${i + 1}</td><td>${esc(l.toolCode)}</td><td>${esc(l.toolName)}</td><td>${l.quantity}</td><td>${esc(l.accessories)}</td><td>${isPerm(l) ? 'Permanent' : `Temporary — return by ${fmtD(l.expectedReturn)}`}</td><td>${fmtD(l.issueDate)}</td><td>${esc(l.loanNo)}</td></tr>`).join('')}</table>
      <div class="note">I have received the above tools in good condition. I will use them only for company work, report any damage or loss immediately through a damage slip,
      and hand all of them back to the E&amp;I Manager / Deputy Manager before my last working day (resignation, transfer or end of contract).</div>
      <div class="sig"><div>Employee signature</div><div>Issued by</div><div>Manager / Deputy Manager</div></div>`);
  };
  const printDamage = (d: Damage) => {
    const row = (k: string, v: any) => `<tr><th>${k}</th><td>${esc(v) || '&nbsp;'}</td></tr>`;
    printDoc(d.reportNo, `<h2>Tool Damage / Replacement Slip — ${esc(d.reportNo)}</h2><div class="sub">E&amp;I Department · printed ${fmtDT(new Date().toISOString())}</div>
      <div class="sec">Tool</div><table class="kv">${row('Tool', `${d.toolCode ? d.toolCode + ' · ' : ''}${d.toolName}`)}${row('Quantity', d.quantity)}${row('Issue ref', d.loanNo)}</table>
      <div class="sec">Damage</div><table class="kv">${row('Held by', `${d.employeeName}${d.employeeEmpId ? ` (${d.employeeEmpId})` : ''}`)}${row('Date of damage', fmtD(d.damageDate))}${row('Cause', d.cause)}
        ${row('Description', d.description)}${row('Work location', d.workLocation)}${row('Replacement requested', d.replacementNeeded ? 'Yes' : 'No')}${row('Raised by', nameOnly(d.raisedBy))}</table>
      <div class="sec">Approval</div><table class="kv">${row('Status', DSTAT[d.status]?.t || d.status)}${row('Decided by', d.decidedBy ? `${nameOnly(d.decidedBy)} · ${fmtDT(d.decidedAt)}` : '')}
        ${row('Old tool', d.disposition)}${row('Comment', d.decisionComment)}${row('New tool issued', d.replacementLoanNo ? `${d.replacementToolCode} · ${d.replacementToolName} (${d.replacementLoanNo}) on ${fmtD(d.replacedAt)}` : '')}</table>
      <div class="sig"><div>Employee</div><div>Raised by</div><div>Approved by (Manager / Deputy)</div><div>New tool received by</div></div>`);
  };
  const printClearance = (c: Clearance) => {
    printDoc(c.clearanceNo, `<h2>Tool Clearance Certificate — ${esc(c.clearanceNo)}</h2><div class="sub">E&amp;I Department · printed ${fmtDT(new Date().toISOString())}</div>
      <table class="kv"><tr><th>Employee</th><td>${esc(c.employeeName)}${c.employeeEmpId ? ` (${esc(c.employeeEmpId)})` : ''}</td></tr><tr><th>Reason</th><td>${esc(c.reason)}</td></tr>
      <tr><th>Last working day</th><td>${fmtD(c.lastWorkingDay)}</td></tr><tr><th>Handed over on</th><td>${fmtD(c.clearanceDate)}</td></tr>
      <tr><th>Received by / inspected by</th><td>${esc(c.receivedByName)} / ${esc(c.inspectedByName)}</td></tr><tr><th>Kept at</th><td>${esc(c.storageLocation)}</td></tr>
      <tr><th>Result</th><td><b>${esc(c.result)}</b>${c.remarks ? ` — ${esc(c.remarks)}` : ''}</td></tr></table>
      <table><tr><th>#</th><th>Code</th><th>Tool</th><th>Qty</th><th>Type</th><th>Condition</th><th>Remarks</th></tr>
      ${c.items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.toolCode)}</td><td>${esc(i.toolName)}</td><td>${i.quantityReturned} of ${i.quantity}</td><td>${esc(i.handover)}</td><td>${esc(i.conditionIn)}</td><td>${esc(i.remarks)}</td></tr>`).join('')}</table>
      <div class="note">All E&amp;I tools issued to the above employee have been handed back${c.result === 'Cleared' ? ' in good condition' : ' — see remarks for damaged / missing items'}. Nothing further is pending from the E&amp;I tool store.</div>
      <div class="sig"><div>Employee</div><div>Received by</div><div>Inspected by</div><div>Manager / Deputy Manager</div></div>`);
  };
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(holders.flatMap(h => h.loans.map(l => ({
      'Employee': h.name, 'Emp ID': h.empId, 'Designation': empOf(h.empId, h.name)?.designation || '', 'Employee status': empOf(h.empId, h.name)?.status || '',
      'Tool code': l.toolCode, 'Tool': l.toolName, 'Qty': l.quantity, 'Accessories': l.accessories, 'Type': isPerm(l) ? 'Permanent' : 'Temporary', 'Shift': l.shift || '',
      'Issued on': l.issueDate, 'Return by': isPerm(l) ? '' : l.expectedReturn, 'Ref': l.loanNo,
    })))), 'Custody');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(damages.map(d => ({
      'Slip': d.reportNo, 'Date': d.damageDate, 'Employee': d.employeeName, 'Emp ID': d.employeeEmpId, 'Tool code': d.toolCode, 'Tool': d.toolName, 'Cause': d.cause, 'Description': d.description,
      'Status': d.status, 'Decided by': nameOnly(d.decidedBy), 'Old tool': d.disposition, 'Comment': d.decisionComment, 'New tool': d.replacementLoanNo ? `${d.replacementToolCode} ${d.replacementToolName}` : '', 'New issue ref': d.replacementLoanNo,
    }))), 'Damage slips');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(clears.flatMap(c => c.items.map(i => ({
      'Clearance': c.clearanceNo, 'Employee': c.employeeName, 'Emp ID': c.employeeEmpId, 'Reason': c.reason, 'Last working day': c.lastWorkingDay, 'Handed over': c.clearanceDate,
      'Tool code': i.toolCode, 'Tool': i.toolName, 'Qty': i.quantity, 'Returned': i.quantityReturned, 'Condition': i.conditionIn, 'Remarks': i.remarks, 'Result': c.result,
    })))), 'Clearances');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(audits.flatMap(x => x.items.map(i => ({
      'Audit': x.auditNo, 'Date': x.auditDate, 'Employee': x.employeeName, 'Emp ID': x.employeeEmpId, 'Self': x.selfDone ? 'Yes' : `by ${nameOnly(x.submittedBy)}`,
      'Tool code': i.toolCode, 'Tool': i.toolName, 'Status': i.status, 'Remarks': i.remarks, 'Damage slip': i.damageReportNo, 'Approval': x.status, 'Decided by': nameOnly(x.decidedBy),
    })))), 'Self-audits');
    XLSX.writeFile(wb, `Tool_Custody_${todayIso()}.xlsx`);
  };

  // ── styles ──
  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
  const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
  const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '4px 9px', borderRadius: 6, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' });
  const iconBtn: React.CSSProperties = { padding: '4px 7px', borderRadius: 6, border: '1px solid #E2E8F0', background: '#fff', color: '#64748B', cursor: 'pointer', display: 'inline-flex', alignItems: 'center' };
  const chip = (t: string, bg: string, c: string) => <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 10, fontSize: 10, fontWeight: 700, background: bg, color: c, whiteSpace: 'nowrap' }}>{t}</span>;
  const empSelect = (value: string, onChange: (v: string) => void) => (
    <select style={inp} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">Select employee</option>
      {value && !activeEmps.some(e => e.name === value) && <option value={value}>{value}</option>}
      {activeEmps.map(e => <option key={e.id} value={e.name}>{e.name} — {e.designation || 'Employee'} ({e.empId})</option>)}
    </select>
  );
  const modal = (onClose: () => void, width: number, title: string, sub: string, children: React.ReactNode, onSave: () => void, label: string, color?: string) => (
    <div className="modal-overlay" onClick={() => !saving && onClose()}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: `min(${width}px, 95vw)`, padding: 22, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center' }}>
          <div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>{title}</div>
          <button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button>
        </div>
        {sub && <div style={{ fontSize: 12, color: '#64748B', marginTop: 2, marginBottom: 12 }}>{sub}</div>}
        {children}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button className="btn-secondary" onClick={onClose} disabled={saving} style={{ fontSize: 13 }}>Cancel</button>
          <button className="btn-primary" onClick={onSave} disabled={saving} style={{ fontSize: 13, ...(color ? { background: color, borderColor: color } : {}) }}>{saving ? 'Saving…' : label}</button>
        </div>
      </div>
    </div>
  );
  const toolOptions = (list: Tool[]) => list.map(t => <option key={t.id} value={t.id}>{t.toolCode} · {t.name}{t.make ? ` (${t.make})` : ''} — {t.available} available</option>);
  const note = (bg: string, bd: string, c: string, children: React.ReactNode) => <div style={{ marginTop: 10, fontSize: 12, padding: '8px 10px', borderRadius: 8, background: bg, border: `1px solid ${bd}`, color: c }}>{children}</div>;

  const tabs: [Tab, string, number][] = [['custody', ownOnly ? 'My tools' : 'Employee custody', ownOnly ? people.filter(isMe).length : people.length], ['audit', 'Self-audits', audits.length], ['damage', 'Damage / replacement slips', damages.length], ['clearance', 'Clearances', clears.length]];
  const raiseLoan = raise ? loans.find(l => l.id === raise.loanId) : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#F5F3FF', color: '#7C3AED', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><UserCheck size={22}/></div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>Tool Custody</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Tools each employee holds for shift work · damage &amp; replacement slips · handover on resignation</div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn-secondary" onClick={exportXlsx} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Download size={14}/> Excel</button>
          <button className="btn-secondary" onClick={() => navigate('/tools-log')} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Hammer size={14}/> Tools Log</button>
          {canReport && <button className="btn-primary" data-report-damage onClick={() => openRaise()} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, background: '#DC2626', borderColor: '#DC2626' }}><ShieldAlert size={14}/> Report damaged tool</button>}
        </div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
        {([
          ['custody', stats.holders, 'Employees holding tools', `${stats.perm + stats.temp} tools out`, '#7C3AED'],
          ['custody', stats.perm, 'Permanent (shift kit)', `${stats.temp} temporary issues`, '#4F46E5'],
          ['audit', stats.auditPending, 'Self-audits to approve', `${stats.auditDue} employee${stats.auditDue === 1 ? '' : 's'} not audited this month`, '#7C3AED'],
          ['damage', stats.pending, 'Damage slips to approve', 'Manager / Deputy', '#D97706'],
          ['damage', stats.awaitingNew, 'Approved — new tool pending', 'issue the replacement', '#2563EB'],
          ['damage', stats.damagedYear, `Damaged / lost in ${todayIso().slice(0, 4)}`, 'approved + pending slips', '#DC2626'],
        ] as [Tab, number, string, string, string][]).map(([k, n, t, sub, c], i) => (
          <div key={i} className="glass-card" onClick={() => setTab(k)} style={{ padding: '12px 16px', borderTop: `3px solid ${c}`, cursor: 'pointer' }}>
            <div style={{ fontSize: 26, fontWeight: 900, color: c, lineHeight: 1.1 }}>{n}</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>{t}</div>
            <div style={{ fontSize: 11, color: '#94A3B8' }}>{sub}</div>
          </div>
        ))}
      </div>

      {error && !loading && (loans.length > 0 || tools.length > 0) && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', borderRadius: 10, background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E', fontSize: 13 }}>
          <AlertTriangle size={15}/> {error}
          <button className="btn-secondary" onClick={load} style={{ fontSize: 12, marginLeft: 'auto', padding: '4px 12px' }}>Retry</button>
        </div>
      )}
      {resignedHolders.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', borderRadius: 10, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: 13, flexWrap: 'wrap' }}>
          <AlertTriangle size={15}/> <b>Resigned but still holding tools:</b> {resignedHolders.map(h => `${h.name} (${h.loans.length})`).join(', ')}
          {isManager && <span style={{ color: '#7F1D1D' }}>— use <b>Clearance</b> to take the tools back.</span>}
        </div>
      )}
      {isManager && stats.auditPending > 0 && tab !== 'audit' && (
        <div onClick={() => setTab('audit')} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', borderRadius: 10, background: '#F5F3FF', border: '1px solid #C4B5FD', color: '#5B21B6', fontSize: 13 }}>
          <ClipboardCheck size={15}/> <b>{stats.auditPending}</b> self-audit{stats.auditPending > 1 ? 's' : ''} waiting for your approval — click to review
        </div>
      )}
      {(() => { const m = me(); const h = m && holders.find(x => isMe(x)); const st = h && auditState(h); return h && st && !st.a ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', borderRadius: 10, background: '#FFF7ED', border: '1px solid #FDBA74', color: '#9A3412', fontSize: 13 }}>
          <ClipboardCheck size={15}/> You hold <b>{h.loans.length}</b> tool{h.loans.length > 1 ? 's' : ''}. Your self-audit for this month is due.
          <button onClick={() => openSelfAudit(h)} style={{ ...btn('#7C3AED', '#7C3AED', '#fff'), marginLeft: 'auto' }}><ClipboardCheck size={11}/> Do self-audit now</button>
        </div>) : null; })()}
      {isManager && stats.pending > 0 && tab !== 'damage' && (
        <div onClick={() => setTab('damage')} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, padding: '9px 14px', borderRadius: 10, background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E', fontSize: 13 }}>
          <ShieldAlert size={15}/> <b>{stats.pending}</b> damage slip{stats.pending > 1 ? 's' : ''} waiting for your approval — click to review
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 9, flexWrap: 'wrap' }}>
          {tabs.map(([k, label, n]) => (
            <button key={k} onClick={() => setTab(k)} style={{ padding: '6px 14px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700,
              background: tab === k ? '#fff' : 'transparent', color: tab === k ? '#1E293B' : '#64748B', boxShadow: tab === k ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>
              {label} <span style={{ color: (k === 'damage' && stats.pending) || (k === 'audit' && stats.auditPending) ? '#D97706' : '#94A3B8' }}>{n}</span>
            </button>
          ))}
        </div>
        {tab === 'custody' && <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}><input type="checkbox" checked={holdingOnly} onChange={e => setHoldingOnly(e.target.checked)}/> Only employees holding tools</label>}
        <div style={{ position: 'relative', marginLeft: 'auto', minWidth: 260 }}>
          <Search size={13} style={{ position: 'absolute', left: 10, top: 10, color: '#94A3B8' }}/>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search employee, tool, slip no…" style={{ ...inp, height: 34, padding: '0 10px 0 28px' }}/>
        </div>
      </div>

      {loading ? <div className="glass-card" style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>Loading…</div>
      : error && !loans.length && !tools.length ? <div className="glass-card" style={{ padding: 32, textAlign: 'center', color: '#B91C1C' }}>{error}<div style={{ marginTop: 12 }}><button className="btn-secondary" onClick={load} style={{ fontSize: 13 }}>Retry</button></div></div>
      : tab === 'custody' ? (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          {shownHolders.length === 0 && <div style={{ padding: 32, textAlign: 'center', color: '#94A3B8' }}>No employees{q ? ' match the search' : holdingOnly ? ' are holding tools' : ''}.</div>}
          {shownHolders.map((h, idx) => {
            const resigned = h.empStatus === 'resigned'; const open = openEmp === h.key; const mine = isMe(h);
            const dmg = damagesOf(h).filter(d => d.status !== 'Rejected'); const st = auditState(h);
            const nPerm = h.loans.filter(isPerm).length, nTemp = h.loans.length - nPerm;
            const hist = auditsOf(h);
            return (
              <div key={h.key} style={{ borderTop: idx ? '1px solid #EEF2F7' : 'none', background: resigned && h.loans.length ? '#FEF2F2' : open ? '#FAFAFF' : undefined }}>
                <div onClick={() => setOpenEmp(open ? null : h.key)} style={{ display: 'grid', gridTemplateColumns: '22px 34px minmax(200px, 1.6fr) minmax(150px, 1fr) minmax(170px, 1fr) auto', alignItems: 'center', gap: 10, padding: '10px 16px', cursor: 'pointer' }}>
                  <span style={{ color: '#94A3B8' }}>{open ? <ChevronDown size={15}/> : <ChevronRight size={15}/>}</span>
                  <div style={{ width: 32, height: 32, borderRadius: '50%', background: h.loans.length ? (resigned ? '#FECACA' : '#EDE9FE') : '#F1F5F9', color: h.loans.length ? (resigned ? '#B91C1C' : '#6D28D9') : '#94A3B8', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: 13 }}>{nameOnly(h.name).replace(/^(mr|mrs|ms)\.?\s*/i, '').charAt(0).toUpperCase()}</div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, color: '#1E293B', fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{h.name}{mine && <span style={{ color: '#7C3AED', fontWeight: 600 }}> (you)</span>}</div>
                    <div style={{ fontSize: 11, color: '#64748B' }}>{[h.designation || (h.empId ? '' : 'Not in employee list'), h.empId].filter(Boolean).join(' · ')}{resigned && <b style={{ color: '#B91C1C' }}> · Resigned</b>}</div>
                  </div>
                  <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {h.loans.length === 0 ? <span style={{ fontSize: 11, color: '#94A3B8' }}>No tools</span> : <>
                      {nPerm > 0 && chip(`${nPerm} permanent`, '#EDE9FE', '#6D28D9')}
                      {nTemp > 0 && chip(`${nTemp} temporary`, '#DBEAFE', '#1D4ED8')}
                      {dmg.length > 0 && chip(`${dmg.length} damaged`, '#FEE2E2', '#B91C1C')}
                    </>}
                  </div>
                  <div>{st && chip(st.t, st.bg, st.c)}</div>
                  <div onClick={e => e.stopPropagation()} style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }}>
                    {h.loans.length > 0 && (mine || isManager) && !(st?.a) && <button onClick={() => openSelfAudit(h)} style={btn('#F5F3FF', '#C4B5FD', '#6D28D9')} title={mine ? 'Check your tools and send for approval' : 'Record the audit on behalf of the employee'}><ClipboardCheck size={11}/> {mine ? 'Self-audit' : 'Audit'}</button>}
                    {resigned && h.loans.length > 0 && isManager && <button onClick={() => openClearance(h)} style={btn('#DC2626', '#DC2626', '#fff')}><LogOut size={11}/> Clearance</button>}
                  </div>
                </div>
                {open && (
                  <div style={{ padding: '0 16px 14px 58px' }}>
                    {h.loans.length === 0 ? <div style={{ fontSize: 12, color: '#94A3B8', padding: '6px 0' }}>No tools issued. Issue tools from the Tools Log — choose <b>Permanent — shift custody</b> for the shift kit.</div> : (
                      <table className="data-table" style={{ fontSize: 12, width: '100%', tableLayout: 'fixed', background: '#fff', border: '1px solid #E5E7EB', borderRadius: 8 }}>
                        <colgroup><col style={{ width: '9%' }}/><col style={{ width: '27%' }}/><col style={{ width: '5%' }}/><col style={{ width: '17%' }}/><col style={{ width: '14%' }}/><col style={{ width: '11%' }}/><col style={{ width: '17%' }}/></colgroup>
                        <thead><tr><th>Code</th><th>Tool</th><th>Qty</th><th>Accessories</th><th>Type</th><th>Since</th><th>Action</th></tr></thead>
                        <tbody>{h.loans.map(l => {
                          const pend = damages.find(d => d.loanId === l.id && d.status === 'Pending');
                          return (
                            <tr key={l.id}>
                              <td style={{ fontFamily: 'monospace', color: '#64748B' }}>{l.toolCode || '—'}</td>
                              <td style={{ wordBreak: 'break-word' }}><div style={{ fontWeight: 700, color: '#1E293B' }}>{l.toolName}</div><div style={{ fontSize: 10, color: '#94A3B8' }}>{l.loanNo}{l.purpose ? ` · ${l.purpose}` : ''}</div></td>
                              <td>{l.quantity}</td>
                              <td style={{ wordBreak: 'break-word', color: '#475569' }}>{l.accessories || '—'}</td>
                              <td>{isPerm(l) ? chip(`Permanent${l.shift ? ` · ${l.shift === 'General' ? 'Gen' : l.shift}` : ''}`, '#EDE9FE', '#6D28D9') : <>{chip('Temporary', '#DBEAFE', '#1D4ED8')}<div style={{ fontSize: 10, color: l.expectedReturn < todayIso() ? '#DC2626' : '#94A3B8', marginTop: 2 }}>back by {fmtD(l.expectedReturn)}</div></>}</td>
                              <td><div>{fmtD(l.issueDate)}</div><div style={{ fontSize: 10, color: '#94A3B8' }}>{daysBetween(l.issueDate, todayIso())} days</div></td>
                              <td><div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                                {canWrite && !pend && <button onClick={() => openReturn(l)} style={btn('#F0FDF4', '#86EFAC', '#15803D')} title="Tool handed back to the store"><Undo2 size={11}/> Return</button>}
                                {pend ? <span style={{ fontSize: 11, color: '#B45309', fontWeight: 700 }}>{pend.reportNo} pending</span>
                                  : canReport && <button data-damaged={l.loanNo} onClick={() => openRaise(l.id)} style={btn('#FEF2F2', '#FCA5A5', '#B91C1C')}><ShieldAlert size={11}/> Damaged</button>}
                              </div></td>
                            </tr>
                          );
                        })}</tbody>
                      </table>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                      <div style={{ fontSize: 11, color: '#64748B' }}>
                        <b>Self-audits:</b> {hist.length ? hist.slice(0, 4).map(a => `${a.auditNo} ${fmtD(a.auditDate)} — ${ASTAT[a.status].t}`).join(' · ') : 'none yet'}
                      </div>
                      <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                        {h.loans.length > 0 && <button onClick={() => printCustody(h)} style={btn('#fff', '#E2E8F0', '#475569')} title="Custody acknowledgement for the employee to sign"><Printer size={11}/> Custody list</button>}
                        {h.loans.length > 0 && isManager && !resigned && <button onClick={() => openClearance(h)} style={btn('#fff', '#FCA5A5', '#B91C1C')} title="Employee hands back all tools (resignation / transfer)"><LogOut size={11}/> Clearance</button>}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : tab === 'audit' ? (
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          <table className="data-table" style={{ fontSize: 12, minWidth: 1000, width: '100%', tableLayout: 'fixed' }}>
            <colgroup><col style={{ width: '11%' }}/><col style={{ width: '17%' }}/><col style={{ width: '36%' }}/><col style={{ width: '12%' }}/><col style={{ width: '13%' }}/><col style={{ width: '11%' }}/></colgroup>
            <thead><tr><th>Audit / date</th><th>Employee</th><th>Tools checked</th><th>Status</th><th>Decision</th><th>Actions</th></tr></thead>
            <tbody>
              {shownAudits.map(a => {
                const s2 = ASTAT[a.status]; const bad = a.items.filter(i => i.status !== 'OK');
                return (
                  <tr key={a.id} style={{ background: a.status === 'Pending' ? '#FFFBEB' : undefined }}>
                    <td><div style={{ fontWeight: 800, color: '#7C3AED', fontFamily: 'monospace' }}>{a.auditNo}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{fmtD(a.auditDate)}</div></td>
                    <td><div style={{ fontWeight: 700 }}>{a.employeeName}</div><div style={{ fontSize: 11, color: '#64748B' }}>{[a.employeeEmpId, a.selfDone ? 'self-audit' : `recorded by ${nameOnly(a.submittedBy)}`].filter(Boolean).join(' · ')}</div></td>
                    <td style={{ wordBreak: 'break-word' }}>
                      <div style={{ fontSize: 11, color: '#15803D', fontWeight: 700 }}>{a.items.length - bad.length} of {a.items.length} with the employee, good</div>
                      {bad.map((i, n) => <div key={n} style={{ fontSize: 11, color: i.status === 'Missing' ? '#B91C1C' : '#B45309' }}><b>{i.status}:</b> {i.toolCode} {i.toolName} — {i.remarks}{i.damageReportNo ? <span style={{ color: '#64748B' }}> → slip {i.damageReportNo}</span> : ''}</div>)}
                    </td>
                    <td><span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: s2.bg, color: s2.c }}>{s2.t}</span></td>
                    <td style={{ wordBreak: 'break-word' }}>{a.decidedBy ? <><div>{nameOnly(a.decidedBy)}</div>{a.decisionComment && <div style={{ fontSize: 11, color: '#94A3B8', fontStyle: 'italic' }}>“{a.decisionComment}”</div>}</> : <span style={{ color: '#B45309' }}>Manager / Deputy</span>}</td>
                    <td><div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                      {a.status === 'Pending' && isManager && <>
                        <button onClick={() => setSaDec({ a, decision: 'Approved', comment: '' })} style={btn('#F0FDF4', '#86EFAC', '#15803D')}>✓ Approve</button>
                        <button onClick={() => setSaDec({ a, decision: 'Rejected', comment: '' })} style={btn('#FEF2F2', '#FCA5A5', '#B91C1C')}>✕ Reject</button>
                      </>}
                      {(isManager || (a.status === 'Pending' && !!user && (a.submittedBy || '').includes(`(${user.email})`))) && <button title="Delete" onClick={() => delAudit(a)} style={{ ...iconBtn, color: '#DC2626', borderColor: '#FECACA' }}><Trash2 size={12}/></button>}
                    </div></td>
                  </tr>
                );
              })}
              {shownAudits.length === 0 && <tr><td colSpan={6} style={{ padding: 32, textAlign: 'center', color: '#94A3B8' }}>No self-audits yet. Each employee opens their name in <b>Employee custody</b> and clicks <b>Self-audit</b> once a month.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : tab === 'damage' ? (
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          <table className="data-table" style={{ fontSize: 12, minWidth: 1100, width: '100%', tableLayout: 'fixed' }}>
            <colgroup><col style={{ width: '2%' }}/><col style={{ width: '10%' }}/><col style={{ width: '16%' }}/><col style={{ width: '13%' }}/><col style={{ width: '20%' }}/><col style={{ width: '11%' }}/><col style={{ width: '15%' }}/><col style={{ width: '13%' }}/></colgroup>
            <thead><tr><th></th><th>Slip / date</th><th>Tool</th><th>Held by</th><th>Cause · description</th><th>Status</th><th>Decision · new tool</th><th>Actions</th></tr></thead>
            <tbody>
              {shownDamages.map(d => {
                const s = DSTAT[d.status]; const isOpen = openRow === d.id;
                const mine = !!user && (d.raisedBy || '').includes(`(${user.email})`);
                return (
                  <Fragment key={d.id}>
                    <tr style={{ background: d.status === 'Pending' ? '#FFFBEB' : undefined }}>
                      <td><button onClick={() => setOpenRow(isOpen ? null : d.id)} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94A3B8', padding: 0 }}>{isOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</button></td>
                      <td><div style={{ fontWeight: 800, color: '#DC2626', fontFamily: 'monospace' }}>{d.reportNo}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{fmtD(d.damageDate)}</div></td>
                      <td style={{ wordBreak: 'break-word' }}><div style={{ fontWeight: 700, color: '#1E293B' }}>{d.toolName}{d.quantity > 1 ? ` × ${d.quantity}` : ''}</div><div style={{ fontSize: 11, color: '#64748B' }}>{d.toolCode} · {d.loanNo}</div></td>
                      <td style={{ wordBreak: 'break-word' }}><div style={{ fontWeight: 700 }}>{d.employeeName}</div><div style={{ fontSize: 11, color: '#64748B' }}>{d.employeeEmpId}</div></td>
                      <td style={{ wordBreak: 'break-word' }}><div style={{ fontWeight: 700, color: d.cause === 'Lost / stolen' ? '#7F1D1D' : '#B91C1C' }}>{d.cause}</div><div style={{ fontSize: 11, color: '#475569' }}>{d.description}</div>
                        <div style={{ fontSize: 10, color: '#94A3B8' }}>raised by {nameOnly(d.raisedBy)}{d.workLocation ? ` · ${d.workLocation}` : ''}</div></td>
                      <td><span style={{ display: 'inline-block', padding: '3px 9px', borderRadius: 12, fontSize: 11, fontWeight: 700, background: s.bg, color: s.c, lineHeight: 1.3 }}>{s.t}</span></td>
                      <td style={{ wordBreak: 'break-word' }}>
                        {d.status === 'Pending' ? <span style={{ color: '#B45309' }}>Waiting for Manager / Deputy{d.replacementNeeded ? ' · replacement requested' : ''}</span> : <>
                          <div style={{ color: '#334155' }}>{d.status === 'Rejected' ? 'Rejected' : d.disposition} · {nameOnly(d.decidedBy)}</div>
                          {d.decisionComment && <div style={{ fontSize: 11, color: '#94A3B8', fontStyle: 'italic' }}>“{d.decisionComment}”</div>}
                          {d.replacementLoanNo && <div style={{ fontSize: 11, color: '#15803D', fontWeight: 700 }}>New: {d.replacementToolCode} {d.replacementToolName} ({d.replacementLoanNo})</div>}
                        </>}
                      </td>
                      <td><div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                        {d.status === 'Pending' && isManager && <>
                          <button onClick={() => setApprove({ d, disposition: d.cause === 'Lost / stolen' ? 'Written off (lost)' : '', toolId: d.replacementNeeded ? (suggest(d)[0]?.id || '') : '', comment: '' })} style={btn('#F0FDF4', '#86EFAC', '#15803D')}>✓ Approve</button>
                          <button onClick={() => setReject({ d, comment: '' })} style={btn('#FEF2F2', '#FCA5A5', '#B91C1C')}>✕ Reject</button>
                        </>}
                        {d.status === 'Approved' && isManager && <>
                          <button onClick={() => setReplace({ d, toolId: suggest(d)[0]?.id || '' })} style={btn('#EFF6FF', '#93C5FD', '#1D4ED8')}><PackagePlus size={11}/> Issue new</button>
                          <button onClick={() => setCloseD({ d, comment: '' })} style={btn('#fff', '#E2E8F0', '#64748B')}>Close</button>
                        </>}
                        <button title="Print slip" onClick={() => printDamage(d)} style={iconBtn}><Printer size={12}/></button>
                        {((d.status === 'Pending' && mine) || (isManager && ['Pending', 'Rejected'].includes(d.status))) && <button title="Delete" onClick={() => delDamage(d)} style={{ ...iconBtn, color: '#DC2626', borderColor: '#FECACA' }}><Trash2 size={12}/></button>}
                      </div></td>
                    </tr>
                    {isOpen && <tr><td></td><td colSpan={7} style={{ background: '#F8FAFC', padding: '8px 12px' }}>
                      {(d.history || []).slice().reverse().map((x, i) => <div key={i} style={{ fontSize: 12, color: '#334155', padding: '2px 0' }}><span style={{ color: '#94A3B8', display: 'inline-block', minWidth: 130 }}>{fmtDT(x.at)}</span><b>{x.action}</b> by {nameOnly(x.by)}{x.comment ? ` — ${x.comment}` : ''}</div>)}
                    </td></tr>}
                  </Fragment>
                );
              })}
              {shownDamages.length === 0 && <tr><td colSpan={8} style={{ padding: 32, textAlign: 'center', color: '#94A3B8' }}>No damage slips.</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          <table className="data-table" style={{ fontSize: 12, minWidth: 900, width: '100%', tableLayout: 'fixed' }}>
            <colgroup><col style={{ width: '11%' }}/><col style={{ width: '17%' }}/><col style={{ width: '12%' }}/><col style={{ width: '32%' }}/><col style={{ width: '16%' }}/><col style={{ width: '12%' }}/></colgroup>
            <thead><tr><th>Clearance</th><th>Employee</th><th>Reason</th><th>Tools handed back</th><th>Received · inspected</th><th>Actions</th></tr></thead>
            <tbody>
              {shownClears.map(c => (
                <tr key={c.id}>
                  <td><div style={{ fontWeight: 800, color: '#7C3AED', fontFamily: 'monospace' }}>{c.clearanceNo}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{fmtD(c.clearanceDate)}</div></td>
                  <td><div style={{ fontWeight: 700 }}>{c.employeeName}</div><div style={{ fontSize: 11, color: '#64748B' }}>{c.employeeEmpId}</div></td>
                  <td><div>{c.reason}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>LWD {fmtD(c.lastWorkingDay)}</div></td>
                  <td style={{ wordBreak: 'break-word' }}>
                    <div style={{ marginBottom: 3 }}>{chip(c.result, c.result === 'Cleared' ? '#DCFCE7' : '#FEF3C7', c.result === 'Cleared' ? '#15803D' : '#B45309')}</div>
                    {c.items.map((i, n) => <div key={n} style={{ fontSize: 11, color: '#334155' }}>{i.toolCode} {i.toolName}{i.quantity > 1 ? ` × ${i.quantity}` : ''} — <b style={{ color: COND_COLOR[i.conditionIn] }}>{i.conditionIn}</b>{i.conditionIn !== 'Good' && i.remarks ? ` (${i.remarks})` : ''}</div>)}
                  </td>
                  <td><div>{c.receivedByName}</div><div style={{ fontSize: 11, color: '#64748B' }}>{c.inspectedByName} · {c.storageLocation}</div></td>
                  <td><div style={{ display: 'flex', gap: 5 }}>
                    <button onClick={() => printClearance(c)} style={btn('#fff', '#E2E8F0', '#475569')}><Printer size={11}/> Certificate</button>
                    {isManager && <button title="Delete" onClick={() => delClearance(c)} style={{ ...iconBtn, color: '#DC2626', borderColor: '#FECACA' }}><Trash2 size={12}/></button>}
                  </div></td>
                </tr>
              ))}
              {shownClears.length === 0 && <tr><td colSpan={6} style={{ padding: 32, textAlign: 'center', color: '#94A3B8' }}>No clearances yet. When an employee resigns, open <b>Employee custody</b> and click <b>Clearance</b>.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {/* Raise damage slip */}
      {raise && modal(() => setRaise(null), 600, 'Damage / replacement slip', 'The tool holder (or engineer) reports the damage. The Manager / Deputy Manager approves it and issues the new tool.', <>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Damaged tool *</span>
            <select style={inp} value={raise.loanId} onChange={e => { const l = loans.find(x => x.id === e.target.value); setRaise(r => r && { ...r, loanId: e.target.value, workLocation: r.workLocation || l?.workLocation || '' }); }}>
              <option value="">Select the tool (who holds it)</option>
              {holders.map(h => <optgroup key={h.key} label={`${h.name}${h.empId ? ` (${h.empId})` : ''}`}>
                {h.loans.map(l => <option key={l.id} value={l.id} disabled={damages.some(d => d.loanId === l.id && d.status === 'Pending')}>{l.toolCode} · {l.toolName}{l.quantity > 1 ? ` × ${l.quantity}` : ''} — {isPerm(l) ? 'permanent' : 'temporary'}</option>)}
              </optgroup>)}
            </select></label>
          {raiseLoan && <div style={{ gridColumn: '1 / -1', fontSize: 12, color: '#475569', marginTop: -6 }}>Held by <b>{raiseLoan.issuedToName}</b> since {fmtD(raiseLoan.issueDate)}{raiseLoan.accessories ? ` · with ${raiseLoan.accessories}` : ''}</div>}
          <label><span style={lbl}>Date of damage</span><input style={inp} type="date" max={todayIso()} value={raise.damageDate} onChange={e => setRaise(r => r && { ...r, damageDate: e.target.value })}/></label>
          <label><span style={lbl}>Cause *</span><select style={inp} value={raise.cause} onChange={e => setRaise(r => r && { ...r, cause: e.target.value })}><option value="">Select</option>{CAUSES.map(c => <option key={c}>{c}</option>)}</select></label>
          <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>What happened? *</span><textarea rows={3} style={{ ...inp, fontFamily: 'inherit', resize: 'vertical' }} value={raise.description} onChange={e => setRaise(r => r && { ...r, description: e.target.value })} placeholder="e.g. Clamp jaw cracked when it fell from the cable tray at Furnace burner panel; display working"/></label>
          <label><span style={lbl}>Where</span><input style={inp} value={raise.workLocation} onChange={e => setRaise(r => r && { ...r, workLocation: e.target.value })} placeholder="e.g. Furnace"/></label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, color: '#334155', marginTop: 18 }}><input type="checkbox" checked={raise.replacementNeeded} onChange={e => setRaise(r => r && { ...r, replacementNeeded: e.target.checked })}/> New tool needed (replacement)</label>
        </div>
        {!isManager && note('#FFFBEB', '#FCD34D', '#92400E', 'This slip goes to the Manager / Deputy Manager. Keep the damaged tool until it is approved — hand it over when you receive the new one.')}
      </>, saveRaise, isManager ? 'Raise slip' : 'Send for approval', '#DC2626')}

      {/* Approve */}
      {approve && modal(() => setApprove(null), 560, `Approve ${approve.d.reportNo}`, `${approve.d.toolName} · held by ${approve.d.employeeName} · ${approve.d.cause}`, <>
        <div style={{ fontSize: 12, color: '#475569', marginBottom: 10, fontStyle: 'italic' }}>“{approve.d.description}”</div>
        <div style={{ display: 'grid', gap: 12 }}>
          <div><span style={lbl}>Damaged tool *</span>
            {approve.d.cause === 'Lost / stolen' ? <div style={{ fontSize: 13, color: '#7F1D1D', fontWeight: 700 }}>Written off (lost) — removed from the stock</div> : (
              <div style={{ display: 'flex', gap: 8 }}>
                {[['Send for repair', 'marked “Under repair” in the Tools Master'], ['Scrap', 'removed from the stock / out of service']].map(([k, sub]) => (
                  <button key={k} type="button" onClick={() => setApprove(a => a && { ...a, disposition: k })} style={{ flex: 1, textAlign: 'left', padding: '8px 12px', borderRadius: 9, cursor: 'pointer',
                    border: `1.5px solid ${approve.disposition === k ? '#2563EB' : '#E2E8F0'}`, background: approve.disposition === k ? '#EFF6FF' : '#fff' }}>
                    <div style={{ fontSize: 13, fontWeight: 700, color: '#1E293B' }}>{k}</div><div style={{ fontSize: 11, color: '#64748B' }}>{sub}</div>
                  </button>
                ))}
              </div>)}
          </div>
          <label><span style={lbl}>Give new tool now{approve.d.replacementNeeded ? ' (replacement requested)' : ''}</span>
            <select style={inp} value={approve.toolId} onChange={e => setApprove(a => a && { ...a, toolId: e.target.value })}>
              <option value="">— Not now (issue later / not required) —</option>
              {toolOptions(suggest(approve.d))}
            </select>
            <div style={{ fontSize: 10, color: '#94A3B8', marginTop: 3 }}>New tool not in the list? Add it in the Tools Master first, then use “Issue new” on this slip.</div></label>
          <label><span style={lbl}>Comment</span><input style={inp} value={approve.comment} onChange={e => setApprove(a => a && { ...a, comment: e.target.value })} placeholder="e.g. Genuine wear — replace with new clamp meter"/></label>
        </div>
        {note('#F0FDF4', '#86EFAC', '#166534', <>On approval: {approve.d.loanNo} is closed (tool received back{approve.d.cause === 'Lost / stolen' ? ' — lost' : ''}){approve.toolId ? <>, and the new tool is issued to <b>{approve.d.employeeName}</b> with the same handover type</> : ''}.</>)}
      </>, saveApprove, approve.toolId ? 'Approve & issue new tool' : 'Approve', '#16A34A')}

      {reject && modal(() => setReject(null), 460, `Reject ${reject.d.reportNo}`, `${reject.d.toolName} · ${reject.d.employeeName}`, <>
        <label><span style={lbl}>Reason *</span><input style={inp} autoFocus value={reject.comment} onChange={e => setReject(r => r && { ...r, comment: e.target.value })} placeholder="e.g. Tool checked — working, only needs new test leads"/></label>
      </>, saveReject, 'Reject', '#DC2626')}

      {replace && modal(() => setReplace(null), 520, `Issue new tool — ${replace.d.reportNo}`, `Replacement for ${replace.d.toolName} · to ${replace.d.employeeName}`, <>
        <label><span style={lbl}>New tool *</span><select style={inp} value={replace.toolId} onChange={e => setReplace(r => r && { ...r, toolId: e.target.value })}><option value="">Select</option>{toolOptions(suggest(replace.d))}</select></label>
        {goodTools.length === 0 && note('#FFFBEB', '#FCD34D', '#92400E', 'No tool is available — add the new tool in the Tools Master first.')}
      </>, saveReplace, 'Issue new tool')}

      {closeD && modal(() => setCloseD(null), 460, `Close ${closeD.d.reportNo} without replacement`, `${closeD.d.toolName} · ${closeD.d.employeeName}`, <>
        <label><span style={lbl}>Reason *</span><input style={inp} autoFocus value={closeD.comment} onChange={e => setCloseD(c => c && { ...c, comment: e.target.value })} placeholder="e.g. Repaired tool given back / not needed in this shift"/></label>
      </>, saveClose, 'Close slip')}

      {/* Self-audit */}
      {sa && modal(() => setSa(null), 720, `Tool self-audit — ${sa.h.name}`, isMe(sa.h) ? 'Check every tool issued to you and mark it. It goes to the Manager / Deputy Manager for approval.' : 'Recorded on behalf of the employee — check every tool in front of them.', <>
        <label style={{ display: 'inline-block', width: 200 }}><span style={lbl}>Audit date</span><input style={inp} type="date" max={todayIso()} value={sa.auditDate} onChange={e => setSa(x => x && { ...x, auditDate: e.target.value })}/></label>
        <table className="data-table" style={{ fontSize: 12, width: '100%', marginTop: 12, tableLayout: 'fixed' }}>
          <colgroup><col style={{ width: '34%' }}/><col style={{ width: '38%' }}/><col style={{ width: '28%' }}/></colgroup>
          <thead><tr><th>Tool</th><th>Status *</th><th>Remarks</th></tr></thead>
          <tbody>{sa.h.loans.map(l => {
            const it = sa.items[l.id]; const set = (k: 'status' | 'remarks', v: string) => setSa(x => x && { ...x, items: { ...x.items, [l.id]: { ...x.items[l.id], [k]: v } } });
            return <tr key={l.id}>
              <td style={{ wordBreak: 'break-word' }}><div style={{ fontWeight: 700 }}>{l.toolCode} · {l.toolName}{l.quantity > 1 ? ` × ${l.quantity}` : ''}</div><div style={{ fontSize: 10, color: '#94A3B8' }}>{l.accessories ? `with ${l.accessories}` : isPerm(l) ? 'Permanent' : 'Temporary'}</div></td>
              <td><div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{AUDIT_OPTS.map(([k, t, c, bg]) => (
                <button key={k} type="button" onClick={() => set('status', k)} style={{ padding: '4px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: 'pointer', border: `1.5px solid ${it.status === k ? c : '#E2E8F0'}`, background: it.status === k ? bg : '#fff', color: it.status === k ? c : '#64748B' }}>{it.status === k ? '● ' : ''}{t}</button>
              ))}</div></td>
              <td><input style={{ ...inp, padding: '6px 8px' }} value={it.remarks} onChange={e => set('remarks', e.target.value)} placeholder={it.status && it.status !== 'OK' ? 'what happened? *' : 'optional'}/></td>
            </tr>;
          })}</tbody>
        </table>
        <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 12, fontSize: 12, color: '#334155', cursor: 'pointer' }}>
          <input type="checkbox" checked={sa.confirm} onChange={e => setSa(x => x && { ...x, confirm: e.target.checked })} style={{ marginTop: 2 }}/>
          <span>I confirm I have physically checked the tools above on {fmtD(sa.auditDate)} and the status is correct.</span>
        </label>
        {sa.h.loans.some(l => ['Damaged', 'Missing'].includes(sa.items[l.id].status)) && note('#FFFBEB', '#FCD34D', '#92400E', 'Damaged / missing tools become damage slips when the Manager approves this audit — the new tool is given from there.')}
      </>, saveSelfAudit, 'Send for approval', '#7C3AED')}

      {saDec && modal(() => setSaDec(null), 520, `${saDec.decision === 'Approved' ? 'Approve' : 'Reject'} ${saDec.a.auditNo}`, `${saDec.a.employeeName} · ${saDec.a.items.length} tools · ${fmtD(saDec.a.auditDate)}`, <>
        {saDec.a.items.map((i, n) => <div key={n} style={{ fontSize: 12, padding: '3px 0', color: i.status === 'OK' ? '#334155' : i.status === 'Missing' ? '#B91C1C' : '#B45309' }}><b>{i.status === 'OK' ? '✓' : i.status}</b> {i.toolCode} {i.toolName}{i.remarks ? ` — ${i.remarks}` : ''}</div>)}
        <label style={{ display: 'block', marginTop: 12 }}><span style={lbl}>{saDec.decision === 'Rejected' ? 'Reason *' : 'Comment'}</span><input style={inp} autoFocus value={saDec.comment} onChange={e => setSaDec(x => x && { ...x, comment: e.target.value })} placeholder={saDec.decision === 'Rejected' ? 'e.g. Megger not seen during check — redo the audit' : 'optional'}/></label>
        {saDec.decision === 'Approved' && saDec.a.items.some(i => i.status !== 'OK') && note('#FFFBEB', '#FCD34D', '#92400E', 'A damage slip is raised for each damaged / missing tool (Damage / replacement slips tab).')}
      </>, saveSaDecision, saDec.decision === 'Approved' ? 'Approve' : 'Reject', saDec.decision === 'Approved' ? '#16A34A' : '#DC2626')}

      {/* Return */}
      {ret && modal(() => setRet(null), 600, `Return — ${ret.l.toolName}`, `${ret.l.loanNo} · with ${ret.l.issuedToName} since ${fmtD(ret.l.issueDate)}${ret.l.accessories ? ` · check: ${ret.l.accessories}` : ''}`, <>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <label><span style={lbl}>Return date</span><input style={inp} type="date" min={ret.l.issueDate} max={todayIso()} value={ret.returnDate} onChange={e => setRet(r => r && { ...r, returnDate: e.target.value })}/></label>
          <label><span style={lbl}>Condition found *</span><select style={{ ...inp, color: COND_COLOR[ret.conditionIn], fontWeight: 700 }} value={ret.conditionIn} onChange={e => setRet(r => r && { ...r, conditionIn: e.target.value })}>{STORE_COND.map(c => <option key={c}>{c}</option>)}</select></label>
          <label><span style={lbl}>Received by *</span>{empSelect(ret.receivedByName, v => setRet(r => r && { ...r, receivedByName: v }))}</label>
          <label><span style={lbl}>Inspected by *</span>{empSelect(ret.inspectedByName, v => setRet(r => r && { ...r, inspectedByName: v }))}</label>
          {ret.l.quantity > 1 && ret.conditionIn !== 'Lost' && <label><span style={lbl}>Quantity returned (of {ret.l.quantity})</span><input style={inp} type="number" min={1} max={ret.l.quantity} value={ret.quantityReturned} onChange={e => setRet(r => r && { ...r, quantityReturned: e.target.value })}/></label>}
          {ret.conditionIn !== 'Lost' && <label><span style={lbl}>Kept at *</span><input style={inp} list="ret-places" value={ret.storageLocation} onChange={e => setRet(r => r && { ...r, storageLocation: e.target.value })}/><datalist id="ret-places">{TOOL_STORE_PLACES.map(p => <option key={p} value={p}/>)}</datalist></label>}
          <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Inspection remarks {ret.conditionIn !== 'Good' ? '*' : ''}</span><input style={inp} value={ret.inspectionRemarks} onChange={e => setRet(r => r && { ...r, inspectionRemarks: e.target.value })} placeholder={ret.conditionIn === 'Good' ? 'e.g. Checked, working, all accessories received' : 'What was found / missing?'}/></label>
        </div>
      </>, saveReturn, ret.conditionIn === 'Lost' ? 'Record as lost' : 'Record return', ret.conditionIn === 'Lost' ? '#DC2626' : '#16A34A')}

      {/* Clearance */}
      {clr && modal(() => setClr(null), 760, `Tool clearance — ${clr.h.name}`, 'Every tool the employee holds must be handed back and inspected. A clearance certificate is printed at the end.', <>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
          <label><span style={lbl}>Reason *</span><select style={inp} value={clr.reason} onChange={e => setClr(c => c && { ...c, reason: e.target.value })}>{REASONS.map(r => <option key={r}>{r}</option>)}</select></label>
          <label><span style={lbl}>Last working day</span><input style={inp} type="date" value={clr.lastWorkingDay} onChange={e => setClr(c => c && { ...c, lastWorkingDay: e.target.value })}/></label>
          <label><span style={lbl}>Handed over on</span><input style={inp} type="date" max={todayIso()} value={clr.clearanceDate} onChange={e => setClr(c => c && { ...c, clearanceDate: e.target.value })}/></label>
          <label><span style={lbl}>Received by *</span>{empSelect(clr.receivedByName, v => setClr(c => c && { ...c, receivedByName: v }))}</label>
          <label><span style={lbl}>Inspected by *</span>{empSelect(clr.inspectedByName, v => setClr(c => c && { ...c, inspectedByName: v }))}</label>
          <label><span style={lbl}>Kept at *</span><input style={inp} list="clr-places" value={clr.storageLocation} onChange={e => setClr(c => c && { ...c, storageLocation: e.target.value })}/><datalist id="clr-places">{TOOL_STORE_PLACES.map(p => <option key={p} value={p}/>)}</datalist></label>
        </div>
        <table className="data-table" style={{ fontSize: 12, width: '100%', marginTop: 14, tableLayout: 'fixed' }}>
          <colgroup><col style={{ width: '38%' }}/><col style={{ width: '20%' }}/><col style={{ width: '42%' }}/></colgroup>
          <thead><tr><th>Tool</th><th>Condition *</th><th>Remarks</th></tr></thead>
          <tbody>{clr.h.loans.map(l => {
            const it = clr.items[l.id]; const set = (k: 'conditionIn' | 'remarks', v: string) => setClr(c => c && { ...c, items: { ...c.items, [l.id]: { ...c.items[l.id], [k]: v } } });
            const pend = damages.find(d => d.loanId === l.id && d.status === 'Pending');
            return <tr key={l.id}>
              <td style={{ wordBreak: 'break-word' }}><div style={{ fontWeight: 700 }}>{l.toolCode} · {l.toolName}{l.quantity > 1 ? ` × ${l.quantity}` : ''}</div><div style={{ fontSize: 10, color: '#94A3B8' }}>{isPerm(l) ? 'Permanent' : 'Temporary'} · since {fmtD(l.issueDate)}{l.accessories ? ` · with ${l.accessories}` : ''}</div>
                {pend && <div style={{ fontSize: 10, color: '#B45309', fontWeight: 700 }}>Damage slip {pend.reportNo} pending — decide it first</div>}</td>
              <td><select style={{ ...inp, padding: '6px 8px', color: COND_COLOR[it.conditionIn], fontWeight: 700 }} value={it.conditionIn} onChange={e => set('conditionIn', e.target.value)}>{COND_IN.map(c => <option key={c}>{c}</option>)}</select></td>
              <td><input style={{ ...inp, padding: '6px 8px' }} value={it.remarks} onChange={e => set('remarks', e.target.value)} placeholder={it.conditionIn === 'Good' ? 'optional' : 'what is wrong / missing? *'}/></td>
            </tr>;
          })}</tbody>
        </table>
        <label style={{ display: 'block', marginTop: 10 }}><span style={lbl}>Remarks</span><input style={inp} value={clr.remarks} onChange={e => setClr(c => c && { ...c, remarks: e.target.value })} placeholder="e.g. Cost of lost multimeter to be recovered from final settlement"/></label>
        {clr.h.loans.some(l => clr.items[l.id].conditionIn !== 'Good') && note('#FFFBEB', '#FCD34D', '#92400E', 'Damaged tools go “Under repair”, lost tools leave the stock in the Tools Master. The certificate shows them as “Cleared with remarks”.')}
      </>, saveClearance, 'Record clearance & print', '#7C3AED')}
    </div>
  );
}

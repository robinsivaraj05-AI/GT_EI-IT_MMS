import { useEffect, useMemo, useRef, useState, Fragment } from 'react';
import { useNavigate } from 'react-router-dom';
import { Boxes, Plus, Search, Edit2, Trash2, X, Download, Upload, Printer, ClipboardCheck, Hammer, History, Wrench, FileSpreadsheet, Copy, Info, ChevronDown, ChevronRight } from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useEmployees } from '../context/EmployeeContext';
import { TOOL_CATEGORIES, TOOL_STORE_PLACES, TOOL_CONDITIONS, TOOL_UNITS, lifeOf, type Tool } from '../config/tools';
import { printReport } from '../utils/reportSignature';

// Tools Master: every tool the department owns (serial no., model, purchase date, calibration, cost),
// with a monthly audit. The Tools Log issues tools from this list.

interface Audit { id: string; month: string; toolId: string; status: string; remarks: string; checkedBy: string; checkedAt: string; auditDate?: string; auditor?: string; }
interface AuditSession { id: string; month: string; auditDate: string; auditor: string; remarks: string; total: number; verified: number; withUser: number; damaged: number; missing: number; savedBy: string; savedAt: string; status?: 'Complete' | 'Partial'; pending?: number; pendingCodes?: string[]; }

const AUDIT_STATUS: Record<string, { c: string; bg: string; label: string }> = {
  Verified:    { c: '#15803D', bg: '#DCFCE7', label: '✓ Verified' },
  'With user': { c: '#1D4ED8', bg: '#DBEAFE', label: 'With user' },
  Damaged:     { c: '#B45309', bg: '#FEF3C7', label: 'Damaged' },
  Missing:     { c: '#B91C1C', bg: '#FEE2E2', label: 'Missing' },
};
const COND_COLOR: Record<string, string> = { Good: '#15803D', 'Under repair': '#B45309', 'Out of service': '#64748B' };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => iso(new Date());
const thisMonth = () => todayIso().slice(0, 7);
const fmtD = (s?: string) => { if (!s) return 'Nil'; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
const fmtMonth = (m: string) => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }); };
const aed = (n: number) => `AED ${Math.round(n).toLocaleString('en-US')}`;
const nameOnly = (s: string) => (s || '').replace(/\s*\(.*\)$/, '');
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
const calState = (t: Tool) => {
  if (!t.calibrationDue) return null;
  const days = Math.round((new Date(t.calibrationDue + 'T00:00:00').getTime() - new Date(todayIso() + 'T00:00:00').getTime()) / 86400000);
  return days < 0 ? { c: '#DC2626', t: `overdue ${-days}d` } : days <= 30 ? { c: '#D97706', t: `due in ${days}d` } : null;
};

const BLANK = { toolCode: '', name: '', category: '', make: '', modelNo: '', serialNo: '', purchaseDate: '', cost: '', lifeYears: '', quantity: '1', unit: 'Nos', homeLocation: 'E&I Store', condition: 'Good', calibrationDue: '', remarks: '' };

// Excel column headings (template) → tool field. Several spellings are accepted on import.
const COLS: [string, keyof typeof BLANK, string[]][] = [
  ['Tool code', 'toolCode', ['code', 'tool code', 'tag', 'tool no', 'asset no']],
  ['Description', 'name', ['description', 'tool', 'tool name', 'name', 'item', 'item description']],
  ['Category', 'category', ['category', 'type']],
  ['Make', 'make', ['make', 'brand', 'manufacturer']],
  ['Model no.', 'modelNo', ['model', 'model no', 'model number']],
  ['Serial no.', 'serialNo', ['serial', 'serial no', 'serial number', 's/n', 'sn']],
  ['Quantity', 'quantity', ['qty', 'quantity']],
  ['Unit', 'unit', ['unit', 'uom']],
  ['Purchase date', 'purchaseDate', ['purchase date', 'purchasing date', 'date of purchase', 'purchased']],
  ['Calibration due', 'calibrationDue', ['calibration', 'calibration date', 'calibration due', 'cal due']],
  ['Cost (AED)', 'cost', ['cost', 'cost (aed)', 'price', 'value', 'amount']],
  ['Life (years)', 'lifeYears', ['life', 'life years', 'life (years)', 'life span', 'useful life', 'life span (years)']],
  ['Kept at', 'homeLocation', ['kept at', 'location', 'storage', 'storage location']],
  ['Condition', 'condition', ['condition', 'status']],
  ['Remarks', 'remarks', ['remarks', 'remark', 'notes', 'comments']],
];
const normH = (s: string) => s.toLowerCase().replace(/[^a-z/ ]/g, ' ').replace(/\s+/g, ' ').trim();
const cellToStr = (v: any, field: string) => {
  if (v instanceof Date) return iso(v);
  if (typeof v === 'number' && (field === 'purchaseDate' || field === 'calibrationDue')) { const d = XLSX.SSF.parse_date_code(v); return d ? `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}` : ''; }
  const s = String(v ?? '').trim();
  if (field === 'purchaseDate' || field === 'calibrationDue') {
    if (/^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(s)) { const [d, m, y] = s.split(/[/.-]/); return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`; }   // DD/MM/YYYY
    if (/^\d{1,2}[ -][A-Za-z]{3,9}[ ,-]+\d{4}$/.test(s)) { const d = new Date(s.replace(/-/g, ' ')); if (!isNaN(d.getTime())) return iso(d); }      // 15-Mar-2024
  }
  return s;
};

export default function ToolsMaster() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const canWrite = !!user && user.role !== 'guest';      // may request a tool issue (Tools Log)
  const canEdit = isManager;                              // Tools Master add / edit / upload: Manager & Deputy only
  const canAudit = canWrite;                              // monthly audit marks: Manager, Deputy, Engineer

  const [allTools, setTools] = useState<Tool[]>([]);
  // Tools with no stock left (all used up / lost / scrapped) leave the master list and the monthly audit → "Zero stock" tab
  const [moves, setMoves] = useState<Move[]>([]);
  // Units given as permanent custody (shift kit etc.) have left the store for good: they are not counted in the
  // tool's quantity, value or audit. A tool whose every unit is in permanent custody moves to Zero stock / history.
  const permQty = useMemo(() => { const m = new Map<string, number>(); moves.filter(l => l.status === 'Issued' && l.handover === 'Permanent').forEach(l => m.set(l.toolId, (m.get(l.toolId) || 0) + (Number(l.quantity) || 0))); return m; }, [moves]);
  const permOf = (t: Tool) => Math.min(Number(t.quantity) || 0, permQty.get(t.id) || 0);
  const effQ = (t: Tool) => Math.max(0, (Number(t.quantity) || 0) - permOf(t));                 // quantity the store still owns
  const retIssued = (t: Tool) => Math.max(0, (Number(t.issuedQty) || 0) - permOf(t));           // issued and coming back
  const tools = useMemo(() => allTools.filter(t => effQ(t) > 0 || retIssued(t) > 0), [allTools, permQty]);   // eslint-disable-line react-hooks/exhaustive-deps
  const zeroTools = useMemo(() => allTools.filter(t => !(effQ(t) > 0 || retIssued(t) > 0)), [allTools, permQty]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [zeroView, setZeroView] = useState(false);
  // issue / return records — shown in each tool's drop-down (who has it now, full movement history)
  type Move = { id: string; loanNo: string; toolId: string; quantity: number; status: string; handover?: string; shift?: string; issuedToName: string; issuedToType: string; issuedToCompany: string; issuedByName: string;
    purpose: string; workLocation: string; issueDate: string; expectedReturn: string; returnDate: string; conditionIn: string; quantityReturned: number; inspectedByName: string; receivedByName: string;
    storageLocation: string; inspectionRemarks: string; consumedDate?: string; consumedRemarks?: string; decisionComment?: string; createdAt: string };
  const [openTool, setOpenTool] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [place, setPlace] = useState('');
  const [cond, setCond] = useState('');
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [copyOf, setCopyOf] = useState<Tool | null>(null);   // Add form pre-filled from another tool
  const [saving, setSaving] = useState(false);
  // audit
  const [auditMode, setAuditMode] = useState(false);
  const [month, setMonth] = useState(thisMonth());
  const [audits, setAudits] = useState<Audit[]>([]);
  const [auditFilter, setAuditFilter] = useState<'' | 'unchecked' | 'issues'>('');
  const [note, setNote] = useState<{ tool: Tool; status: string; remarks: string } | null>(null);
  // import
  const fileRef = useRef<HTMLInputElement>(null);
  const [imp, setImp] = useState<{ rows: any[]; file: string; forceNew?: boolean; result?: { created: number; updated: number; unchanged: number; skipped: string[] } } | null>(null);

  // Duplicates (same row uploaded more than once) — Manager / Deputy can review and remove them
  type DupT = { id: string; toolCode: string; name: string; make: string; modelNo: string; serialNo: string; quantity: number };
  const [dupes, setDupes] = useState<{ keep: DupT; remove: DupT[]; kept: DupT[] }[]>([]);
  const [dupOpen, setDupOpen] = useState<Set<string> | null>(null);   // ids ticked for removal
  const loadDupes = async () => { if (!isManager) return; try { setDupes(await apiFetch('/api/tools/duplicates')); } catch { setDupes([]); } };
  const dupCount = dupes.reduce((n, g) => n + g.remove.length, 0);
  const removeDupes = async () => {
    if (!dupOpen?.size) return;
    if (!window.confirm(`Remove ${dupOpen.size} duplicate tool(s) from the Tools Master? This cannot be undone.`)) return;
    setSaving(true);
    try { const r = await apiFetch('/api/tools/remove-duplicates', { method: 'POST', body: JSON.stringify({ ids: [...dupOpen] }) }); alert(`${r.removed} duplicate(s) removed.`); setDupOpen(null); await load(); }
    catch (e: any) { alert(e?.message || 'Could not remove duplicates'); } finally { setSaving(false); }
  };
  const load = async () => {
    setLoading(true); setError('');
    try { setTools(await apiFetch('/api/tools')); loadDupes(); apiFetch('/api/tool-loans').then(setMoves).catch(() => setMoves([])); } catch (e: any) { setError(e?.message || 'Could not load the tools master'); } finally { setLoading(false); }
  };
  // Saved (completed) audits + who / when for the current one
  const { employees } = useEmployees();
  const activeEmps = useMemo(() => employees.filter(e => e.status !== 'resigned' && e.status !== 'not_joined').sort((a, b) => a.name.localeCompare(b.name)), [employees]);
  const nk = (x: string) => (x || '').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/, '').replace(/[^a-z]/g, '');
  const [sessions, setSessions] = useState<AuditSession[]>([]);
  const loadSessions = async () => { try { setSessions(await apiFetch('/api/tools/audit-sessions')); } catch { setSessions([]); } };
  useEffect(() => { loadSessions(); }, []);
  const anySession = sessions.find(x => x.month === month);
  const session = anySession && anySession.status !== 'Partial' ? anySession : undefined;          // complete = closed
  const partial = anySession && anySession.status === 'Partial' ? anySession : undefined;          // saved part-way, still open
  const curSession = sessions.find(x => x.month === thisMonth() && x.status !== 'Partial');
  const curPartial = sessions.find(x => x.month === thisMonth() && x.status === 'Partial');
  const [auditDate, setAuditDate] = useState(todayIso());
  const [auditor, setAuditor] = useState<{ name: string; empId: string }>({ name: '', empId: '' });
  useEffect(() => { if (!auditor.name) { const me = activeEmps.find(e => nk(e.name) === nk(user?.name || '')); if (me) setAuditor({ name: me.name, empId: me.empId }); } }, [activeEmps]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setAuditDate(month === thisMonth() ? todayIso() : `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()).padStart(2, '0')}`); }, [month]);
  const saveSession = async () => {
    const left = tools.filter(t => !auditOf.has(t.id)).length;
    if (!stats.checked) return alert('Check at least one tool first.');
    if (!auditor.name) return alert('Select who did the audit.');
    if (left ? !window.confirm(`Save a PARTIAL audit for ${fmtMonth(month)}?\n\n${stats.checked} tool(s) checked are saved.\n${left} tool(s) not checked stay at the bottom as “Not verified yet” — finish them later and save again.`)
      : !window.confirm(`Save the ${fmtMonth(month)} audit (${tools.length} tools, audited by ${auditor.name} on ${fmtD(auditDate)})? After saving, changes need a Manager / Deputy to reopen it.`)) return;
    try { const r = await apiFetch('/api/tools/audit-sessions', { method: 'POST', body: JSON.stringify({ month, auditDate, auditor: auditor.name, auditorEmpId: auditor.empId, partial: left > 0 }) }); setSessions(x => [r, ...x.filter(y => y.month !== r.month)]); load(); }
    catch (e: any) { alert(e?.message || 'Could not save the audit'); }
  };
  const reopenSession = async () => {
    if (!window.confirm(`Reopen the ${fmtMonth(month)} audit for changes?`)) return;
    try { await apiFetch(`/api/tools/audit-sessions/${month}`, { method: 'DELETE' }); setSessions(x => x.filter(y => y.month !== month)); load(); } catch (e: any) { alert(e?.message); }
  };
  const loadAudits = async (m = month) => { try { setAudits(await apiFetch(`/api/tools/audits?month=${m}`)); } catch { setAudits([]); } };
  useEffect(() => { load(); }, []);
  useEffect(() => { loadAudits(month); }, [month]);   // eslint-disable-line react-hooks/exhaustive-deps

  const auditOf = useMemo(() => new Map(audits.map(a => [a.toolId, a])), [audits]);
  const places = useMemo(() => [...new Set([...TOOL_STORE_PLACES, ...tools.map(t => t.homeLocation).filter(Boolean)])], [tools]);
  const cats = useMemo(() => [...new Set([...tools.map(t => t.category).filter(Boolean)])].sort(), [tools]);

  // Present value counts only usable tools the store owns: not damaged / under repair / out of service,
  // and not the quantity given as permanent custody (shift kit). Zero-stock and used-up tools have quantity 0 already.
  const valueOf = (t: Tool) => {
    const q = Number(t.quantity) || 0, c = Number(t.cost) || 0, pq = Math.min(q, permQty.get(t.id) || 0);
    const bad = t.condition !== 'Good';
    const cq = bad ? 0 : Math.max(0, q - pq);
    const per = (n: number) => n ? (lifeOf({ ...t, quantity: n })?.bookValue ?? c * n) : 0;
    return { qty: cq, cost: c * cq, now: per(cq), perm: bad ? 0 : per(pq), damaged: bad ? per(q) : 0, permQ: bad ? 0 : pq, bad };
  };
  const stats = useMemo(() => {
    const units = tools.reduce((s, t) => s + effQ(t), 0);
    const value = tools.reduce((s, t) => s + valueOf(t).cost, 0);
    const book = tools.reduce((s, t) => s + valueOf(t).now, 0);
    const exPerm = tools.reduce((s, t) => s + valueOf(t).perm, 0), exDamaged = tools.reduce((s, t) => s + valueOf(t).damaged, 0);
    const extended = tools.filter(t => lifeOf(t)?.extended).length;
    const out = tools.filter(t => retIssued(t) > 0).length;
    const outUnits = tools.reduce((s, t) => s + retIssued(t), 0);
    const permUnits = allTools.reduce((s, t) => s + permOf(t), 0);
    const inStore = tools.reduce((s, t) => s + (Number(t.available) || 0), 0);
    const cal = tools.filter(t => calState(t)).length;
    const checked = tools.filter(t => auditOf.has(t.id)).length;
    const issues = audits.filter(a => a.status === 'Damaged' || a.status === 'Missing').length;
    return { units, outUnits, permUnits, inStore, value, book, exPerm, exDamaged, extended, out, cal, checked, issues, repair: tools.filter(t => t.condition !== 'Good').length };
  }, [tools, allTools, audits, auditOf, permQty]);   // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return tools.filter(x => (!cat || x.category === cat) && (!place || x.homeLocation === place) && (!cond || x.condition === cond)
      && (!t || `${x.toolCode} ${x.name} ${x.category} ${x.make} ${x.modelNo} ${x.serialNo} ${x.homeLocation} ${x.remarks} ${(x.holders || []).join(' ')}`.toLowerCase().includes(t))
      && (!auditMode || !auditFilter || (auditFilter === 'unchecked' ? !auditOf.has(x.id) : ['Damaged', 'Missing'].includes(auditOf.get(x.id)?.status || ''))))
      // audit: checked tools first, the ones not verified yet at the bottom
      .sort((a, b) => auditMode ? Number(!auditOf.has(a.id)) - Number(!auditOf.has(b.id)) : 0);
  }, [tools, q, cat, place, cond, auditMode, auditFilter, auditOf]);
  const firstUnchecked = auditMode ? shown.findIndex(x => !auditOf.has(x.id)) : -1;

  // Life span from the purchase date: progress, time left; after the end → "Extended use" (value 0)
  const lifeCell = (t: Tool) => {
    const L = lifeOf(t);
    if (!L) return <span style={{ fontSize: 10, color: '#94A3B8' }} title="Set the purchase date and life span (years) with Edit">{t.lifeYears ? 'life: set purchase date' : 'life span not set'}</span>;
    const yr = (y: number) => y >= 1 ? `${y.toFixed(1).replace(/\.0$/, '')} yr${y >= 1.05 ? 's' : ''}` : `${Math.max(0, Math.round(y * 12))} mo`;
    const c = L.extended ? '#B45309' : L.pct >= 80 ? '#D97706' : '#16A34A';
    return <div style={{ minWidth: 120 }}>
      <div style={{ fontSize: 11, fontWeight: 700, color: '#334155' }}>{L.life} yr{L.life === 1 ? '' : 's'} · till {fmtD(L.end)}</div>
      <div style={{ height: 6, background: '#F1F5F9', borderRadius: 3, margin: '3px 0', overflow: 'hidden' }}><div style={{ width: `${L.pct}%`, height: '100%', background: c }}/></div>
      {L.extended ? <span style={{ fontSize: 10, fontWeight: 800, color: '#B45309', background: '#FEF3C7', padding: '1px 6px', borderRadius: 8 }}>Extended use · {yr(-L.leftYears)} past</span>
        : <div style={{ fontSize: 10, color: c, fontWeight: 600 }}>{yr(L.leftYears)} left</div>}
    </div>;
  };

  // Drop-down under a tool: who has it now, every issue / return, remarks
  const detailsOf = (t: Tool) => {
    const mine = moves.filter(m => m.toolId === t.id && !['Pending', 'Rejected'].includes(m.status)).sort((a, b) => (b.issueDate || '').localeCompare(a.issueDate || '') || b.createdAt.localeCompare(a.createdAt));
    const out = mine.filter(m => m.status === 'Issued');
    const h3 = (txt: string) => <div style={{ fontSize: 11, fontWeight: 800, color: '#475569', textTransform: 'uppercase', letterSpacing: 0.4, margin: '0 0 6px' }}>{txt}</div>;
    const kv = (k: string, v: React.ReactNode) => <div style={{ fontSize: 12, color: '#334155', padding: '2px 0' }}><span style={{ color: '#94A3B8', display: 'inline-block', minWidth: 110 }}>{k}</span>{v || <span style={{ color: '#CBD5E1' }}>—</span>}</div>;
    const stat = (m: Move) => m.status === 'Issued' ? ['With user', '#1D4ED8'] : m.status === 'Consumed' ? ['Used up', '#6D28D9'] : m.status === 'Lost' ? ['Lost', '#B91C1C'] : [`Returned · ${m.conditionIn || '—'}`, m.conditionIn === 'Good' ? '#15803D' : '#B45309'];
    return (
      <div style={{ display: 'grid', gridTemplateColumns: '250px minmax(0, 1fr)', gap: 20, position: 'sticky', left: 44, width: 'min(1180px, calc(100vw - 380px))', boxSizing: 'border-box' }}>
        <div>
          {h3('Stock')}
          {kv('Total', `${t.quantity} ${t.unit}`)}{kv('In store', <b style={{ color: t.available ? '#15803D' : '#DC2626' }}>{t.available}</b>)}{kv('Issued now', t.issuedQty || 0)}{kv('Kept at', t.homeLocation)}
          <div style={{ height: 8 }}/>
          {h3('Tool details')}
          {kv('Make / model', [t.make, t.modelNo].filter(Boolean).join(' / '))}{kv('Serial no.', t.serialNo)}{kv('Purchased', fmtD(t.purchaseDate))}{kv('Calibration due', t.calibrationDue ? fmtD(t.calibrationDue) : '')}
          {kv('Remarks', t.remarks ? <i>{t.remarks}</i> : '')}
          {kv('Last audit', t.lastAudit ? `${t.lastAudit.status} · ${fmtD(t.lastAudit.auditDate || t.lastAudit.checkedAt)}${t.lastAudit.auditor ? ` · ${t.lastAudit.auditor}` : ''}` : 'never')}
        </div>
        <div>
          {h3(`With now (${out.reduce((s, m) => s + (Number(m.quantity) || 0), 0)})`)}
          {out.length === 0 ? <div style={{ fontSize: 12, color: '#94A3B8', marginBottom: 10 }}>Nobody — all in store.</div> : (
            <table style={{ width: '100%', fontSize: 12, borderCollapse: 'collapse', marginBottom: 12 }}>
              <tbody>{out.map(m => (
                <tr key={m.id} style={{ borderBottom: '1px solid #EEF2F7' }}>
                  <td style={{ padding: '4px 6px', fontWeight: 700, color: '#1E293B' }}>{m.issuedToName}{m.issuedToType !== 'Employee' && m.issuedToCompany ? <span style={{ fontWeight: 400, color: '#64748B' }}> · {m.issuedToCompany}</span> : null}</td>
                  <td style={{ padding: '4px 6px' }}>× {m.quantity}</td>
                  <td style={{ padding: '4px 6px', color: m.handover === 'Permanent' ? '#6D28D9' : '#1D4ED8' }}>{m.handover === 'Permanent' ? `Permanent${m.shift ? ` · shift ${m.shift}` : ''}` : `back by ${fmtD(m.expectedReturn)}`}</td>
                  <td style={{ padding: '4px 6px', color: '#64748B' }}>since {fmtD(m.issueDate)}</td>
                  <td style={{ padding: '4px 6px', color: '#94A3B8', fontFamily: 'monospace' }}>{m.loanNo}</td>
                </tr>))}</tbody>
            </table>
          )}
          {h3(`Movement history (${mine.length})`)}
          {mine.length === 0 ? <div style={{ fontSize: 12, color: '#94A3B8' }}>Never issued.</div> : (
            <div style={{ maxHeight: 260, overflow: 'auto', border: '1px solid #E5E7EB', borderRadius: 8, background: '#fff' }}>
              <table style={{ width: '100%', fontSize: 11.5, borderCollapse: 'collapse' }}>
                <thead><tr style={{ background: '#F1F5F9', color: '#475569', textAlign: 'left' }}>{['Ref', 'Issued', 'To', 'Given by · purpose', 'Back / used', 'Result', 'Inspected · kept at', 'Remarks'].map(h => <th key={h} style={{ padding: '5px 6px', fontWeight: 700, position: 'sticky', top: 0, background: '#F1F5F9' }}>{h}</th>)}</tr></thead>
                <tbody>{mine.map(m => { const [st, c] = stat(m); return (
                  <tr key={m.id} style={{ borderTop: '1px solid #EEF2F7', verticalAlign: 'top' }}>
                    <td style={{ padding: '5px 6px', fontFamily: 'monospace', color: '#EA580C', whiteSpace: 'nowrap' }}>{m.loanNo}</td>
                    <td style={{ padding: '5px 6px', whiteSpace: 'nowrap' }}>{fmtD(m.issueDate)}</td>
                    <td style={{ padding: '5px 6px', fontWeight: 600 }}>{m.issuedToName}{m.quantity > 1 ? ` × ${m.quantity}` : ''}</td>
                    <td style={{ padding: '5px 6px', color: '#475569' }}>{m.issuedByName}{m.purpose ? <div style={{ color: '#94A3B8' }}>{m.purpose}</div> : null}</td>
                    <td style={{ padding: '5px 6px', whiteSpace: 'nowrap' }}>{m.status === 'Issued' ? '—' : fmtD(m.status === 'Consumed' ? m.consumedDate : m.returnDate)}</td>
                    <td style={{ padding: '5px 6px', fontWeight: 700, color: c }}>{st}{m.status === 'Returned' && m.quantityReturned < m.quantity ? <div style={{ color: '#DC2626' }}>{m.quantity - m.quantityReturned} missing</div> : null}</td>
                    <td style={{ padding: '5px 6px', color: '#475569' }}>{m.inspectedByName}{m.storageLocation ? <div style={{ color: '#94A3B8' }}>{m.storageLocation}</div> : null}</td>
                    <td style={{ padding: '5px 6px', color: '#475569', fontStyle: 'italic' }}>{m.status === 'Consumed' ? m.consumedRemarks : m.inspectionRemarks}</td>
                  </tr>); })}</tbody>
              </table>
            </div>
          )}
          <div onClick={() => navigate(`/tools-log?q=${encodeURIComponent(t.toolCode)}`)} style={{ fontSize: 11, color: '#2563EB', cursor: 'pointer', fontWeight: 600, marginTop: 6 }}>Open in Tools Log ›</div>
        </div>
      </div>
    );
  };

  // ── add / edit ──
  const save = async () => {
    if (!form) return;
    if (!form.name.trim()) return alert('Enter the tool description.');
    setSaving(true);
    try {
      const body = JSON.stringify({ ...form, quantity: Number(form.quantity) || 0, cost: Number(form.cost) || 0, lifeYears: Number(form.lifeYears) || 0 });
      if (editId) await apiFetch(`/api/tools/${editId}`, { method: 'PUT', body }); else await apiFetch('/api/tools', { method: 'POST', body });
      await load(); setForm(null); setEditId(null);
    } catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); }
  };
  const remove = async (t: Tool) => {
    if (!window.confirm(`Delete ${t.toolCode} ${t.name} from the master list?`)) return;
    try { await apiFetch(`/api/tools/${t.id}`, { method: 'DELETE' }); setTools(ts => ts.filter(x => x.id !== t.id)); } catch (e: any) { alert(e?.message || 'Could not delete'); }
  };
  const markRepaired = async (t: Tool) => {
    try { await apiFetch(`/api/tools/${t.id}`, { method: 'PUT', body: JSON.stringify({ condition: 'Good' }) }); await load(); } catch (e: any) { alert(e?.message); }
  };

  // ── audit ──
  const setAudit = async (t: Tool, status: string, remarks = '') => {
    if ((status === 'Damaged' || status === 'Missing') && !remarks) { setNote({ tool: t, status, remarks: auditOf.get(t.id)?.remarks || '' }); return; }
    try {
      if (status && !auditor.name) { alert('Select who is doing the audit (top of the audit panel).'); return; }
      const r = await apiFetch('/api/tools/audits', { method: 'POST', body: JSON.stringify({ month, toolId: t.id, status, remarks, auditDate, auditor: auditor.name, auditorEmpId: auditor.empId }) });
      setAudits(as => [...as.filter(a => a.toolId !== t.id), ...(status ? [r] : [])]);
      if (status === 'Damaged') load();
    } catch (e: any) { alert(e?.message || 'Could not save the audit'); }
  };
  const verifyAllInStore = async () => {
    const list = shown.filter(t => !auditOf.has(t.id));
    if (!list.length) return;
    if (!window.confirm(`Mark ${list.length} unchecked tool(s) as ${list.some(t => t.issuedQty) ? 'Verified / With user' : 'Verified'} for ${fmtMonth(month)}?`)) return;
    for (const t of list) await setAudit(t, t.issuedQty > 0 && t.available === 0 ? 'With user' : 'Verified');
  };

  // ── Excel ──
  // Sheet 1 has exactly the template columns, so a downloaded list can be edited and uploaded again.
  const toolRow = (t: Tool, i: number) => ({ 'Sl. No': i + 1, ...Object.fromEntries(COLS.map(([h, k]) => [h, k === 'cost' || k === 'quantity' ? (Number((t as any)[k]) || '') : (t as any)[k] ?? ''])) });
  const listSheet = (rows: any[]) => {
    const header = ['Sl. No', ...COLS.map(c => c[0])];
    const ws = rows.length ? XLSX.utils.json_to_sheet(rows, { header }) : XLSX.utils.aoa_to_sheet([header, ...Array.from({ length: 30 }, (_, i) => [i + 1])]);
    ws['!cols'] = [{ wch: 6 }, { wch: 10 }, { wch: 34 }, { wch: 24 }, { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 8 }, { wch: 7 }, { wch: 14 }, { wch: 15 }, { wch: 11 }, { wch: 18 }, { wch: 14 }, { wch: 30 }];
    return ws;
  };
  const instructionsSheet = () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['E&I Tools Master — how to fill the “Tools list” sheet'],
      [],
      ['Column', 'Required?', 'What to enter', 'Example'],
      ['Sl. No', 'No', 'Running number, only for your reference (ignored on upload)', '1'],
      ['Tool code', 'No', 'Leave blank for a NEW tool — the system gives TL-001, TL-002 … To UPDATE a tool, keep its code exactly as downloaded.', 'TL-004'],
      ['Description', 'Yes (new tools)', 'Name of the tool', 'Insulation resistance tester'],
      ['Category', 'No', TOOL_CATEGORIES.join(' / '), 'Test & measuring instrument'],
      ['Make', 'No', 'Manufacturer / brand', 'Megger'],
      ['Model no.', 'No', 'Model number', 'MIT420'],
      ['Serial no.', 'No', 'Serial number — must be unique', 'MIT-88812'],
      ['Quantity', 'No', 'Number of units (default 1)', '1'],
      ['Unit', 'No', TOOL_UNITS.join(' / '), 'Nos'],
      ['Purchase date', 'No', 'DD/MM/YYYY (or an Excel date)', '15/03/2024'],
      ['Calibration due', 'No (optional)', 'DD/MM/YYYY — only for instruments that need calibration', '31/12/2026'],
      ['Cost (AED)', 'No (optional)', 'Cost of ONE unit in AED, numbers only', '4500'],
      ['Kept at', 'No', 'Storage location: ' + TOOL_STORE_PLACES.join(' / ') + ' or your own', 'E&I Store'],
      ['Condition', 'No', TOOL_CONDITIONS.join(' / ') + ' (default Good)', 'Good'],
      ['Remarks', 'No', 'Anything else', 'with case and test leads'],
      [],
      ['Updating later'],
      ['1. Tools Master → “Download list” gives the current list in this same format.'],
      ['2. Change the cells you need (keep the Tool code column), add new rows at the bottom with the Tool code blank.'],
      ['3. Upload it with “Upload Excel”. You see a preview: New / Update / No change, before anything is saved.'],
      ['4. Empty cells do not erase anything — to change a value, type the new value.'],
      ['Tools are never deleted by an upload; delete them on the page (Manager / Deputy).'],
    ]);
    ws['!cols'] = [{ wch: 18 }, { wch: 16 }, { wch: 90 }, { wch: 30 }];
    return ws;
  };
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, listSheet(tools.map((t, i) => toolRow(t, i))), 'Tools list');
    const st = XLSX.utils.json_to_sheet(tools.map((t, i) => ({
      'Sl. No': i + 1, 'Tool code': t.toolCode, 'Description': t.name, 'Total value (AED)': (Number(t.cost) || 0) * effQ(t) || '', 'Present value (AED)': t.cost ? Math.round(valueOf(t).now) : '', 'Excluded': valueOf(t).bad ? t.condition : valueOf(t).permQ ? `${valueOf(t).permQ} in permanent custody` : '', 'Life ends': lifeOf(t)?.end || '', 'Life status': lifeOf(t) ? (lifeOf(t)!.extended ? 'Extended use' : `${lifeOf(t)!.leftYears.toFixed(1)} yrs left`) : '',
      'In store': t.available, 'Out now': retIssued(t), 'Permanent custody (not counted)': permOf(t) || '', 'With': (t.holders || []).join(', '),
      'Last movement': t.lastMove ? `${t.lastMove.status === 'Consumed' ? 'Used up' : t.lastMove.status} ${t.lastMove.date} (${t.lastMove.loanNo})` : 'Never issued',
      'Last taker': t.lastMove?.issuedToName || '', 'Inspected by': t.lastMove?.inspectedByName || '', 'Return condition': t.lastMove?.conditionIn || '', 'Last audit': t.lastAudit ? `${t.lastAudit.status} (${t.lastAudit.month})` : 'Never',
      [`Audit ${month}`]: auditOf.get(t.id)?.status || 'Not checked', 'Audit remarks': auditOf.get(t.id)?.remarks || '', 'Checked by': nameOnly(auditOf.get(t.id)?.checkedBy || ''),
    })));
    st['!cols'] = [{ wch: 6 }, { wch: 10 }, { wch: 34 }, { wch: 16 }, { wch: 8 }, { wch: 24 }, { wch: 22 }, { wch: 14 }, { wch: 30 }, { wch: 18 }];
    XLSX.utils.book_append_sheet(wb, st, 'Status & audit (info)');
    XLSX.utils.book_append_sheet(wb, instructionsSheet(), 'Instructions');
    XLSX.writeFile(wb, `Tools_Master_${todayIso()}.xlsx`);
  };
  const downloadTemplate = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, listSheet([]), 'Tools list');
    XLSX.utils.book_append_sheet(wb, instructionsSheet(), 'Instructions');
    XLSX.writeFile(wb, 'Tools_Master_template.xlsx');
  };
  // New / Update / No change, as the server will decide it
  // New / Update / No change for every row, exactly as the server decides it (rows without a code are
  // matched to an existing tool with the same description, make, model, … — each tool once, lowest code first)
  const rowActions = (rows: any[], forceNew: boolean): { t: string; c: string }[] => {
    const k = (v: any) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
    const has = (v: any) => String(v ?? '').trim() !== '';
    const same = (r: any, t: Tool) => has(r.name) && k(r.name) === k(t.name)
      && (['make', 'modelNo', 'unit', 'purchaseDate', 'remarks'] as const).every(f => !has(r[f]) || k(r[f]) === k((t as any)[f]))
      && (!has(r.cost) || Number(String(r.cost).replace(/[^\d.]/g, '')) === Number(t.cost || 0));
    const sorted = [...tools].sort((a, b) => a.toolCode.localeCompare(b.toolCode, undefined, { numeric: true }));
    const seen = new Set<string>();
    return rows.map(r => {
      const bad = (['purchaseDate', 'calibrationDue'] as const).find(f => has(r[f]) && !/^\d{4}-\d{2}-\d{2}$/.test(String(r[f]).trim()));
      if (bad) return { t: `Skip — date “${r[bad]}” not understood`, c: '#DC2626' };
      let m = (has(r.toolCode) && sorted.find(t => k(t.toolCode) === k(r.toolCode))) || (!has(r.toolCode) && has(r.serialNo) && sorted.find(t => k(t.serialNo) === k(r.serialNo))) || undefined;
      if (!m && !has(r.toolCode) && !forceNew) m = sorted.find(t => !seen.has(t.id) && (!has(r.serialNo) || !has(t.serialNo)) && same(r, t));
      if (!m) return has(r.name) ? { t: 'New', c: '#16A34A' } : { t: 'Skip — no description', c: '#DC2626' };
      if (seen.has(m.id)) return { t: `Skip — ${m.toolCode} twice in file`, c: '#DC2626' };
      seen.add(m.id);
      const diff = COLS.some(([, f]) => f !== 'toolCode' && has(r[f]) && k(r[f]) !== k((m as any)[f]) && !((f === 'cost' || f === 'quantity') && Number(r[f]) === Number((m as any)[f])));
      return diff ? { t: `Update ${m.toolCode}`, c: '#2563EB' } : { t: `Already in list (${m.toolCode})`, c: '#94A3B8' };
    });
  };

  const readFile = async (f: File) => {
    try {
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true });
      const sheet = wb.SheetNames.find(n => /tools list/i.test(n)) || wb.SheetNames[0];
      const raw: any[] = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { defval: '' });
      const rows = raw.map(r => {
        const o: any = {};
        Object.entries(r).forEach(([h, v]) => { const col = COLS.find(c => c[2].includes(normH(h)) || normH(c[0]) === normH(h)); if (col && o[col[1]] === undefined) o[col[1]] = cellToStr(v, col[1]); });
        return o;
      }).filter(o => Object.values(o).some(v => String(v).trim()));
      if (!rows.length) return alert('No rows found. Use the template headings (Description, Serial no., Model no., …).');
      if (!rows.some(r => r.name || r.toolCode)) return alert('No “Description” or “Tool code” column found. Use the template headings.');
      setImp({ rows, file: f.name });
    } catch { alert('Could not read the file. Save it as .xlsx and try again.'); }
  };
  const runImport = async () => {
    if (!imp) return;
    setSaving(true);
    try { const r = await apiFetch('/api/tools/import', { method: 'POST', body: JSON.stringify({ rows: imp.rows, forceNew: !!imp.forceNew }) }); setImp({ ...imp, result: r }); await load(); }
    catch (e: any) { alert(e?.message || 'Import failed'); } finally { setSaving(false); }
  };

  // ── Printable audit sheet ──
  const printAudit = () => {
    const rows = shown.map((t, i) => { const a = auditOf.get(t.id); return `<tr><td>${i + 1}</td><td>${esc(t.toolCode)}</td><td>${esc(t.name)}</td><td>${esc([t.make, t.modelNo].filter(Boolean).join(' / '))}</td><td>${esc(t.serialNo)}</td><td style="text-align:center">${t.available}${t.issuedQty ? ` <small>(of ${t.quantity})</small>` : ''}</td><td>${esc(t.homeLocation)}</td><td>${esc((t.holders || []).join(', '))}</td><td>${esc(a?.status || '')}</td><td>${esc(a?.remarks || '')}</td></tr>`; }).join('');
    const done = shown.filter(t => auditOf.has(t.id)).length;
    const html = `<html><head><title>Tool audit ${month}</title><style>body{font-family:Arial,sans-serif;font-size:10pt;margin:18px}table{width:100%;border-collapse:collapse}th,td{border:1px solid #999;padding:4px 6px;text-align:left}th{background:#f1f5f9}h2{margin:6px 0 2px}.sig{display:flex;gap:30px;margin-top:40px}.sig div{flex:1;border-top:1px solid #333;padding-top:4px;text-align:center}@page{size:A4 landscape;margin:12mm}</style></head><body>
      <img src="${window.location.origin}/logo.svg" style="height:36px" onerror="this.style.display='none'"/>
      <h2>E&amp;I Tools — Monthly Audit, ${fmtMonth(month)}</h2><div style="color:#555;margin-bottom:10px">${shown.length} tools · ${done} checked · audit date ${fmtD(session?.auditDate || auditDate)} · audited by ${esc(session?.auditor || auditor.name || '')}${session ? ' · SAVED' : ''} · printed ${fmtD(todayIso())}</div>
      <table><thead><tr><th>Sl.</th><th>Code</th><th>Description</th><th>Make / Model</th><th>Serial no.</th><th>Qty in store</th><th>Kept at</th><th>With</th><th style="width:80px">Audit</th><th style="width:150px">Remarks</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="sig"><div>Audited by</div><div>Verified by</div><div>Manager</div></div><script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
    printReport(html);
  };

  // ── styles ──
  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
  const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
  const iconBtn: React.CSSProperties = { padding: '4px 7px', borderRadius: 6, border: '1px solid #E2E8F0', background: '#fff', color: '#64748B', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11 };
  const pill = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '4px 9px', borderRadius: 6, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4 });
  const setF = (k: keyof typeof BLANK, v: string) => setForm(f => f ? { ...f, [k]: v } : f);
  const sel: React.CSSProperties = { ...inp, height: 34, padding: '0 8px', width: 'auto', fontSize: 12 };
  const impActs = imp && !imp.result ? rowActions(imp.rows, !!imp.forceNew) : [];
  const auditPct = tools.length ? Math.round((stats.checked / tools.length) * 100) : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* Header */}
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#ECFEFF', color: '#0E7490', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Boxes size={22}/></div>
        <div>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>Tools Master</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>All E&amp;I department tools · serial / model no., purchase, calibration, cost · monthly audit · issued through the <span onClick={() => navigate('/tools-log')} style={{ color: '#2563EB', cursor: 'pointer', fontWeight: 600 }}>Tools Log</span></div>
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canEdit && <button className="btn-secondary" onClick={downloadTemplate} title="Empty Excel template with instructions" style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><FileSpreadsheet size={14}/> Template</button>}
          <button className="btn-secondary" onClick={exportXlsx} title="Current list in the template format — edit and upload again to update" style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Download size={14}/> Download list</button>
          {canEdit && <>
            <button className="btn-secondary" onClick={() => fileRef.current?.click()} title="Add new tools and update existing ones from Excel" style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Upload size={14}/> Upload Excel</button>
            <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={e => { const f = e.target.files?.[0]; if (f) readFile(f); e.target.value = ''; }}/>
            <button className="btn-primary" onClick={() => { setEditId(null); setCopyOf(null); setForm({ ...BLANK }); }} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Plus size={14}/> Add tool</button>
          </>}
        </div>
      </div>

      {/* Stats */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
        {([
          [tools.length, 'Tools', `${stats.units} units · ${stats.inStore} in store${stats.permUnits ? ` · ${stats.permUnits} in permanent custody (not counted)` : ''}`, '#0E7490', () => { setCond(''); setAuditMode(false); }],
          [stats.value ? aed(stats.book) : 'Nil', 'Present value', stats.value ? `purchase ${aed(stats.value)}${stats.exPerm || stats.exDamaged ? ` · excl. ${[stats.exPerm && `${aed(stats.exPerm)} permanent custody`, stats.exDamaged && `${aed(stats.exDamaged)} damaged`].filter(Boolean).join(', ')}` : ''}${stats.extended ? ` · ${stats.extended} past life` : ''}` : 'cost × usable quantity in store', '#4F46E5', null],
          [stats.outUnits, 'Issued now (units)', `${stats.out} tool${stats.out === 1 ? '' : 's'} out · see Tools Log`, '#2563EB', () => navigate('/tools-log')],
          [stats.cal, 'Calibration due', 'overdue / within 30 days', '#D97706', () => setQ('')],
          [stats.repair, 'Under repair / out of service', 'not available', '#B45309', () => setCond('Under repair')],
          [session ? 'Saved' : partial ? 'Partial' : `${stats.checked}/${tools.length}`, `Audit ${fmtMonth(month).split(' ')[0]}`, session ? `${fmtD(session.auditDate)} · ${session.auditor}` : partial ? `${tools.length - stats.checked} not verified yet` : stats.issues ? `${stats.issues} damaged / missing · pending` : `${auditPct}% checked · pending`, session ? '#16A34A' : partial ? '#D97706' : '#DC2626', () => setAuditMode(true)],
        ] as [any, string, string, string, null | (() => void)][]).map(([v, t, sub, c, fn], i) => (
          <div key={i} className="glass-card" onClick={fn || undefined} style={{ padding: '12px 16px', borderTop: `3px solid ${c}`, cursor: fn ? 'pointer' : 'default' }}>
            <div style={{ fontSize: typeof v === 'string' && v.length > 8 ? 20 : 26, fontWeight: 900, color: c, lineHeight: 1.2 }}>{v}</div>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>{t}</div>
            <div style={{ fontSize: 11, color: '#94A3B8' }}>{sub}</div>
          </div>
        ))}
      </div>

      {isManager && dupCount > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 14px', borderRadius: 10, background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E', fontSize: 13 }}>
          <Copy size={15}/> <span><b>{dupCount}</b> duplicate tool{dupCount > 1 ? 's' : ''} found — the same rows were uploaded more than once.</span>
          <button onClick={() => setDupOpen(new Set(dupes.flatMap(g => g.remove.map(t => t.id))))} style={{ ...pill('#fff', '#FCD34D', '#92400E'), marginLeft: 'auto' }}>Review &amp; remove</button>
        </div>
      )}

      {!loading && tools.length > 0 && !curSession && curPartial && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 14px', borderRadius: 10, background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E', fontSize: 13 }}>
          <ClipboardCheck size={15}/> <span><b>Audit partly saved</b> — {fmtMonth(thisMonth())}: {month === thisMonth() ? stats.checked : curPartial.total - (curPartial.pending || 0)} of {month === thisMonth() ? tools.length : curPartial.total} checked · partly saved on {fmtD(curPartial.auditDate)} by {curPartial.auditor}. <b>{month === thisMonth() ? tools.length - stats.checked : curPartial.pending} not verified yet.</b></span>
          {canAudit && <button onClick={() => { setMonth(thisMonth()); setAuditMode(true); setAuditFilter(''); }} style={{ ...pill('#fff', '#FCD34D', '#92400E'), marginLeft: 'auto' }}>Continue audit</button>}
        </div>
      )}
      {!loading && tools.length > 0 && !curSession && !curPartial && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '9px 14px', borderRadius: 10, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: 13 }}>
          <ClipboardCheck size={15}/> <span><b>Audit pending</b> — the monthly tool audit for {fmtMonth(thisMonth())} is not saved yet ({month === thisMonth() ? stats.checked : tools.filter(t => t.lastAudit?.month === thisMonth()).length} of {tools.length} tools checked).</span>
          {canAudit && <button onClick={() => { setMonth(thisMonth()); setAuditMode(true); }} style={{ ...pill('#fff', '#FCA5A5', '#B91C1C'), marginLeft: 'auto' }}>Start / continue audit</button>}
        </div>
      )}

      {/* Filters + audit toggle */}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 9 }}>
          {([[false, 'Master list'], [true, 'Monthly audit']] as [boolean, string][]).map(([m, l]) => { const on = !zeroView && auditMode === m; return (
            <button key={l} onClick={() => { setZeroView(false); setAuditMode(m); }} style={{ padding: '6px 14px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5,
              background: on ? '#fff' : 'transparent', color: on ? '#1E293B' : '#64748B', boxShadow: on ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>
              {m ? <ClipboardCheck size={13}/> : <Boxes size={13}/>}{l}
            </button>); })}
          <button onClick={() => { setZeroView(true); setAuditMode(false); }} title="Tools with no stock left (used up / lost / scrapped) — history only, not in the audit" style={{ padding: '6px 14px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5,
            background: zeroView ? '#fff' : 'transparent', color: zeroView ? '#1E293B' : '#64748B', boxShadow: zeroView ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>
            <History size={13}/> Zero stock / history <span style={{ color: zeroTools.length ? '#B45309' : '#94A3B8' }}>{zeroTools.length}</span>
          </button>
        </div>
        {auditMode && <>
          <input type="month" value={month} max={thisMonth()} onChange={e => e.target.value && setMonth(e.target.value)} style={{ ...sel, width: 150 }}/>
          <select value={auditFilter} onChange={e => setAuditFilter(e.target.value as any)} style={sel}>
            <option value="">All tools</option><option value="unchecked">Not checked yet</option><option value="issues">Damaged / missing</option>
          </select>
        </>}
        <select value={cat} onChange={e => setCat(e.target.value)} style={sel}><option value="">All categories</option>{cats.map(c => <option key={c}>{c}</option>)}</select>
        <select value={place} onChange={e => setPlace(e.target.value)} style={sel}><option value="">All locations</option>{places.map(c => <option key={c}>{c}</option>)}</select>
        <select value={cond} onChange={e => setCond(e.target.value)} style={sel}><option value="">Any condition</option>{TOOL_CONDITIONS.map(c => <option key={c}>{c}</option>)}</select>
        <div style={{ position: 'relative', marginLeft: 'auto', minWidth: 250 }}>
          <Search size={13} style={{ position: 'absolute', left: 10, top: 10, color: '#94A3B8' }}/>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search description, serial / model no., code…" style={{ ...inp, height: 34, padding: '0 10px 0 28px' }}/>
        </div>
      </div>

      {auditMode && (
        <div className="glass-card" style={{ padding: '10px 16px', display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#1E293B' }}>Audit — {fmtMonth(month)}</div>
          {session ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '4px 10px', borderRadius: 8, background: '#F0FDF4', border: '1px solid #86EFAC', fontSize: 12, color: '#15803D' }}>
              <ClipboardCheck size={14}/> <b>Saved</b> · audited on {fmtD(session.auditDate)} by <b>{session.auditor}</b> · {session.verified + session.withUser} OK{session.damaged + session.missing ? `, ${session.damaged} damaged, ${session.missing} missing` : ''}
              {isManager && <button onClick={reopenSession} style={{ ...pill('#fff', '#CBD5E1', '#475569'), marginLeft: 4 }}>Reopen</button>}
            </div>
          ) : <>
            {partial && <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #FCD34D', fontSize: 12, color: '#92400E' }}>
              <ClipboardCheck size={14}/> <b>Partly saved</b> · {fmtD(partial.auditDate)} by {partial.auditor} · <b>{tools.length - stats.checked} not verified yet</b>
              {isManager && <button onClick={reopenSession} title="Remove the partial save (marks stay)" style={{ ...pill('#fff', '#CBD5E1', '#475569'), marginLeft: 4 }}>Undo save</button>}</div>}
            {canAudit && <>
            <label style={{ fontSize: 11, color: '#475569', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>Audit date
              <input type="date" value={auditDate} min={`${month}-01`} max={month === thisMonth() ? todayIso() : undefined} onChange={e => setAuditDate(e.target.value)} style={{ ...sel, width: 140, height: 30 }}/></label>
            <label style={{ fontSize: 11, color: '#475569', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5 }}>Audited by
              <select value={auditor.empId || ''} onChange={e => { const em = activeEmps.find(x => x.empId === e.target.value); setAuditor({ name: em?.name || '', empId: em?.empId || '' }); }} style={{ ...sel, height: 30, maxWidth: 230 }}>
                <option value="">Select employee</option>{activeEmps.map(em => <option key={em.id} value={em.empId}>{em.name} ({em.empId})</option>)}
              </select></label>
            </>}
          </>}
          <div style={{ flex: 1, minWidth: 160, height: 8, background: '#F1F5F9', borderRadius: 4, overflow: 'hidden' }}><div style={{ width: `${auditPct}%`, height: '100%', background: auditPct === 100 ? '#16A34A' : '#3B82F6' }}/></div>
          <div style={{ fontSize: 12, color: '#475569' }}><b>{stats.checked}</b> of {tools.length} checked{stats.issues ? <> · <b style={{ color: '#DC2626' }}>{stats.issues} damaged / missing</b></> : ''}</div>
          {canAudit && !session && <button onClick={verifyAllInStore} style={pill('#F0FDF4', '#86EFAC', '#15803D')}><ClipboardCheck size={12}/> Mark unchecked as verified</button>}
          {canAudit && !session && <button onClick={saveSession} disabled={!stats.checked} title={stats.checked < tools.length ? 'Save what is checked — the rest stays as “Not verified yet”' : 'Save and close this month’s audit'}
            style={{ padding: '6px 14px', borderRadius: 7, border: 'none', fontWeight: 800, fontSize: 12, cursor: stats.checked ? 'pointer' : 'not-allowed', color: '#fff', background: !stats.checked ? '#94A3B8' : stats.checked < tools.length ? '#D97706' : '#16A34A' }}>{stats.checked < tools.length ? `Save partial audit (${stats.checked}/${tools.length})` : 'Save audit'}</button>}
          <button onClick={printAudit} style={pill('#fff', '#E2E8F0', '#475569')}><Printer size={12}/> Print audit sheet</button>
        </div>
      )}

      {/* Zero stock / history */}
      {zeroView && (
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          <div style={{ padding: '10px 16px', fontSize: 12, color: '#92400E', background: '#FFFBEB', borderBottom: '1px solid #FDE68A' }}>
            Tools with <b>no stock left</b> (all used up, lost, scrapped or given as permanent custody). They are kept here for history and are <b>not</b> in the master list or the monthly audit. Edit the quantity when new stock arrives — the tool goes back to the master list.
          </div>
          <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1000 }}>
            <thead><tr><th style={{ width: 40 }}></th><th>Code</th><th>Description</th><th>Make / Model no.</th><th>Why zero</th><th>Last movement</th><th>Issues</th><th>Remarks</th><th>Actions</th></tr></thead>
            <tbody>
              {zeroTools.filter(t => { const qq = q.trim().toLowerCase(); return !qq || `${t.toolCode} ${t.name} ${t.make} ${t.modelNo} ${t.remarks}`.toLowerCase().includes(qq); }).map(t => {
                const m = t.lastMove; const isOpen = openTool === t.id;
                const why = permOf(t) > 0 && effQ(t) === 0 ? [`All ${permOf(t)} given as permanent custody`, '#7C3AED'] : m?.status === 'Consumed' ? ['Used up', '#6D28D9'] : m?.status === 'Lost' ? ['Lost', '#B91C1C'] : t.condition === 'Out of service' ? ['Scrapped / out of service', '#475569'] : ['Quantity set to 0', '#64748B'];
                return (
                  <Fragment key={t.id}>
                    <tr style={{ background: isOpen ? '#F8FAFC' : undefined }}>
                      <td><button onClick={() => setOpenTool(isOpen ? null : t.id)} title="Full history" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94A3B8', padding: 0 }}>{isOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</button></td>
                      <td style={{ fontFamily: 'monospace', fontWeight: 800, color: '#94A3B8' }}>{t.toolCode}</td>
                      <td><div style={{ fontWeight: 700, color: '#475569' }}>{t.name}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{t.category}</div></td>
                      <td style={{ color: '#64748B' }}>{t.make || 'Nil'}<div style={{ fontSize: 11 }}>{t.modelNo}</div></td>
                      <td><span style={{ fontSize: 11, fontWeight: 800, padding: '2px 8px', borderRadius: 10, background: '#F1F5F9', color: why[1] }}>{why[0]}</span></td>
                      <td style={{ fontSize: 11, color: '#475569' }}>{m ? <>{fmtD(m.date)} · {m.issuedToName}<div style={{ color: '#94A3B8' }}>{m.loanNo}{m.remarks ? ` — ${m.remarks}` : ''}</div></> : '—'}</td>
                      <td>{m?.totalIssues ?? 0}</td>
                      <td style={{ fontSize: 11, color: '#64748B', maxWidth: 220 }}>{t.remarks || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {canEdit && <button title="Restock / edit — quantity above 0 brings it back to the master list" onClick={() => { setCopyOf(null); setEditId(t.id); setForm({ ...BLANK, ...Object.fromEntries(Object.keys(BLANK).map(k => [k, String((t as any)[k] ?? '')])), cost: t.cost ? String(t.cost) : '' }); }} style={iconBtn}><Edit2 size={12}/></button>}{' '}
                        {isManager && <button title="Delete" onClick={() => remove(t)} style={{ ...iconBtn, color: '#DC2626', borderColor: '#FECACA' }}><Trash2 size={12}/></button>}
                      </td>
                    </tr>
                    {isOpen && <tr><td colSpan={9} style={{ background: '#F8FAFC', padding: '10px 16px 14px 44px' }}>{detailsOf(t)}</td></tr>}
                  </Fragment>
                );
              })}
              {zeroTools.length === 0 && <tr><td colSpan={9} style={{ padding: 28, textAlign: 'center', color: '#94A3B8' }}>No zero-stock tools.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      {/* Table */}
      {!zeroView && <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        {loading ? <div style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>Loading…</div>
        : error ? <div style={{ padding: 32, textAlign: 'center', color: '#B91C1C' }}>{error}</div> : (
          <table className="data-table" style={{ fontSize: 12, minWidth: auditMode ? 1150 : 1200, width: '100%' }}>
            <thead><tr>
              <th style={{ width: 40 }}>Sl. No</th><th>Code</th><th>Description</th><th>Make / Model no.</th><th>Serial no.</th><th style={{ textAlign: 'center' }} title="Quantity in the store now, out of the total owned (issued tools are not counted in store)">In store / Qty</th>
              {!auditMode && <><th>Purchase · life span</th><th>Calibration</th><th style={{ textAlign: 'right' }}>Cost</th></>}<th>Kept at</th><th>Status</th>
              {auditMode && <th>{`Audit ${fmtMonth(month)}`}</th>}{!auditMode && <><th>Actions</th><th title="Audit this month: green = done, orange = pending" style={{ textAlign: 'center', width: 44 }}>Audit</th></>}
            </tr></thead>
            <tbody>
              {shown.map((t, i) => {
                const cs = calState(t); const a = auditOf.get(t.id); const as = a && AUDIT_STATUS[a.status];
                const isOpen = !auditMode && openTool === t.id; const toggle = () => setOpenTool(isOpen ? null : t.id);
                return (
                  <Fragment key={t.id}>
                  {i === firstUnchecked && firstUnchecked >= 0 && <tr><td colSpan={13} style={{ background: '#FFF7ED', borderTop: '2px solid #FDBA74', padding: '8px 16px', fontSize: 12, fontWeight: 800, color: '#C2410C', letterSpacing: .3 }}>
                    NOT VERIFIED YET — {shown.length - firstUnchecked} tool{shown.length - firstUnchecked === 1 ? '' : 's'} {firstUnchecked > 0 ? <span style={{ fontWeight: 500, color: '#9A3412' }}>· {firstUnchecked} checked above</span> : null}</td></tr>}
                  <tr style={{ background: auditMode && a ? (a.status === 'Missing' ? '#FEF2F2' : a.status === 'Damaged' ? '#FFFBEB' : '#F7FEF9') : isOpen ? '#F8FAFC' : undefined }}>
                    <td style={{ color: '#64748B', textAlign: 'center', whiteSpace: 'nowrap' }}>{!auditMode && <button onClick={toggle} title="Details: who has it, movement history, remarks" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94A3B8', padding: 0, verticalAlign: 'middle', marginRight: 2 }}>{isOpen ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</button>}{i + 1}</td>
                    <td style={{ fontFamily: 'monospace', fontWeight: 800, color: '#0E7490', whiteSpace: 'nowrap' }}>{t.toolCode}</td>
                    <td style={{ minWidth: 170, cursor: auditMode ? undefined : 'pointer' }} onClick={auditMode ? undefined : toggle}><div style={{ fontWeight: 700, color: '#1E293B' }}>{t.name}</div><div style={{ fontSize: 11, color: '#94A3B8', display: 'flex', alignItems: 'center', gap: 4 }}>{t.category}{t.remarks && <span title={`Remarks: ${t.remarks}`} style={{ display: 'inline-flex', color: '#94A3B8', cursor: 'help' }}><Info size={11}/></span>}</div></td>
                    <td style={{ color: '#334155' }}>{t.make || 'Nil'}<div style={{ fontSize: 11, color: '#64748B' }}>{t.modelNo || ''}</div></td>
                    <td style={{ fontFamily: 'monospace', color: '#334155' }}>{t.serialNo || 'Nil'}</td>
                    <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }} title={`${t.available} in store${retIssued(t) ? `, ${retIssued(t)} issued (returnable)` : ''}${permOf(t) ? `, ${permOf(t)} given as permanent custody (not counted)` : ''} — store owns ${effQ(t)} of ${t.quantity} bought`}>
                      <div style={{ fontWeight: 800, fontSize: 14, color: t.available > 0 ? '#1E293B' : '#DC2626' }}>{t.available}<span style={{ fontWeight: 500, fontSize: 11, color: '#94A3B8' }}> / {effQ(t)} {t.unit}</span></div>
                      {retIssued(t) > 0 && <div style={{ fontSize: 10, fontWeight: 700, color: '#1D4ED8' }}>{retIssued(t)} issued</div>}
                      {permOf(t) > 0 && <div style={{ fontSize: 10, fontWeight: 700, color: '#7C3AED' }}>{permOf(t)} permanent · not counted</div>}
                    </td>
                    {!auditMode && <>
                    <td style={{ color: '#475569', whiteSpace: 'nowrap' }}>{fmtD(t.purchaseDate)}<div style={{ marginTop: 3 }}>{lifeCell(t)}</div></td>
                    <td style={{ whiteSpace: 'nowrap', color: cs?.c || '#475569', fontWeight: cs ? 700 : 400 }}>{t.calibrationDue ? fmtD(t.calibrationDue) : <span style={{ color: '#CBD5E1' }}>—</span>}{cs && <div style={{ fontSize: 10 }}>{cs.t}</div>}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#334155' }}>{t.cost ? aed(t.cost) : <span style={{ color: '#CBD5E1' }}>—</span>}{t.cost && effQ(t) > 1 ? <div style={{ fontSize: 10, color: '#94A3B8' }}>total {aed(t.cost * effQ(t))}</div> : null}{t.cost ? (() => { const v = valueOf(t); return <>
                      {(lifeOf(t) || v.bad || v.permQ > 0) && <div style={{ fontSize: 10, color: v.bad ? '#94A3B8' : lifeOf(t)?.extended ? '#B45309' : '#4F46E5', fontWeight: 600 }}>now {aed(v.now)}</div>}
                      {v.bad ? <div style={{ fontSize: 9.5, color: '#B45309' }}>{t.condition.toLowerCase()} — not counted</div> : v.permQ > 0 ? <div style={{ fontSize: 9.5, color: '#7C3AED' }}>excl. {v.permQ} permanent</div> : null}</>; })() : null}</td>
                    </>}
                    <td style={{ color: '#475569' }}>{t.homeLocation || 'Nil'}</td>
                    <td style={{ verticalAlign: 'middle', minWidth: 150, maxWidth: 240 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11, fontWeight: 800, padding: '1px 8px', borderRadius: 10, background: t.condition === 'Good' ? '#DCFCE7' : t.condition === 'Under repair' ? '#FEF3C7' : '#F1F5F9', color: COND_COLOR[t.condition] }}>{t.condition}</span>
                        <span style={{ fontSize: 11, fontWeight: 600, color: retIssued(t) ? '#1D4ED8' : '#64748B' }}>{retIssued(t) ? (t.available > 0 ? `${retIssued(t)} issued` : effQ(t) > 1 ? 'All issued' : `With ${(t.holders || [])[0] || 'user'}`) : 'In store'}</span>
                      </div>
                      {!auditMode && <div onClick={toggle} style={{ fontSize: 10, color: '#2563EB', cursor: 'pointer', marginTop: 3, fontWeight: 600 }}>{isOpen ? 'Hide details ▴' : t.lastMove ? `${t.lastMove.totalIssues} movement${t.lastMove.totalIssues === 1 ? '' : 's'} · details ▾` : 'Never issued · details ▾'}</div>}
                    </td>
                    {auditMode && <td style={{ minWidth: 330 }}>
                      {(
                        <div>
                          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                            {Object.entries(AUDIT_STATUS).map(([k, s]) => (
                              <button key={k} disabled={!canAudit || !!session || (!!partial && !!a && !isManager)} onClick={() => setAudit(t, a?.status === k ? '' : k)} title={a?.status === k ? 'Click again to clear' : ''}
                                style={{ padding: '3px 8px', borderRadius: 6, fontSize: 11, fontWeight: 700, cursor: canAudit && !session ? 'pointer' : 'default', border: `1px solid ${a?.status === k ? s.c : '#E2E8F0'}`, background: a?.status === k ? s.bg : '#fff', color: a?.status === k ? s.c : '#94A3B8' }}>
                                {k === 'With user' && t.issuedQty ? `With ${(t.holders[0] || 'user').split(' ').slice(0, 2).join(' ')}` : s.label}
                              </button>
                            ))}
                          </div>
                          {a && <div style={{ fontSize: 10, color: '#94A3B8', marginTop: 3 }}>{a.remarks && <span style={{ color: '#475569', fontStyle: 'italic' }}>“{a.remarks}” · </span>}{a.auditor || nameOnly(a.checkedBy)} · {fmtD(a.auditDate || a.checkedAt)}</div>}
                        </div>
                      )}
                    </td>}
                    {!auditMode && (
                      <td>
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                          {canWrite && t.condition === 'Good' && t.available > 0 && <button title="Issue in Tools Log" onClick={() => navigate(`/tools-log?issue=${t.id}`)} style={pill('#EFF6FF', '#BFDBFE', '#1D4ED8')}><Hammer size={11}/> {isManager ? 'Issue' : 'Request'}</button>}
                          {canEdit && t.condition !== 'Good' && <button title="Mark as repaired / good" onClick={() => markRepaired(t)} style={pill('#F0FDF4', '#86EFAC', '#15803D')}><Wrench size={11}/> Repaired</button>}
                          <button title="Issue history in Tools Log" onClick={() => navigate(`/tools-log?q=${encodeURIComponent(t.toolCode)}`)} style={iconBtn}><History size={12}/></button>
                          {canEdit && <button title="Copy — add a similar tool (change model / serial no.)" onClick={() => {
                            setEditId(null); setCopyOf(t);
                            setForm({ ...BLANK, ...Object.fromEntries(Object.keys(BLANK).map(k => [k, String((t as any)[k] ?? '')])), cost: t.cost ? String(t.cost) : '',
                              toolCode: '', serialNo: '', calibrationDue: '', condition: 'Good', remarks: '' });
                          }} style={iconBtn}><Copy size={12}/></button>}
                          {canEdit && <button title="Edit" onClick={() => { setCopyOf(null); setEditId(t.id); setForm({ ...BLANK, ...Object.fromEntries(Object.keys(BLANK).map(k => [k, String((t as any)[k] ?? '')])), cost: t.cost ? String(t.cost) : '' }); }} style={iconBtn}><Edit2 size={12}/></button>}
                          {isManager && <button title="Delete" onClick={() => remove(t)} style={{ ...iconBtn, color: '#DC2626', borderColor: '#FECACA' }}><Trash2 size={12}/></button>}
                        </div>
                      </td>
                    )}
                    {!auditMode && (() => {
                      const ok = t.lastAudit?.month === thisMonth();
                      const tip = t.lastAudit ? `${ok ? 'Audited this month' : 'Audit pending this month'} — last: ${t.lastAudit.status}, ${fmtD(t.lastAudit.auditDate || t.lastAudit.checkedAt)}${t.lastAudit.auditor ? ` by ${t.lastAudit.auditor}` : ''}` : 'Audit pending — never audited';
                      return <td style={{ textAlign: 'center', verticalAlign: 'middle' }}><span title={tip} onClick={() => { setMonth(thisMonth()); setAuditMode(true); }}
                        style={{ display: 'inline-block', width: 14, height: 14, borderRadius: '50%', cursor: 'pointer', background: ok ? '#16A34A' : '#F59E0B', boxShadow: `0 0 0 3px ${ok ? '#DCFCE7' : '#FEF3C7'}` }}/></td>;
                    })()}
                  </tr>
                  {isOpen && <tr><td colSpan={13} style={{ background: '#F8FAFC', padding: '10px 16px 14px 44px' }}>{detailsOf(t)}</td></tr>}
                  </Fragment>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={13} style={{ padding: 32, textAlign: 'center', color: '#94A3B8' }}>{tools.length ? 'No tools match the filters.' : 'No tools yet — use “Add tool”, or fill the Excel “Template” and “Upload Excel”.'}</td></tr>}
            </tbody>
            {shown.length > 0 && !auditMode && (
              <tfoot><tr style={{ background: '#F8FAFC', fontWeight: 800 }}>
                <td colSpan={5} style={{ padding: '8px 10px', color: '#475569' }}>{shown.length} tools</td>
                <td style={{ textAlign: 'center', whiteSpace: 'nowrap' }}>{shown.reduce((s, t) => s + (Number(t.available) || 0), 0)} <span style={{ fontWeight: 500, color: '#94A3B8' }}>/ {shown.reduce((s, t) => s + effQ(t), 0)}</span>{shown.some(t => retIssued(t)) && <div style={{ fontSize: 10, color: '#1D4ED8' }}>{shown.reduce((s, t) => s + retIssued(t), 0)} issued</div>}</td><td colSpan={2}></td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap', color: '#4F46E5' }}>{aed(shown.reduce((s, t) => s + (Number(t.cost) || 0) * effQ(t), 0))}<div style={{ fontSize: 10, fontWeight: 600 }} title="usable, in store — excl. permanent custody and damaged">now {aed(shown.reduce((s, t) => s + valueOf(t).now, 0))}</div></td><td colSpan={4}></td>
              </tr></tfoot>
            )}
          </table>
        )}
      </div>}

      {/* Add / edit */}
      {form && (
        <div className="modal-overlay" onClick={() => !saving && setForm(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(680px, 95vw)', padding: 22, maxHeight: '92vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>{editId ? 'Edit tool' : copyOf ? `Copy of ${copyOf.toolCode} — ${copyOf.name}` : 'Add tool to master list'}</div>
              <button onClick={() => setForm(null)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              {copyOf && <div style={{ gridColumn: '1 / -1', fontSize: 12, padding: '7px 10px', borderRadius: 8, background: '#FFFBEB', border: '1px solid #FCD34D', color: '#92400E' }}>All details copied from {copyOf.toolCode}. Change the <b>Model no.</b> / <b>Serial no.</b> (and anything else) — a new tool code is given on save.</div>}
              <label style={{ gridColumn: '1 / 3' }}><span style={lbl}>Description *</span><input style={inp} autoFocus={!copyOf} value={form.name} onChange={e => setF('name', e.target.value)} placeholder="e.g. Insulation resistance tester"/></label>
              <label><span style={lbl}>Tool code</span><input style={inp} value={form.toolCode} onChange={e => setF('toolCode', e.target.value)} placeholder="blank = TL-001…"/></label>
              <label><span style={lbl}>Category</span><input style={inp} list="tm-cats" value={form.category} onChange={e => setF('category', e.target.value)}/><datalist id="tm-cats">{TOOL_CATEGORIES.map(c => <option key={c} value={c}/>)}</datalist></label>
              <label><span style={lbl}>Make</span><input style={inp} value={form.make} onChange={e => setF('make', e.target.value)} placeholder="e.g. Megger"/></label>
              <label><span style={lbl}>Model no.</span><input style={copyOf ? { ...inp, borderColor: '#F59E0B', background: '#FFFBEB' } : inp} autoFocus={!!copyOf} onFocus={e => copyOf && e.target.select()} value={form.modelNo} onChange={e => setF('modelNo', e.target.value)} placeholder="e.g. MIT420"/></label>
              <label><span style={lbl}>Serial no.</span><input style={copyOf ? { ...inp, borderColor: '#F59E0B', background: '#FFFBEB' } : inp} value={form.serialNo} onChange={e => setF('serialNo', e.target.value)}/></label>
              <label><span style={lbl}>Quantity</span><input style={inp} type="number" min={0} value={form.quantity} onChange={e => setF('quantity', e.target.value)}/></label>
              <label><span style={lbl}>Unit</span><select style={inp} value={form.unit} onChange={e => setF('unit', e.target.value)}>{TOOL_UNITS.map(u => <option key={u}>{u}</option>)}</select></label>
              <label><span style={lbl}>Purchase date</span><input style={inp} type="date" max={todayIso()} value={form.purchaseDate} onChange={e => setF('purchaseDate', e.target.value)}/></label>
              <label><span style={lbl}>Calibration due (optional)</span><input style={inp} type="date" value={form.calibrationDue} onChange={e => setF('calibrationDue', e.target.value)}/></label>
              <label><span style={lbl}>Cost per unit, AED (optional)</span><input style={inp} type="number" min={0} value={form.cost} onChange={e => setF('cost', e.target.value)}/></label>
              <label><span style={lbl}>Life span (years)</span><input style={inp} type="number" min={0} step="0.5" value={form.lifeYears} onChange={e => setF('lifeYears', e.target.value)} placeholder="e.g. 5 — value 0 after"/></label>
              <label><span style={lbl}>Kept at</span><input style={inp} list="tm-places" value={form.homeLocation} onChange={e => setF('homeLocation', e.target.value)}/><datalist id="tm-places">{places.map(p => <option key={p} value={p}/>)}</datalist></label>
              <label><span style={lbl}>Condition</span><select style={inp} value={form.condition} onChange={e => setF('condition', e.target.value)}>{TOOL_CONDITIONS.map(c => <option key={c}>{c}</option>)}</select></label>
              <label style={{ gridColumn: '2 / -1' }}><span style={lbl}>Remarks</span><input style={inp} value={form.remarks} onChange={e => setF('remarks', e.target.value)} placeholder="e.g. with case and test leads"/></label>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn-secondary" onClick={() => setForm(null)} disabled={saving} style={{ fontSize: 13 }}>Cancel</button>
              <button className="btn-primary" onClick={save} disabled={saving} style={{ fontSize: 13 }}>{saving ? 'Saving…' : editId ? 'Save changes' : 'Add tool'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Remove duplicates */}
      {dupOpen && (
        <div className="modal-overlay" onClick={() => !saving && setDupOpen(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(820px, 96vw)', padding: 22, maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 4 }}>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>Duplicate tools</div>
              <button onClick={() => setDupOpen(null)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button>
            </div>
            <div style={{ fontSize: 12, color: '#64748B', marginBottom: 12 }}>Tools with the same description, make, model, cost and remarks. The first one (with your edits, serial no., calibration or history) is kept. Ticked copies are removed — only copies with no serial no., calibration, issue history or audit can be removed.</div>
            <div style={{ border: '1px solid #E2E8F0', borderRadius: 8, overflow: 'hidden' }}>
              {dupes.map(g => (
                <div key={g.keep.id} style={{ padding: '8px 12px', borderTop: '1px solid #F1F5F9', fontSize: 12 }}>
                  <div style={{ fontWeight: 700, color: '#1E293B' }}>{g.keep.name} <span style={{ fontWeight: 400, color: '#64748B' }}>{[g.keep.make, g.keep.modelNo].filter(Boolean).join(' · ')}</span></div>
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 4, alignItems: 'center' }}>
                    <span style={{ color: '#15803D', fontWeight: 700 }}>Keep {g.keep.toolCode}</span>
                    {g.kept.map(t => <span key={t.id} style={{ color: '#64748B' }} title="Has serial no. / calibration / history — kept">Keep {t.toolCode} (has data)</span>)}
                    {g.remove.map(t => (
                      <label key={t.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: dupOpen.has(t.id) ? '#B91C1C' : '#64748B', fontWeight: 600 }}>
                        <input type="checkbox" checked={dupOpen.has(t.id)} onChange={() => setDupOpen(s => { const n = new Set(s); n.has(t.id) ? n.delete(t.id) : n.add(t.id); return n; })}/> Remove {t.toolCode}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button className="btn-secondary" onClick={() => setDupOpen(null)} disabled={saving} style={{ fontSize: 13 }}>Cancel</button>
              <button onClick={removeDupes} disabled={saving || !dupOpen.size} style={{ fontSize: 13, padding: '8px 16px', borderRadius: 8, border: 'none', cursor: 'pointer', fontWeight: 700, color: '#fff', background: '#DC2626', opacity: dupOpen.size ? 1 : 0.5 }}>{saving ? 'Removing…' : `Remove ${dupOpen.size} duplicate${dupOpen.size === 1 ? '' : 's'}`}</button>
            </div>
          </div>
        </div>
      )}

      {/* Audit remark for damaged / missing */}
      {note && (
        <div className="modal-overlay" onClick={() => setNote(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(460px, 94vw)', padding: 22 }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: AUDIT_STATUS[note.status].c, marginBottom: 4 }}>{note.status} — {note.tool.toolCode}</div>
            <div style={{ fontSize: 13, color: '#334155', marginBottom: 10 }}>{note.tool.name}{note.tool.serialNo ? ` · S/N ${note.tool.serialNo}` : ''}</div>
            <label><span style={lbl}>Remark *</span><input style={inp} autoFocus value={note.remarks} onChange={e => setNote(n => n && { ...n, remarks: e.target.value })} placeholder={note.status === 'Missing' ? 'e.g. Not found in cabinet 2, asked the team' : 'e.g. Display cracked, sent for repair'}/></label>
            {note.status === 'Damaged' && note.tool.condition === 'Good' && <div style={{ fontSize: 11, color: '#B45309', marginTop: 6 }}>The tool will be marked “Under repair” and cannot be issued until it is repaired.</div>}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button className="btn-secondary" onClick={() => setNote(null)} style={{ fontSize: 13 }}>Cancel</button>
              <button className="btn-primary" onClick={() => { if (!note.remarks.trim()) return alert('Enter a remark.'); setAudit(note.tool, note.status, note.remarks.trim()); setNote(null); }} style={{ fontSize: 13 }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Import preview */}
      {imp && (
        <div className="modal-overlay" onClick={() => !saving && setImp(null)}>
          <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(900px, 96vw)', padding: 22, maxHeight: '90vh', overflowY: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', marginBottom: 6 }}>
              <div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B', display: 'flex', alignItems: 'center', gap: 6 }}><FileSpreadsheet size={18} color="#16A34A"/> Upload Excel — {imp.file}</div>
              <button onClick={() => setImp(null)} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button>
            </div>
            {imp.result ? (
              <div style={{ fontSize: 13, color: '#334155' }}>
                <div style={{ padding: '10px 12px', borderRadius: 8, background: '#F0FDF4', border: '1px solid #86EFAC', color: '#15803D', fontWeight: 700 }}>{imp.result.created} new tool(s) added · {imp.result.updated} updated · {imp.result.unchanged} unchanged.</div>
                {imp.result.skipped.length > 0 && <div style={{ marginTop: 10 }}><b>{imp.result.skipped.length} skipped:</b><ul style={{ margin: '4px 0 0 18px', color: '#B45309' }}>{imp.result.skipped.slice(0, 30).map(s => <li key={s}>{s}</li>)}</ul></div>}
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}><button className="btn-primary" onClick={() => setImp(null)} style={{ fontSize: 13 }}>Done</button></div>
              </div>
            ) : <>
              {(() => { const n = (p: string) => impActs.filter(a => a.t.startsWith(p)).length; return (
                <div style={{ fontSize: 12, color: '#64748B', marginBottom: 10 }}>{imp.rows.length} rows found: <b style={{ color: '#16A34A' }}>{n('New')} new</b> · <b style={{ color: '#2563EB' }}>{n('Update')} update</b> · {n('Already')} already in the list{n('Skip') ? <> · <b style={{ color: '#DC2626' }}>{n('Skip')} skipped</b></> : ''}.
                  Rows with a Tool code update that tool. Rows without a code that are already in the list (same description, make, model, cost, remarks) are <b>not added again</b>; empty cells never erase anything.
                  {(imp.forceNew || n('Already') + n('Update') > 0) && <label style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 6, color: '#92400E' }}>
                    <input type="checkbox" checked={!!imp.forceNew} onChange={e => setImp(x => x && { ...x, forceNew: e.target.checked })}/> These are a new purchase of the same tools — add rows without a Tool code as new tools anyway
                  </label>}</div>); })()}
              <div style={{ border: '1px solid #E2E8F0', borderRadius: 8, overflow: 'auto', maxHeight: 360 }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                  <thead><tr style={{ background: '#F1F5F9' }}>{['#', 'Action', ...COLS.map(c => c[0])].map(h => <th key={h} style={{ padding: '6px', textAlign: 'left', whiteSpace: 'nowrap', color: '#475569' }}>{h}</th>)}</tr></thead>
                  <tbody>{imp.rows.slice(0, 100).map((r, i) => (
                    <tr key={i} style={{ borderTop: '1px solid #F1F5F9', background: impActs[i]?.t.startsWith('Skip') ? '#FEF2F2' : undefined }}><td style={{ padding: 5, color: '#94A3B8' }}>{i + 1}</td><td style={{ padding: 5, whiteSpace: 'nowrap', fontWeight: 700, color: impActs[i]?.c }}>{impActs[i]?.t}</td>{COLS.map(c => <td key={c[1]} style={{ padding: 5, whiteSpace: 'nowrap' }}>{String(r[c[1]] ?? '')}</td>)}</tr>
                  ))}</tbody>
                </table>
              </div>
              {imp.rows.length > 100 && <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 4 }}>Showing the first 100 rows.</div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                <button className="btn-secondary" onClick={() => setImp(null)} disabled={saving} style={{ fontSize: 13 }}>Cancel</button>
                <button className="btn-primary" onClick={runImport} disabled={saving} style={{ fontSize: 13 }}>{saving ? 'Saving…' : 'Save to Tools Master'}</button>
              </div>
            </>}
          </div>
        </div>
      )}
      {canEdit && !tools.length && !loading && (
        <div style={{ fontSize: 12, color: '#64748B', textAlign: 'center' }}>First time? <span onClick={downloadTemplate} style={{ color: '#2563EB', cursor: 'pointer', fontWeight: 600 }}>Download the template</span>, fill one row per tool and use “Upload Excel”. Later, “Download list” → edit → “Upload Excel” updates the tools.</div>
      )}
    </div>
  );
}

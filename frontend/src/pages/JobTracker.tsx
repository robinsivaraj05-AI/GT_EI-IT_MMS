// @ts-nocheck
import { useState, useEffect, useMemo, useRef } from 'react';
import * as XLSX from 'xlsx';
import {
  ClipboardList, Bell, RefreshCw, Plus, Edit2, Trash2, CheckCircle2,
  AlertTriangle, Clock, Search, Download, FileDown, Upload, FileSpreadsheet,
  LayoutDashboard, AlarmClock, Repeat, X, User, Users, CalendarDays, Zap, ChevronDown, ChevronRight, Check, Pencil,
} from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { Link } from 'react-router-dom';

// ── Types ─────────────────────────────────────────────────────────────────────
interface PendingJob {
  id: string; jobId: string; asset: string; description: string;
  priority: string; assignedTo: string; createdDate: string;
  dueDate: string; status: string; remarks: string;
  completedBy: string; completedDate: string;
  takenOverFrom?: string; takenOverAt?: string; handoverNo?: string;
}
interface FollowupJob {
  id: string; followupId: string; relatedJobId: string; description: string;
  nextFollowupDate: string; status: string; responsiblePerson: string; comments: string;
}
interface Reminder {
  id: string; title: string; description: string; dueDate: string;
  frequency: string; priority: string; assignedUser: string; status: string;
}
interface Employee { id: string; name: string; designation: string; empId: string; }

// ── Config ────────────────────────────────────────────────────────────────────
const PRIORITY_CFG: Record<string, { bg: string; tc: string }> = {
  Low:      { bg: 'rgba(34,197,94,0.15)',  tc: '#22c55e' },
  Medium:   { bg: 'rgba(245,158,11,0.15)', tc: '#f59e0b' },
  High:     { bg: 'rgba(239,68,68,0.15)',  tc: '#ef4444' },
  Critical: { bg: 'rgba(168,85,247,0.15)', tc: '#a855f7' },
};
const JOB_STATUS_CFG: Record<string, { bg: string; tc: string }> = {
  'Open':           { bg: 'rgba(59,130,246,0.15)',  tc: '#3b82f6' },
  'Ongoing':        { bg: 'rgba(20,184,166,0.15)',  tc: '#14b8a6' },
  'Completed':      { bg: 'rgba(34,197,94,0.15)',   tc: '#22c55e' },
  'Partially Done': { bg: 'rgba(245,158,11,0.15)',  tc: '#f59e0b' },
  'Follow Up':      { bg: 'rgba(168,85,247,0.15)',  tc: '#a855f7' },
  'In Progress':    { bg: 'rgba(245,158,11,0.15)',  tc: '#f59e0b' },
  'On Hold':        { bg: 'rgba(100,116,139,0.15)', tc: '#94a3b8' },
  'Cancelled':      { bg: 'rgba(239,68,68,0.15)',   tc: '#ef4444' },
};
const FLW_STATUS_CFG: Record<string, { bg: string; tc: string }> = {
  'Pending':     { bg: 'rgba(245,158,11,0.15)',  tc: '#f59e0b' },
  'In Progress': { bg: 'rgba(59,130,246,0.15)',  tc: '#3b82f6' },
  'Completed':   { bg: 'rgba(34,197,94,0.15)',   tc: '#22c55e' },
  'Cancelled':   { bg: 'rgba(239,68,68,0.15)',   tc: '#ef4444' },
};
const REM_STATUS_CFG: Record<string, { bg: string; tc: string }> = {
  'Pending':   { bg: 'rgba(245,158,11,0.15)',  tc: '#f59e0b' },
  'Completed': { bg: 'rgba(34,197,94,0.15)',   tc: '#22c55e' },
  'Overdue':   { bg: 'rgba(239,68,68,0.15)',   tc: '#ef4444' },
};
const FREQ_COLORS: Record<string, string> = {
  Daily: '#60a5fa', Weekly: '#34d399', Monthly: '#a78bfa', Quarterly: '#f59e0b', Yearly: '#f472b6',
};
const FREQUENCIES  = ['Daily', 'Weekly', 'Monthly', 'Quarterly', 'Yearly'];
const JOB_STATUSES     = ['Open', 'Ongoing', 'Completed', 'Partially Done', 'Follow Up'];
const FLW_STATUSES     = ['Pending', 'In Progress', 'Completed', 'Cancelled'];
const PRIORITIES       = ['Low', 'Medium', 'High', 'Critical'];
const RESPONSIBLE_LIST = ['GT-E&I', 'EBC', 'Creative', 'GT-PUR', 'GT-IT', 'Contractor', 'GT-M&U', 'GT-PRD', 'OEM', 'Others'];
const AREA_LIST        = ['Batch Plant', 'Furnace', 'Rolling Machine', 'Lehr', 'Cutting Line', 'Cullet Return', 'Solar Line', 'Green House', 'Utility', 'Diesel Engine', 'UPS', 'Electrical Panel', 'Raw Material', 'General', 'Power Plant', 'IT', 'Project'];

// ── Helpers ───────────────────────────────────────────────────────────────────
const _n = new Date();
const today = `${_n.getFullYear()}-${String(_n.getMonth()+1).padStart(2,'0')}-${String(_n.getDate()).padStart(2,'0')}`;
// Parse YYYY-MM-DD as local time (not UTC) to avoid timezone date shift
function parseLocalDate(iso: string): Date | null {
  const m = iso ? iso.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}
function fmtDate(iso: string) {
  if (!iso) return '—';
  const d = parseLocalDate(iso) ?? new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' });
}
function toIsoDate(val: string) {
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const d = new Date(val);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function daysPending(iso: string) {
  if (!iso) return 0;
  const d = parseLocalDate(iso);
  if (!d) return 0;
  const today0 = parseLocalDate(today)!;
  return Math.floor((today0.getTime() - d.getTime()) / 86400000);
}
function daysUntil(iso: string) {
  if (!iso) return null;
  const d = parseLocalDate(iso);
  if (!d) return null;
  const today0 = parseLocalDate(today)!;
  return Math.ceil((d.getTime() - today0.getTime()) / 86400000);
}
// small line under the In-Charge: this job came over at a shift handover
const TakenOver = ({ j }: { j: PendingJob }) => j.takenOverFrom && j.handoverNo
  ? <div data-takenover title={`Taken over at shift handover ${j.handoverNo}${j.takenOverAt ? ' · ' + new Date(j.takenOverAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''}`}
      style={{ fontSize: 10, color: '#0F766E', marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>↪ from {j.takenOverFrom} · {j.handoverNo}</div>
  : null;

function isOverdue(dueDate: string, status: string) {
  if (!dueDate || status === 'Completed') return false;
  const d = parseLocalDate(dueDate);
  const t = parseLocalDate(today);
  return !!d && !!t && d < t;
}
// ── Weekly E&I task list helpers ──
// E&I jobs = Responsible "GT-E&I"
const isEIJob = (j: PendingJob) => /E\s*&\s*I/i.test(j.assignedTo || '');
const isOpenJob = (j: PendingJob) => j.status !== 'Completed' && j.status !== 'Cancelled';
// Weeks run Monday → Sunday
function weekStart(d: Date) { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; }
const isoOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (iso: string, n: number) => { const d = parseLocalDate(iso) ?? new Date(); d.setDate(d.getDate() + n); return isoOf(d); };
// Monday of next week
const nextMonday = () => { const d = weekStart(parseLocalDate(today)!); d.setDate(d.getDate() + 7); return isoOf(d); };
const wkFmt = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
interface WeekGroup { key: string; title: string; range: string; tone: string; jobs: PendingJob[]; }
function weeklyGroups(jobs: PendingJob[]): WeekGroup[] {
  const t0 = parseLocalDate(today)!;
  const thisWeek = weekStart(t0).getTime();
  const overdue: PendingJob[] = [], noDate: PendingJob[] = [];
  const byWeek = new Map<number, PendingJob[]>();
  for (const j of jobs.filter(j => isEIJob(j) && isOpenJob(j))) {
    const d = j.dueDate ? parseLocalDate(j.dueDate) : null;
    if (!d) { noDate.push(j); continue; }
    if (d < t0) { overdue.push(j); continue; }
    const w = weekStart(d).getTime();
    byWeek.set(w, [...(byWeek.get(w) || []), j]);
  }
  const byDue = (a: PendingJob, b: PendingJob) => (a.dueDate || '').localeCompare(b.dueDate || '');
  const groups: WeekGroup[] = [];
  if (overdue.length) groups.push({ key: 'overdue', title: 'Overdue', range: 'Past due date', tone: '#ef4444', jobs: overdue.sort(byDue) });
  // always show this week and next week, even when empty
  const keys = new Set([thisWeek, thisWeek + 7 * 86400000, ...byWeek.keys()]);
  [...keys].sort((a, b) => a - b).forEach(w => {
    const start = new Date(w), end = new Date(w); end.setDate(end.getDate() + 6);
    const n = Math.round((w - thisWeek) / (7 * 86400000));
    const title = n === 0 ? 'This week' : n === 1 ? 'Next week' : `In ${n} weeks`;
    groups.push({ key: String(w), title, range: `${wkFmt(start)} – ${wkFmt(end)} ${end.getFullYear()}`, tone: n === 0 ? '#f59e0b' : n === 1 ? '#3b82f6' : '#64748b', jobs: (byWeek.get(w) || []).sort(byDue) });
  });
  if (noDate.length) groups.push({ key: 'nodate', title: 'No due date', range: 'Set a due date to plan these', tone: '#94a3b8', jobs: noDate });
  return groups;
}

function autoId(prefix: string, list: any[]) {
  return `${prefix}-${new Date().getFullYear()}-${String(list.length + 1).padStart(3, '0')}`;
}

// ── UI primitives ─────────────────────────────────────────────────────────────
const Badge = ({ label, cfg }: any) => (
  <span style={{ padding: '3px 10px', borderRadius: 20, fontSize: 10, fontWeight: 700, background: cfg.bg, color: cfg.tc, border: `1px solid ${cfg.tc}33`, whiteSpace: 'nowrap' }}>
    {label}
  </span>
);

// Inline status selector — styled dropdown matching badge look
const StatusSelect = ({ value, options, cfg, onChange }: any) => (
  <select value={value} onChange={e => onChange(e.target.value)}
    style={{ padding: '3px 8px', borderRadius: 20, fontSize: 10, fontWeight: 700,
      background: cfg.bg, color: cfg.tc, border: `1px solid ${cfg.tc}55`,
      cursor: 'pointer', appearance: 'none', textAlign: 'center', minWidth: 90 }}>
    {options.map((o: string) => <option key={o} value={o}>{o}</option>)}
  </select>
);

// Inline employee dropdown for table cells
const InlineEmpSelect = ({ value, employees, onChange }: any) => (
  <select value={value || ''} onChange={e => onChange(e.target.value)}
    style={{ padding: '4px 8px', borderRadius: 7, fontSize: 11, fontWeight: 500,
      background: '#F8FAFC', color: value ? '#1E293B' : '#9CA3AF',
      border: '1px solid #E5E7EB', cursor: 'pointer', width: '100%', minWidth: 120 }}>
    <option value="">— Select —</option>
    {/* keep a name that is not (or no longer) in the employee list */}
    {value && !employees.some((e: any) => e.name === value) && <option value={value}>{value}</option>}
    {employees.map((e: any) => (
      <option key={e.id} value={e.name}>{e.name}</option>
    ))}
  </select>
);

const Modal = ({ title, onClose, children }: any) => (
  <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
    <div className="glass-card" style={{ width: '100%', maxWidth: 580, maxHeight: '92vh', overflowY: 'auto', padding: 24 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
        <div style={{ fontWeight: 700, fontSize: 16, color: '#1e293b' }}>{title}</div>
        <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#64748b', cursor: 'pointer' }}><X size={18} /></button>
      </div>
      {children}
    </div>
  </div>
);
const Field = ({ label, children }: any) => (
  <div style={{ marginBottom: 14 }}>
    <label style={{ fontSize: 11, color: '#94a3b8', display: 'block', marginBottom: 5 }}>{label}</label>
    {children}
  </div>
);
const Input = (props: any) => <input {...props} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13, ...props.style }} />;
const Textarea = (props: any) => <textarea {...props} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13, resize: 'vertical', minHeight: 68, ...props.style }} />;

// Employee dropdown — shows name + designation
const EmpSelect = ({ value, onChange, employees, placeholder = 'Select employee' }: any) => (
  <select value={value} onChange={e => onChange(e.target.value)} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13 }}>
    <option value="">{placeholder}</option>
    {employees.map((e: Employee) => (
      <option key={e.id} value={e.name}>{e.name}{e.designation ? ` — ${e.designation}` : ''}</option>
    ))}
  </select>
);

const StatCard = ({ label, value, sub, color, icon }: any) => (
  <div style={{ padding: '16px 18px', borderRadius: 14, background: `${color}10`, border: `1.5px solid ${color}30` }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
      <div style={{ fontSize: 11, color, fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
      <div style={{ color, opacity: 0.7 }}>{icon}</div>
    </div>
    <div style={{ fontSize: 30, fontWeight: 900, color, lineHeight: 1 }}>{value}</div>
    {sub && <div style={{ fontSize: 11, color, opacity: 0.6, marginTop: 4 }}>{sub}</div>}
  </div>
);

// ── XLSX helpers ──────────────────────────────────────────────────────────────
function downloadTemplate() {
  const ws = XLSX.utils.aoa_to_sheet([
    ['Created Date', 'Area / Location', 'Description', 'Priority', 'Responsible', 'Status', 'Doing / Completed By', 'Remarks'],
    [today, 'Furnace', 'Replace bearing on main drive motor', 'High', 'GT-E&I', 'Open', '', ''],
    [today, 'Lehr', 'Inspect and tension lehr conveyor belt', 'Medium', 'GT-E&I', 'Open', '', 'Check every joint'],
  ]);
  ws['!cols'] = [14, 22, 42, 12, 18, 16, 22, 28].map(w => ({ wch: w }));
  // Style header row
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Jobs');
  // Add status options sheet as reference
  const wsRef = XLSX.utils.aoa_to_sheet([
    ['Status Options', 'Priority Options'],
    ['Open',           'Low'],
    ['Ongoing',        'Medium'],
    ['Completed',      'Medium'],
    ['Partially Done', 'High'],
    ['Follow Up',      'Critical'],
  ]);
  XLSX.utils.book_append_sheet(wb, wsRef, 'Reference');
  XLSX.writeFile(wb, 'JobTracker_Template.xlsx');
}

// Convert any date value from Excel (Date object, serial number, or string) → YYYY-MM-DD
function excelDateToISO(val: any): string {
  if (!val && val !== 0) return '';
  if (val instanceof Date) {
    // cellDates:true gives a UTC-based Date; use UTC getters to get the correct calendar day
    const y = val.getUTCFullYear(), m = val.getUTCMonth() + 1, d = val.getUTCDate();
    return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
  }
  if (typeof val === 'number') {
    // Excel date serial (fallback — shouldn't occur when cellDates:true)
    const d = new Date(Math.round((val - 25569) * 86400000));
    const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, day = d.getUTCDate();
    return `${y}-${String(mo).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
  }
  if (typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
    // Try parsing human-readable formats like "1 Jan 23", "01/01/2023", etc.
    const parsed = new Date(val);
    if (!isNaN(parsed.getTime())) {
      const y = parsed.getFullYear(), m = parsed.getMonth() + 1, d = parsed.getDate();
      return `${y}-${String(m).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    }
  }
  return '';
}

function parseUploadedFile(file: File, employees: Employee[]): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const data = new Uint8Array(e.target!.result as ArrayBuffer);
        const wb   = XLSX.read(data, { type: 'array', cellDates: true });
        const ws   = wb.Sheets[wb.SheetNames[0]];
        const rows: any[] = XLSX.utils.sheet_to_json(ws, { defval: '' });
        const parsed = rows.map((r) => ({
          jobId:       '',
          asset:       String(r['Area / Location'] || r['Asset/Equipment'] || r['asset'] || ''),
          description: String(r['Description'] || r['description'] || ''),
          priority:    PRIORITIES.includes(r['Priority']) ? r['Priority'] : 'Medium',
          assignedTo:  String(r['Responsible'] || r['Assigned To'] || r['assignedTo'] || ''),
          createdDate: excelDateToISO(r['Created Date']) || today,
          dueDate:     excelDateToISO(r['Due Date']) || '',
          status:      JOB_STATUSES.includes(r['Status']) ? r['Status'] : 'Open',
          remarks:     String(r['Remarks'] || r['remarks'] || ''),
          completedBy: String(r['Doing / Completed By'] || r['Assigned To'] || ''),
          completedDate: '',
        })).filter(r => r.description.trim());
        resolve(parsed);
      } catch (err) { reject(err); }
    };
    reader.onerror = reject;
    reader.readAsArrayBuffer(file);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
export default function JobTracker() {
  const [tab, setTab] = useState<'dashboard'|'pending'|'followup'|'reminders'|'completed'>('dashboard');

  const [pendingJobs,  setPendingJobs]  = useState<PendingJob[]>([]);
  const [followupJobs, setFollowupJobs] = useState<FollowupJob[]>([]);
  const [reminders,    setReminders]    = useState<Reminder[]>([]);
  const [employees,    setEmployees]    = useState<Employee[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [uploading,    setUploading]    = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);

  // Filters
  const [jpSearch,   setJpSearch]   = useState('');
  const [jpArea,        setJpArea]        = useState('All');
  const [jpResponsible, setJpResponsible] = useState('All');
  const [flSearch,   setFlSearch]   = useState('');
  const [flStatus,   setFlStatus]   = useState('All');
  const [remFreq,    setRemFreq]    = useState('All');
  const [remStatus,  setRemStatus]  = useState('All');
  const [cpSearch,   setCpSearch]   = useState('');

  // Forms
  const BLANK_JOB = () => ({ jobId:'', asset:'', description:'', priority:'Medium', assignedTo:'', createdDate:today, dueDate:'', status:'Open', remarks:'', completedBy:'', completedDate:'' });
  const BLANK_FLW = () => ({ followupId:'', relatedJobId:'', description:'', nextFollowupDate:'', status:'Pending', responsiblePerson:'', comments:'' });
  const BLANK_REM = () => ({ title:'', description:'', dueDate:'', frequency:'Monthly', priority:'Medium', assignedUser:'', status:'Pending' });

  const [showJobForm, setShowJobForm] = useState(false);
  const [editJobId,   setEditJobId]   = useState<string|null>(null);
  const [jobForm,     setJobForm]     = useState<any>(BLANK_JOB());

  const [showFlwForm, setShowFlwForm] = useState(false);
  const [editFlwId,   setEditFlwId]   = useState<string|null>(null);
  const [flwForm,     setFlwForm]     = useState<any>(BLANK_FLW());

  const [showRemForm, setShowRemForm] = useState(false);
  const [editRemId,   setEditRemId]   = useState<string|null>(null);
  const [remForm,     setRemForm]     = useState<any>(BLANK_REM());

  // Quick Edit
  const [quickJob,  setQuickJob]  = useState<PendingJob|null>(null);
  const [quickForm, setQuickForm] = useState<any>({});

  // Area In-Charge mapping (area → employee name), persisted to localStorage
  const [areaIncharge,      setAreaIncharge]      = useState<Record<string,string>>(() => { try { return JSON.parse(localStorage.getItem('mms_area_incharge') || '{}'); } catch { return {}; } });
  const [showInchargeModal, setShowInchargeModal] = useState(false);
  const [inchargeEdit,      setInchargeEdit]      = useState<Record<string,string>>({});
  const openInchargeModal = () => { setInchargeEdit({ ...areaIncharge }); setShowInchargeModal(true); };
  const saveIncharge = () => { setAreaIncharge(inchargeEdit); localStorage.setItem('mms_area_incharge', JSON.stringify(inchargeEdit)); setShowInchargeModal(false); };
  const syncIncharge = async (mapping?: Record<string,string>) => {
    const map = mapping || areaIncharge;
    const toSync = pendingJobs.filter(j => j.asset && map[j.asset] && !j.completedBy);
    if (toSync.length === 0) { alert('No jobs to update — all jobs already have a "Doing By" assigned or no in-charge set for their area.'); return; }
    let count = 0;
    for (const j of toSync) {
      try {
        const up = await apiFetch(`/api/pending-jobs/${j.id}`, { method: 'PUT', body: JSON.stringify({ completedBy: map[j.asset] }) });
        setPendingJobs(p => p.map(x => x.id === j.id ? up : x));
        count++;
      } catch {}
    }
    alert(`Applied in-charge to ${count} job${count !== 1 ? 's' : ''}.`);
  };
  const saveInchargeAndSync = async () => {
    const map = inchargeEdit;
    setAreaIncharge(map);
    localStorage.setItem('mms_area_incharge', JSON.stringify(map));
    setShowInchargeModal(false);
    await syncIncharge(map);
  };

  // ── Fetch ──
  const fetchAll = async () => {
    setLoading(true);
    try {
      const [jobs, flws, rems, emps] = await Promise.all([
        apiFetch('/api/pending-jobs').catch(() => []),
        apiFetch('/api/followup-jobs').catch(() => []),
        apiFetch('/api/reminders').catch(() => []),
        apiFetch('/api/employees').catch(() => []),
      ]);
      setPendingJobs(Array.isArray(jobs) ? jobs : []);
      setFollowupJobs(Array.isArray(flws) ? flws : []);
      setReminders(Array.isArray(rems) ? rems : []);
      setEmployees(Array.isArray(emps) ? emps.map((e: any) => ({ ...e, id: e._id || e.id })) : []);
    } finally { setLoading(false); }
  };
  useEffect(() => { fetchAll(); }, []);

  // ── Weekly E&I task list ──
  const weekGroups = useMemo(() => weeklyGroups(pendingJobs), [pendingJobs]);
  const [weekOpen, setWeekOpen] = useState<Record<string, boolean>>({});
  // Inline due-date editing in the weekly list (not for guests)
  const { user: authUser } = useAuth();
  const canPlan = !!authUser && authUser.role !== 'guest';
  const [dueEdit, setDueEdit] = useState<{ id: string; value: string } | null>(null);
  const [dueSaving, setDueSaving] = useState(false);
  const saveDue = async (j: PendingJob, value: string) => {
    setDueSaving(true);
    try {
      const up = await apiFetch(`/api/pending-jobs/${j.id}`, { method: 'PUT', body: JSON.stringify({ dueDate: value }) });
      setPendingJobs(p => p.map(x => x.id === j.id ? { ...x, ...up, id: x.id } : x));
      setDueEdit(null);
    } catch (e: any) { alert(e?.message || 'Could not update the due date'); }
    finally { setDueSaving(false); }
  };
  const isWeekOpen = (g: WeekGroup, i: number) => weekOpen[g.key] ?? (g.key === 'overdue' || i < 3 || g.jobs.length > 0 && i < 4);

  // ── Stats ──
  const stats = useMemo(() => {
    const overdue    = pendingJobs.filter(j => isOverdue(j.dueDate, j.status));
    const todayRems  = reminders.filter(r => r.dueDate === today && r.status !== 'Completed');
    const upcoming   = reminders.filter(r => { const u = daysUntil(r.dueDate); return u !== null && u >= 0 && u <= 7 && r.status !== 'Completed'; });
    const completed  = pendingJobs.filter(j => j.status === 'Completed');
    const active     = pendingJobs.filter(j => j.status === 'Open' || j.status === 'Ongoing' || j.status === 'In Progress');
    const needFollow = followupJobs.filter(f => f.status === 'Pending' || f.status === 'In Progress');
    return { total: pendingJobs.length, active: active.length, overdue: overdue.length, completed: completed.length, followup: needFollow.length, todayRems: todayRems.length, upcoming: upcoming.length, overdueList: overdue, todayList: todayRems };
  }, [pendingJobs, followupJobs, reminders]);

  // ── Filtered ──
  const activeJobs    = useMemo(() => pendingJobs.filter(j => j.status !== 'Completed'), [pendingJobs]);
  const completedJobs = useMemo(() => pendingJobs.filter(j => j.status === 'Completed'), [pendingJobs]);
  const pendingByJobId = useMemo(() => Object.fromEntries(pendingJobs.map(j => [j.jobId, j])), [pendingJobs]);

  const filteredJobs = useMemo(() => {
    const list = activeJobs.filter(j => {
      if (jpArea !== 'All' && j.asset !== jpArea) return false;
      if (jpResponsible !== 'All' && j.assignedTo !== jpResponsible) return false;
      if (jpSearch && !`${j.jobId} ${j.asset} ${j.description} ${j.assignedTo}`.toLowerCase().includes(jpSearch.toLowerCase())) return false;
      return true;
    });
    return list.sort((a, b) => {
      const ai = AREA_LIST.indexOf(a.asset || ''); const bi = AREA_LIST.indexOf(b.asset || '');
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });
  }, [activeJobs, jpSearch, jpArea, jpResponsible]);

  const filteredFlw = useMemo(() => {
    const list = followupJobs.filter(f => {
      if (flStatus !== 'All' && f.status !== flStatus) return false;
      if (flSearch && !`${f.followupId} ${f.relatedJobId} ${f.description} ${f.responsiblePerson}`.toLowerCase().includes(flSearch.toLowerCase())) return false;
      return true;
    });
    return list.sort((a, b) => {
      const aArea = pendingByJobId[a.relatedJobId]?.asset || '';
      const bArea = pendingByJobId[b.relatedJobId]?.asset || '';
      const ai = AREA_LIST.indexOf(aArea); const bi = AREA_LIST.indexOf(bArea);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });
  }, [followupJobs, flSearch, flStatus, pendingByJobId]);

  const filteredRem = useMemo(() => reminders.filter(r => {
    if (remFreq !== 'All' && r.frequency !== remFreq) return false;
    if (remStatus !== 'All' && r.status !== remStatus) return false;
    return true;
  }), [reminders, remFreq, remStatus]);

  const filteredCompleted = useMemo(() => {
    const list = completedJobs.filter(j => {
      if (!cpSearch) return true;
      return `${j.jobId} ${j.asset} ${j.description} ${j.assignedTo} ${j.completedBy}`.toLowerCase().includes(cpSearch.toLowerCase());
    });
    // latest completed first (completion date; same day → last saved first); no completion date at the end
    const at = (j: PendingJob) => toIsoDate(j.completedDate);
    const saved = (j: PendingJob) => String((j as any).updatedAt || '');
    return list.sort((a, b) => (at(b) || '').localeCompare(at(a) || '') || saved(b).localeCompare(saved(a)));
  }, [completedJobs, cpSearch]);

  // ── Inline status update ──
  const updateStatus = async (j: PendingJob, newStatus: string) => {
    const patch: any = { status: newStatus };
    if (newStatus === 'Completed' || newStatus === 'Partially Done') {
      patch.completedDate = today;
      if (!j.completedBy) patch.completedBy = j.assignedTo || '';
    }
    try {
      const up = await apiFetch(`/api/pending-jobs/${j.id}`, { method: 'PUT', body: JSON.stringify(patch) });
      setPendingJobs(p => p.map(x => x.id === j.id ? up : x));
      if (newStatus === 'Follow Up') {
        const flwPayload = {
          followupId:       autoId('FLW', followupJobs),
          relatedJobId:     j.jobId,
          description:      j.description,
          nextFollowupDate: '',
          status:           'Pending',
          responsiblePerson: j.assignedTo || '',
          comments:         '',
        };
        const newFlw = await apiFetch('/api/followup-jobs', { method: 'POST', body: JSON.stringify(flwPayload) });
        setFollowupJobs(p => [newFlw, ...p]);
      }
    } catch (e: any) { alert(e.message); }
  };

  // ── Inline "Doing / Completed By" update ──
  const updateDoingBy = async (j: PendingJob, empName: string) => {
    try {
      const up = await apiFetch(`/api/pending-jobs/${j.id}`, { method: 'PUT', body: JSON.stringify({ completedBy: empName }) });
      setPendingJobs(p => p.map(x => x.id === j.id ? up : x));
    } catch (e: any) { alert(e.message); }
  };

  const updateResponsible = async (j: PendingJob, dept: string) => {
    try {
      const up = await apiFetch(`/api/pending-jobs/${j.id}`, { method: 'PUT', body: JSON.stringify({ assignedTo: dept }) });
      setPendingJobs(p => p.map(x => x.id === j.id ? up : x));
    } catch (e: any) { alert(e.message); }
  };

  const updateArea = async (j: PendingJob, area: string) => {
    try {
      const patch: any = { asset: area };
      if (!j.completedBy && areaIncharge[area]) patch.completedBy = areaIncharge[area];
      const up = await apiFetch(`/api/pending-jobs/${j.id}`, { method: 'PUT', body: JSON.stringify(patch) });
      setPendingJobs(p => p.map(x => x.id === j.id ? up : x));
    } catch (e: any) { alert(e.message); }
  };

  const updateCreatedDate = async (j: PendingJob, date: string) => {
    if (!date) return;
    try {
      const up = await apiFetch(`/api/pending-jobs/${j.id}`, { method: 'PUT', body: JSON.stringify({ createdDate: date }) });
      setPendingJobs(p => p.map(x => x.id === j.id ? up : x));
    } catch (e: any) { alert(e.message); }
  };

  const openQuickEdit = (j: PendingJob) => {
    setQuickJob(j);
    setQuickForm({ status: j.status, assignedTo: j.assignedTo, completedBy: j.completedBy, remarks: j.remarks, dueDate: j.dueDate, asset: j.asset, createdDate: toIsoDate(j.createdDate) });
  };
  const saveQuick = async () => {
    if (!quickJob) return;
    try {
      const patch: any = { ...quickForm };
      if ((patch.status === 'Completed' || patch.status === 'Partially Done') && !quickJob.completedDate) patch.completedDate = today;
      const up = await apiFetch(`/api/pending-jobs/${quickJob.id}`, { method: 'PUT', body: JSON.stringify(patch) });
      setPendingJobs(p => p.map(x => x.id === quickJob.id ? up : x));
      if (patch.status === 'Follow Up') {
        const flwPayload = { followupId: autoId('FLW', followupJobs), relatedJobId: quickJob.jobId, description: quickJob.description, nextFollowupDate: '', status: 'Pending', responsiblePerson: patch.assignedTo || '', comments: '' };
        const newFlw = await apiFetch('/api/followup-jobs', { method: 'POST', body: JSON.stringify(flwPayload) });
        setFollowupJobs(p => [newFlw, ...p]);
      }
      setQuickJob(null);
    } catch (e: any) { alert(e.message); }
  };

  // ── CRUD — Jobs ──
  const openJobForm = (j?: PendingJob) => {
    if (j) { const { id, ...rest } = j; setEditJobId(id); setJobForm(rest); }
    else { setEditJobId(null); setJobForm(BLANK_JOB()); }
    setShowJobForm(true);
  };
  const saveJob = async () => {
    if (!jobForm.description.trim()) { alert('Description is required.'); return; }
    try {
      const payload = { ...jobForm, jobId: editJobId ? jobForm.jobId : autoId('JOB', pendingJobs) };
      if ((payload.status === 'Completed' || payload.status === 'Partially Done') && !payload.completedDate) payload.completedDate = today;
      if (editJobId) {
        const up = await apiFetch(`/api/pending-jobs/${editJobId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setPendingJobs(p => p.map(x => x.id === editJobId ? up : x));
      } else {
        const cr = await apiFetch('/api/pending-jobs', { method: 'POST', body: JSON.stringify(payload) });
        setPendingJobs(p => [cr, ...p]);
        if (payload.status === 'Follow Up') {
          const flwPayload = { followupId: autoId('FLW', followupJobs), relatedJobId: payload.jobId, description: payload.description, nextFollowupDate: '', status: 'Pending', responsiblePerson: payload.assignedTo || '', comments: '' };
          const newFlw = await apiFetch('/api/followup-jobs', { method: 'POST', body: JSON.stringify(flwPayload) });
          setFollowupJobs(p => [newFlw, ...p]);
        }
      }
      setShowJobForm(false);
    } catch (e: any) { alert(e.message); }
  };
  const deleteJob = async (id: string) => {
    if (!confirm('Delete this job?')) return;
    try {
      await apiFetch(`/api/pending-jobs/${id}`, { method: 'DELETE' });
      setPendingJobs(p => p.filter(x => x.id !== id));
    } catch (e: any) { alert(e.message || 'Failed to delete job'); }
  };

  // ── Excel upload (upload = add new, update = patch existing by description match) ──
  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const rows = await parseUploadedFile(file, employees);
      if (rows.length === 0) { alert('No valid rows found. Make sure "Description" column is filled.'); return; }
      let added = 0, updated = 0, followupCreated = 0;
      const snapshot = [...pendingJobs];
      let flwSnapshot = [...followupJobs];

      const createFollowup = async (jobId: string, description: string, assignedTo: string) => {
        const existingFlw = flwSnapshot.find(f => f.relatedJobId === jobId);
        if (existingFlw) return;
        const flwPayload = { followupId: autoId('FLW', flwSnapshot), relatedJobId: jobId, description, nextFollowupDate: '', status: 'Pending', responsiblePerson: assignedTo || '', comments: '' };
        const newFlw = await apiFetch('/api/followup-jobs', { method: 'POST', body: JSON.stringify(flwPayload) });
        flwSnapshot = [...flwSnapshot, newFlw];
        setFollowupJobs(p => [newFlw, ...p]);
        followupCreated++;
      };

      for (const row of rows) {
        const existing = snapshot.find(j => j.description.trim().toLowerCase() === row.description.trim().toLowerCase());
        if (existing) {
          // UPDATE — exact description match
          const patch: any = { asset: row.asset, priority: row.priority, assignedTo: row.assignedTo, createdDate: row.createdDate, status: row.status, completedBy: row.completedBy, remarks: row.remarks };
          if (row.status === 'Completed' || row.status === 'Partially Done') patch.completedDate = patch.completedDate || today;
          const up = await apiFetch(`/api/pending-jobs/${existing.id}`, { method: 'PUT', body: JSON.stringify(patch) });
          setPendingJobs(p => p.map(x => x.id === existing.id ? up : x));
          if (row.status === 'Follow Up') await createFollowup(existing.jobId, existing.description, row.assignedTo);
          updated++;
        } else {
          // ADD — no match → create new job
          row.jobId = autoId('JOB', [...snapshot, ...Array(added).fill(null)]);
          if (row.status === 'Completed' || row.status === 'Partially Done') row.completedDate = row.completedDate || today;
          const cr = await apiFetch('/api/pending-jobs', { method: 'POST', body: JSON.stringify(row) });
          setPendingJobs(p => [cr, ...p]);
          if (row.status === 'Follow Up') await createFollowup(cr.jobId, cr.description, cr.assignedTo);
          added++;
        }
      }

      const parts = [];
      if (added)           parts.push(`${added} added`);
      if (updated)         parts.push(`${updated} updated`);
      if (followupCreated) parts.push(`${followupCreated} follow-up${followupCreated !== 1 ? 's' : ''} created`);
      alert(`Upload complete — ${parts.join(', ')}.`);
    } catch (err: any) { alert('Failed to parse file: ' + err.message); }
    finally { setUploading(false); if (uploadRef.current) uploadRef.current.value = ''; }
  };

  // ── CRUD — Followup ──
  const openFlwForm = (f?: FollowupJob) => {
    if (f) { const { id, ...rest } = f; setEditFlwId(id); setFlwForm(rest); }
    else { setEditFlwId(null); setFlwForm(BLANK_FLW()); }
    setShowFlwForm(true);
  };
  const saveFlw = async () => {
    if (!flwForm.description.trim()) { alert('Description is required.'); return; }
    try {
      const payload = { ...flwForm, followupId: editFlwId ? flwForm.followupId : autoId('FLW', followupJobs) };
      if (editFlwId) {
        const up = await apiFetch(`/api/followup-jobs/${editFlwId}`, { method: 'PUT', body: JSON.stringify(payload) });
        setFollowupJobs(p => p.map(f => f.id === editFlwId ? up : f));
      } else {
        const cr = await apiFetch('/api/followup-jobs', { method: 'POST', body: JSON.stringify(payload) });
        setFollowupJobs(p => [cr, ...p]);
      }
      setShowFlwForm(false);
    } catch (e: any) { alert(e.message); }
  };
  const deleteFlw = async (id: string) => {
    if (!confirm('Delete this follow-up?')) return;
    await apiFetch(`/api/followup-jobs/${id}`, { method: 'DELETE' });
    setFollowupJobs(p => p.filter(f => f.id !== id));
  };

  // ── CRUD — Reminders ──
  const openRemForm = (r?: Reminder) => {
    if (r) { const { id, ...rest } = r; setEditRemId(id); setRemForm(rest); }
    else { setEditRemId(null); setRemForm(BLANK_REM()); }
    setShowRemForm(true);
  };
  const saveRem = async () => {
    if (!remForm.title.trim()) { alert('Title is required.'); return; }
    try {
      if (editRemId) {
        const up = await apiFetch(`/api/reminders/${editRemId}`, { method: 'PUT', body: JSON.stringify(remForm) });
        setReminders(p => p.map(r => r.id === editRemId ? up : r));
      } else {
        const cr = await apiFetch('/api/reminders', { method: 'POST', body: JSON.stringify(remForm) });
        setReminders(p => [...p, cr]);
      }
      setShowRemForm(false);
    } catch (e: any) { alert(e.message); }
  };
  const deleteRem = async (id: string) => {
    if (!confirm('Delete this reminder?')) return;
    await apiFetch(`/api/reminders/${id}`, { method: 'DELETE' });
    setReminders(p => p.filter(r => r.id !== id));
  };
  const markRem = async (r: Reminder, status: string) => {
    const up = await apiFetch(`/api/reminders/${r.id}`, { method: 'PUT', body: JSON.stringify({ status }) });
    setReminders(p => p.map(x => x.id === r.id ? up : x));
  };

  // ── PDF export ──
  const downloadPDF = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pw = doc.internal.pageSize.getWidth();
    const byArea = (a: any, b: any) => {
      const ai = AREA_LIST.indexOf(a.asset || ''); const bi = AREA_LIST.indexOf(b.asset || '');
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    };
    const sortedActive    = [...activeJobs].sort(byArea);
    const sortedCompleted = [...completedJobs].sort(byArea);
    doc.setFillColor(15, 23, 42); doc.rect(0, 0, pw, 28, 'F');
    doc.setFontSize(15); doc.setFont('helvetica', 'bold'); doc.setTextColor(241, 245, 249);
    doc.text('Maintenance Job Tracker Report', pw / 2, 11, { align: 'center' });
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.setTextColor(148, 163, 184);
    doc.text(`Generated: ${fmtDate(today)}   ·   E & I Maintenance Dept.`, pw / 2, 20, { align: 'center' });
    doc.setFontSize(10); doc.setFont('helvetica', 'bold'); doc.setTextColor(96, 165, 250);
    doc.text('Pending Jobs', 10, 30);
    autoTable(doc, {
      startY: 33, margin: { left: 10, right: 10 },
      head: [['#', 'Created Date', 'Area / Location', 'Description', 'Priority', 'Responsible', 'Status', 'Doing / Completed By', 'Remarks']],
      body: sortedActive.map((j, i) => [i + 1, fmtDate(j.createdDate), j.asset||'—', j.description, j.priority, j.assignedTo||'—', j.status, j.completedBy||'—', j.remarks||'—']),
      headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', fontSize: 7 },
      bodyStyles: { fontSize: 7 },
      columnStyles: { 3: { cellWidth: 55 }, 7: { cellWidth: 32 }, 8: { cellWidth: 30 } },
    });
    if (sortedCompleted.length > 0) {
      const y2 = (doc as any).lastAutoTable.finalY + 8;
      doc.setFontSize(10); doc.setFont('helvetica', 'bold'); doc.setTextColor(34, 197, 94);
      doc.text('Completed Jobs', 10, y2 + 4);
      autoTable(doc, {
        startY: y2 + 8, margin: { left: 10, right: 10 },
        head: [['#', 'Created Date', 'Area / Location', 'Description', 'Priority', 'Responsible', 'Status', 'Doing / Completed By', 'Remarks', 'Completion Date']],
        body: sortedCompleted.map((j, i) => [i + 1, fmtDate(j.createdDate), j.asset||'—', j.description, j.priority, j.assignedTo||'—', j.status, j.completedBy||'—', j.remarks||'—', fmtDate(j.completedDate)||'—']),
        headStyles: { fillColor: [20, 83, 45], textColor: 255, fontStyle: 'bold', fontSize: 7 },
        bodyStyles: { fontSize: 7 },
        columnStyles: { 3: { cellWidth: 50 }, 7: { cellWidth: 28 }, 8: { cellWidth: 26 } },
      });
    }
    const fileLabel = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '_');
    doc.save(`E&I_Job_Tracker_${fileLabel}.pdf`);
  };

  // ── Excel export ──
  const downloadXLS = () => {
    const wb = XLSX.utils.book_new();
    const cols = [14, 18, 52, 12, 16, 16, 26, 30].map(w => ({ wch: w }));
    const byArea = (a: any, b: any) => {
      const ai = AREA_LIST.indexOf(a.asset || ''); const bi = AREA_LIST.indexOf(b.asset || '');
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    };
    const sortedActive    = [...activeJobs].sort(byArea);
    const sortedCompleted = [...completedJobs].sort(byArea);
    const sortedFlw       = [...followupJobs].sort((a, b) => {
      const aArea = pendingByJobId[a.relatedJobId]?.asset || '';
      const bArea = pendingByJobId[b.relatedJobId]?.asset || '';
      const ai = AREA_LIST.indexOf(aArea); const bi = AREA_LIST.indexOf(bArea);
      return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
    });

    const activeSheet = XLSX.utils.json_to_sheet(sortedActive.map((j, i) => ({
      '#': i + 1,
      'Created Date': fmtDate(j.createdDate),
      'Area / Location': j.asset || '',
      'Description': j.description,
      'Priority': j.priority,
      'Responsible': j.assignedTo || '',
      'Status': j.status,
      'Doing / Completed By': j.completedBy || '',
      'Remarks': j.remarks || '',
    })));
    activeSheet['!cols'] = [{ wch: 5 }, ...cols];
    XLSX.utils.book_append_sheet(wb, activeSheet, 'Pending Jobs');

    const completedSheet = XLSX.utils.json_to_sheet(sortedCompleted.map((j, i) => ({
      '#': i + 1,
      'Created Date': fmtDate(j.createdDate),
      'Area / Location': j.asset || '',
      'Description': j.description,
      'Priority': j.priority,
      'Responsible': j.assignedTo || '',
      'Status': j.status,
      'Doing / Completed By': j.completedBy || '',
      'Remarks': j.remarks || '',
      'Completion Date': fmtDate(j.completedDate) || '',
    })));
    completedSheet['!cols'] = [{ wch: 5 }, ...cols, { wch: 16 }];
    XLSX.utils.book_append_sheet(wb, completedSheet, 'Completed Jobs');

    const flwSheet = XLSX.utils.json_to_sheet(sortedFlw.map((f, i) => ({
      '#': i + 1,
      'Follow-up Date': fmtDate(f.nextFollowupDate) || '',
      'Area / Location': pendingByJobId[f.relatedJobId]?.asset || '',
      'Description': f.description,
      'Priority': pendingByJobId[f.relatedJobId]?.priority || '',
      'Responsible': f.responsiblePerson || '',
      'Status': f.status,
      'Doing / Completed By': f.responsiblePerson || '',
      'Remarks': f.comments || '',
    })));
    flwSheet['!cols'] = [{ wch: 5 }, ...cols];
    XLSX.utils.book_append_sheet(wb, flwSheet, 'Follow-up Jobs');
    const fileLabel = new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ /g, '_');
    XLSX.writeFile(wb, `E&I_Job_Tracker_${fileLabel}.xlsx`);
  };

  // ── Tabs config ──
  const TABS = [
    { id: 'dashboard', label: 'Dashboard',       icon: <LayoutDashboard size={13} /> },
    { id: 'pending',   label: 'Pending Jobs',    icon: <ClipboardList size={13} />,  badge: stats.active },
    { id: 'completed', label: 'Completed',        icon: <CheckCircle2 size={13} />,   badge: stats.completed },
    { id: 'followup',  label: 'Follow-up',        icon: <Repeat size={13} />,         badge: stats.followup },
    { id: 'reminders', label: 'Reminders',        icon: <Bell size={13} />,           badge: stats.todayRems },
  ];

  if (loading) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 300, flexDirection: 'column', gap: 16 }}>
      <div style={{ width: 40, height: 40, border: '3px solid rgba(59,130,246,0.3)', borderTopColor: '#3b82f6', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
      <div style={{ color: '#64748b', fontSize: 14 }}>Loading job tracker…</div>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

      {/* Header */}
      <div className="glass-card" style={{ padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <div>
          <div style={{ fontSize: 18, fontWeight: 700, color: '#1e293b' }}>Maintenance Job Tracker</div>
          <div style={{ fontSize: 12, color: '#64748b', marginTop: 2 }}>Pending jobs, follow-ups &amp; reminder center — E &amp; I Dept.</div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Link to="/handover" data-handover-link title="Hand over your open jobs to the incoming engineer, or accept a handover" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, padding: '7px 12px', borderRadius: 8, border: '1px solid #99F6E4', background: '#F0FDFA', color: '#0F766E', fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}>
            <Repeat size={13} /> Shift handover
          </Link>
          <button onClick={fetchAll} className="btn-secondary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
            <RefreshCw size={13} /> Refresh
          </button>
          <button onClick={openInchargeModal} style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, padding: '7px 13px', borderRadius: 8, background: 'rgba(168,85,247,0.15)', border: '1px solid rgba(168,85,247,0.4)', color: '#a855f7', cursor: 'pointer', fontWeight: 700 }}>
            <Users size={13} /> Area In-Charge
          </button>
          <button onClick={() => syncIncharge()} style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, padding: '7px 13px', borderRadius: 8, background: 'rgba(16,185,129,0.12)', border: '1px solid rgba(16,185,129,0.4)', color: '#10b981', cursor: 'pointer', fontWeight: 700 }}>
            <RefreshCw size={13} /> Sync In-Charge
          </button>
          <button onClick={downloadPDF} className="btn-secondary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
            <FileDown size={13} /> PDF
          </button>
          <button onClick={downloadXLS} className="btn-secondary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
            <Download size={13} /> Export Excel
          </button>
        </div>
      </div>

      {/* Tab bar */}
      <div style={{ display: 'flex', gap: 3, background: 'rgba(255,255,255,0.04)', padding: 4, borderRadius: 12 }}>
        {TABS.map(t => (
          <button key={t.id} onClick={() => setTab(t.id as any)} style={{
            flex: 1, padding: '8px 10px', borderRadius: 9, border: 'none', cursor: 'pointer',
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 12, fontWeight: 700,
            background: tab === t.id ? (t.id === 'completed' ? '#22c55e' : '#3b82f6') : 'transparent',
            color: tab === t.id ? '#fff' : '#64748b', transition: 'all 0.15s',
          }}>
            {t.icon} {t.label}
            {t.badge > 0 && (
              <span style={{ background: tab === t.id ? 'rgba(255,255,255,0.25)' : 'rgba(239,68,68,0.85)', color: '#fff', borderRadius: 10, fontSize: 10, fontWeight: 800, padding: '1px 6px' }}>
                {t.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ── DASHBOARD ── */}
      {tab === 'dashboard' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
            <StatCard label="Total Jobs"       value={stats.total}     color="#60a5fa" icon={<ClipboardList size={20}/>} sub="All recorded" />
            <StatCard label="Active / Open"    value={stats.active}    color="#f59e0b" icon={<Clock size={20}/>}         sub="Needs attention" />
            <StatCard label="Overdue"          value={stats.overdue}   color="#ef4444" icon={<AlertTriangle size={20}/>} sub="Past due date" />
            <StatCard label="Completed"        value={stats.completed} color="#22c55e" icon={<CheckCircle2 size={20}/>}  sub="Finished" />
            <StatCard label="Follow-ups Open"  value={stats.followup}  color="#a855f7" icon={<Repeat size={20}/>}        sub="Awaiting action" />
            <StatCard label="Today Reminders"  value={stats.todayRems} color="#34d399" icon={<Bell size={20}/>}          sub="Due today" />
            <StatCard label="Upcoming (7d)"    value={stats.upcoming}  color="#f472b6" icon={<CalendarDays size={20}/>}  sub="Within 7 days" />
          </div>

          {/* ── E&I weekly task list (by due date) ── */}
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '12px 18px', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <CalendarDays size={16} color="#3b82f6" />
              <span style={{ fontWeight: 800, color: '#1e293b', fontSize: 14 }}>E&amp;I Weekly Task List</span>
              <span style={{ fontSize: 12, color: '#64748b' }}>Open jobs with Responsible “GT-E&amp;I”, grouped by due-date week (Mon – Sun){canPlan ? ' · click a due date to change it · if another engineer does the job, change the In-Charge first, then the status' : ''}</span>
              <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, color: '#334155' }}>
                {weekGroups.reduce((n, g) => n + g.jobs.length, 0)} open E&amp;I jobs
              </span>
            </div>
            {weekGroups.map((g, i) => {
              const openG = isWeekOpen(g, i);
              return (
                <div key={g.key} style={{ borderBottom: '1px solid #EEF2F7' }}>
                  <button onClick={() => setWeekOpen(o => ({ ...o, [g.key]: !openG }))} style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '10px 18px', border: 'none', cursor: 'pointer',
                    background: `${g.tone}0f`, borderLeft: `4px solid ${g.tone}`, textAlign: 'left',
                  }}>
                    {openG ? <ChevronDown size={15} color={g.tone}/> : <ChevronRight size={15} color={g.tone}/>}
                    <span style={{ fontWeight: 800, fontSize: 13, color: g.tone }}>{g.title}</span>
                    <span style={{ fontSize: 12, color: '#64748b' }}>{g.range}</span>
                    <span style={{ marginLeft: 'auto', padding: '1px 10px', borderRadius: 20, fontSize: 11, fontWeight: 800, background: `${g.tone}22`, color: g.tone }}>
                      {g.jobs.length} job{g.jobs.length === 1 ? '' : 's'}
                    </span>
                  </button>
                  {openG && (g.jobs.length === 0 ? (
                    <div style={{ padding: '10px 18px 12px 44px', fontSize: 12, color: '#94a3b8' }}>No E&amp;I jobs due in this week.</div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table className="data-table" style={{ fontSize: 12, tableLayout: 'fixed', width: '100%', minWidth: 1050 }}>
                        {/* same widths in every week so the columns line up */}
                        <colgroup>
                          <col style={{ width: 175 }}/><col style={{ width: 75 }}/><col style={{ width: 125 }}/><col style={{ width: 105 }}/>
                          <col/><col style={{ width: 90 }}/><col style={{ width: 150 }}/><col style={{ width: 120 }}/>
                        </colgroup>
                        <thead><tr>
                          <th>Due Date</th><th style={{ textAlign: 'center' }}>Days</th><th>Job ID</th><th>Area</th><th>Description</th>
                          <th>Priority</th><th>In-Charge</th><th style={{ textAlign: 'center' }}>Status</th>
                        </tr></thead>
                        <tbody>
                          {g.jobs.map(j => {
                            const pc = PRIORITY_CFG[j.priority] || PRIORITY_CFG.Medium;
                            const sc = JOB_STATUS_CFG[j.status] || JOB_STATUS_CFG.Open;
                            const du = daysUntil(j.dueDate);
                            const dd = j.dueDate ? parseLocalDate(j.dueDate) : null;
                            const daysTxt = du === null ? 'Nil' : du < 0 ? `${-du}d late` : du === 0 ? 'Today' : `${du}d`;
                            const daysColor = du === null ? '#94a3b8' : du < 0 ? '#ef4444' : du <= 2 ? '#f59e0b' : '#16a34a';
                            return (
                              <tr key={j.id} style={{ background: du !== null && du < 0 ? 'rgba(239,68,68,0.04)' : du === 0 ? 'rgba(245,158,11,0.06)' : undefined }}>
                                <td style={{ whiteSpace: 'nowrap', fontWeight: 700, color: '#1e293b' }}>
                                  {dueEdit?.id === j.id ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                      <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                                        <input type="date" autoFocus value={dueEdit.value}
                                          onChange={e => setDueEdit({ id: j.id, value: e.target.value })}
                                          onKeyDown={e => { if (e.key === 'Enter') saveDue(j, dueEdit.value); if (e.key === 'Escape') setDueEdit(null); }}
                                          style={{ fontSize: 11, padding: '3px 4px', border: '1.5px solid #3b82f6', borderRadius: 4, width: 118 }}/>
                                        <button title="Save" disabled={dueSaving} onClick={() => saveDue(j, dueEdit.value)}
                                          style={{ width: 24, height: 22, border: 'none', borderRadius: 4, background: '#16a34a', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}><Check size={13}/></button>
                                        <button title="Cancel" disabled={dueSaving} onClick={() => setDueEdit(null)}
                                          style={{ width: 24, height: 22, border: 'none', borderRadius: 4, background: '#94a3b8', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}><X size={13}/></button>
                                      </div>
                                      {/* quick picks for weekly planning */}
                                      <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                                        {[
                                          { label: 'Today',    v: today },
                                          { label: 'Next Mon', v: nextMonday() },
                                          { label: '+7 days',  v: addDays(dueEdit.value || today, 7) },
                                          { label: 'Clear',    v: '' },
                                        ].map(q => (
                                          <button key={q.label} type="button" onClick={() => setDueEdit({ id: j.id, value: q.v })}
                                            style={{ padding: '1px 6px', fontSize: 10, fontWeight: 600, borderRadius: 4, cursor: 'pointer', border: '1px solid #cbd5e1', background: '#f8fafc', color: q.v === '' ? '#64748b' : '#1d4ed8' }}>
                                            {q.label}
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  ) : canPlan ? (
                                    <button title="Change due date" onClick={() => setDueEdit({ id: j.id, value: j.dueDate || '' })}
                                      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 6px', marginLeft: -6, border: '1px dashed transparent', borderRadius: 4, background: 'transparent', cursor: 'pointer', fontWeight: 700, fontSize: 12, color: dd ? '#1e293b' : '#2563eb' }}
                                      onMouseEnter={e => (e.currentTarget.style.borderColor = '#93c5fd')}
                                      onMouseLeave={e => (e.currentTarget.style.borderColor = 'transparent')}>
                                      {dd ? <>{dd.toLocaleDateString('en-GB', { weekday: 'short' })} · {fmtDate(j.dueDate)}</> : 'Set date'}
                                      <Pencil size={11} color="#94a3b8"/>
                                    </button>
                                  ) : (
                                    dd ? <>{dd.toLocaleDateString('en-GB', { weekday: 'short' })} · {fmtDate(j.dueDate)}</> : 'Nil'
                                  )}
                                </td>
                                <td style={{ textAlign: 'center', fontWeight: 800, color: daysColor, whiteSpace: 'nowrap' }}>{daysTxt}</td>
                                <td style={{ fontFamily: 'monospace', color: '#60a5fa', fontWeight: 700 }}>{j.jobId || 'Nil'}</td>
                                <td style={{ color: '#475569', whiteSpace: 'nowrap' }}>{j.asset || 'Nil'}</td>
                                <td style={{ fontWeight: 500, color: '#374151', whiteSpace: 'normal', wordBreak: 'break-word' }}>{j.description}</td>
                                <td><Badge label={j.priority} cfg={pc} /></td>
                                <td title={canPlan ? 'Engineer doing this job — change it before updating the status' : j.completedBy} style={{ color: '#64748b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                  {canPlan
                                    ? <InlineEmpSelect value={j.completedBy} employees={employees} onChange={(v: string) => updateDoingBy(j, v)} />
                                    : (j.completedBy || 'Nil')}
                                  <TakenOver j={j} />
                                </td>
                                <td style={{ textAlign: 'center' }}>
                                  <StatusSelect value={j.status} options={JOB_STATUSES} cfg={sc} onChange={(v: string) => updateStatus(j, v)} />
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
          {stats.overdueList.length > 0 && (
            <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '12px 18px', background: 'rgba(239,68,68,0.08)', borderBottom: '1px solid rgba(239,68,68,0.2)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={15} color="#ef4444" />
                <span style={{ fontWeight: 700, color: '#ef4444', fontSize: 14 }}>Overdue Jobs ({stats.overdueList.length})</span>
              </div>
              <div style={{ overflowX: 'auto' }}>
                <table className="data-table" style={{ fontSize: 12 }}>
                  <thead><tr><th>Job ID</th><th>Description</th><th>Priority</th><th>Assigned To</th><th>Due Date</th><th style={{ textAlign: 'center' }}>Days Overdue</th><th style={{ textAlign: 'center' }}>Update Status</th></tr></thead>
                  <tbody>
                    {stats.overdueList.map(j => {
                      const pc = PRIORITY_CFG[j.priority] || PRIORITY_CFG.Medium;
                      const sc = JOB_STATUS_CFG[j.status] || JOB_STATUS_CFG.Open;
                      return (
                        <tr key={j.id} style={{ background: 'rgba(239,68,68,0.04)' }}>
                          <td style={{ fontFamily: 'monospace', color: '#60a5fa', fontWeight: 700 }}>{j.jobId || '—'}</td>
                          <td style={{ fontWeight: 500, color: '#374151', whiteSpace: 'normal', wordBreak: 'break-word' }}>{j.description}</td>
                          <td><Badge label={j.priority} cfg={pc} /></td>
                          <td style={{ color: '#94a3b8' }}>{j.assignedTo || '—'}</td>
                          <td style={{ color: '#ef4444', fontWeight: 700 }}>{fmtDate(j.dueDate)}</td>
                          <td style={{ textAlign: 'center', color: '#ef4444', fontWeight: 800 }}>{Math.abs(daysUntil(j.dueDate) ?? 0)}d</td>
                          <td style={{ textAlign: 'center' }}>
                            <StatusSelect value={j.status} options={JOB_STATUSES} cfg={sc} onChange={v => updateStatus(j, v)} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {stats.todayList.length > 0 && (
            <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '12px 18px', background: 'rgba(52,211,153,0.08)', borderBottom: '1px solid rgba(52,211,153,0.2)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Bell size={15} color="#34d399" />
                <span style={{ fontWeight: 700, color: '#34d399', fontSize: 14 }}>Today's Reminders ({stats.todayList.length})</span>
              </div>
              {stats.todayList.map(r => {
                const fc = FREQ_COLORS[r.frequency] || '#60a5fa';
                const pc = PRIORITY_CFG[r.priority] || PRIORITY_CFG.Medium;
                return (
                  <div key={r.id} style={{ padding: '11px 18px', borderBottom: '1px solid rgba(255,255,255,0.04)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{ width: 7, height: 7, borderRadius: '50%', background: fc, flexShrink: 0 }} />
                      <div>
                        <div style={{ fontWeight: 600, color: '#374151', fontSize: 13 }}>{r.title}</div>
                        {r.description && <div style={{ fontSize: 11, color: '#64748b' }}>{r.description}</div>}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 7, alignItems: 'center', flexShrink: 0 }}>
                      <Badge label={r.frequency} cfg={{ bg: `${fc}20`, tc: fc }} />
                      <Badge label={r.priority} cfg={pc} />
                      <button onClick={() => markRem(r, 'Completed')} style={{ padding: '4px 10px', borderRadius: 6, background: 'rgba(34,197,94,0.15)', border: '1px solid rgba(34,197,94,0.4)', color: '#22c55e', cursor: 'pointer', fontSize: 11, fontWeight: 700 }}>✓ Done</button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {stats.overdueList.length === 0 && stats.todayList.length === 0 && (
            <div style={{ textAlign: 'center', padding: 48, color: '#475569' }}>
              <CheckCircle2 size={40} style={{ margin: '0 auto 12px', color: '#22c55e' }} />
              All clear — no overdue jobs or reminders today.
            </div>
          )}
        </div>
      )}

      {/* ── PENDING JOBS ── */}
      {tab === 'pending' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {/* Hidden file input for upload */}
          <input ref={uploadRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={handleUpload} />

          {/* Upload banner */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 16px', borderRadius: 10, background: 'rgba(52,211,153,0.07)', border: '1px solid rgba(52,211,153,0.25)' }}>
            <FileSpreadsheet size={16} color="#34d399" style={{ flexShrink: 0 }} />
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#34d399' }}>Bulk Import via Excel</div>
              <div style={{ fontSize: 11, color: '#64748b', marginTop: 1 }}>Download the template, fill in jobs, then upload to add them all at once.</div>
            </div>
            <button onClick={downloadTemplate} className="btn-secondary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
              <FileSpreadsheet size={13} /> Download Template
            </button>
            <button onClick={() => uploadRef.current?.click()} disabled={uploading} style={{
              fontSize: 12, display: 'flex', alignItems: 'center', gap: 6, padding: '7px 14px',
              borderRadius: 8, border: '1px solid rgba(52,211,153,0.5)', cursor: uploading ? 'not-allowed' : 'pointer',
              background: uploading ? 'rgba(52,211,153,0.05)' : 'rgba(52,211,153,0.15)', color: uploading ? '#475569' : '#34d399',
              fontWeight: 700, flexShrink: 0,
            }}>
              <Upload size={13} /> {uploading ? 'Uploading…' : 'Upload & Import'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
              <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#475569' }} />
              <input value={jpSearch} onChange={e => setJpSearch(e.target.value)} placeholder="Search jobs…" className="input-dark" style={{ paddingLeft: 30, width: '100%' }} />
            </div>
            <select value={jpArea} onChange={e => setJpArea(e.target.value)} className="input-dark" style={{ width: 160, fontSize: 13 }}>
              <option value="All">All Areas</option>
              {AREA_LIST.map(a => <option key={a} value={a}>{a}</option>)}
            </select>
            <select value={jpResponsible} onChange={e => setJpResponsible(e.target.value)} className="input-dark" style={{ width: 150, fontSize: 13 }}>
              <option value="All">All Responsible</option>
              {RESPONSIBLE_LIST.map(r => <option key={r} value={r}>{r}</option>)}
            </select>
            <button onClick={() => openJobForm()} className="btn-primary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Plus size={13} /> Add Job
            </button>
          </div>
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '12px 18px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', gap: 8, alignItems: 'center' }}>
              <ClipboardList size={15} color="#60a5fa" />
              <span style={{ fontWeight: 700, color: '#60a5fa', fontSize: 14 }}>Active Pending Jobs</span>
              <span style={{ fontSize: 11, color: '#64748b' }}>{filteredJobs.length} items</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th style={{ width: 36, textAlign: 'center' }}>Sl.</th>
                    <th style={{ width: 110, textAlign: 'center' }}>Created Date</th>
                    <th style={{ width: 140 }}>Area / Location</th>
                    <th style={{ minWidth: 260 }}>Description</th>
                    <th style={{ width: 88, textAlign: 'center' }}>Priority</th>
                    <th style={{ width: 130 }}>Responsible</th>
                    <th style={{ width: 130, textAlign: 'center' }}>Status</th>
                    <th style={{ width: 140 }}>Doing / Completed By</th>
                    <th style={{ width: 130 }}>Remarks</th>
                    <th style={{ width: 110, textAlign: 'center' }}>Completion Date</th>
                    <th style={{ width: 72, textAlign: 'center' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredJobs.length === 0 && (
                    <tr><td colSpan={10} style={{ textAlign: 'center', padding: 32, color: '#475569', fontStyle: 'italic' }}>No active jobs. Add one or upload an Excel file.</td></tr>
                  )}
                  {filteredJobs.map((j, i) => {
                    const pc = PRIORITY_CFG[j.priority] || PRIORITY_CFG.Medium;
                    const sc = JOB_STATUS_CFG[j.status] || JOB_STATUS_CFG.Open;
                    return (
                      <tr key={j.id}>
                        <td style={{ textAlign: 'center', color: '#64748b' }}>{i + 1}</td>
                        <td style={{ textAlign: 'center', color: '#374151', fontSize: 11, whiteSpace: 'nowrap' }}>{fmtDate(j.createdDate) || '—'}</td>
                        <td><span style={{ display:'inline-block', padding:'3px 9px', borderRadius:6, background:'#EFF6FF', color:'#1D4ED8', fontWeight:700, fontSize:13, whiteSpace:'nowrap' }}>{j.asset || '—'}</span></td>
                        <td style={{ fontWeight: 500, color: '#1e293b', whiteSpace: 'normal', wordBreak: 'break-word' }}>{j.description}</td>
                        <td style={{ textAlign: 'center' }}><Badge label={j.priority} cfg={pc} /></td>
                        <td style={{ fontWeight: 600, fontSize: 11, color: '#374151' }}>{j.assignedTo || '—'}</td>
                        <td style={{ textAlign: 'center' }}>
                          <StatusSelect value={j.status} options={JOB_STATUSES} cfg={sc} onChange={v => updateStatus(j, v)} />
                        </td>
                        <td>
                          <InlineEmpSelect value={j.completedBy} employees={employees} onChange={(v: string) => updateDoingBy(j, v)} />
                          <TakenOver j={j} />
                        </td>
                        <td style={{ color: '#6b7280', fontSize: 11 }}>{j.remarks || '—'}</td>
                        <td style={{ textAlign: 'center' }}>
                          <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                            <button title="Quick Edit" onClick={() => openQuickEdit(j)} style={{ display:'flex',alignItems:'center',gap:3,padding:'4px 7px',borderRadius:6,background:'rgba(16,185,129,0.12)',border:'1px solid rgba(16,185,129,0.4)',color:'#10b981',cursor:'pointer',fontSize:10,fontWeight:700 }}>
                              <Zap size={10}/> Quick
                            </button>
                            <button title="Edit" onClick={() => openJobForm(j)} style={{ width:27,height:25,borderRadius:5,background:'rgba(59,130,246,0.15)',border:'1px solid rgba(59,130,246,0.4)',color:'#60a5fa',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center' }}>
                              <Edit2 size={11}/>
                            </button>
                            <button title="Delete" onClick={() => deleteJob(j.id)} style={{ width:27,height:25,borderRadius:5,background:'rgba(239,68,68,0.1)',border:'1px solid rgba(239,68,68,0.3)',color:'#ef4444',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center' }}>
                              <Trash2 size={11}/>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── COMPLETED JOBS ── */}
      {tab === 'completed' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
              <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#475569' }} />
              <input value={cpSearch} onChange={e => setCpSearch(e.target.value)} placeholder="Search completed jobs…" className="input-dark" style={{ paddingLeft: 30, width: '100%' }} />
            </div>
          </div>
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '12px 18px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', gap: 8, alignItems: 'center', background: 'rgba(34,197,94,0.06)' }}>
              <CheckCircle2 size={15} color="#22c55e" />
              <span style={{ fontWeight: 700, color: '#22c55e', fontSize: 14 }}>Completed Jobs</span>
              <span style={{ fontSize: 11, color: '#64748b' }}>{filteredCompleted.length} items</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th style={{ width: 36, textAlign: 'center' }}>Sl.</th>
                    <th style={{ width: 110, textAlign: 'center' }}>Created Date</th>
                    <th style={{ width: 140 }}>Area / Location</th>
                    <th style={{ minWidth: 260 }}>Description</th>
                    <th style={{ width: 88, textAlign: 'center' }}>Priority</th>
                    <th style={{ width: 130 }}>Responsible</th>
                    <th style={{ width: 120, textAlign: 'center' }}>Status</th>
                    <th style={{ width: 140 }}>Doing / Completed By</th>
                    <th style={{ width: 140 }}>Remarks</th>
                    <th style={{ width: 60, textAlign: 'center' }}>Edit</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCompleted.length === 0 && (
                    <tr><td colSpan={11} style={{ textAlign: 'center', padding: 32, color: '#475569', fontStyle: 'italic' }}>No completed jobs yet.</td></tr>
                  )}
                  {filteredCompleted.map((j, i) => {
                    const pc = PRIORITY_CFG[j.priority] || PRIORITY_CFG.Medium;
                    const sc = JOB_STATUS_CFG[j.status] || JOB_STATUS_CFG.Completed;
                    return (
                      <tr key={j.id}>
                        <td style={{ textAlign: 'center', color: '#64748b' }}>{i + 1}</td>
                        <td style={{ textAlign: 'center', color: '#374151', fontSize: 11, whiteSpace: 'nowrap' }}>{fmtDate(j.createdDate) || '—'}</td>
                        <td><span style={{ display:'inline-block', padding:'3px 9px', borderRadius:6, background:'#EFF6FF', color:'#1D4ED8', fontWeight:700, fontSize:13, whiteSpace:'nowrap' }}>{j.asset || '—'}</span></td>
                        <td style={{ fontWeight: 500, color: '#1e293b', whiteSpace: 'normal', wordBreak: 'break-word' }}>{j.description}</td>
                        <td style={{ textAlign: 'center' }}><Badge label={j.priority} cfg={pc} /></td>
                        <td style={{ fontWeight: 600, fontSize: 11, color: '#374151' }}>{j.assignedTo || '—'}</td>
                        <td style={{ textAlign: 'center' }}><Badge label={j.status} cfg={sc} /></td>
                        <td>
                          <InlineEmpSelect value={j.completedBy} employees={employees} onChange={(v: string) => updateDoingBy(j, v)} />
                          <TakenOver j={j} />
                        </td>
                        <td style={{ color: '#6b7280', fontSize: 11 }}>{j.remarks || '—'}</td>
                        <td style={{ textAlign: 'center', color: '#22c55e', fontSize: 11, fontWeight: 600, whiteSpace: 'nowrap' }}>{fmtDate(j.completedDate) || '—'}</td>
                        <td style={{ textAlign: 'center' }}>
                          <div style={{ display:'flex',gap:4,justifyContent:'center' }}>
                            <button title="Quick Edit" onClick={() => openQuickEdit(j)} style={{ display:'flex',alignItems:'center',gap:3,padding:'4px 7px',borderRadius:6,background:'rgba(16,185,129,0.12)',border:'1px solid rgba(16,185,129,0.4)',color:'#10b981',cursor:'pointer',fontSize:10,fontWeight:700 }}>
                              <Zap size={10}/> Quick
                            </button>
                            <button title="Edit" onClick={() => openJobForm(j)} style={{ width:27,height:25,borderRadius:5,background:'rgba(59,130,246,0.15)',border:'1px solid rgba(59,130,246,0.4)',color:'#60a5fa',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center' }}>
                              <Edit2 size={11}/>
                            </button>
                            <button title="Delete" onClick={() => deleteJob(j.id)} style={{ width:27,height:25,borderRadius:5,background:'rgba(239,68,68,0.1)',border:'1px solid rgba(239,68,68,0.3)',color:'#ef4444',cursor:'pointer',display:'flex',alignItems:'center',justifyContent:'center' }}>
                              <Trash2 size={11}/>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── FOLLOW-UP JOBS ── */}
      {tab === 'followup' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: 1, minWidth: 180 }}>
              <Search size={13} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#475569' }} />
              <input value={flSearch} onChange={e => setFlSearch(e.target.value)} placeholder="Search follow-ups…" className="input-dark" style={{ paddingLeft: 30, width: '100%' }} />
            </div>
            <select value={flStatus} onChange={e => setFlStatus(e.target.value)} className="input-dark" style={{ width: 140, fontSize: 13 }}>
              <option value="All">All Status</option>
              {FLW_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <button onClick={() => openFlwForm()} className="btn-primary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Plus size={13} /> Add Follow-up
            </button>
          </div>
          <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div style={{ padding: '12px 18px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', gap: 8, alignItems: 'center' }}>
              <Repeat size={15} color="#a855f7" />
              <span style={{ fontWeight: 700, color: '#a855f7', fontSize: 14 }}>Follow-up Jobs</span>
              <span style={{ fontSize: 11, color: '#64748b' }}>{filteredFlw.length} items</span>
            </div>
            <div style={{ overflowX: 'auto' }}>
              <table className="data-table" style={{ fontSize: 12 }}>
                <thead>
                  <tr>
                    <th style={{ width: 36, textAlign: 'center' }}>Sl.</th>
                    <th style={{ width: 110, textAlign: 'center' }}>Follow-up Date</th>
                    <th style={{ width: 140 }}>Area / Location</th>
                    <th style={{ minWidth: 260 }}>Description</th>
                    <th style={{ width: 88, textAlign: 'center' }}>Priority</th>
                    <th style={{ width: 130 }}>Responsible</th>
                    <th style={{ width: 130, textAlign: 'center' }}>Status</th>
                    <th style={{ width: 140 }}>Doing / Completed By</th>
                    <th style={{ width: 130 }}>Remarks</th>
                    <th style={{ width: 72, textAlign: 'center' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredFlw.length === 0 && (
                    <tr><td colSpan={10} style={{ textAlign: 'center', padding: 32, color: '#475569', fontStyle: 'italic' }}>No follow-up jobs. Click "+ Add Follow-up" to create one.</td></tr>
                  )}
                  {filteredFlw.map((f, i) => {
                    const sc  = FLW_STATUS_CFG[f.status] || FLW_STATUS_CFG.Pending;
                    const du  = daysUntil(f.nextFollowupDate);
                    const od  = f.nextFollowupDate && (parseLocalDate(f.nextFollowupDate) ?? new Date(0)) < parseLocalDate(today)! && f.status !== 'Completed';
                    const rel = pendingByJobId[f.relatedJobId];
                    const area = rel?.asset || '';
                    const pc = PRIORITY_CFG[rel?.priority] || PRIORITY_CFG.Medium;
                    return (
                      <tr key={f.id} style={{ background: od ? 'rgba(239,68,68,0.04)' : undefined }}>
                        <td style={{ textAlign: 'center', color: '#64748b' }}>{i + 1}</td>
                        <td style={{ textAlign: 'center', color: od ? '#ef4444' : '#374151', fontSize: 11, fontWeight: od ? 700 : 400, whiteSpace: 'nowrap' }}>
                          {fmtDate(f.nextFollowupDate) || '—'}
                          {od && <div style={{ fontSize: 9, color: '#ef4444' }}>OVERDUE</div>}
                          {!od && du !== null && du <= 3 && du >= 0 && <div style={{ fontSize: 9, color: '#f59e0b' }}>in {du}d</div>}
                        </td>
                        <td><span style={{ display:'inline-block', padding:'3px 9px', borderRadius:6, background:'#EFF6FF', color:'#1D4ED8', fontWeight:700, fontSize:13, whiteSpace:'nowrap' }}>{area || '—'}</span></td>
                        <td style={{ fontWeight: 500, color: '#1e293b', whiteSpace: 'normal', wordBreak: 'break-word' }}>{f.description}</td>
                        <td style={{ textAlign: 'center' }}>{rel ? <Badge label={rel.priority} cfg={pc} /> : <span style={{ color:'#94a3b8' }}>—</span>}</td>
                        <td style={{ fontWeight: 600, fontSize: 11, color: '#374151' }}>{f.responsiblePerson || '—'}</td>
                        <td style={{ textAlign: 'center' }}>
                          <StatusSelect value={f.status} options={FLW_STATUSES} cfg={sc} onChange={async v => {
                            try {
                              const up = await apiFetch(`/api/followup-jobs/${f.id}`, { method: 'PUT', body: JSON.stringify({ status: v }) });
                              setFollowupJobs(p => p.map(x => x.id === f.id ? up : x));
                            } catch {}
                          }} />
                        </td>
                        <td>
                          <InlineEmpSelect value={f.responsiblePerson} employees={employees} onChange={async (v: string) => {
                            try {
                              const up = await apiFetch(`/api/followup-jobs/${f.id}`, { method: 'PUT', body: JSON.stringify({ responsiblePerson: v }) });
                              setFollowupJobs(p => p.map(x => x.id === f.id ? up : x));
                            } catch {}
                          }} />
                        </td>
                        <td style={{ color: '#6b7280', fontSize: 11 }}>{f.comments || '—'}</td>
                        <td style={{ textAlign: 'center' }}>
                          <div style={{ display: 'flex', gap: 5, justifyContent: 'center' }}>
                            <button onClick={() => openFlwForm(f)} style={{ width: 27, height: 25, borderRadius: 5, background: 'rgba(59,130,246,0.15)', border: '1px solid rgba(59,130,246,0.4)', color: '#60a5fa', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Edit2 size={11} /></button>
                            <button onClick={() => deleteFlw(f.id)} style={{ width: 27, height: 25, borderRadius: 5, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={11} /></button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ── REMINDERS ── */}
      {tab === 'reminders' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <select value={remFreq} onChange={e => setRemFreq(e.target.value)} className="input-dark" style={{ width: 150, fontSize: 13 }}>
              <option value="All">All Frequencies</option>
              {FREQUENCIES.map(f => <option key={f} value={f}>{f}</option>)}
            </select>
            <select value={remStatus} onChange={e => setRemStatus(e.target.value)} className="input-dark" style={{ width: 130, fontSize: 13 }}>
              <option value="All">All Status</option>
              {['Pending','Completed','Overdue'].map(s => <option key={s} value={s}>{s}</option>)}
            </select>
            <div style={{ flex: 1 }} />
            <button onClick={() => openRemForm()} className="btn-primary" style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Plus size={13} /> Add Reminder
            </button>
          </div>
          {(remFreq === 'All' ? FREQUENCIES : [remFreq]).map(freq => {
            const group = filteredRem.filter(r => r.frequency === freq);
            if (group.length === 0) return null;
            const fc = FREQ_COLORS[freq];
            return (
              <div key={freq} className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
                <div style={{ padding: '11px 18px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', gap: 8, alignItems: 'center', background: `${fc}0d` }}>
                  <AlarmClock size={14} color={fc} />
                  <span style={{ fontWeight: 700, color: fc, fontSize: 14 }}>{freq} Tasks</span>
                  <span style={{ fontSize: 11, color: '#64748b' }}>{group.length} reminder{group.length !== 1 ? 's' : ''}</span>
                </div>
                <div style={{ overflowX: 'auto' }}>
                  <table className="data-table" style={{ fontSize: 12 }}>
                    <thead>
                      <tr>
                        <th style={{ width: 36, textAlign: 'center' }}>Sl.</th>
                        <th style={{ width: 160 }}>Title</th>
                        <th style={{ minWidth: 280 }}>Description</th>
                        <th style={{ width: 110, textAlign: 'center' }}>Due Date</th>
                        <th style={{ width: 90, textAlign: 'center' }}>Priority</th>
                        <th style={{ width: 130 }}>Assigned To</th>
                        <th style={{ width: 100, textAlign: 'center' }}>Status</th>
                        <th style={{ width: 110, textAlign: 'center' }}>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.map((r, i) => {
                        const sc = REM_STATUS_CFG[r.status] || REM_STATUS_CFG.Pending;
                        const pc = PRIORITY_CFG[r.priority] || PRIORITY_CFG.Medium;
                        const du = daysUntil(r.dueDate);
                        const od = r.dueDate && (parseLocalDate(r.dueDate) ?? new Date(0)) < parseLocalDate(today)! && r.status !== 'Completed';
                        return (
                          <tr key={r.id} style={{ background: od ? 'rgba(239,68,68,0.04)' : r.dueDate === today ? 'rgba(52,211,153,0.04)' : undefined }}>
                            <td style={{ textAlign: 'center', color: '#64748b' }}>{i + 1}</td>
                            <td style={{ color: '#374151' }}>
                              {r.dueDate === today && <span style={{ fontSize: 9, background: 'rgba(52,211,153,0.2)', color: '#34d399', borderRadius: 4, padding: '1px 5px', marginRight: 5 }}>TODAY</span>}
                              {od && <span style={{ fontSize: 9, background: 'rgba(239,68,68,0.2)', color: '#ef4444', borderRadius: 4, padding: '1px 5px', marginRight: 5 }}>OVERDUE</span>}
                              {r.title}
                            </td>
                            <td style={{ color: '#374151', fontSize: 11, whiteSpace: 'normal', lineHeight: 1.5 }}>{r.description || '—'}</td>
                            <td style={{ textAlign: 'center', color: od ? '#ef4444' : '#94a3b8', fontWeight: od ? 700 : 400 }}>
                              {fmtDate(r.dueDate)}
                              {!od && du !== null && du <= 3 && du >= 0 && <div style={{ fontSize: 9, color: '#f59e0b' }}>in {du}d</div>}
                            </td>
                            <td style={{ textAlign: 'center' }}><Badge label={r.priority} cfg={pc} /></td>
                            <td style={{ color: '#94a3b8' }}>{r.assignedUser || '—'}</td>
                            <td style={{ textAlign: 'center' }}><Badge label={r.status} cfg={sc} /></td>
                            <td style={{ textAlign: 'center' }}>
                              <div style={{ display: 'flex', gap: 4, justifyContent: 'center' }}>
                                {r.status !== 'Completed' && (
                                  <button onClick={() => markRem(r, 'Completed')} style={{ padding: '3px 8px', borderRadius: 5, background: 'rgba(34,197,94,0.15)', border: '1px solid rgba(34,197,94,0.4)', color: '#22c55e', cursor: 'pointer', fontSize: 10, fontWeight: 700 }}>✓</button>
                                )}
                                <button onClick={() => openRemForm(r)} style={{ width: 26, height: 24, borderRadius: 5, background: 'rgba(59,130,246,0.15)', border: '1px solid rgba(59,130,246,0.4)', color: '#60a5fa', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Edit2 size={10} /></button>
                                <button onClick={() => deleteRem(r.id)} style={{ width: 26, height: 24, borderRadius: 5, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Trash2 size={10} /></button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
          {filteredRem.length === 0 && (
            <div style={{ textAlign: 'center', padding: 48, color: '#475569' }}>
              <Bell size={36} style={{ margin: '0 auto 12px', color: '#475569' }} />
              No reminders. Click "+ Add Reminder" to create one.
            </div>
          )}
        </div>
      )}

      {/* ── QUICK EDIT MODAL ── */}
      {quickJob && (
        <div style={{ position:'fixed',inset:0,background:'rgba(0,0,0,0.45)',zIndex:1000,display:'flex',alignItems:'center',justifyContent:'center',padding:16 }}>
          <div className="glass-card" style={{ width:'100%',maxWidth:460,padding:22 }}>
            <div style={{ display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:16 }}>
              <div style={{ display:'flex',alignItems:'center',gap:8 }}>
                <Zap size={16} color="#10b981"/>
                <span style={{ fontWeight:800,fontSize:15,color:'#1e293b' }}>Quick Edit</span>
                <span style={{ fontFamily:'monospace',fontSize:11,color:'#60a5fa',marginLeft:4 }}>{quickJob.jobId}</span>
              </div>
              <button onClick={() => setQuickJob(null)} style={{ background:'none',border:'none',cursor:'pointer',color:'#64748b' }}><X size={16}/></button>
            </div>
            <div style={{ fontSize:12,color:'#6b7280',marginBottom:14,padding:'8px 10px',background:'#F8FAFC',borderRadius:8,border:'1px solid #E5E7EB' }}>
              {quickJob.description}
            </div>
            <div style={{ display:'grid',gridTemplateColumns:'1fr 1fr',gap:12 }}>
              <Field label="Status">
                <select value={quickForm.status} onChange={e => setQuickForm((f:any) => ({...f, status:e.target.value}))} className="input-dark" style={{ width:'100%',padding:'8px 10px',fontSize:13 }}>
                  {JOB_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
              </Field>
              <Field label="Priority">
                <select value={quickJob.priority} disabled className="input-dark" style={{ width:'100%',padding:'8px 10px',fontSize:13,opacity:0.6 }}>
                  {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
                </select>
              </Field>
              <Field label="Responsible">
                <select value={quickForm.assignedTo || ''} onChange={e => setQuickForm((f:any) => ({...f, assignedTo: e.target.value}))} className="input-dark" style={{ width:'100%', padding:'8px 10px', fontSize:13 }}>
                  <option value="">— Select —</option>
                  {RESPONSIBLE_LIST.map(r => <option key={r} value={r}>{r}</option>)}
                </select>
              </Field>
              <Field label="Doing / Completed By">
                <EmpSelect value={quickForm.completedBy} onChange={(v:string) => setQuickForm((f:any) => ({...f, completedBy:v}))} employees={employees} placeholder="Select employee"/>
              </Field>
              <Field label="Area / Location">
                <select value={quickForm.asset || ''} onChange={e => setQuickForm((f:any) => ({...f, asset: e.target.value}))} className="input-dark" style={{ width:'100%',padding:'8px 10px',fontSize:13 }}>
                  <option value="">— Select Area —</option>
                  {AREA_LIST.map(a => <option key={a} value={a}>{a}</option>)}
                </select>
              </Field>
              <Field label="Created Date">
                <Input type="date" value={quickForm.createdDate} onChange={(e:any) => setQuickForm((f:any) => ({...f, createdDate:e.target.value}))}/>
              </Field>
              <Field label="Remarks">
                <Input value={quickForm.remarks} onChange={(e:any) => setQuickForm((f:any) => ({...f, remarks:e.target.value}))} placeholder="Optional remarks"/>
              </Field>
            </div>
            <div style={{ display:'flex',gap:10,marginTop:14 }}>
              <button onClick={saveQuick} style={{ flex:1,display:'flex',alignItems:'center',justifyContent:'center',gap:6,padding:'9px 0',borderRadius:8,background:'linear-gradient(135deg,#10b981,#059669)',color:'#fff',border:'none',fontWeight:700,fontSize:13,cursor:'pointer' }}>
                <Zap size={13}/> Save Changes
              </button>
              <button onClick={() => setQuickJob(null)} className="btn-secondary" style={{ fontSize:13 }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ── JOB FORM MODAL ── */}
      {showJobForm && (
        <Modal title={editJobId ? 'Edit Job' : 'Add Pending Job'} onClose={() => setShowJobForm(false)}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="Area / Location">
              <select value={jobForm.asset || ''} onChange={e => {
                const area = e.target.value;
                setJobForm(f => ({ ...f, asset: area, completedBy: (!f.completedBy && areaIncharge[area]) ? areaIncharge[area] : f.completedBy }));
              }} className="input-dark" style={{ width:'100%', padding:'8px 10px', fontSize:13 }}>
                <option value="">— Select Area —</option>
                {AREA_LIST.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <select value={jobForm.priority} onChange={e => setJobForm(f => ({ ...f, priority: e.target.value }))} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13 }}>
                {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Job Description *">
            <Textarea value={jobForm.description} onChange={e => setJobForm(f => ({ ...f, description: e.target.value }))} placeholder="Describe the job in detail…" />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="Responsible">
              <select value={jobForm.assignedTo || ''} onChange={e => setJobForm(f => ({ ...f, assignedTo: e.target.value }))} className="input-dark" style={{ width:'100%', padding:'8px 10px', fontSize:13 }}>
                <option value="">— Select —</option>
                {RESPONSIBLE_LIST.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </Field>
            <Field label="Status">
              <select value={jobForm.status} onChange={e => setJobForm(f => ({ ...f, status: e.target.value }))} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13 }}>
                {JOB_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="Created Date">
              <Input type="date" value={jobForm.createdDate} onChange={e => setJobForm(f => ({ ...f, createdDate: e.target.value }))} />
            </Field>
            <Field label="Due Date">
              <Input type="date" value={jobForm.dueDate} onChange={e => setJobForm(f => ({ ...f, dueDate: e.target.value }))} />
            </Field>
          </div>
          {/* Show Doing / Completed By for Completed and Partially Done */}
          {(jobForm.status === 'Completed' || jobForm.status === 'Partially Done') && (
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, padding: '12px 14px', background: jobForm.status === 'Completed' ? 'rgba(34,197,94,0.08)' : 'rgba(245,158,11,0.08)', borderRadius: 10, border: `1px solid ${jobForm.status === 'Completed' ? 'rgba(34,197,94,0.2)' : 'rgba(245,158,11,0.2)'}`, marginBottom: 14 }}>
              <Field label="Doing / Completed By">
                <EmpSelect value={jobForm.completedBy} onChange={v => setJobForm(f => ({ ...f, completedBy: v }))} employees={employees} placeholder="Select employee" />
              </Field>
              <Field label={jobForm.status === 'Completed' ? 'Completed Date' : 'Date'}>
                <Input type="date" value={jobForm.completedDate || today} onChange={e => setJobForm(f => ({ ...f, completedDate: e.target.value }))} />
              </Field>
            </div>
          )}
          <Field label="Remarks">
            <Input value={jobForm.remarks} onChange={e => setJobForm(f => ({ ...f, remarks: e.target.value }))} placeholder="Optional remarks" />
          </Field>
          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button onClick={saveJob} className="btn-primary" style={{ flex: 1, justifyContent: 'center' }}>Save Job</button>
            <button onClick={() => setShowJobForm(false)} className="btn-secondary">Cancel</button>
          </div>
        </Modal>
      )}

      {/* ── FOLLOWUP FORM MODAL ── */}
      {showFlwForm && (
        <Modal title={editFlwId ? 'Edit Follow-up' : 'Add Follow-up Job'} onClose={() => setShowFlwForm(false)}>
          <Field label="Related Job ID">
            <select value={flwForm.relatedJobId} onChange={e => setFlwForm(f => ({ ...f, relatedJobId: e.target.value }))} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13 }}>
              <option value="">— None —</option>
              {pendingJobs.map(j => <option key={j.id} value={j.jobId}>{j.jobId} — {j.description.slice(0, 45)}</option>)}
            </select>
          </Field>
          <Field label="Follow-up Description *">
            <Textarea value={flwForm.description} onChange={e => setFlwForm(f => ({ ...f, description: e.target.value }))} placeholder="What needs to be followed up…" />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="Next Follow-up Date">
              <Input type="date" value={flwForm.nextFollowupDate} onChange={e => setFlwForm(f => ({ ...f, nextFollowupDate: e.target.value }))} />
            </Field>
            <Field label="Status">
              <select value={flwForm.status} onChange={e => setFlwForm(f => ({ ...f, status: e.target.value }))} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13 }}>
                {FLW_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Responsible Person">
            <EmpSelect value={flwForm.responsiblePerson} onChange={v => setFlwForm(f => ({ ...f, responsiblePerson: v }))} employees={employees} placeholder="Select employee" />
          </Field>
          <Field label="Comments">
            <Textarea value={flwForm.comments} onChange={e => setFlwForm(f => ({ ...f, comments: e.target.value }))} placeholder="Additional comments…" style={{ minHeight: 56 }} />
          </Field>
          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button onClick={saveFlw} className="btn-primary" style={{ flex: 1, justifyContent: 'center' }}>Save Follow-up</button>
            <button onClick={() => setShowFlwForm(false)} className="btn-secondary">Cancel</button>
          </div>
        </Modal>
      )}

      {/* ── AREA IN-CHARGE MODAL ── */}
      {showInchargeModal && (
        <div style={{ position:'fixed',inset:0,background:'rgba(0,0,0,0.55)',zIndex:1000,display:'flex',alignItems:'center',justifyContent:'center',padding:16 }}>
          <div className="glass-card" style={{ width:'100%',maxWidth:520,maxHeight:'88vh',overflowY:'auto',padding:24 }}>
            <div style={{ display:'flex',justifyContent:'space-between',alignItems:'center',marginBottom:6 }}>
              <div style={{ display:'flex',alignItems:'center',gap:8 }}>
                <Users size={17} color="#a855f7"/>
                <span style={{ fontWeight:800,fontSize:15,color:'#1e293b' }}>Area In-Charge Assignment</span>
              </div>
              <button onClick={() => setShowInchargeModal(false)} style={{ background:'none',border:'none',cursor:'pointer',color:'#64748b' }}><X size={16}/></button>
            </div>
            <div style={{ fontSize:12,color:'#64748b',marginBottom:16 }}>
              Assign an engineer to each area. When a job's area is selected, the engineer's name will auto-fill in "Doing / Completed By".
            </div>
            <div style={{ display:'flex',flexDirection:'column',gap:8 }}>
              {AREA_LIST.map(area => (
                <div key={area} style={{ display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,alignItems:'center',padding:'8px 12px',borderRadius:8,background:'#F8FAFC',border:'1px solid #E5E7EB' }}>
                  <div style={{ fontSize:13,fontWeight:600,color:'#1E293B' }}>{area}</div>
                  <select
                    value={inchargeEdit[area] || ''}
                    onChange={e => setInchargeEdit(p => ({ ...p, [area]: e.target.value }))}
                    className="input-dark"
                    style={{ padding:'6px 10px',fontSize:12,width:'100%' }}
                  >
                    <option value="">— Not Assigned —</option>
                    {employees.map((e: any) => <option key={e.id} value={e.name}>{e.name}</option>)}
                  </select>
                </div>
              ))}
            </div>
            <div style={{ display:'flex',gap:10,marginTop:18,flexWrap:'wrap' }}>
              <button onClick={saveIncharge} style={{ flex:1,display:'flex',alignItems:'center',justifyContent:'center',gap:6,padding:'9px 0',borderRadius:8,background:'linear-gradient(135deg,#a855f7,#7c3aed)',color:'#fff',border:'none',fontWeight:700,fontSize:13,cursor:'pointer',minWidth:140 }}>
                <Users size={13}/> Save Only
              </button>
              <button onClick={saveInchargeAndSync} style={{ flex:1,display:'flex',alignItems:'center',justifyContent:'center',gap:6,padding:'9px 0',borderRadius:8,background:'linear-gradient(135deg,#10b981,#059669)',color:'#fff',border:'none',fontWeight:700,fontSize:13,cursor:'pointer',minWidth:160 }}>
                <RefreshCw size={13}/> Save &amp; Apply to Jobs
              </button>
              <button onClick={() => setShowInchargeModal(false)} className="btn-secondary" style={{ fontSize:13 }}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* ── REMINDER FORM MODAL ── */}
      {showRemForm && (
        <Modal title={editRemId ? 'Edit Reminder' : 'Add Reminder'} onClose={() => setShowRemForm(false)}>
          <Field label="Reminder Title *">
            <Input value={remForm.title} onChange={e => setRemForm(f => ({ ...f, title: e.target.value }))} placeholder="e.g. Monthly PM Inspection" />
          </Field>
          <Field label="Description">
            <Textarea value={remForm.description} onChange={e => setRemForm(f => ({ ...f, description: e.target.value }))} placeholder="Details…" style={{ minHeight: 56 }} />
          </Field>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <Field label="Due Date">
              <Input type="date" value={remForm.dueDate} onChange={e => setRemForm(f => ({ ...f, dueDate: e.target.value }))} />
            </Field>
            <Field label="Frequency">
              <select value={remForm.frequency} onChange={e => setRemForm(f => ({ ...f, frequency: e.target.value }))} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13 }}>
                {FREQUENCIES.map(x => <option key={x} value={x}>{x}</option>)}
              </select>
            </Field>
            <Field label="Priority">
              <select value={remForm.priority} onChange={e => setRemForm(f => ({ ...f, priority: e.target.value }))} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13 }}>
                {PRIORITIES.map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </Field>
            <Field label="Status">
              <select value={remForm.status} onChange={e => setRemForm(f => ({ ...f, status: e.target.value }))} className="input-dark" style={{ width: '100%', padding: '8px 10px', fontSize: 13 }}>
                {['Pending','Completed','Overdue'].map(s => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Assigned User">
            <EmpSelect value={remForm.assignedUser} onChange={v => setRemForm(f => ({ ...f, assignedUser: v }))} employees={employees} placeholder="Select employee" />
          </Field>
          <div style={{ display: 'flex', gap: 10, marginTop: 6 }}>
            <button onClick={saveRem} className="btn-primary" style={{ flex: 1, justifyContent: 'center' }}>Save Reminder</button>
            <button onClick={() => setShowRemForm(false)} className="btn-secondary">Cancel</button>
          </div>
        </Modal>
      )}

    </div>
  );
}


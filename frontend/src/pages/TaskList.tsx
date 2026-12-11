import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ListTodo, CheckCircle2, Plus, X, Edit2, Trash2, RotateCcw, SkipForward, ExternalLink, Repeat, ClipboardList } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useEmployees } from '../context/EmployeeContext';
import { byHierarchy } from '../utils/designationRank';

// Task list (Manager tasks / Engineer tasks) and the Task Master (routines: once / daily / weekly / monthly / quarterly / yearly → who)

interface Task {
  id: string; templateId: string; period: string; source: 'routine' | 'manual'; title: string; description: string; audience: 'manager' | 'engineer'; frequency: string;
  dueDate: string; link: string; category: string; priority: 'High' | 'Normal' | 'Low'; assignedTo: string; assignedEmpId: string;
  status: 'Open' | 'Completed' | 'Skipped'; completedAt?: string; completedBy: string; remarks: string; createdBy: string; createdAt: string;
}
interface Routine {
  id: string; title: string; description: string; audience: 'manager' | 'engineer'; frequency: string; dueDay: number; dueMonth: number; onceDate: string;
  link: string; category: string; priority: string; assignedTo: string; assignedEmpId: string; active: boolean; next: { period: string; due: string };
}

export const TASK_PAGES: [string, string][] = [['', '— none —'], ['/reports', 'Reports'], ['/attendance', 'Attendance'], ['/job-tracker', 'Job Tracker'], ['/material-requests', 'Material Request'],
  ['/tools-master', 'Tools Master'], ['/tools-log', 'Tools Log'], ['/tool-custody', 'Tool Custody'], ['/spare-parts', 'Spare Parts'], ['/spare-requests', 'Spare Requests'], ['/spare-consumption', 'Spare Consumption'],
  ['/safety/ppe', 'PPE Requests'], ['/safety/stock', 'Safety Stock'], ['/purchase/followup', 'Purchase Status'], ['/purchase/rfq', 'RFQ'], ['/iso', 'ISO / IMS'], ['/user-logins', 'User Logins'], ['/employees', 'Employee Profile']];
const FREQ: [string, string][] = [['once', 'When needed (one time)'], ['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['yearly', 'Yearly']];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const PRI_C: Record<string, string> = { High: '#DC2626', Normal: '#2563EB', Low: '#64748B' };
const FREQ_C: Record<string, [string, string]> = { once: ['#FEF3C7', '#B45309'], daily: ['#FCE7F3', '#BE185D'], weekly: ['#E0E7FF', '#4338CA'], monthly: ['#DBEAFE', '#1D4ED8'], quarterly: ['#EDE9FE', '#6D28D9'], yearly: ['#DCFCE7', '#15803D'], manual: ['#F1F5F9', '#475569'] };

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => iso(new Date());
const addDays = (s: string, n: number) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const daysTo = (s: string) => Math.round((new Date(s + 'T00:00:00').getTime() - new Date(todayIso() + 'T00:00:00').getTime()) / 86400000);
const fmtD = (s?: string) => { if (!s) return '—'; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { weekday: s.length === 10 ? 'short' : undefined, day: '2-digit', month: 'short', year: '2-digit' }); };
const fmtDT = (s?: string) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const nameOnly = (s: string) => (s || '').replace(/\s*\(.*\)$/, '');
const nk = (s: string) => (s || '').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/, '').replace(/[^a-z]/g, '');
export const howOften = (r: { frequency: string; dueDay: number; dueMonth: number; onceDate: string }) => r.frequency === 'once' ? `One time · ${fmtD(r.onceDate)}` : r.frequency === 'daily' ? 'Every day'
  : r.frequency === 'weekly' ? `Every ${WEEKDAYS[(Number(r.dueDay) || 1) - 1]}` : r.frequency === 'monthly' ? `Monthly · day ${r.dueDay}` : r.frequency === 'quarterly' ? `Quarterly · day ${r.dueDay} (Jan/Apr/Jul/Oct)` : `Yearly · ${r.dueDay} ${MONTHS[(Number(r.dueMonth) || 1) - 1]}`;
const freqLabel = (f: string) => f ? (FREQ.find(x => x[0] === f)?.[1] || f).replace(' (one time)', '') : 'Manual';

const BLANK_TASK = { id: '', title: '', description: '', dueDate: '', priority: 'Normal', assignedTo: '', assignedEmpId: '', link: '', category: '' };
const BLANK_R = { id: '', title: '', description: '', audience: 'manager', frequency: 'monthly', dueDay: 1, dueMonth: 1, onceDate: '', link: '', category: '', priority: 'Normal', assignedTo: '', assignedEmpId: '', active: true };

export default function TaskList({ mode }: { mode: 'manager' | 'engineer' | 'master' }) {
  const { user } = useAuth();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const navigate = useNavigate();
  const { employees } = useEmployees();
  const staff = useMemo(() => employees.filter(e => e.status !== 'resigned' && e.status !== 'not_joined').sort(byHierarchy), [employees]);
  const me = staff.find(e => !!user?.employeeId && e.empId === user.employeeId) || staff.find(e => nk(e.name) === nk(user?.name || ''));
  const canWork = isManager || (mode === 'engineer' && user?.role === 'shift_engineer');

  const [tasks, setTasks] = useState<Task[]>([]);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState<'todo' | 'done'>('todo');
  const [mineOnly, setMineOnly] = useState(!isManager);
  const [doneMonth, setDoneMonth] = useState(todayIso().slice(0, 7));
  const [rf, setRf] = useState<'' | 'manager' | 'engineer'>('');
  const [form, setForm] = useState<typeof BLANK_TASK | null>(null);
  const [rform, setRform] = useState<typeof BLANK_R | null>(null);
  const [finish, setFinish] = useState<{ t: Task; status: 'Completed' | 'Skipped'; remarks: string } | null>(null);

  const load = async () => {
    setLoading(true); setError('');
    try {
      if (mode === 'master') setRoutines(await apiFetch('/api/tasks/routines'));
      else setTasks(await apiFetch(`/api/tasks?audience=${mode}`));
    } catch (e: any) { setError(e?.message || 'Could not load tasks'); }
    finally { setLoading(false); }
  };
  useEffect(() => { setTab('todo'); load(); }, [mode]);   // eslint-disable-line react-hooks/exhaustive-deps
  const call = async (fn: () => Promise<void>) => { setSaving(true); try { await fn(); } catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); } };
  const upsert = (t: Task) => setTasks(x => x.some(y => y.id === t.id) ? x.map(y => y.id === t.id ? t : y) : [...x, t]);

  const isMine = (t: Task) => !t.assignedTo || (!!me && (t.assignedEmpId === me.empId || nk(t.assignedTo) === nk(me.name)));
  const visible = tasks.filter(t => !mineOnly || isMine(t));
  const open = visible.filter(t => t.status === 'Open').sort((a, b) => a.dueDate.localeCompare(b.dueDate) || ['High', 'Normal', 'Low'].indexOf(a.priority) - ['High', 'Normal', 'Low'].indexOf(b.priority));
  const groups: [string, string, Task[]][] = [
    ['Overdue', '#DC2626', open.filter(t => daysTo(t.dueDate) < 0)],
    ['Today', '#D97706', open.filter(t => daysTo(t.dueDate) === 0)],
    ['Next 7 days', '#2563EB', open.filter(t => daysTo(t.dueDate) > 0 && daysTo(t.dueDate) <= 7)],
    ['Later', '#64748B', open.filter(t => daysTo(t.dueDate) > 7)],
  ];
  const done = visible.filter(t => t.status !== 'Open' && (t.completedAt || '').slice(0, 7) === doneMonth).sort((a, b) => String(b.completedAt).localeCompare(String(a.completedAt)));
  const doneThisMonth = visible.filter(t => t.status === 'Completed' && (t.completedAt || '').slice(0, 7) === todayIso().slice(0, 7)).length;

  const saveTask = () => form && call(async () => {
    if (!form.title.trim()) return alert('Enter the task.');
    if (!form.dueDate) return alert('Select the due date.');
    const body = JSON.stringify({ ...form, audience: mode });
    upsert(form.id ? await apiFetch(`/api/tasks/${form.id}`, { method: 'PUT', body }) : await apiFetch('/api/tasks', { method: 'POST', body }));
    setForm(null);
  });
  const saveFinish = () => finish && call(async () => {
    if (finish.status === 'Skipped' && !finish.remarks.trim()) return alert('Give a reason for skipping.');
    upsert(await apiFetch(`/api/tasks/${finish.t.id}/status`, { method: 'POST', body: JSON.stringify({ status: finish.status, remarks: finish.remarks.trim() }) })); setFinish(null);
  });
  const reopen = (t: Task) => window.confirm(`Move "${t.title}" back to the to-do list?`) && call(async () => { upsert(await apiFetch(`/api/tasks/${t.id}/status`, { method: 'POST', body: JSON.stringify({ status: 'Open' }) })); });
  const delTask = (t: Task) => window.confirm(`Delete "${t.title}"?`) && call(async () => { await apiFetch(`/api/tasks/${t.id}`, { method: 'DELETE' }); setTasks(x => x.filter(y => y.id !== t.id)); });

  // ── master ──
  const shownR = routines.filter(r => !rf || r.audience === rf).sort((a, b) => a.audience.localeCompare(b.audience) || FREQ.findIndex(f => f[0] === a.frequency) - FREQ.findIndex(f => f[0] === b.frequency) || a.next.due.localeCompare(b.next.due));
  const saveR = () => rform && call(async () => {
    if (!rform.title.trim()) return alert('Enter the task.');
    if (rform.frequency === 'once' && !rform.onceDate) return alert('Select the date.');
    const body = JSON.stringify({ ...rform, dueDay: Number(rform.dueDay) || 1, dueMonth: Number(rform.dueMonth) || 1 });
    const r = rform.id ? await apiFetch(`/api/tasks/routines/${rform.id}`, { method: 'PUT', body }) : await apiFetch('/api/tasks/routines', { method: 'POST', body });
    setRoutines(x => x.some(y => y.id === r.id) ? x.map(y => y.id === r.id ? { ...r, next: r.next || y.next } : y) : [...x, { ...r, next: r.next || { period: '', due: '' } }]);
    setRform(null); await load();
  });
  const toggleR = (r: Routine) => call(async () => { await apiFetch(`/api/tasks/routines/${r.id}`, { method: 'PUT', body: JSON.stringify({ active: !r.active }) }); await load(); });
  const delR = (r: Routine) => window.confirm(`Delete "${r.title}" from the task master? Its open task is removed; completed ones stay.`) && call(async () => { await apiFetch(`/api/tasks/routines/${r.id}`, { method: 'DELETE' }); setRoutines(x => x.filter(y => y.id !== r.id)); });
  const loadStd = () => call(async () => { const r = await apiFetch('/api/tasks/routines/standard', { method: 'POST', body: '{}' }); alert(r.added ? `${r.added} standard routine tasks added.` : 'All standard tasks are already in the master.'); await load(); });

  // ── styles ──
  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
  const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
  const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '4px 9px', borderRadius: 6, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' });
  const chip = (t: string, [bg, c]: [string, string]) => <span style={{ display: 'inline-block', padding: '1px 8px', borderRadius: 10, fontSize: 10, fontWeight: 700, background: bg, color: c, whiteSpace: 'nowrap' }}>{t}</span>;
  const modal = (onClose: () => void, width: number, title: string, body: React.ReactNode, onSave: () => void, label: string, color?: string) => (
    <div className="modal-overlay" onClick={() => !saving && onClose()}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: `min(${width}px, 95vw)`, padding: 22, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>{title}</div><button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button></div>
        {body}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}><button className="btn-secondary" onClick={onClose} style={{ fontSize: 13 }}>Cancel</button>
          <button className="btn-primary" disabled={saving} onClick={onSave} style={{ fontSize: 13, ...(color ? { background: color, borderColor: color } : {}) }}>{saving ? 'Saving…' : label}</button></div>
      </div>
    </div>
  );
  const personSelect = (empId: string, name: string, onPick: (empId: string, name: string) => void, blank: string) => (
    <select style={inp} value={empId || (name ? `name:${name}` : '')} onChange={e => { const e2 = staff.find(x => x.empId === e.target.value); onPick(e2?.empId || '', e2?.name || ''); }}>
      <option value="">{blank}</option>
      {name && !empId && <option value={`name:${name}`}>{name}</option>}
      {staff.map(e => <option key={e.empId} value={e.empId}>{e.name} — {e.designation} ({e.empId})</option>)}
    </select>
  );

  const title = mode === 'manager' ? 'Manager Tasks' : mode === 'engineer' ? 'Engineer Tasks' : 'Task Master';
  const sub = mode === 'master' ? 'Assign routine tasks — when needed, daily, weekly, monthly, quarterly or yearly — and to whom. They appear in the task list automatically.'
    : 'Routine tasks from the Task Master + tasks added by hand. Click Complete when done — it moves to the completed list.';

  const taskRow = (t: Task) => {
    const d = daysTo(t.dueDate);
    return (
      <div key={t.id} style={{ display: 'grid', gridTemplateColumns: '24px minmax(260px, 1fr) 130px 170px 300px', gap: 12, alignItems: 'center', padding: '10px 16px', borderTop: '1px solid #F1F5F9' }}>
        {canWork ? <button title="Mark as completed" onClick={() => setFinish({ t, status: 'Completed', remarks: '' })} style={{ width: 24, height: 24, borderRadius: 6, border: '2px solid #94A3B8', background: '#fff', cursor: 'pointer' }}/> : <span style={{ width: 24 }}/>}
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 700, color: '#1E293B', display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            {t.priority === 'High' && <span style={{ color: '#DC2626' }}>●</span>}{t.title}
            {chip(freqLabel(t.source === 'manual' ? '' : t.frequency), FREQ_C[t.source === 'manual' ? 'manual' : t.frequency] || FREQ_C.manual)}
            {t.category && <span style={{ fontSize: 10, color: '#94A3B8' }}>{t.category}</span>}
          </div>
          {t.description && <div style={{ fontSize: 12, color: '#64748B' }}>{t.description}</div>}
        </div>
        <div><div style={{ fontWeight: 700, color: d < 0 ? '#DC2626' : d === 0 ? '#D97706' : '#334155', fontSize: 12 }}>{fmtD(t.dueDate)}</div>
          <div style={{ fontSize: 10, color: d < 0 ? '#DC2626' : '#94A3B8', fontWeight: d < 0 ? 700 : 400 }}>{d < 0 ? `${-d} day${d < -1 ? 's' : ''} overdue` : d === 0 ? 'due today' : `in ${d} day${d > 1 ? 's' : ''}`}</div></div>
        <div style={{ fontSize: 12, color: t.assignedTo ? '#334155' : '#94A3B8' }}>{t.assignedTo || (mode === 'engineer' ? 'any engineer' : 'Manager / Deputy')}</div>
        <div style={{ display: 'flex', gap: 5, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {t.link && <button onClick={() => navigate(t.link)} style={btn('#EFF6FF', '#BFDBFE', '#1D4ED8')}><ExternalLink size={11}/> Open</button>}
          {canWork && <button onClick={() => setFinish({ t, status: 'Completed', remarks: '' })} style={btn('#F0FDF4', '#86EFAC', '#15803D')}><CheckCircle2 size={11}/> Complete</button>}
          {canWork && <button title="Skip this time (reason needed)" onClick={() => setFinish({ t, status: 'Skipped', remarks: '' })} style={btn('#fff', '#E2E8F0', '#64748B')}><SkipForward size={11}/></button>}
          {canWork && t.source === 'manual' && <button title="Edit" onClick={() => setForm({ id: t.id, title: t.title, description: t.description, dueDate: t.dueDate, priority: t.priority, assignedTo: t.assignedTo, assignedEmpId: t.assignedEmpId, link: t.link, category: t.category })} style={btn('#fff', '#E2E8F0', '#334155')}><Edit2 size={11}/></button>}
          {(isManager || (t.source === 'manual' && !!user && t.createdBy.includes(`(${user.email})`))) && <button title="Delete" onClick={() => delTask(t)} style={btn('#fff', '#FECACA', '#DC2626')}><Trash2 size={11}/></button>}
        </div>
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: mode === 'master' ? '#EDE9FE' : '#E0F2FE', color: mode === 'master' ? '#6D28D9' : '#0369A1', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{mode === 'master' ? <Repeat size={22}/> : <ListTodo size={22}/>}</div>
        <div><div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>{title}</div><div style={{ fontSize: 12, color: '#64748B' }}>{sub}</div></div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          {mode === 'master' ? isManager && <>
            <button className="btn-secondary" onClick={loadStd} disabled={saving} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><ClipboardList size={14}/> Load standard E&amp;I routines</button>
            <button className="btn-primary" onClick={() => setRform({ ...BLANK_R, audience: rf || 'manager' })} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Plus size={14}/> Assign task</button>
          </> : canWork && <button className="btn-primary" onClick={() => setForm({ ...BLANK_TASK, dueDate: todayIso(), ...(mode === 'engineer' && !isManager && me ? { assignedTo: me.name, assignedEmpId: me.empId } : {}) })} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Plus size={14}/> Add task</button>}
        </div>
      </div>

      {loading ? <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>Loading…</div>
      : error ? <div className="glass-card" style={{ padding: 30, textAlign: 'center', color: '#B91C1C' }}>{error}<div style={{ marginTop: 10 }}><button className="btn-secondary" onClick={load}>Retry</button></div></div>
      : mode === 'master' ? (
        <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderBottom: '1px solid #E5E7EB' }}>
            <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8 }}>
              {([['', 'All'], ['manager', 'Manager tasks'], ['engineer', 'Engineer tasks']] as const).map(([k, t]) => <button key={k} onClick={() => setRf(k)} style={{ padding: '5px 12px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, background: rf === k ? '#fff' : 'transparent', color: rf === k ? '#1E293B' : '#64748B' }}>{t} <span style={{ color: '#94A3B8' }}>{routines.filter(r => !k || r.audience === k).length}</span></button>)}
            </div>
          </div>
          <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1000 }}>
            <thead><tr><th>Task</th><th>List</th><th>Assigned to</th><th>How often</th><th>This time due</th><th>Page</th><th>Status</th>{isManager && <th></th>}</tr></thead>
            <tbody>
              {shownR.map(r => (
                <tr key={r.id} style={{ opacity: r.active ? 1 : 0.5 }}>
                  <td><div style={{ fontWeight: 700, color: '#1E293B' }}>{r.priority === 'High' && <span style={{ color: '#DC2626' }}>● </span>}{r.title}</div>{r.description && <div style={{ fontSize: 11, color: '#64748B' }}>{r.description}</div>}</td>
                  <td>{chip(r.audience === 'manager' ? 'Manager' : 'Engineer', r.audience === 'manager' ? ['#EDE9FE', '#6D28D9'] : ['#DCFCE7', '#15803D'])}</td>
                  <td style={{ color: r.assignedTo ? '#334155' : '#94A3B8' }}>{r.assignedTo || (r.audience === 'engineer' ? 'any engineer' : 'Manager / Deputy')}</td>
                  <td>{chip(howOften(r), FREQ_C[r.frequency] || FREQ_C.manual)}</td>
                  <td>{fmtD(r.next?.due)}</td>
                  <td style={{ color: '#2563EB' }}>{TASK_PAGES.find(p => p[0] === r.link)?.[1] || r.link || '—'}</td>
                  <td>{r.active ? <span style={{ color: '#15803D', fontWeight: 700 }}>Active</span> : <span style={{ color: '#94A3B8' }}>Paused</span>}</td>
                  {isManager && <td style={{ whiteSpace: 'nowrap' }}>
                    <button onClick={() => setRform({ id: r.id, title: r.title, description: r.description, audience: r.audience, frequency: r.frequency, dueDay: r.dueDay, dueMonth: r.dueMonth, onceDate: r.onceDate, link: r.link, category: r.category, priority: r.priority, assignedTo: r.assignedTo, assignedEmpId: r.assignedEmpId, active: r.active })} style={btn('#fff', '#E2E8F0', '#334155')}><Edit2 size={11}/> Edit</button>{' '}
                    <button onClick={() => toggleR(r)} style={btn('#fff', '#E2E8F0', '#64748B')}>{r.active ? 'Pause' : 'Resume'}</button>{' '}
                    <button onClick={() => delR(r)} style={btn('#fff', '#FECACA', '#DC2626')}><Trash2 size={11}/></button></td>}
                </tr>))}
              {shownR.length === 0 && <tr><td colSpan={8} style={{ padding: 28, textAlign: 'center', color: '#94A3B8' }}>No routine tasks yet. {isManager && <>Click <b>Load standard E&amp;I routines</b> (last month report, tools audit, PPE mail…) or <b>Assign task</b>.</>}</td></tr>}
            </tbody>
          </table>
        </div>
      ) : (<>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          {([[groups[0][2].length, 'Overdue', '#DC2626'], [groups[1][2].length, 'Due today', '#D97706'], [groups[2][2].length, 'Next 7 days', '#2563EB'], [open.length, 'Open in total', '#475569'], [doneThisMonth, 'Completed this month', '#16A34A']] as [number, string, string][]).map(([n, t, c]) => (
            <div key={t} className="glass-card" style={{ padding: '12px 16px', borderTop: `3px solid ${c}` }}><div style={{ fontSize: 26, fontWeight: 900, color: c }}>{n}</div><div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>{t}</div></div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 9 }}>
            {([['todo', `To do ${open.length}`], ['done', 'Completed']] as const).map(([k, t]) => <button key={k} onClick={() => setTab(k)} style={{ padding: '6px 14px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, background: tab === k ? '#fff' : 'transparent', color: tab === k ? '#1E293B' : '#64748B', boxShadow: tab === k ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>{t}</button>)}
          </div>
          {mode === 'engineer' && <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}><input type="checkbox" checked={mineOnly} onChange={e => setMineOnly(e.target.checked)}/> {isManager ? 'Only unassigned / mine' : 'Only my tasks (and unassigned)'}</label>}
          {tab === 'done' && <input type="month" value={doneMonth} onChange={e => e.target.value && setDoneMonth(e.target.value)} style={{ ...inp, width: 160, marginLeft: 'auto' }}/>}
        </div>
        {tab === 'todo' ? (
          <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
            {open.length === 0 && <div style={{ padding: 30, textAlign: 'center', color: '#16A34A', fontWeight: 700 }}>All done 👍 Nothing pending.</div>}
            {groups.filter(g => g[2].length).map(([g, c, list]) => (
              <div key={g}><div style={{ padding: '8px 16px', background: '#F8FAFC', fontSize: 11, fontWeight: 800, color: c, textTransform: 'uppercase', letterSpacing: 0.5, borderTop: '1px solid #E5E7EB' }}>{g} · {list.length}</div>{list.map(taskRow)}</div>
            ))}
          </div>
        ) : (
          <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
            <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 900 }}>
              <thead><tr><th>Task</th><th>Due</th><th>Done on</th><th>By</th><th>Remarks</th><th></th></tr></thead>
              <tbody>
                {done.map(t => <tr key={t.id}>
                  <td><div style={{ fontWeight: 700, color: t.status === 'Skipped' ? '#94A3B8' : '#1E293B', textDecoration: t.status === 'Skipped' ? 'line-through' : undefined }}>{t.title}</div><div>{chip(freqLabel(t.source === 'manual' ? '' : t.frequency), FREQ_C[t.source === 'manual' ? 'manual' : t.frequency] || FREQ_C.manual)} {t.assignedTo && <span style={{ fontSize: 11, color: '#64748B' }}>{t.assignedTo}</span>}</div></td>
                  <td>{fmtD(t.dueDate)}</td>
                  <td>{t.status === 'Skipped' ? <span style={{ color: '#B45309', fontWeight: 700 }}>Skipped</span> : <span style={{ color: '#15803D', fontWeight: 700 }}>✓ {fmtDT(t.completedAt)}</span>}{t.status === 'Completed' && t.completedAt && t.completedAt.slice(0, 10) > t.dueDate && <div style={{ fontSize: 10, color: '#DC2626' }}>late</div>}</td>
                  <td>{nameOnly(t.completedBy)}</td>
                  <td style={{ color: '#475569', fontStyle: t.remarks ? 'italic' : undefined }}>{t.remarks || '—'}</td>
                  <td>{canWork && <button onClick={() => reopen(t)} style={btn('#fff', '#E2E8F0', '#475569')}><RotateCcw size={11}/> Reopen</button>}</td>
                </tr>)}
                {done.length === 0 && <tr><td colSpan={6} style={{ padding: 28, textAlign: 'center', color: '#94A3B8' }}>Nothing completed in this month.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </>)}

      {form && modal(() => setForm(null), 560, form.id ? 'Edit task' : 'Add task', (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Task *</span><input style={inp} autoFocus value={form.title} onChange={e => setForm(f => f && { ...f, title: e.target.value })} placeholder="e.g. Follow up DG rental invoice with purchase"/></label>
          <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Details</span><input style={inp} value={form.description} onChange={e => setForm(f => f && { ...f, description: e.target.value })}/></label>
          <label><span style={lbl}>Due date *</span><input type="date" style={inp} value={form.dueDate} onChange={e => setForm(f => f && { ...f, dueDate: e.target.value })}/>
            <div style={{ display: 'flex', gap: 4, marginTop: 4 }}>{[['Today', 0], ['+1 day', 1], ['+1 week', 7], ['+1 month', 30]].map(([t, n]) => <button key={t as string} type="button" onClick={() => setForm(f => f && { ...f, dueDate: addDays(todayIso(), n as number) })} style={{ fontSize: 10, padding: '2px 6px', borderRadius: 5, border: '1px solid #E2E8F0', background: '#F8FAFC', cursor: 'pointer' }}>{t}</button>)}</div></label>
          <label><span style={lbl}>Priority</span><select style={inp} value={form.priority} onChange={e => setForm(f => f && { ...f, priority: e.target.value })}>{['High', 'Normal', 'Low'].map(p => <option key={p}>{p}</option>)}</select></label>
          <label><span style={lbl}>Assign to</span>{personSelect(form.assignedEmpId, form.assignedTo, (id, n) => setForm(f => f && { ...f, assignedEmpId: id, assignedTo: n }), mode === 'engineer' ? 'Any engineer' : 'Manager / Deputy')}</label>
          <label><span style={lbl}>Page to open</span><select style={inp} value={form.link} onChange={e => setForm(f => f && { ...f, link: e.target.value })}>{TASK_PAGES.map(([p, t]) => <option key={p} value={p}>{t}</option>)}</select></label>
        </div>
      ), saveTask, form.id ? 'Save' : 'Add task')}

      {finish && modal(() => setFinish(null), 460, finish.status === 'Completed' ? `Complete — ${finish.t.title}` : `Skip — ${finish.t.title}`, (
        <label><span style={lbl}>{finish.status === 'Skipped' ? 'Reason *' : 'Remarks (optional)'}</span><input style={inp} autoFocus value={finish.remarks} onChange={e => setFinish(x => x && { ...x, remarks: e.target.value })} placeholder={finish.status === 'Skipped' ? 'e.g. Plant shutdown — moved to next month' : 'e.g. PDF sent to safety@…, 12 tools audited'}/></label>
      ), saveFinish, finish.status === 'Completed' ? 'Mark completed' : 'Skip', finish.status === 'Completed' ? '#16A34A' : '#64748B')}

      {rform && modal(() => setRform(null), 620, rform.id ? 'Edit routine task' : 'Assign task', (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Task *</span><input style={inp} autoFocus value={rform.title} onChange={e => setRform(f => f && { ...f, title: e.target.value })} placeholder="e.g. Tools master monthly audit"/></label>
          <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Details</span><input style={inp} value={rform.description} onChange={e => setRform(f => f && { ...f, description: e.target.value })}/></label>
          <label><span style={lbl}>Shows in *</span><select style={inp} value={rform.audience} onChange={e => setRform(f => f && { ...f, audience: e.target.value })}><option value="manager">Manager tasks</option><option value="engineer">Engineer tasks</option></select></label>
          <label><span style={lbl}>Assign to</span>{personSelect(rform.assignedEmpId, rform.assignedTo, (id, n) => setRform(f => f && { ...f, assignedEmpId: id, assignedTo: n }), rform.audience === 'engineer' ? 'Any engineer' : 'Manager / Deputy')}</label>
          <label><span style={lbl}>How often *</span><select style={inp} value={rform.frequency} onChange={e => setRform(f => f && { ...f, frequency: e.target.value, dueDay: e.target.value === 'weekly' ? Math.min(7, Number(f.dueDay) || 1) : f.dueDay, onceDate: e.target.value === 'once' && !f.onceDate ? todayIso() : f.onceDate })}>{FREQ.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
          {rform.frequency === 'once' ? <label><span style={lbl}>Date *</span><input type="date" style={inp} value={rform.onceDate} onChange={e => setRform(f => f && { ...f, onceDate: e.target.value })}/></label>
          : rform.frequency === 'daily' ? <div style={{ fontSize: 12, color: '#64748B', alignSelf: 'end', paddingBottom: 8 }}>Every day</div>
          : rform.frequency === 'weekly' ? <label><span style={lbl}>Day</span><select style={inp} value={rform.dueDay} onChange={e => setRform(f => f && { ...f, dueDay: Number(e.target.value) })}>{WEEKDAYS.map((d, i) => <option key={d} value={i + 1}>{d}</option>)}</select></label>
          : <div style={{ display: 'flex', gap: 8 }}>
              <label style={{ flex: 1 }}><span style={lbl}>Day of month</span><input type="number" min={1} max={31} style={inp} value={rform.dueDay} onChange={e => setRform(f => f && { ...f, dueDay: Math.min(31, Math.max(1, Number(e.target.value) || 1)) })}/></label>
              {rform.frequency === 'yearly' && <label style={{ flex: 1 }}><span style={lbl}>Month</span><select style={inp} value={rform.dueMonth} onChange={e => setRform(f => f && { ...f, dueMonth: Number(e.target.value) })}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>}
            </div>}
          <label><span style={lbl}>Priority</span><select style={inp} value={rform.priority} onChange={e => setRform(f => f && { ...f, priority: e.target.value })}>{['High', 'Normal', 'Low'].map(p => <option key={p}>{p}</option>)}</select></label>
          <label><span style={lbl}>Page to open</span><select style={inp} value={rform.link} onChange={e => setRform(f => f && { ...f, link: e.target.value })}>{TASK_PAGES.map(([p, t]) => <option key={p} value={p}>{t}</option>)}</select></label>
          <div style={{ gridColumn: '1 / -1', fontSize: 11, color: '#64748B', background: '#F8FAFC', borderRadius: 8, padding: '8px 10px' }}>
            {howOften(rform)} → appears in <b>{rform.audience === 'manager' ? 'Manager' : 'Engineer'} tasks</b>{rform.assignedTo ? <> for <b>{rform.assignedTo}</b></> : ''}. {rform.frequency === 'once' ? 'It is added once, for that date.' : `A new task is added every ${({ daily: 'day', weekly: 'week', monthly: 'month', quarterly: 'quarter', yearly: 'year' } as Record<string, string>)[rform.frequency]}.`} Completed ones stay in the completed list.
          </div>
        </div>
      ), saveR, rform.id ? 'Save' : 'Assign')}
    </div>
  );
}

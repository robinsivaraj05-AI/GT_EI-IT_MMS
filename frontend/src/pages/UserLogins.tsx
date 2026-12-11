import { useEffect, useMemo, useState } from 'react';
import { KeyRound, UserPlus, Edit2, Trash2, PauseCircle, PlayCircle, X, Copy, MessageCircle, Search, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { useEmployees } from '../context/EmployeeContext';
import { byHierarchy } from '../utils/designationRank';
import { AccessModal, AccessMatrix, type AccessGrant } from '../components/system/AccessEditor';
import { AccessLevelsTab, useAccessLevels } from '../components/system/AccessLevels';

// Login management (Manager / Deputy Manager): one login per team member — create, edit, reset password, hold, delete.

interface Login { id: string; name: string; loginId: string; role: string; department: string; employeeId: string; shift: string; phone: string; isActive: boolean; holdReason: string; mustChangePassword: boolean; lastLoginAt: string | null; createdAt: string | null; isSuperAdmin?: boolean; accessLevel?: string; levelKey?: string; access?: AccessGrant[]; activeAccess?: number; }
// Role buttons of the form: each gives a role plus the access level it starts on (User Logins → Access level)
interface Choice { key: string; label: string; sub: string; role: string; level: string; c: [string, string] }
const CHOICES: Choice[] = [
  { key: 'team',     label: 'Team member',       sub: 'jobs, MR, spares, PPE; views tools, outsource, rental, purchase', role: 'guest',          level: 'team',     c: ['#F0FDFA', '#0F766E'] },
  { key: 'guest',    label: 'Guest',             sub: 'views every module, changes nothing',                       role: 'guest',          level: 'guest',    c: ['#F1F5F9', '#475569'] },
  { key: 'asst_mgr', label: 'Assistant Manager', sub: 'read & write in every module, approvals as Engineer',       role: 'shift_engineer', level: 'asst_mgr', c: ['#FEF3C7', '#B45309'] },
  { key: 'engineer', label: 'Engineer',          sub: 'engineer modules (jobs, tools, spares, MR…)',              role: 'shift_engineer', level: 'engineer', c: ['#DCFCE7', '#15803D'] },
  { key: 'deputy',   label: 'Deputy Manager',    sub: 'full access, approvals, manage logins',                    role: 'deputy_manager', level: 'deputy',   c: ['#DBEAFE', '#1D4ED8'] },
  { key: 'manager',  label: 'Manager',           sub: 'full access always, manage all logins',                    role: 'manager',        level: '',         c: ['#EDE9FE', '#6D28D9'] },
];
const ROLE_C: Record<string, [string, string]> = { manager: ['#EDE9FE', '#6D28D9'], deputy_manager: ['#DBEAFE', '#1D4ED8'], shift_engineer: ['#DCFCE7', '#15803D'], guest: ['#F1F5F9', '#475569'] };
/** form choice of a login ('' = older "User": guest without a level) */
const choiceOf = (role: string, level?: string) => role === 'manager' ? 'manager' : role === 'deputy_manager' ? 'deputy' : role === 'shift_engineer' ? (level === 'asst_mgr' ? 'asst_mgr' : 'engineer') : (['team', 'guest'].includes(level || '') ? level! : '');
const choiceName = (role: string, level?: string) => CHOICES.find(c => c.key === choiceOf(role, level))?.label || 'User';
const choiceColor = (role: string, level?: string) => CHOICES.find(c => c.key === choiceOf(role, level))?.c || ROLE_C.guest;
const nk = (s: string) => (s || '').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/, '').replace(/[^a-z]/g, '');
const fmtDT = (s?: string | null) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const BLANKV = /^(nil|n\/a|none|--|—|-|na)$/i;
const guessChoice = (designation: string) => /asst\.?|assistant/i.test(designation) && /manager/i.test(designation) ? 'asst_mgr' : /deputy/i.test(designation) ? 'deputy' : /manager/i.test(designation) ? 'manager' : /engineer|supervisor|in-?charge/i.test(designation) ? 'engineer' : 'team';
const BLANK = { choice: 'team', name: '', loginId: '', employeeId: '', role: 'guest', department: 'Electrical & Instrumentation', phone: '', shift: '', password: '' };

export default function UserLogins() {
  const { user } = useAuth();
  const isMgr = user?.role === 'manager';
  const { employees } = useEmployees();
  const staff = useMemo(() => employees.filter(e => e.status !== 'resigned' && e.status !== 'not_joined').sort(byHierarchy), [employees]);
  const [list, setList] = useState<Login[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<(typeof BLANK & { id?: string }) | null>(null);
  const [pw, setPw] = useState<{ u: Login; password: string; created: boolean } | null>(null);
  const [hold, setHold] = useState<{ u: Login; reason: string } | null>(null);
  const [accessOf, setAccessOf] = useState<Login | null>(null);
  const [view, setView] = useState<'logins' | 'matrix' | 'levels'>('logins');
  const levels = useAccessLevels();

  const load = async () => { setLoading(true); setError(''); try { setList(await apiFetch('/api/users')); } catch (e: any) { setError(e?.message || 'Could not load logins'); } finally { setLoading(false); } };
  useEffect(() => { load(); }, []);
  const call = async (fn: () => Promise<void>) => { setSaving(true); try { await fn(); } catch (e: any) { alert(e?.message || 'Could not save'); } finally { setSaving(false); } };
  const replace = (u: Login) => setList(x => x.some(y => y.id === u.id) ? x.map(y => y.id === u.id ? u : y) : [...x, u]);
  const empOf = (u: Login) => staff.find(e => e.empId === u.employeeId) || employees.find(e => e.empId === u.employeeId) || staff.find(e => nk(e.name) === nk(u.name));
  const phoneOf = (e: any) => e ? ([e.uaePhone, e.companyPhone, e.indiaPhone].find((v: any) => v && !BLANKV.test(String(v).trim())) || '') : '';
  const self = (u: Login) => u.loginId === (user?.email || '').toLowerCase();
  // the Super Admin login can only be changed by the Super Admin
  const mayTouch = (u: Login) => u.isSuperAdmin ? !!user?.isSuperAdmin : (isMgr || u.role !== 'manager');

  const without = useMemo(() => staff.filter(e => !list.some(u => u.employeeId === e.empId || nk(u.name) === nk(e.name))), [staff, list]);
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return list.filter(u => !t || `${u.name} ${u.loginId} ${u.employeeId} ${choiceName(u.role, u.accessLevel)} ${empOf(u)?.designation || ''}`.toLowerCase().includes(t)); }, [list, q, staff]);   // eslint-disable-line react-hooks/exhaustive-deps
  const stats = { total: list.length, active: list.filter(u => u.isActive).length, hold: list.filter(u => !u.isActive).length, never: list.filter(u => !u.lastLoginAt).length };

  const fromEmp = (empId: string) => { const e = employees.find(x => x.empId === empId); return e ? { name: e.name, employeeId: e.empId, loginId: e.empId.toLowerCase(), choice: guessChoice(e.designation || ''), department: e.department || BLANK.department, phone: phoneOf(e) } : {}; };
  const openNew = (empId = '') => setForm({ ...BLANK, ...fromEmp(empId) });
  const save = () => form && call(async () => {
    if (!form.name.trim()) return alert('Enter the name.');
    if (!form.loginId.trim()) return alert('Enter the login ID.');
    if (!form.employeeId.trim()) return alert('Enter the employee ID.');
    if (form.password && form.password.length < 8) return alert('Password must be at least 8 characters (or leave it empty to generate one).');
    const ch = CHOICES.find(c => c.key === form.choice);
    const orig = form.id ? list.find(x => x.id === form.id) : undefined;
    const role = ch ? ch.role : form.role;                      // older "User" login with no choice: keep as is
    if (form.id) {
      let u = await apiFetch(`/api/users/${form.id}`, { method: 'PUT', body: JSON.stringify({ name: form.name, loginId: form.loginId, employeeId: form.employeeId, role, department: form.department, phone: form.phone, shift: form.shift }) });
      if (ch && orig && ch.role !== 'manager' && choiceOf(orig.role, orig.accessLevel) !== ch.key)   // role changed → its level, special cases cleared
        u = await apiFetch(`/api/users/${form.id}/access-level`, { method: 'PUT', body: JSON.stringify({ accessLevel: ch.level, clearOverrides: true }) });
      else if (ch && orig && ch.level && !orig.accessLevel)                                           // same role: link it to its level, keep special cases
        u = await apiFetch(`/api/users/${form.id}/access-level`, { method: 'PUT', body: JSON.stringify({ accessLevel: ch.level }) });
      replace(u); setForm(null);
    }
    else { const r = await apiFetch('/api/users', { method: 'POST', body: JSON.stringify({ ...form, role, accessLevel: ch?.level || '' }) }); replace(r.user); setForm(null); setPw({ u: { ...r.user, phone: r.user.phone || form.phone }, password: r.tempPassword, created: true }); }
  });
  const reset = (u: Login) => window.confirm(`Reset the password of ${u.name}? A new temporary password is made; they must change it at the next login. Anyone logged in with the old password is logged out.`) && call(async () => {
    const r = await apiFetch(`/api/users/${u.id}/reset-password`, { method: 'POST', body: '{}' }); replace(r.user); setPw({ u: { ...r.user, phone: r.user.phone || phoneOf(empOf(u)) }, password: r.tempPassword, created: false });
  });
  const saveHold = () => hold && call(async () => { if (!hold.reason.trim()) return alert('Give a reason.'); replace(await apiFetch(`/api/users/${hold.u.id}/status`, { method: 'POST', body: JSON.stringify({ active: false, reason: hold.reason.trim() }) })); setHold(null); });
  const activate = (u: Login) => window.confirm(`Activate the login of ${u.name}?`) && call(async () => { replace(await apiFetch(`/api/users/${u.id}/status`, { method: 'POST', body: JSON.stringify({ active: true }) })); });
  const del = (u: Login) => window.confirm(`Delete the login of ${u.name} (${u.loginId})? They can no longer log in. Their records in the system stay.`) && call(async () => { await apiFetch(`/api/users/${u.id}`, { method: 'DELETE' }); setList(x => x.filter(y => y.id !== u.id)); });

  const appUrl = window.location.origin;
  const shareText = (p: NonNullable<typeof pw>) => `Dear ${p.u.name},\nYour E&I MMS login${p.created ? ' is ready' : ' password was reset'}.\nLink: ${appUrl}\nLogin ID: ${p.u.loginId}\nTemporary password: ${p.password}\nPlease change the password after you log in.`;
  const wa = (p: NonNullable<typeof pw>) => { const d = (p.u.phone || '').replace(/[^\d]/g, '').replace(/^00/, ''); return `https://wa.me/${d.length >= 8 ? d : ''}?text=${encodeURIComponent(shareText(p))}`; };

  const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '8px 10px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
  const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
  const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '4px 9px', borderRadius: 6, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 11, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' });
  const modal = (onClose: () => void, width: number, title: string, body: React.ReactNode, foot: React.ReactNode) => (
    <div className="modal-overlay" onClick={() => !saving && onClose()}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: `min(${width}px, 95vw)`, padding: 22, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>{title}</div><button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button></div>
        {body}<div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>{foot}</div>
      </div>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#EEF2FF', color: '#4F46E5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><KeyRound size={22}/></div>
        <div><div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>User Logins</div><div style={{ fontSize: 12, color: '#64748B' }}>One login per team member · create · reset password · hold · delete · module access{user?.isSuperAdmin ? ' (you are the Super Admin)' : ' (set by the Super Admin)'} — Manager &amp; Deputy Manager only</div></div>
        <button className="btn-primary" onClick={() => openNew()} style={{ marginLeft: 'auto', fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><UserPlus size={14}/> Add login</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
        {([[stats.total, 'Logins', '#4F46E5'], [stats.active, 'Active', '#16A34A'], [stats.hold, 'On hold', '#D97706'], [stats.never, 'Never logged in', '#64748B'], [without.length, 'Team members without login', '#DC2626']] as [number, string, string][]).map(([n, t, c]) => (
          <div key={t} className="glass-card" style={{ padding: '12px 16px', borderTop: `3px solid ${c}` }}><div style={{ fontSize: 26, fontWeight: 900, color: c }}>{n}</div><div style={{ fontSize: 12, fontWeight: 700, color: '#334155' }}>{t}</div></div>
        ))}
      </div>

      {without.length > 0 && (
        <div className="glass-card" style={{ padding: '12px 16px' }}>
          <div style={{ fontSize: 13, fontWeight: 800, color: '#1E293B', marginBottom: 8 }}>Team members without a login <span style={{ fontWeight: 500, color: '#94A3B8' }}>— click to create (details come from the employee profile)</span></div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {without.map(e => <button key={e.empId} onClick={() => openNew(e.empId)} style={btn('#fff', '#C7D2FE', '#3730A3')}><UserPlus size={11}/> {e.name} <span style={{ fontWeight: 500, color: '#64748B' }}>· {e.designation} · {e.empId}</span></button>)}
          </div>
        </div>
      )}

      <div className="glass-card" style={{ padding: 0, overflow: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '10px 16px', borderBottom: '1px solid #E5E7EB', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8 }}>
            {([['logins', 'Logins'], ['matrix', 'Access matrix'], ['levels', 'Access level']] as const).map(([k, t]) => <button key={k} data-view={k} onClick={() => setView(k)} style={{ padding: '5px 12px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, background: view === k ? '#fff' : 'transparent', color: view === k ? '#1E293B' : '#64748B' }}>{t}</button>)}
          </div>
          <div style={{ position: 'relative', marginLeft: 'auto', minWidth: 260 }}><Search size={13} style={{ position: 'absolute', left: 10, top: 10, color: '#94A3B8' }}/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, login ID, emp ID…" style={{ ...inp, height: 34, padding: '0 10px 0 28px' }}/></div>
        </div>
        {loading ? <div style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>Loading…</div> : error ? <div style={{ padding: 30, textAlign: 'center', color: '#B91C1C' }}>{error}</div> : view === 'levels' ? <AccessLevelsTab/> : view === 'matrix' ? <AccessMatrix users={shown} levels={levels?.levels} onOpen={u => setAccessOf(u as Login)}/> : (
          <table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1100 }}>
            <thead><tr><th>Name</th><th>Login ID</th><th>Emp ID</th><th>Role</th><th>Access level</th><th>Status</th><th>Last login</th><th>Actions</th></tr></thead>
            <tbody>
              {shown.map(u => { const e = empOf(u); const touch = mayTouch(u); return (
                <tr key={u.id} style={{ opacity: u.isActive ? 1 : 0.7, background: u.isActive ? undefined : '#FFFBEB' }}>
                  <td><div style={{ fontWeight: 700, color: '#1E293B' }}>{u.name}{self(u) && <span style={{ color: '#7C3AED', fontWeight: 600 }}> (you)</span>}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{e?.designation || u.department}</div></td>
                  <td style={{ fontFamily: 'monospace', color: '#334155' }}>{u.loginId}</td>
                  <td>{u.employeeId}</td>
                  <td data-role={u.loginId}><span style={{ display: 'inline-block', padding: '2px 9px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: choiceColor(u.role, u.accessLevel)[0], color: choiceColor(u.role, u.accessLevel)[1] }}>{choiceName(u.role, u.accessLevel)}</span>
                    {u.isSuperAdmin && <div style={{ marginTop: 3 }}><span style={{ display: 'inline-block', padding: '1px 8px', borderRadius: 10, fontSize: 10.5, fontWeight: 800, background: '#1E1B4B', color: '#fff' }}>★ Super Admin</span></div>}
                    {!!u.activeAccess && <div style={{ marginTop: 3 }}><button onClick={() => setAccessOf(u)} title="Module access set for this login" style={{ ...btn('#F5F3FF', '#C4B5FD', '#6D28D9'), padding: '1px 7px', fontSize: 10.5 }}><ShieldCheck size={10}/> Custom access · {u.activeAccess}</button></div>}</td>
                  <td data-level={u.loginId} style={{ fontSize: 11.5 }}>{u.isSuperAdmin || u.role === 'manager' ? <span style={{ color: '#6D28D9', fontWeight: 700 }}>Full (always)</span> : <><b style={{ color: '#334155' }}>{levels?.labels?.[u.levelKey as keyof typeof levels.labels] || (u.levelKey || '—')}</b>{!u.accessLevel && <span style={{ color: '#94A3B8' }}> · role</span>}{!!u.activeAccess && <span style={{ color: '#6D28D9', fontWeight: 700 }}> + special cases</span>}</>}</td>
                  <td>{u.isActive ? <span style={{ color: '#15803D', fontWeight: 700 }}>Active</span> : <><span style={{ color: '#B45309', fontWeight: 700 }}>On hold</span><div style={{ fontSize: 11, color: '#94A3B8' }}>{u.holdReason}</div></>}
                    {u.mustChangePassword && <div style={{ fontSize: 10, color: '#64748B' }}>temporary password — not changed yet</div>}</td>
                  <td style={{ color: u.lastLoginAt ? '#334155' : '#94A3B8' }}>{u.lastLoginAt ? fmtDT(u.lastLoginAt) : 'never'}</td>
                  <td><div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                    {!u.isSuperAdmin && <button onClick={() => setAccessOf(u)} title={user?.isSuperAdmin ? 'Set module access' : 'View module access'} style={btn('#F5F3FF', '#C4B5FD', '#6D28D9')}><ShieldCheck size={11}/> Access</button>}
                    {touch ? <>
                      <button onClick={() => setForm({ ...BLANK, choice: choiceOf(u.role, u.accessLevel), id: u.id, name: u.name, loginId: u.loginId, employeeId: u.employeeId, role: u.role, department: u.department, phone: u.phone, shift: u.shift })} style={btn('#fff', '#E2E8F0', '#334155')}><Edit2 size={11}/> Edit</button>
                      <button onClick={() => reset(u)} style={btn('#EEF2FF', '#C7D2FE', '#3730A3')}><KeyRound size={11}/> Reset password</button>
                      {!self(u) && (u.isActive ? <button onClick={() => setHold({ u, reason: '' })} style={btn('#FFFBEB', '#FCD34D', '#B45309')}><PauseCircle size={11}/> Hold</button>
                        : <button onClick={() => activate(u)} style={btn('#F0FDF4', '#86EFAC', '#15803D')}><PlayCircle size={11}/> Activate</button>)}
                      {!self(u) && <button title="Delete login" onClick={() => del(u)} style={{ ...btn('#fff', '#FECACA', '#DC2626'), padding: '4px 7px' }}><Trash2 size={11}/></button>}
                    </> : <span style={{ fontSize: 11, color: '#94A3B8' }}><ShieldCheck size={11}/> {u.isSuperAdmin ? 'Super Admin — only the Super Admin can change it' : 'Manager login — only the Manager can change it'}</span>}
                  </div></td>
                </tr>); })}
              {shown.length === 0 && <tr><td colSpan={8} style={{ padding: 28, textAlign: 'center', color: '#94A3B8' }}>No logins.</td></tr>}
            </tbody>
          </table>
        )}
      </div>

      {form && modal(() => setForm(null), 620, form.id ? `Edit login — ${form.name}` : 'Add login', (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          {!form.id && <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>Employee profile</span>
            <select style={inp} value={form.employeeId && staff.some(e => e.empId === form.employeeId) ? form.employeeId : ''} onChange={e => setForm(f => f && { ...f, ...fromEmp(e.target.value) })}>
              <option value="">— Select to fill in —</option>{staff.map(e => <option key={e.empId} value={e.empId} disabled={!without.some(w => w.empId === e.empId)}>{e.name} — {e.designation} ({e.empId}){without.some(w => w.empId === e.empId) ? '' : ' · has a login'}</option>)}
            </select></label>}
          <label><span style={lbl}>Name *</span><input style={inp} value={form.name} onChange={e => setForm(f => f && { ...f, name: e.target.value })}/></label>
          <label><span style={lbl}>Employee ID *</span><input style={inp} value={form.employeeId} onChange={e => setForm(f => f && { ...f, employeeId: e.target.value })} placeholder="GT-74"/></label>
          <label><span style={lbl}>Login ID * <span style={{ fontWeight: 500, color: '#94A3B8' }}>(used to sign in)</span></span><input style={{ ...inp, fontFamily: 'monospace' }} value={form.loginId} onChange={e => setForm(f => f && { ...f, loginId: e.target.value.toLowerCase().replace(/\s+/g, '') })} placeholder="gt-74 or name@company.com"/></label>
          <label><span style={lbl}>Mobile (to send the password on WhatsApp)</span><input style={inp} value={form.phone} onChange={e => setForm(f => f && { ...f, phone: e.target.value })} placeholder="+971 5x xxx xxxx"/></label>
          <div style={{ gridColumn: '1 / -1' }}><span style={lbl}>Role *</span>
            {(() => { const orig = form.id ? list.find(x => x.id === form.id) : undefined, isSelf = !!orig && self(orig);
              const origChoice = orig ? choiceOf(orig.role, orig.accessLevel) : '';
              const ch = CHOICES.find(c => c.key === form.choice), lv = ch?.level ? levels?.levels?.[ch.level as keyof typeof levels.levels] : undefined;
              const groupsOf = (n: number) => (levels?.modules || []).filter(m => (lv?.modules[m.key] ?? 0) === n).map(m => m.label.replace(/\s*\(.*\)$/, ''));
              return <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  {CHOICES.filter(c => c.key !== 'manager' || isMgr || form.choice === 'manager').map(c => (
                    <button key={c.key} type="button" data-choice={c.key} disabled={isSelf && c.key !== origChoice} onClick={() => setForm(f => f && { ...f, choice: c.key, role: c.role })}
                      style={{ textAlign: 'left', padding: '7px 10px', borderRadius: 8, cursor: 'pointer', border: `1.5px solid ${form.choice === c.key ? c.c[1] : '#E2E8F0'}`, background: form.choice === c.key ? c.c[0] : '#fff' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: form.choice === c.key ? c.c[1] : '#334155' }}>{c.label}</div><div style={{ fontSize: 10, color: '#64748B' }}>{c.sub}</div></button>
                  ))}
                </div>
                {!form.choice && <div data-old-user style={{ marginTop: 8, fontSize: 11.5, padding: '7px 10px', borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', color: '#475569' }}>Older <b>User</b> login — it follows the User column of the Access level tab. Saving keeps it as it is; pick a role above to move it.</div>}
                {orig && form.choice && origChoice && form.choice !== origChoice && form.choice !== 'manager' && <div data-role-warn style={{ marginTop: 8, fontSize: 11.5, padding: '7px 10px', borderRadius: 8, background: '#FFF7ED', border: '1px solid #FDBA74', color: '#9A3412' }}>Role changes from {CHOICES.find(c => c.key === origChoice)?.label} to {ch?.label}: the login moves to the {ch?.label} access level and its special cases (Access matrix) are cleared.</div>}
                {form.choice === 'manager' ? <div style={{ marginTop: 8, fontSize: 11.5, color: '#6D28D9' }}>Manager: full access to every module, always.</div>
                  : lv && <div data-summary style={{ marginTop: 8, fontSize: 11.5, padding: '8px 10px', borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', color: '#334155', lineHeight: 1.6 }}>
                    {[[4, 'Full', '#6D28D9'], [3, 'Edit / approve', '#B45309'], [2, 'Read & write', '#047857'], [1, 'View only', '#1D4ED8'], [0, 'Hidden', '#94A3B8']].map(([n, t, c]) => { const g = groupsOf(n as number); return g.length ? <div key={n as number}><b style={{ color: c as string }}>{t}:</b> {g.join(', ')}</div> : null; })}
                    {!!lv.hidden.length && <div><b style={{ color: '#B91C1C' }}>Hidden pages:</b> {lv.hidden.join(', ')}</div>}
                    <div style={{ color: '#94A3B8', fontSize: 10.5 }}>Change these in User Logins → Access level.</div></div>}
              </>; })()}
          </div>
          {!form.id && <label style={{ gridColumn: '1 / -1' }}><span style={lbl}>First password</span><input style={inp} value={form.password} onChange={e => setForm(f => f && { ...f, password: e.target.value })} placeholder="leave empty — a temporary password is made for you"/>
            <div style={{ fontSize: 10, color: '#94A3B8', marginTop: 3 }}>They must change it at the first login.</div></label>}
        </div>
      ), <><button className="btn-secondary" onClick={() => setForm(null)} style={{ fontSize: 13 }}>Cancel</button><button className="btn-primary" disabled={saving} onClick={save} style={{ fontSize: 13 }}>{saving ? 'Saving…' : form.id ? 'Save' : 'Create login'}</button></>)}

      {pw && modal(() => setPw(null), 480, pw.created ? 'Login created' : 'Password reset', (
        <div>
          <div style={{ fontSize: 13, color: '#334155', marginBottom: 10 }}>Give these details to <b>{pw.u.name}</b>. The password is shown <b>only now</b>.</div>
          <div style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, padding: '12px 14px', fontSize: 14, lineHeight: 1.9 }}>
            <div>Login ID: <b style={{ fontFamily: 'monospace' }}>{pw.u.loginId}</b></div>
            <div>Temporary password: <b style={{ fontFamily: 'monospace', fontSize: 16, color: '#4F46E5' }}>{pw.password}</b></div>
            <div style={{ fontSize: 12, color: '#64748B' }}>{appUrl}</div>
          </div>
        </div>
      ), <>
        <button className="btn-secondary" onClick={() => { navigator.clipboard?.writeText(shareText(pw)); alert('Copied.'); }} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}><Copy size={13}/> Copy</button>
        <a href={wa(pw)} target="_blank" rel="noreferrer" className="btn-primary" style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, background: '#16A34A', borderColor: '#16A34A', textDecoration: 'none' }}><MessageCircle size={13}/> WhatsApp</a>
        <button className="btn-secondary" onClick={() => setPw(null)} style={{ fontSize: 13 }}>Done</button>
      </>)}

      {accessOf && <AccessModal u={accessOf} base={levels?.levels?.[accessOf.levelKey as keyof typeof levels.levels]?.modules} baseLabel={levels?.labels?.[accessOf.levelKey as keyof typeof levels.labels]} canEdit={!!user?.isSuperAdmin} onClose={() => setAccessOf(null)} onSaved={x => { replace(x); setAccessOf(null); }}/>}
      {hold && modal(() => setHold(null), 440, `Put ${hold.u.name} on hold`, (
        <label><span style={lbl}>Reason *</span><input style={inp} autoFocus value={hold.reason} onChange={e => setHold(h => h && { ...h, reason: e.target.value })} placeholder="e.g. Annual leave till 15 Jan / Resigned"/>
          <div style={{ fontSize: 11, color: '#94A3B8', marginTop: 4 }}>They are logged out within a minute and cannot log in until you activate the login again.</div></label>
      ), <><button className="btn-secondary" onClick={() => setHold(null)} style={{ fontSize: 13 }}>Cancel</button><button className="btn-primary" disabled={saving} onClick={saveHold} style={{ fontSize: 13, background: '#D97706', borderColor: '#D97706' }}>Put on hold</button></>)}
    </div>
  );
}

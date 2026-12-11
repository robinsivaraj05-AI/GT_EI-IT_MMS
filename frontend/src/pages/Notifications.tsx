import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Bell, BellRing, CheckCheck, Send, AlertTriangle, Briefcase, ListTodo, Repeat, ShieldCheck, MessageSquare, X, Search, Trash2, ExternalLink, Users, Info, Clock, Inbox, Package, Wrench, HardHat, Wallet, ClipboardCheck, ChevronRight, Cog, Tags, TrendingDown } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { notifChanged, ALERT_KEY, desktopAlertsOn, useNotifSummary } from '../utils/notifStore';

// Notifications: each login sees what was assigned to them (Job Tracker in-charge, Task List, follow-ups, gate pass approvals)
// and messages from the Manager / Deputy, reads it and acknowledges it (with an optional reply).
// Manager / Deputy: team board — who has read / acknowledged what and when, overdue acknowledgements, remind, send a message.

interface N {
  id: string; toUserId: string; toName: string; kind: 'job' | 'task' | 'followup' | 'approval' | 'handover' | 'message' | 'info'; refType?: string; title: string; body: string; link: string;
  priority: 'Normal' | 'High' | 'Urgent'; dueDate: string; requireAck: boolean; fromName: string; fromUserId: string; batchId: string;
  sentAt: string; createdAt: string; readAt?: string; ackAt?: string; ackNote: string; closedAt?: string; closedNote: string; remindCount: number;
  status: 'unread' | 'read' | 'acknowledged' | 'closed'; ackDueAt: string | null; overdue: boolean;
}
interface Person { id: string; name: string; role: string; employeeId: string }

const KIND: Record<N['kind'], { label: string; icon: React.ReactNode; c: string }> = {
  job:      { label: 'Job',       icon: <Briefcase size={14}/>,     c: '#2563EB' },
  task:     { label: 'Task',      icon: <ListTodo size={14}/>,      c: '#7C3AED' },
  followup: { label: 'Follow-up', icon: <Repeat size={14}/>,        c: '#C2410C' },
  approval: { label: 'Approval',  icon: <ShieldCheck size={14}/>,   c: '#15803D' },
  handover: { label: 'Handover',  icon: <Repeat size={14}/>,        c: '#0F766E' },
  message:  { label: 'Message',   icon: <MessageSquare size={14}/>, c: '#0F766E' },
  info:     { label: 'Info',      icon: <Info size={14}/>,          c: '#475569' },
};
const PRIO: Record<string, string> = { Urgent: '#DC2626', High: '#F59E0B', Normal: '#94A3B8' };
const STATUS: Record<N['status'], { label: string; bg: string; c: string }> = {
  unread:       { label: 'Not read yet',  bg: '#FEF2F2', c: '#B91C1C' },
  read:         { label: 'Read — not acknowledged', bg: '#FFFBEB', c: '#B45309' },
  acknowledged: { label: 'Acknowledged',  bg: '#F0FDF4', c: '#15803D' },
  closed:       { label: 'Closed',        bg: '#F1F5F9', c: '#64748B' },
};
const QUICK = ['Noted — will attend today', 'Noted — will complete by due date', 'Noted — need material / support', 'Already done'];

const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' });
const inp: React.CSSProperties = { padding: '7px 9px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 12.5, width: '100%', boxSizing: 'border-box', background: '#fff', fontFamily: 'inherit' };
const th: React.CSSProperties = { padding: '7px 8px', fontSize: 11, fontWeight: 700, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '7px 8px', fontSize: 12, borderBottom: '1px solid #F1F5F9', color: '#1E293B', verticalAlign: 'top' };

const ago = (s?: string | null) => {
  if (!s) return ''; const m = Math.round((Date.now() - new Date(s).getTime()) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};
const dtm = (s?: string | null) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const dd = (s?: string) => s ? new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }) : '';
const hrs = (a?: string, b?: string) => a && b ? Math.max(0, (new Date(b).getTime() - new Date(a).getTime()) / 3600000) : null;
const hTxt = (h: number | null) => h === null ? '—' : h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${h.toFixed(h < 10 ? 1 : 0)} h` : `${Math.round(h / 24)} d`;

export default function Notifications() {
  const { user } = useAuth();
  const mgr = !!user && ['manager', 'deputy_manager'].includes(user.role);
  const [params, setParams] = useSearchParams();
  const want = params.get('tab');
  const asTab = (w: string | null) => (w === 'requests' || w === 'board' ? w : 'mine') as 'requests' | 'mine' | 'board';
  const [tab, setTab] = useState(asTab(want));
  const [compose, setCompose] = useState(false);
  const sum = useNotifSummary();
  // Manager / Deputy: open on Team requests when something is waiting (unless a tab was asked for or chosen)
  const chosen = useRef(!!want);
  useEffect(() => { if (want) { chosen.current = true; setTab(asTab(want)); setParams({}, { replace: true }); } }, [want]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!chosen.current && mgr && sum && (sum.requestsAll || 0) > 0) { chosen.current = true; setTab('requests'); } }, [sum, mgr]);
  const pick = (k: 'requests' | 'mine' | 'board') => { chosen.current = true; setTab(k); };
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#EFF6FF', color: '#2563EB', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Bell size={22}/></div>
        <div style={{ marginRight: 'auto' }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>Notifications</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Jobs, tasks and follow-ups assigned to you, approvals and messages — read and acknowledge{mgr ? ' · team board shows who has acknowledged' : ''}</div>
        </div>
        <DesktopToggle/>
        {mgr && <button onClick={() => setCompose(true)} style={btn('#1D4ED8', '#1D4ED8', '#fff')}><Send size={13}/> Send message</button>}
      </div>
      {mgr && <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {([['requests', 'Team requests'], ['mine', 'My notifications'], ['board', 'Team acknowledgement board']] as const).map(([k, t]) => (
          <button key={k} data-tab={k} onClick={() => pick(k)} style={{ ...btn(tab === k ? '#1E3A8A' : '#fff', tab === k ? '#1E3A8A' : '#CBD5E1', tab === k ? '#fff' : '#334155'), padding: '7px 14px' }}>
            {k === 'requests' ? <Inbox size={13}/> : k === 'mine' ? <Bell size={13}/> : <Users size={13}/>} {t}
            {k === 'requests' && !!sum?.requestsAll && <span style={{ background: tab === k ? '#fff' : '#DC2626', color: tab === k ? '#1E3A8A' : '#fff', borderRadius: 99, fontSize: 10.5, fontWeight: 800, padding: '0 6px', marginLeft: 2 }}>{sum.requestsAll}</span>}
          </button>))}
      </div>}
      {!mgr || tab === 'mine' ? <Mine/> : tab === 'requests' ? <Requests/> : <Board onCompose={() => setCompose(true)}/>}
      {compose && <Compose onClose={() => setCompose(false)} onSent={() => { setCompose(false); pick('board'); notifChanged(); }}/>}
    </div>
  );
}

// ────────────────────────── team requests (Manager / Deputy) ──────────────────────────
// Everything the team has raised that waits for the Manager / Deputy, read live from each module.
// Click a request to open it on its own page and continue there (approve / reject / hand over).
interface TR { type: 'gatepass' | 'material' | 'tool' | 'damage' | 'selfaudit' | 'ppe' | 'budget' | 'spareissue' | 'sparecat' | 'lowstock' | 'safetyslip' | 'safetylow' | 'ppelow'; refId: string; no: string; title: string; detail: string; who: string; at: string; urgent: boolean; link: string }
const RT: Record<TR['type'], { label: string; icon: React.ReactNode; c: string; page: string }> = {
  gatepass:  { label: 'Gate pass',        icon: <ShieldCheck size={14}/>,    c: '#15803D', page: 'Service & Gate Pass' },
  material:  { label: 'Material request', icon: <Package size={14}/>,        c: '#2563EB', page: 'Material Request' },
  tool:      { label: 'Tool issue',       icon: <Wrench size={14}/>,         c: '#7C3AED', page: 'Tools Log' },
  damage:    { label: 'Tool damage',      icon: <AlertTriangle size={14}/>,  c: '#DC2626', page: 'Tool Custody' },
  selfaudit: { label: 'Tool self-audit',  icon: <ClipboardCheck size={14}/>, c: '#0F766E', page: 'Tool Custody' },
  ppe:       { label: 'PPE request',      icon: <HardHat size={14}/>,        c: '#C2410C', page: 'Safety · PPE' },
  budget:    { label: 'Budget',           icon: <Wallet size={14}/>,         c: '#1D4ED8', page: 'Budget' },
  spareissue:{ label: 'Spare issue slip', icon: <Cog size={14}/>,            c: '#EA580C', page: 'Spare Consumption' },
  lowstock:  { label: 'Minimum stock',    icon: <TrendingDown size={14}/>,   c: '#B91C1C', page: 'Spare Inventory' },
  sparecat:  { label: 'Spare category',   icon: <Tags size={14}/>,           c: '#A16207', page: 'Spare Inventory' },
  safetyslip:{ label: 'Safety issue slip', icon: <ShieldCheck size={14}/>,   c: '#B91C1C', page: 'Safety Stock' },
  safetylow: { label: 'Safety stock low', icon: <TrendingDown size={14}/>,   c: '#B91C1C', page: 'Safety Stock' },
  ppelow:    { label: 'PPE stock low',    icon: <HardHat size={14}/>,        c: '#C2410C', page: 'Safety Stock' },
};
function Requests() {
  const nav = useNavigate();
  const [rows, setRows] = useState<TR[]>([]), [loading, setLoading] = useState(true), [f, setF] = useState<'' | TR['type']>(''), [q, setQ] = useState('');
  const load = async () => { try { setRows(await apiFetch('/api/notifications/requests')); } catch (e: any) { toast.error(e.message); } setLoading(false); };
  useEffect(() => { load(); const h = () => load(); window.addEventListener('notif-changed', h); window.addEventListener('focus', h); const t = setInterval(load, 60_000);
    return () => { window.removeEventListener('notif-changed', h); window.removeEventListener('focus', h); clearInterval(t); }; }, []);
  const types = (Object.keys(RT) as TR['type'][]).filter(k => rows.some(r => r.type === k));
  const shown = rows.filter(r => (!f || r.type === f) && (!q || `${r.no} ${r.title} ${r.detail} ${r.who}`.toLowerCase().includes(q.toLowerCase())));
  const age = (s: string) => { const h = (Date.now() - new Date(s).getTime()) / 3600000; return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`; };
  return (
    <div className="glass-card" style={{ padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        <button onClick={() => setF('')} style={{ ...btn(!f ? '#1E3A8A' : '#fff', !f ? '#1E3A8A' : '#CBD5E1', !f ? '#fff' : '#334155'), padding: '4px 10px', fontSize: 11.5 }}>All ({rows.length})</button>
        {types.map(k => <button key={k} data-rtype={k} onClick={() => setF(k)} style={{ ...btn(f === k ? RT[k].c : '#fff', f === k ? RT[k].c : '#CBD5E1', f === k ? '#fff' : '#334155'), padding: '4px 10px', fontSize: 11.5 }}>{RT[k].icon} {RT[k].label} ({rows.filter(r => r.type === k).length})</button>)}
        <label style={{ position: 'relative', flex: '1 1 180px', maxWidth: 260, marginLeft: 'auto' }}><Search size={13} style={{ position: 'absolute', left: 8, top: 9, color: '#94A3B8' }}/>
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search number, person, item…" style={{ ...inp, paddingLeft: 26 }}/></label>
      </div>
      {loading ? <div style={{ padding: 24, textAlign: 'center', color: '#94A3B8', fontSize: 13 }}>Loading…</div>
        : !shown.length ? <div style={{ padding: 30, textAlign: 'center', color: '#94A3B8', fontSize: 13 }}><CheckCheck size={22} color="#22C55E"/><div style={{ marginTop: 6 }}>{rows.length ? 'Nothing in this view' : 'No team requests waiting — everything has been decided.'}</div></div>
        : shown.map(r => { const t = RT[r.type]; return (
          <div key={r.type + r.refId} data-req={r.no} role="button" tabIndex={0} onClick={() => nav(r.link)} onKeyDown={e => { if (e.key === 'Enter') nav(r.link); }}
            style={{ border: '1px solid #E2E8F0', borderLeft: `4px solid ${r.urgent ? '#DC2626' : t.c}`, borderRadius: 10, padding: '10px 12px', background: '#fff', display: 'flex', gap: 12, alignItems: 'center', cursor: 'pointer', flexWrap: 'wrap' }}
            onMouseOver={e => (e.currentTarget.style.background = '#F8FAFC')} onMouseOut={e => (e.currentTarget.style.background = '#fff')}>
            <div style={{ width: 34, height: 34, borderRadius: 9, background: t.c + '14', color: t.c, display: 'grid', placeItems: 'center', flexShrink: 0 }}>{t.icon}</div>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: '#1E293B' }}>{r.title}{r.urgent && <span style={{ fontSize: 10.5, color: '#DC2626', fontWeight: 800, marginLeft: 6 }}>URGENT</span>}</div>
              {r.detail && <div style={{ fontSize: 12, color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.detail}</div>}
              <div style={{ fontSize: 11.5, color: '#64748B' }}><span style={{ color: t.c, fontWeight: 700 }}>{t.label}</span>{r.no ? ` · ${r.no}` : ''} · raised by <b>{r.who || '—'}</b> · waiting {age(r.at)}</div>
            </div>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: '#4338CA', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: 2, marginLeft: 'auto' }}>Open in {t.page}<ChevronRight size={14}/></div>
          </div>); })}
    </div>
  );
}

// browser pop-up alerts while MMS is open in a tab (Notification API — no extra service needed)
function DesktopToggle() {
  const [on, setOn] = useState(desktopAlertsOn());
  if (typeof Notification === 'undefined') return null;
  const toggle = async () => {
    if (on) { try { localStorage.setItem(ALERT_KEY, '0'); } catch { /* ignore */ } setOn(false); return; }
    const p = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
    if (p !== 'granted') { toast.error('The browser blocked notifications — allow them for this site in the browser settings'); return; }
    try { localStorage.setItem(ALERT_KEY, '1'); } catch { /* ignore */ }
    setOn(true); toast.success('Desktop alerts on — a pop-up appears when something new arrives');
  };
  return <button onClick={toggle} title="Pop-up on this computer when a new notification arrives (while MMS is open)" style={btn(on ? '#F0FDF4' : '#fff', on ? '#86EFAC' : '#CBD5E1', on ? '#15803D' : '#334155')}><BellRing size={13}/> Desktop alerts {on ? 'on' : 'off'}</button>;
}

// ────────────────────────── my notifications ──────────────────────────
function Mine() {
  const nav = useNavigate();
  const [rows, setRows] = useState<N[]>([]), [loading, setLoading] = useState(true);
  const [f, setF] = useState<'todo' | 'unread' | 'all' | 'done'>('todo');
  const [ackFor, setAckFor] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false);
  const load = async () => { try { setRows(await apiFetch('/api/notifications/mine')); } catch (e: any) { toast.error(e.message); } setLoading(false); };
  useEffect(() => { load(); const h = () => load(); window.addEventListener('notif-changed', h); return () => window.removeEventListener('notif-changed', h); }, []);
  const put = (n: N) => setRows(x => x.map(y => y.id === n.id ? n : y));
  const todo = (n: N) => n.requireAck && !n.ackAt && !n.closedAt;
  const shown = rows.filter(n => f === 'todo' ? todo(n) || n.status === 'unread' : f === 'unread' ? n.status === 'unread' : f === 'done' ? n.status === 'acknowledged' : true);
  const read = async (n: N) => { if (n.readAt) return; try { put(await apiFetch(`/api/notifications/${n.id}/read`, { method: 'POST' })); notifChanged(); } catch { /* ignore */ } };
  const ack = async (n: N, text: string) => {
    setBusy(true);
    try { put(await apiFetch(`/api/notifications/${n.id}/ack`, { method: 'POST', body: JSON.stringify({ note: text }) })); setAckFor(''); setNote(''); notifChanged(); toast.success('Acknowledged — the Manager / Deputy can see it'); }
    catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const readAll = async () => { try { await apiFetch('/api/notifications/read-all', { method: 'POST' }); await load(); notifChanged(); } catch (e: any) { toast.error(e.message); } };
  const counts = { todo: rows.filter(n => todo(n) || n.status === 'unread').length, unread: rows.filter(n => n.status === 'unread').length, done: rows.filter(n => n.status === 'acknowledged').length, all: rows.length };
  return (
    <div className="glass-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
        {([['todo', 'To acknowledge'], ['unread', 'Unread'], ['done', 'Acknowledged'], ['all', 'All']] as const).map(([k, t]) => (
          <button key={k} onClick={() => setF(k)} style={{ ...btn(f === k ? '#1E3A8A' : '#fff', f === k ? '#1E3A8A' : '#CBD5E1', f === k ? '#fff' : '#334155'), padding: '4px 10px', fontSize: 11.5 }}>{t} ({counts[k]})</button>))}
        {counts.unread > 0 && <button onClick={readAll} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '4px 10px', fontSize: 11.5, marginLeft: 'auto' }}><CheckCheck size={12}/> Mark all as read</button>}
      </div>
      {loading ? <div style={{ padding: 20, color: '#94A3B8', fontSize: 13 }}>Loading…</div>
        : !shown.length ? <div style={{ padding: '30px 10px', textAlign: 'center', color: '#94A3B8', fontSize: 13 }}><CheckCheck size={26} color="#22C55E"/><div style={{ marginTop: 6 }}>{f === 'todo' ? 'All caught up — nothing to acknowledge.' : 'Nothing here.'}</div></div>
        : shown.map(n => { const k = KIND[n.kind] || KIND.info; const open = ackFor === n.id; return (
          <div key={n.id} data-notif={n.id} onClick={() => read(n)} style={{ border: '1px solid #E2E8F0', borderLeft: `4px solid ${PRIO[n.priority]}`, borderRadius: 10, padding: '10px 12px', background: n.status === 'unread' ? '#F8FBFF' : '#fff', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <span style={{ color: k.c, marginTop: 2 }}>{k.icon}</span>
              <div style={{ flex: '1 1 300px', minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: n.status === 'unread' ? 800 : 700, color: '#1E293B' }}>{n.title}</div>
                {n.body && <div style={{ fontSize: 12.5, color: '#334155', whiteSpace: 'pre-wrap', marginTop: 2 }}>{n.body}</div>}
                <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 4, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <span>{k.label} · from {n.fromName || 'MMS'} · {ago(n.sentAt)}</span>
                  {n.priority !== 'Normal' && <b style={{ color: PRIO[n.priority] }}>{n.priority}</b>}
                  {n.dueDate && <span>Due {dd(n.dueDate)}</span>}
                  {n.remindCount > 0 && <b style={{ color: '#C2410C' }}>Reminder {n.remindCount > 1 ? `×${n.remindCount}` : ''}</b>}
                  {n.overdue && <b style={{ color: '#DC2626', display: 'inline-flex', alignItems: 'center', gap: 3 }}><AlertTriangle size={11}/> acknowledgement overdue</b>}
                </div>
              </div>
              <span style={{ padding: '2px 9px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: STATUS[n.status].bg, color: STATUS[n.status].c, whiteSpace: 'nowrap' }}>{n.status === 'read' && !n.requireAck ? 'Read' : STATUS[n.status].label}</span>
            </div>
            {n.ackAt && <div style={{ fontSize: 12, color: '#15803D' }}>✓ You acknowledged {dtm(n.ackAt)}{n.ackNote ? ` — “${n.ackNote}”` : ''}</div>}
            {n.closedAt && !n.ackAt && <div style={{ fontSize: 12, color: '#64748B' }}>Closed {dtm(n.closedAt)} — {n.closedNote}</div>}
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} onClick={e => e.stopPropagation()}>
              {n.link && <button onClick={() => { read(n); nav(n.link); }} style={{ ...btn('#fff', '#C7D2FE', '#4338CA'), padding: '4px 10px', fontSize: 11.5 }}><ExternalLink size={12}/> Open</button>}
              {todo(n) && n.refType === 'shift-handover' && <button data-review onClick={() => { read(n); nav(n.link); }} style={{ ...btn('#0F766E', '#0F766E', '#fff'), padding: '4px 12px', fontSize: 11.5 }}><CheckCheck size={12}/> Review &amp; accept handover</button>}
              {todo(n) && n.refType !== 'shift-handover' && !open && <button onClick={() => { setAckFor(n.id); setNote(''); read(n); }} style={{ ...btn('#15803D', '#15803D', '#fff'), padding: '4px 12px', fontSize: 11.5 }}><CheckCheck size={12}/> Acknowledge</button>}
            </div>
            {open && <div data-ack onClick={e => e.stopPropagation()} style={{ border: '1px solid #BBF7D0', background: '#F0FDF4', borderRadius: 8, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{QUICK.map(q => <button key={q} disabled={busy} onClick={() => ack(n, q)} style={{ ...btn('#fff', '#86EFAC', '#166534'), padding: '4px 10px', fontSize: 11.5 }}>{q}</button>)}</div>
              <div style={{ display: 'flex', gap: 6 }}>
                <input value={note} onChange={e => setNote(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') ack(n, note); }} placeholder="or write a reply (optional)" style={inp}/>
                <button disabled={busy} onClick={() => ack(n, note)} style={btn('#15803D', '#15803D', '#fff')}>{busy ? 'Saving…' : 'Acknowledge'}</button>
                <button onClick={() => setAckFor('')} style={btn('#fff', '#CBD5E1', '#334155')}>Cancel</button>
              </div>
            </div>}
          </div>); })}
    </div>
  );
}

// ────────────────────────── team board (Manager / Deputy) ──────────────────────────
function Board({ onCompose }: { onCompose: () => void }) {
  const [rows, setRows] = useState<N[]>([]), [loading, setLoading] = useState(true);
  const [f, setF] = useState<'waiting' | 'overdue' | 'unread' | 'done' | 'closed' | 'all'>('waiting');
  const [person, setPerson] = useState(''), [kind, setKind] = useState(''), [q, setQ] = useState('');
  const load = async () => { try { setRows(await apiFetch('/api/notifications/board?days=90')); } catch (e: any) { toast.error(e.message); } setLoading(false); };
  useEffect(() => { load(); const h = () => load(); window.addEventListener('notif-changed', h); const t = setInterval(load, 60_000); return () => { window.removeEventListener('notif-changed', h); clearInterval(t); }; }, []);
  const team = rows;   // everything sent, including to the Manager / Deputy themselves
  const waiting = (n: N) => n.requireAck && !n.ackAt && !n.closedAt;
  const today = new Date().toDateString();
  const acked7 = team.filter(n => n.ackAt && Date.now() - new Date(n.ackAt).getTime() < 7 * 86400000);
  const avg = acked7.length ? acked7.reduce((s, n) => s + (hrs(n.sentAt, n.ackAt) || 0), 0) / acked7.length : null;
  const people = useMemo(() => [...new Set(team.map(n => n.toName))].sort(), [rows]);
  const shown = team.filter(n => (f === 'waiting' ? waiting(n) : f === 'overdue' ? n.overdue : f === 'unread' ? n.status === 'unread' : f === 'done' ? !!n.ackAt : f === 'closed' ? n.status === 'closed' : true)
    && (!person || n.toName === person) && (!kind || n.kind === kind)
    && (!q || `${n.title} ${n.body} ${n.toName} ${n.ackNote} ${n.fromName}`.toLowerCase().includes(q.toLowerCase())));
  // per person: waiting / overdue / acknowledged in 7 days / average time
  const byPerson = people.map(p => { const r = team.filter(n => n.toName === p); const a = r.filter(n => n.ackAt && Date.now() - new Date(n.ackAt).getTime() < 30 * 86400000);
    return { p, login: r.some(n => n.toUserId), waiting: r.filter(waiting).length, overdue: r.filter(n => n.overdue).length, acked: a.length, avg: a.length ? a.reduce((s, n) => s + (hrs(n.sentAt, n.ackAt) || 0), 0) / a.length : null }; })
    .filter(x => x.waiting || x.acked).sort((a, b) => b.overdue - a.overdue || b.waiting - a.waiting);
  const remind = async (n: N) => { try { const u = await apiFetch(`/api/notifications/${n.id}/remind`, { method: 'POST' }); setRows(x => x.map(y => y.id === n.id ? u : y)); toast.success(`Reminder sent to ${n.toName}`); } catch (e: any) { toast.error(e.message); } };
  const withdraw = async (n: N) => { if (!window.confirm(`Withdraw "${n.title}" for ${n.toName}?`)) return; try { await apiFetch(`/api/notifications/${n.id}`, { method: 'DELETE' }); setRows(x => x.filter(y => y.id !== n.id)); notifChanged(); } catch (e: any) { toast.error(e.message); } };
  const kpi = (label: string, v: string | number, sub: string, c: string, onClick?: () => void, active?: boolean) => (
    <button onClick={onClick} className="glass-card" style={{ padding: '12px 14px', flex: '1 1 150px', textAlign: 'left', cursor: onClick ? 'pointer' : 'default', background: '#fff', border: active ? `2px solid ${c}` : undefined }}>
      <div style={{ fontSize: 11.5, fontWeight: 700, color: '#64748B' }}>{label}</div><div style={{ fontSize: 22, fontWeight: 800, color: c }}>{v}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{sub}</div></button>);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {kpi('Waiting acknowledgement', team.filter(waiting).length, 'sent, not yet acknowledged', '#B45309', () => setF('waiting'), f === 'waiting')}
        {kpi('Overdue', team.filter(n => n.overdue).length, 'not acknowledged in time', '#DC2626', () => setF('overdue'), f === 'overdue')}
        {kpi('Not read yet', team.filter(n => n.status === 'unread').length, 'not opened', '#B91C1C', () => setF('unread'), f === 'unread')}
        {kpi('Acknowledged today', team.filter(n => n.ackAt && new Date(n.ackAt).toDateString() === today).length, `${team.filter(n => n.ackAt).length} in 90 days`, '#15803D', () => setF('done'), f === 'done')}
        {kpi('Average time to acknowledge', hTxt(avg), 'last 7 days', '#2563EB')}
      </div>
      {team.some(n => !n.toUserId && waiting(n)) && <div style={{ fontSize: 12.5, color: '#92400E', background: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: 8, padding: '7px 10px' }}>
        <AlertTriangle size={13} style={{ verticalAlign: -2 }}/> Some names have no MMS login ({[...new Set(team.filter(n => !n.toUserId && waiting(n)).map(n => n.toName))].join(', ')}) — they cannot see it. Tell them directly, or create a login with the same employee ID.</div>}

      {byPerson.length > 0 && <div className="glass-card" style={{ padding: 14 }}>
        <div style={{ fontSize: 13, fontWeight: 800, color: '#1E293B', marginBottom: 8 }}>By person</div>
        <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 560 }}>
          <thead><tr><th style={th}>Person</th><th style={{ ...th, textAlign: 'right' }}>Waiting</th><th style={{ ...th, textAlign: 'right' }}>Overdue</th><th style={{ ...th, textAlign: 'right' }}>Acknowledged (30 d)</th><th style={{ ...th, textAlign: 'right' }}>Avg time to acknowledge</th></tr></thead>
          <tbody>{byPerson.map(x => <tr key={x.p} data-person={x.p} onClick={() => { setPerson(x.p); setF('all'); }} style={{ cursor: 'pointer' }}>
            <td style={{ ...td, fontWeight: 700 }}>{x.p}{!x.login && <span style={{ fontSize: 10.5, color: '#B45309', marginLeft: 6 }}>no login</span>}</td>
            <td style={{ ...td, textAlign: 'right', color: x.waiting ? '#B45309' : '#CBD5E1', fontWeight: 700 }}>{x.waiting}</td>
            <td style={{ ...td, textAlign: 'right', color: x.overdue ? '#DC2626' : '#CBD5E1', fontWeight: 700 }}>{x.overdue}</td>
            <td style={{ ...td, textAlign: 'right', color: '#15803D' }}>{x.acked}</td>
            <td style={{ ...td, textAlign: 'right' }}>{hTxt(x.avg)}</td></tr>)}</tbody>
        </table></div>
      </div>}

      <div className="glass-card" style={{ padding: 14 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          {([['waiting', 'Waiting'], ['overdue', 'Overdue'], ['unread', 'Not read'], ['done', 'Acknowledged'], ['closed', 'Closed'], ['all', 'All']] as const).map(([k, t]) => (
            <button key={k} onClick={() => setF(k)} style={{ ...btn(f === k ? '#1E3A8A' : '#fff', f === k ? '#1E3A8A' : '#CBD5E1', f === k ? '#fff' : '#334155'), padding: '4px 10px', fontSize: 11.5 }}>{t}</button>))}
          <select value={person} onChange={e => setPerson(e.target.value)} style={{ ...inp, width: 180 }}><option value="">All people</option>{people.map(p => <option key={p}>{p}</option>)}</select>
          <select value={kind} onChange={e => setKind(e.target.value)} style={{ ...inp, width: 130 }}><option value="">All types</option>{Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
          <label style={{ position: 'relative', flex: '1 1 180px', maxWidth: 260, marginLeft: 'auto' }}><Search size={13} style={{ position: 'absolute', left: 8, top: 9, color: '#94A3B8' }}/><input value={q} onChange={e => setQ(e.target.value)} placeholder="Search subject, person, reply…" style={{ ...inp, paddingLeft: 26 }}/></label>
        </div>
        <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 900 }}>
          <thead><tr>{['Sent', 'To', 'Type', 'Subject', 'Status', 'Acknowledged', ''].map(h => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7} style={{ ...td, color: '#94A3B8' }}>Loading…</td></tr>
              : !shown.length ? <tr><td colSpan={7} style={{ ...td, color: '#94A3B8', textAlign: 'center', padding: 18 }}>{rows.length ? 'Nothing in this view' : <>No notifications yet — assign a job / task, or <button onClick={onCompose} style={{ border: 'none', background: 'none', color: '#1D4ED8', fontWeight: 700, cursor: 'pointer', padding: 0 }}>send a message</button>.</>}</td></tr>
              : shown.map(n => { const k = KIND[n.kind] || KIND.info; return (
                <tr key={n.id} data-row={n.id} style={{ background: n.overdue ? '#FFF7F7' : undefined }}>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{dtm(n.sentAt)}<div style={{ fontSize: 10.5, color: '#94A3B8' }}>by {n.fromName || 'MMS'}</div></td>
                  <td style={{ ...td, fontWeight: 700 }}>{n.toName}{!n.toUserId && <div style={{ fontSize: 10.5, color: '#B45309', fontWeight: 600 }}>no MMS login</div>}</td>
                  <td style={{ ...td, color: k.c, whiteSpace: 'nowrap' }}><span style={{ display: 'inline-flex', gap: 4, alignItems: 'center' }}>{k.icon} {k.label}</span></td>
                  <td style={{ ...td, maxWidth: 360 }}><b>{n.title}</b>{n.priority !== 'Normal' && <span style={{ color: PRIO[n.priority], fontWeight: 800, fontSize: 10.5, marginLeft: 6 }}>{n.priority.toUpperCase()}</span>}
                    {n.body && <div style={{ fontSize: 11.5, color: '#64748B', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as any }}>{n.body}</div>}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}><span style={{ padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: STATUS[n.status].bg, color: STATUS[n.status].c }}>{n.status === 'read' && !n.requireAck ? 'Read' : STATUS[n.status].label}</span>
                    {n.readAt && !n.ackAt && <div style={{ fontSize: 10.5, color: '#94A3B8', marginTop: 2 }}>read {dtm(n.readAt)}</div>}
                    {n.overdue && <div style={{ fontSize: 10.5, color: '#DC2626', fontWeight: 700, marginTop: 2, display: 'flex', gap: 3, alignItems: 'center' }}><Clock size={10}/> due {dtm(n.ackDueAt)}</div>}
                    {n.remindCount > 0 && <div style={{ fontSize: 10.5, color: '#C2410C' }}>reminded ×{n.remindCount}</div>}
                    {n.status === 'closed' && <div style={{ fontSize: 10.5, color: '#94A3B8' }}>{n.closedNote}</div>}</td>
                  <td style={{ ...td, minWidth: 170 }}>{n.ackAt ? <><b style={{ color: '#15803D' }}>{dtm(n.ackAt)}</b><div style={{ fontSize: 10.5, color: '#64748B' }}>after {hTxt(hrs(n.sentAt, n.ackAt))}</div>{n.ackNote && <div style={{ fontSize: 11.5, color: '#334155', fontStyle: 'italic' }}>“{n.ackNote}”</div>}</> : <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>
                    {n.requireAck && !n.ackAt && !n.closedAt && n.toUserId && <button onClick={() => remind(n)} title="Send again — it goes back to the top of their list as unread" style={{ ...btn('#fff', '#FDBA74', '#C2410C'), padding: '3px 8px', fontSize: 11 }}><BellRing size={11}/> Remind</button>}
                    <button onClick={() => withdraw(n)} title="Withdraw" aria-label="Withdraw" style={{ ...btn('#fff', '#E2E8F0', '#94A3B8'), padding: '3px 6px', marginLeft: 4 }}><Trash2 size={11}/></button>
                  </td>
                </tr>); })}
          </tbody>
        </table></div>
      </div>
    </div>
  );
}

// ────────────────────────── send a message to one person / several / the team ──────────────────────────
function Compose({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  const [to, setTo] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState(''), [body, setBody] = useState(''), [priority, setPriority] = useState('Normal'), [dueDate, setDueDate] = useState(''), [requireAck, setRequireAck] = useState(true);
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  useEffect(() => { apiFetch('/api/notifications/recipients').then(setPeople).catch((e: any) => setErr(e.message)); }, []);
  const tog = (id: string) => setTo(s => { const x = new Set(s); if (x.has(id)) x.delete(id); else x.add(id); return x; });
  const pick = (f: (p: Person) => boolean) => setTo(new Set(people.filter(f).map(p => p.id)));
  const send = async () => {
    setErr('');
    if (!to.size) return setErr('Select at least one person');
    if (!title.trim()) return setErr('Enter the subject');
    setBusy(true);
    try { const r = await apiFetch('/api/notifications/send', { method: 'POST', body: JSON.stringify({ to: [...to], title, body, priority, dueDate, requireAck }) }); toast.success(`Sent to ${r.length} ${r.length === 1 ? 'person' : 'people'}`); onSent(); }
    catch (e: any) { setErr(e.message); }
    setBusy(false);
  };
  const role = (r: string) => r === 'manager' ? 'Manager' : r === 'deputy_manager' ? 'Deputy Manager' : 'Engineer';
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="glass-card" data-compose onClick={e => e.stopPropagation()} style={{ background: '#fff', padding: 20, width: '100%', maxWidth: 720, maxHeight: '92vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center' }}><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B', marginRight: 'auto' }}>Send a message</div><button onClick={onClose} style={{ border: 'none', background: 'none', cursor: 'pointer' }}><X size={18}/></button></div>
        <div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
            <span style={{ fontSize: 12, fontWeight: 700, color: '#475569', marginRight: 'auto' }}>To ({to.size} selected)</span>
            <button onClick={() => pick(p => p.role === 'shift_engineer')} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '3px 9px', fontSize: 11 }}>All engineers</button>
            <button onClick={() => pick(() => true)} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '3px 9px', fontSize: 11 }}>Whole team</button>
            <button onClick={() => setTo(new Set())} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '3px 9px', fontSize: 11 }}>Clear</button>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 4, maxHeight: 200, overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: 8, padding: 8 }}>
            {people.map(p => <label key={p.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 12.5, padding: '3px 4px', borderRadius: 6, background: to.has(p.id) ? '#EFF6FF' : undefined, cursor: 'pointer' }}>
              <input type="checkbox" checked={to.has(p.id)} onChange={() => tog(p.id)}/><span><b>{p.name}</b> <span style={{ color: '#94A3B8', fontSize: 11 }}>{role(p.role)}</span></span></label>)}
            {!people.length && <span style={{ fontSize: 12, color: '#94A3B8' }}>Loading…</span>}
          </div>
        </div>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3 }}>Subject *<input value={title} onChange={e => setTitle(e.target.value)} style={inp} placeholder="e.g. Shutdown work plan for Saturday"/></label>
        <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3 }}>Message<textarea rows={4} value={body} onChange={e => setBody(e.target.value)} style={{ ...inp, resize: 'vertical' }} placeholder="Details, location, safety points…"/></label>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 140px' }}>Priority<select value={priority} onChange={e => setPriority(e.target.value)} style={inp}><option>Normal</option><option>High</option><option>Urgent</option></select></label>
          <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3, flex: '1 1 140px' }}>Due date (optional)<input type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} style={inp}/></label>
          <label style={{ fontSize: 12.5, display: 'flex', gap: 6, alignItems: 'center', flex: '1 1 200px', paddingBottom: 8 }}><input type="checkbox" checked={requireAck} onChange={e => setRequireAck(e.target.checked)}/> Acknowledgement required</label>
        </div>
        <div style={{ fontSize: 11.5, color: '#64748B' }}>Acknowledge within: Urgent 4 h · High 12 h · Normal 24 h — after that it shows as overdue on the board (use “Remind”).</div>
        {err && <div role="alert" style={{ fontSize: 12.5, color: '#B91C1C', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '6px 10px' }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          <button onClick={onClose} style={btn('#fff', '#CBD5E1', '#334155')}>Cancel</button>
          <button onClick={send} disabled={busy} style={btn('#1D4ED8', '#1D4ED8', '#fff')}><Send size={13}/> {busy ? 'Sending…' : `Send${to.size ? ` to ${to.size}` : ''}`}</button>
        </div>
      </div>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Repeat, Send, CheckCheck, CornerUpLeft, X, Search, Trash2, AlertTriangle, ShieldAlert, Factory, StickyNote, Ban, Pencil } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { notifChanged } from '../utils/notifStore';

// Shift handover: the outgoing engineer picks the open jobs (with a note for each) and writes the plant / safety status;
// the incoming engineer reads it, ticks the jobs they take over and accepts — those jobs move to them as In-Charge.
// Or they return it with a query. The register shows who handed over what to whom, and when it was accepted.

interface HJob { refId: string; jobId: string; asset: string; description: string; priority: string; status: string; inCharge: string; note: string; takeOver: boolean; incomingNote: string }
interface OpenJob { refId: string; jobId: string; asset: string; description: string; priority: string; status: string; inCharge: string; dueDate: string; mine: boolean }
interface H {
  id: string; handoverNo: string; date: string; shift: string; fromUserId: string; fromName: string; toUserId: string; toName: string;
  plantStatus: string; safety: string; notes: string; jobs: HJob[]; status: 'pending' | 'accepted' | 'returned' | 'cancelled';
  sentAt: string; acceptedAt?: string; acceptNote: string; returnedAt?: string; returnNote: string; history: { at: string; by: string; action: string; note: string }[];
  mineOut: boolean; mineIn: boolean;
}
interface Person { id: string; name: string; role: string; empId: string }

const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' });
const inp: React.CSSProperties = { padding: '7px 9px', borderRadius: 7, border: '1px solid #CBD5E1', fontSize: 12.5, width: '100%', boxSizing: 'border-box', background: '#fff', fontFamily: 'inherit' };
const th: React.CSSProperties = { padding: '7px 8px', fontSize: 11, fontWeight: 700, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'left', whiteSpace: 'nowrap' };
const td: React.CSSProperties = { padding: '7px 8px', fontSize: 12, borderBottom: '1px solid #F1F5F9', color: '#1E293B', verticalAlign: 'top' };
const lbl: React.CSSProperties = { fontSize: 11.5, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
const dtm = (s?: string | null) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const dd = (s?: string) => s ? new Date(s + 'T00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }) : '';
const mins = (a?: string, b?: string) => a && b ? Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000)) : null;
const mTxt = (m: number | null) => m === null ? '—' : m < 60 ? `${Math.max(1, m)} min` : m < 2880 ? `${(m / 60).toFixed(m < 600 ? 1 : 0)} h` : `${Math.round(m / 1440)} d`;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const shiftNow = () => { const h = new Date().getHours(); return h >= 6 && h < 14 ? 'A' : h >= 14 && h < 22 ? 'B' : 'C'; };
const SHIFT: Record<string, string> = { A: 'A (06–14)', B: 'B (14–22)', C: 'C (22–06)', G: 'General' };
const PRIO: Record<string, string> = { Critical: '#DC2626', High: '#F59E0B', Medium: '#3B82F6', Low: '#94A3B8' };
const STAT: Record<H['status'], { t: string; bg: string; c: string }> = {
  pending:   { t: 'Waiting to accept', bg: '#FFFBEB', c: '#B45309' },
  accepted:  { t: 'Accepted',          bg: '#F0FDF4', c: '#15803D' },
  returned:  { t: 'Returned — query',  bg: '#FEF2F2', c: '#B91C1C' },
  cancelled: { t: 'Cancelled',         bg: '#F1F5F9', c: '#64748B' },
};
const Pill = ({ s }: { s: H['status'] }) => <span style={{ fontSize: 11, fontWeight: 700, padding: '2px 8px', borderRadius: 99, background: STAT[s].bg, color: STAT[s].c, whiteSpace: 'nowrap' }}>{STAT[s].t}</span>;

export default function ShiftHandover() {
  const { user } = useAuth();
  const mgr = !!user && ['manager', 'deputy_manager'].includes(user.role);
  const guest = user?.role === 'guest';
  const [rows, setRows] = useState<H[]>([]), [loading, setLoading] = useState(true);
  const [form, setForm] = useState<H | 'new' | null>(null);
  const [f, setF] = useState<'all' | H['status']>('all'), [q, setQ] = useState('');
  const [params] = useSearchParams();
  const [openNo, setOpenNo] = useState(params.get('open') || '');
  const load = async () => { try { setRows(await apiFetch('/api/handovers')); } catch (e: any) { toast.error(e.message); } setLoading(false); };
  useEffect(() => { load(); const t = setInterval(load, 60_000); return () => clearInterval(t); }, []);
  useEffect(() => { const o = params.get('open'); if (o) setOpenNo(o); }, [params]);
  useEffect(() => { if (openNo && rows.length) setTimeout(() => document.querySelector(`[data-ho="${openNo}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150); }, [openNo, rows.length]);
  const upd = (h: H) => { setRows(r => r.some(x => x.id === h.id) ? r.map(x => x.id === h.id ? h : x) : [h, ...r]); notifChanged(); };

  const forMe = rows.filter(h => h.mineIn && h.status === 'pending');
  const backToMe = rows.filter(h => h.mineOut && h.status === 'returned');
  const sentByMe = rows.filter(h => h.mineOut && h.status === 'pending');
  const accepted7 = rows.filter(h => h.acceptedAt && Date.now() - new Date(h.acceptedAt).getTime() < 7 * 86400000);
  const avg = accepted7.length ? accepted7.reduce((s, h) => s + (mins(h.sentAt, h.acceptedAt) || 0), 0) / accepted7.length : null;
  const shown = rows.filter(h => (f === 'all' || h.status === f)
    && (!q || `${h.handoverNo} ${h.fromName} ${h.toName} ${h.notes} ${h.safety} ${h.plantStatus} ${h.jobs.map(j => `${j.jobId} ${j.asset} ${j.description}`).join(' ')}`.toLowerCase().includes(q.toLowerCase())));

  const cancel = async (h: H) => { const note = window.prompt(`Cancel handover ${h.handoverNo}? Reason (optional):`); if (note === null) return;
    try { upd(await apiFetch(`/api/handovers/${h.id}/cancel`, { method: 'POST', body: JSON.stringify({ note }) })); toast.success('Handover cancelled'); } catch (e: any) { toast.error(e.message); } };
  const del = async (h: H) => { if (!window.confirm(`Delete handover ${h.handoverNo}? Jobs already taken over stay with the new In-Charge.`)) return;
    try { await apiFetch(`/api/handovers/${h.id}`, { method: 'DELETE' }); setRows(r => r.filter(x => x.id !== h.id)); notifChanged(); } catch (e: any) { toast.error(e.message); } };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 10, background: '#F0FDFA', display: 'grid', placeItems: 'center', color: '#0F766E' }}><Repeat size={20}/></div>
        <div style={{ flex: '1 1 260px' }}>
          <div style={{ fontSize: 18, fontWeight: 800, color: '#1E293B' }}>Shift Handover</div>
          <div style={{ fontSize: 12.5, color: '#64748B' }}>Outgoing engineer hands over the open jobs and plant / safety status · incoming engineer accepts and takes the jobs over</div>
        </div>
        <Link to="/job-tracker" style={{ ...btn('#fff', '#CBD5E1', '#334155'), textDecoration: 'none' }}>Job Tracker</Link>
        {!guest && <button data-new onClick={() => setForm('new')} style={btn('#0F766E', '#0F766E', '#fff')}><Send size={13}/> Hand over my shift</button>}
      </div>

      {forMe.map(h => <AcceptCard key={h.id} h={h} onDone={upd}/>)}
      {backToMe.map(h => (
        <div key={h.id} data-returned={h.handoverNo} className="glass-card" style={{ padding: 14, borderLeft: '4px solid #DC2626', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontWeight: 800, color: '#1E293B' }}>{h.toName} returned your handover {h.handoverNo} with a query</div>
          <div style={{ fontSize: 13, color: '#B91C1C' }}>“{h.returnNote}”</div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={() => setForm(h)} style={btn('#0F766E', '#0F766E', '#fff')}><Pencil size={12}/> Answer &amp; send again</button>
            <button onClick={() => cancel(h)} style={btn('#fff', '#CBD5E1', '#334155')}><Ban size={12}/> Cancel handover</button>
          </div>
        </div>))}
      {sentByMe.map(h => (
        <div key={h.id} className="glass-card" style={{ padding: '10px 14px', borderLeft: '4px solid #F59E0B', fontSize: 12.5, color: '#92400E', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <AlertTriangle size={14}/> Your handover {h.handoverNo} is waiting for {h.toName} to accept (sent {dtm(h.sentAt)}). Until then the jobs stay with their current In-Charge.
          <button onClick={() => setForm(h)} style={{ ...btn('#fff', '#FCD34D', '#92400E'), padding: '3px 9px', marginLeft: 'auto' }}><Pencil size={11}/> Correct</button>
        </div>))}

      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {[['Waiting to accept', rows.filter(h => h.status === 'pending').length, 'handed over, not yet accepted', '#B45309'],
          ['Returned with a query', rows.filter(h => h.status === 'returned').length, 'outgoing engineer to answer', '#B91C1C'],
          ['Accepted (7 days)', accepted7.length, (n => `${n} job${n === 1 ? '' : 's'} taken over`)(accepted7.reduce((s, h) => s + h.jobs.filter(j => j.takeOver).length, 0)), '#15803D'],
          ['Average time to accept', mTxt(avg), 'last 7 days', '#2563EB']].map(([t, v, s, c]) => (
          <div key={t as string} className="glass-card" style={{ padding: '12px 14px', flex: '1 1 150px' }}>
            <div style={{ fontSize: 11.5, fontWeight: 700, color: '#64748B' }}>{t}</div><div style={{ fontSize: 22, fontWeight: 800, color: c as string }}>{v}</div><div style={{ fontSize: 11, color: '#94A3B8' }}>{s}</div>
          </div>))}
      </div>

      <div className="glass-card" style={{ padding: 14 }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#1E293B', marginRight: 8 }}>Handover register</div>
          {([['all', 'All'], ['pending', 'Waiting'], ['returned', 'Returned'], ['accepted', 'Accepted'], ['cancelled', 'Cancelled']] as const).map(([k, t]) => (
            <button key={k} onClick={() => setF(k)} style={{ ...btn(f === k ? '#1E3A8A' : '#fff', f === k ? '#1E3A8A' : '#CBD5E1', f === k ? '#fff' : '#334155'), padding: '4px 10px', fontSize: 11.5 }}>{t}</button>))}
          <label style={{ position: 'relative', flex: '1 1 180px', maxWidth: 280, marginLeft: 'auto' }}><Search size={13} style={{ position: 'absolute', left: 8, top: 9, color: '#94A3B8' }}/>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search engineer, job, asset…" style={{ ...inp, paddingLeft: 26 }}/></label>
        </div>
        <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 860 }}>
          <thead><tr><th style={th}>No.</th><th style={th}>Shift</th><th style={th}>From → To</th><th style={th}>Jobs</th><th style={th}>Status</th><th style={th}>Handed over</th><th style={th}>Accepted</th><th style={th}></th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: '#94A3B8', padding: 18 }}>Loading…</td></tr>
              : !shown.length ? <tr><td colSpan={8} style={{ ...td, textAlign: 'center', color: '#94A3B8', padding: 18 }}>{rows.length ? 'Nothing in this view' : 'No handovers yet — the outgoing engineer starts one with “Hand over my shift”'}</td></tr>
              : shown.map(h => { const open = openNo === h.handoverNo, took = h.jobs.filter(j => j.takeOver).length; return [
                <tr key={h.id} data-ho={h.handoverNo} onClick={() => setOpenNo(open ? '' : h.handoverNo)} style={{ cursor: 'pointer', background: open ? '#F0FDFA' : undefined }}>
                  <td style={{ ...td, fontWeight: 700, whiteSpace: 'nowrap' }}>{h.handoverNo}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{dd(h.date)}<div style={{ fontSize: 11, color: '#64748B' }}>Shift {SHIFT[h.shift] || h.shift}</div></td>
                  <td style={td}><b>{h.fromName}</b> → <b>{h.toName}</b></td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{h.jobs.length}{h.status === 'accepted' && <div style={{ fontSize: 11, color: '#0F766E' }}>{took} taken over</div>}
                    {h.safety && <div style={{ fontSize: 11, color: '#B91C1C' }}><ShieldAlert size={10} style={{ verticalAlign: -1 }}/> safety note</div>}</td>
                  <td style={td}><Pill s={h.status}/></td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{dtm(h.sentAt)}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap' }}>{h.acceptedAt ? <>{dtm(h.acceptedAt)}<div style={{ fontSize: 11, color: '#64748B' }}>after {mTxt(mins(h.sentAt, h.acceptedAt))}</div></> : '—'}</td>
                  <td style={{ ...td, whiteSpace: 'nowrap', textAlign: 'right' }} onClick={e => e.stopPropagation()}>
                    {(h.mineOut || mgr) && ['pending', 'returned'].includes(h.status) && <button onClick={() => cancel(h)} title="Cancel" style={{ ...btn('#fff', '#E2E8F0', '#64748B'), padding: '3px 7px' }}><Ban size={11}/></button>}
                    {mgr && <button onClick={() => del(h)} title="Delete" aria-label="Delete" style={{ ...btn('#fff', '#E2E8F0', '#94A3B8'), padding: '3px 7px', marginLeft: 4 }}><Trash2 size={11}/></button>}
                  </td>
                </tr>,
                open && <tr key={h.id + '-d'}><td colSpan={8} style={{ ...td, background: '#FBFEFE', padding: 12 }}><Details h={h}/></td></tr>]; })}
          </tbody>
        </table></div>
      </div>
      {form && <HandoverForm edit={form === 'new' ? null : form} onClose={() => setForm(null)} onSaved={h => { upd(h); setForm(null); setOpenNo(h.handoverNo); }}/>}
    </div>
  );
}

// plant / safety / notes blocks (shown on the accept card and in the register)
function Status({ h }: { h: H }) {
  const box = (icon: React.ReactNode, t: string, v: string, c: string, bg: string) => v ? <div style={{ flex: '1 1 220px', border: `1px solid ${c}33`, background: bg, borderRadius: 8, padding: '8px 10px' }}>
    <div style={{ fontSize: 11, fontWeight: 800, color: c, display: 'flex', gap: 5, alignItems: 'center' }}>{icon} {t}</div><div style={{ fontSize: 12.5, color: '#1E293B', whiteSpace: 'pre-wrap', marginTop: 3 }}>{v}</div></div> : null;
  if (!h.plantStatus && !h.safety && !h.notes) return null;
  return <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
    {box(<ShieldAlert size={12}/>, 'Safety — isolations / LOTO / permits open', h.safety, '#B91C1C', '#FEF2F2')}
    {box(<Factory size={12}/>, 'Plant status', h.plantStatus, '#1D4ED8', '#EFF6FF')}
    {box(<StickyNote size={12}/>, 'Other notes', h.notes, '#475569', '#F8FAFC')}
  </div>;
}

function Details({ h }: { h: H }) {
  return <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
    <Status h={h}/>
    {h.jobs.length > 0 && <div style={{ overflowX: 'auto' }}><table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 700 }}>
      <thead><tr><th style={th}>Job</th><th style={th}>Asset / work</th><th style={th}>Status · In-Charge then</th><th style={th}>Outgoing note</th><th style={th}>{h.status === 'accepted' ? 'Taken over?' : ''}</th></tr></thead>
      <tbody>{h.jobs.map(j => <tr key={j.refId} data-hjob={j.jobId}>
        <td style={{ ...td, whiteSpace: 'nowrap', borderLeft: `3px solid ${PRIO[j.priority] || '#CBD5E1'}` }}><b>{j.jobId || '—'}</b><div style={{ fontSize: 11, color: '#64748B' }}>{j.priority}</div></td>
        <td style={td}><b>{j.asset}</b> {j.description}</td>
        <td style={{ ...td, whiteSpace: 'nowrap' }}>{j.status}<div style={{ fontSize: 11, color: '#64748B' }}>{j.inCharge || '—'}</div></td>
        <td style={td}>{j.note || <span style={{ color: '#CBD5E1' }}>—</span>}</td>
        <td style={td}>{h.status === 'accepted' && (j.takeOver ? <span style={{ color: '#15803D', fontWeight: 700 }}>✓ {h.toName}</span> : <span style={{ color: '#64748B' }}>Left with {j.inCharge || 'current In-Charge'}</span>)}
          {j.incomingNote && <div style={{ fontSize: 11.5, color: '#0F766E' }}>“{j.incomingNote}”</div>}</td>
      </tr>)}</tbody>
    </table></div>}
    {h.acceptNote && <div style={{ fontSize: 12.5, color: '#15803D' }}>{h.toName}: “{h.acceptNote}”</div>}
    <div style={{ fontSize: 11.5, color: '#64748B', display: 'flex', flexDirection: 'column', gap: 2 }}>
      {h.history.map((x, i) => <div key={i}>{dtm(x.at)} · <b>{x.by}</b> — {x.action}{x.note ? ` — “${x.note}”` : ''}</div>)}
    </div>
  </div>;
}

// incoming engineer: tick the jobs to take over, accept, or return with a query
function AcceptCard({ h, onDone }: { h: H; onDone: (h: H) => void }) {
  const [take, setTake] = useState<Record<string, boolean>>(() => Object.fromEntries(h.jobs.map(j => [j.refId, true])));
  const [jn, setJn] = useState<Record<string, string>>({});
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false), [ret, setRet] = useState(false);
  const n = h.jobs.filter(j => take[j.refId]).length;
  const accept = async () => {
    if (h.safety && !window.confirm(`Safety note from ${h.fromName}:\n\n${h.safety}\n\nConfirm you have read it and accept the handover?`)) return;
    setBusy(true);
    try { onDone(await apiFetch(`/api/handovers/${h.id}/accept`, { method: 'POST', body: JSON.stringify({ note, jobs: h.jobs.map(j => ({ refId: j.refId, takeOver: !!take[j.refId], incomingNote: jn[j.refId] || '' })) }) }));
      toast.success(`Handover accepted — ${n} job${n === 1 ? '' : 's'} now with you`); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const back = async () => {
    if (!note.trim()) { toast.error('Write what is unclear or missing'); return; }
    setBusy(true);
    try { onDone(await apiFetch(`/api/handovers/${h.id}/return`, { method: 'POST', body: JSON.stringify({ note }) })); toast.success(`Returned to ${h.fromName}`); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  return (
    <div data-accept={h.handoverNo} className="glass-card" style={{ padding: 16, border: '2px solid #14B8A6', display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 15, fontWeight: 800, color: '#134E4A' }}>{h.fromName} is handing over to you</div>
        <div style={{ fontSize: 12, color: '#64748B' }}>{h.handoverNo} · Shift {SHIFT[h.shift] || h.shift} · {dd(h.date)} · sent {dtm(h.sentAt)}</div>
      </div>
      <Status h={h}/>
      {h.jobs.length > 0 && <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
          <div style={{ fontSize: 12.5, fontWeight: 800, color: '#1E293B' }}>Open jobs — tick the ones you take over ({n} of {h.jobs.length})</div>
          <button onClick={() => setTake(Object.fromEntries(h.jobs.map(j => [j.refId, true])))} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '2px 8px', fontSize: 11 }}>All</button>
          <button onClick={() => setTake({})} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '2px 8px', fontSize: 11 }}>None</button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {h.jobs.map(j => <div key={j.refId} data-take={j.jobId} style={{ border: '1px solid #E2E8F0', borderLeft: `4px solid ${PRIO[j.priority] || '#CBD5E1'}`, borderRadius: 8, padding: '8px 10px', background: take[j.refId] ? '#F0FDFA' : '#fff', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flex: '1 1 300px', cursor: 'pointer' }}>
              <input type="checkbox" checked={!!take[j.refId]} onChange={e => setTake(t => ({ ...t, [j.refId]: e.target.checked }))} style={{ marginTop: 3 }}/>
              <div><div style={{ fontSize: 13, fontWeight: 700, color: '#1E293B' }}>{j.jobId} · {j.asset} <span style={{ fontSize: 11, color: PRIO[j.priority], fontWeight: 800 }}>{j.priority}</span></div>
                <div style={{ fontSize: 12.5, color: '#334155' }}>{j.description}</div>
                <div style={{ fontSize: 11.5, color: '#64748B' }}>{j.status} · In-Charge now: {j.inCharge || '—'}</div>
                {j.note && <div style={{ fontSize: 12.5, color: '#0F766E', marginTop: 2 }}>{h.fromName}: “{j.note}”</div>}</div>
            </label>
            <input value={jn[j.refId] || ''} onChange={e => setJn(x => ({ ...x, [j.refId]: e.target.value }))} placeholder="Your remark (optional)" style={{ ...inp, flex: '1 1 200px', width: 'auto' }}/>
          </div>)}
        </div>
      </div>}
      <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} placeholder={ret ? 'What is unclear or missing? (required to return)' : 'Note to the outgoing engineer (optional) — e.g. “Checked panel 3, isolation confirmed”'} style={inp}/>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {!ret ? <>
          <button data-do-accept disabled={busy} onClick={accept} style={btn('#0F766E', '#0F766E', '#fff')}><CheckCheck size={13}/> {busy ? 'Saving…' : `Accept handover${h.jobs.length ? ` — take over ${n} job${n === 1 ? '' : 's'}` : ''}`}</button>
          <button onClick={() => setRet(true)} style={btn('#fff', '#FCA5A5', '#B91C1C')}><CornerUpLeft size={13}/> Return with a query</button>
        </> : <>
          <button data-do-return disabled={busy} onClick={back} style={btn('#B91C1C', '#B91C1C', '#fff')}><CornerUpLeft size={13}/> Send query to {h.fromName}</button>
          <button onClick={() => setRet(false)} style={btn('#fff', '#CBD5E1', '#334155')}>Back</button>
        </>}
      </div>
      <div style={{ fontSize: 11.5, color: '#64748B' }}>Jobs you take over become yours as In-Charge in the Job Tracker. Unticked jobs stay with their current In-Charge.</div>
    </div>
  );
}

// outgoing engineer: choose the incoming engineer, the open jobs (own ones ticked) with a note each, plant / safety status
function HandoverForm({ edit, onClose, onSaved }: { edit: H | null; onClose: () => void; onSaved: (h: H) => void }) {
  const [people, setPeople] = useState<Person[]>([]), [jobs, setJobs] = useState<OpenJob[]>([]), [loading, setLoading] = useState(true);
  const [to, setTo] = useState(edit?.toUserId || ''), [date, setDate] = useState(edit?.date || today()), [shift, setShift] = useState(edit?.shift || shiftNow());
  const [pick, setPick] = useState<Record<string, string | undefined>>({});   // refId → note (undefined = not handed over)
  const [plant, setPlant] = useState(edit?.plantStatus || ''), [safety, setSafety] = useState(edit?.safety || ''), [notes, setNotes] = useState(edit?.notes || '');
  const [reply, setReply] = useState(''), [all, setAll] = useState(false), [busy, setBusy] = useState(false);
  useEffect(() => { (async () => {
    try {
      const [p, j]: [Person[], OpenJob[]] = await Promise.all([apiFetch('/api/handovers/people'), apiFetch('/api/handovers/open-jobs')]);
      setPeople(p); setJobs(j);
      setPick(edit ? Object.fromEntries(edit.jobs.map(x => [x.refId, x.note])) : Object.fromEntries(j.filter(x => x.mine).map(x => [x.refId, ''])));
      if (!edit && !j.some(x => x.mine)) setAll(true);
    } catch (e: any) { toast.error(e.message); }
    setLoading(false);
  })(); }, []);
  const shownJobs = all ? jobs : jobs.filter(j => j.mine || pick[j.refId] !== undefined);
  const chosen = Object.keys(pick).filter(k => pick[k] !== undefined && jobs.some(j => j.refId === k));
  const send = async () => {
    if (!to) { toast.error('Choose the incoming engineer'); return; }
    setBusy(true);
    try {
      const b = { toUserId: to, date, shift, plantStatus: plant, safety, notes, reply, jobs: chosen.map(refId => ({ refId, note: pick[refId] || '' })) };
      const h = edit ? await apiFetch(`/api/handovers/${edit.id}`, { method: 'PUT', body: JSON.stringify(b) }) : await apiFetch('/api/handovers', { method: 'POST', body: JSON.stringify(b) });
      toast.success(`Handed over to ${h.toName} — waiting for acceptance`); onSaved(h);
    } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const toName = useMemo(() => people.find(p => p.id === to)?.name, [people, to]);
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,.45)', zIndex: 60, display: 'grid', placeItems: 'center', padding: 12 }}>
      <div data-form className="glass-card" onClick={e => e.stopPropagation()} style={{ background: '#fff', padding: 18, width: '100%', maxWidth: 860, maxHeight: '94vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12, boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'center' }}><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B', marginRight: 'auto' }}>{edit ? `Handover ${edit.handoverNo} — correct and send again` : 'Hand over my shift'}</div>
          <button onClick={onClose} aria-label="Close" style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button></div>
        {edit?.status === 'returned' && <div style={{ fontSize: 12.5, color: '#B91C1C', background: '#FEF2F2', borderRadius: 8, padding: '7px 10px' }}>{edit.toName} asked: “{edit.returnNote}”</div>}
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <label style={{ flex: '2 1 220px' }}><span style={lbl}>Incoming engineer *</span>
            <select data-to value={to} onChange={e => setTo(e.target.value)} style={inp}><option value="">Select…</option>{people.map(p => <option key={p.id} value={p.id}>{p.name}{p.role === 'shift_engineer' ? '' : p.role === 'manager' ? ' (Manager)' : p.role === 'deputy_manager' ? ' (Deputy)' : ''}</option>)}</select></label>
          <label style={{ flex: '1 1 140px' }}><span style={lbl}>Date</span><input type="date" value={date} onChange={e => setDate(e.target.value)} style={inp}/></label>
          <label style={{ flex: '1 1 140px' }}><span style={lbl}>My shift</span><select value={shift} onChange={e => setShift(e.target.value)} style={inp}>{Object.entries(SHIFT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        </div>

        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
            <div style={{ fontSize: 12.5, fontWeight: 800, color: '#1E293B' }}>Open jobs to hand over ({chosen.length})</div>
            <label style={{ fontSize: 12, color: '#475569', display: 'flex', gap: 5, alignItems: 'center', marginLeft: 'auto' }}><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)}/> Show all open jobs (not only mine)</label>
          </div>
          {loading ? <div style={{ fontSize: 12, color: '#94A3B8' }}>Loading jobs…</div>
            : !shownJobs.length ? <div style={{ fontSize: 12.5, color: '#94A3B8', padding: 8 }}>{jobs.length ? 'No open jobs with you as In-Charge — tick “Show all open jobs” to add others.' : 'No open jobs in the Job Tracker.'}</div>
            : <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 340, overflowY: 'auto' }}>
              {shownJobs.map(j => { const on = pick[j.refId] !== undefined; return (
                <div key={j.refId} data-pick={j.jobId} style={{ border: '1px solid #E2E8F0', borderLeft: `4px solid ${PRIO[j.priority] || '#CBD5E1'}`, borderRadius: 8, padding: '7px 10px', background: on ? '#F0FDFA' : '#fff', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flex: '1 1 300px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={on} onChange={e => setPick(x => ({ ...x, [j.refId]: e.target.checked ? (x[j.refId] ?? '') : undefined }))} style={{ marginTop: 3 }}/>
                    <div><div style={{ fontSize: 12.5, fontWeight: 700 }}>{j.jobId || '—'} · {j.asset} <span style={{ fontSize: 11, color: PRIO[j.priority], fontWeight: 800 }}>{j.priority}</span></div>
                      <div style={{ fontSize: 12, color: '#334155' }}>{j.description}</div>
                      <div style={{ fontSize: 11, color: '#64748B' }}>{j.status} · In-Charge: {j.inCharge || '—'}{j.mine ? ' (you)' : ''}{j.dueDate ? ` · due ${dd(j.dueDate)}` : ''}</div></div>
                  </label>
                  {on && <input value={pick[j.refId] || ''} onChange={e => setPick(x => ({ ...x, [j.refId]: e.target.value }))} placeholder="Where it stands / what is next" style={{ ...inp, flex: '1 1 240px', width: 'auto' }}/>}
                </div>); })}
            </div>}
        </div>

        <label><span style={{ ...lbl, color: '#B91C1C' }}>Safety — isolations / LOTO / permits still open</span><textarea data-safety value={safety} onChange={e => setSafety(e.target.value)} rows={2} placeholder="e.g. MCC-2 feeder 5 isolated & locked (tag 114) — do not energise" style={inp}/></label>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <label style={{ flex: '1 1 300px' }}><span style={lbl}>Plant status</span><textarea value={plant} onChange={e => setPlant(e.target.value)} rows={2} placeholder="Running / stopped equipment, power supply, DG, breakdowns" style={inp}/></label>
          <label style={{ flex: '1 1 300px' }}><span style={lbl}>Other notes</span><textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} placeholder="Materials awaited, vendor visits, instructions from the Manager" style={inp}/></label>
        </div>
        {edit && <label><span style={lbl}>{edit.status === 'returned' ? 'Your answer to the query' : 'What changed (optional)'}</span><input value={reply} onChange={e => setReply(e.target.value)} style={inp}/></label>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ fontSize: 11.5, color: '#64748B', marginRight: 'auto' }}>The jobs move to {toName || 'the incoming engineer'} only when they accept.</div>
          <button onClick={onClose} style={btn('#fff', '#CBD5E1', '#334155')}>Cancel</button>
          <button data-send onClick={send} disabled={busy} style={btn('#0F766E', '#0F766E', '#fff')}><Send size={13}/> {busy ? 'Sending…' : `Hand over${chosen.length ? ` ${chosen.length} job${chosen.length === 1 ? '' : 's'}` : ''}${toName ? ` to ${toName}` : ''}`}</button>
        </div>
      </div>
    </div>
  );
}

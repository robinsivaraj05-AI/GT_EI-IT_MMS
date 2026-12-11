import { useEffect, useMemo, useState } from 'react';
import { X, ShieldCheck, Clock, History, RotateCcw } from 'lucide-react';
import { apiFetch } from '../../utils/api';
import { LEVELS, LEVEL_HELP } from '../../config/modules';

// User Logins → module access per login (Super Admin edits; Manager / Deputy can view)
export interface AccessGrant { module: string; level: number; until?: string | null; note?: string; by?: string; at?: string | null }
export interface AccessUser { id: string; name: string; loginId: string; role: string; isSuperAdmin?: boolean; access?: AccessGrant[]; accessLevel?: string; levelKey?: string }
interface ModInfo { key: string; label: string; group: string; defaults: Record<string, number> }

const LV_C: [string, string, string][] = [   // bg, border, text per level
  ['#F1F5F9', '#E2E8F0', '#94A3B8'], ['#EFF6FF', '#BFDBFE', '#1D4ED8'], ['#ECFDF5', '#A7F3D0', '#047857'], ['#FFFBEB', '#FCD34D', '#B45309'], ['#F5F3FF', '#C4B5FD', '#6D28D9'],
];
const SHORT = ['—', 'R', 'R+W', 'Edit', 'Full'];   // "Full" = Delete level (everything)
const ymd = (s?: string | null) => s ? new Date(s).toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' }) : '';
const fmtD = (s?: string | null) => s ? new Date(s).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', timeZone: 'Asia/Dubai' }) : '';
const fmtDT = (s?: string | null) => s ? new Date(s).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
const isActive = (g?: AccessGrant) => !!g && (!g.until || new Date(g.until).getTime() >= Date.now());
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });

let cache: { modules: ModInfo[]; canEdit: boolean } | null = null;
export function useAccessModules() {
  const [m, setM] = useState(cache);
  useEffect(() => { if (!cache) apiFetch('/api/users/access/modules').then((r: any) => { cache = r; setM(r); }).catch(() => {}); }, []);
  return m;
}
export const LevelChip = ({ level, custom, until, byLevel }: { level: number; custom?: boolean; until?: string | null; byLevel?: boolean }) => {
  const [bg, bd, c] = LV_C[level] || LV_C[0];
  return <span title={`${LEVELS[level]}${custom ? ' — special case for this login' : byLevel ? ' — from its access level' : ' — role default'}${until ? ` until ${fmtD(until)}` : ''}`}
    style={{ display: 'inline-flex', alignItems: 'center', gap: 2, padding: '1px 6px', borderRadius: 6, fontSize: 10.5, fontWeight: 800, background: bg, color: c, border: custom ? `2px solid ${c}` : byLevel ? `1px solid ${bd}` : `1.5px dashed ${bd}`, whiteSpace: 'nowrap' }}>
    {SHORT[level]}{until && <Clock size={9}/>}
  </span>;
};

type Row = { level: string; until: string; note: string };
export function AccessModal({ u, canEdit, onClose, onSaved, base, baseLabel }: { u: AccessUser; canEdit: boolean; onClose: () => void; onSaved: (u: any) => void; base?: Record<string, number>; baseLabel?: string }) {
  const info = useAccessModules();
  const init = () => Object.fromEntries((info?.modules || []).map(m => { const g = (u.access || []).find(x => x.module === m.key && isActive(x));
    return [m.key, { level: g ? String(g.level) : '', until: g?.until ? ymd(g.until) : '', note: g?.note || '' }]; })) as Record<string, Row>;
  const [rows, setRows] = useState<Record<string, Row>>({});
  useEffect(() => { if (info) setRows(init()); }, [info]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  const [hist, setHist] = useState<any[] | null>(null);
  useEffect(() => { apiFetch(`/api/users/${u.id}/access-log`).then(setHist).catch(() => setHist([])); }, [u.id]);
  const set = (k: string, p: Partial<Row>) => setRows(r => ({ ...r, [k]: { ...r[k], ...p } }));
  const groups = useMemo(() => { const g = new Map<string, ModInfo[]>(); (info?.modules || []).forEach(m => g.set(m.group, [...(g.get(m.group) || []), m])); return [...g.entries()]; }, [info]);
  const custom = Object.values(rows).filter(r => r.level !== '').length;
  const setAll = (v: string) => setRows(r => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, { ...x, level: v, until: v === '' ? '' : x.until }])));
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const access = Object.entries(rows).filter(([, r]) => r.level !== '').map(([module, r]) => ({ module, level: Number(r.level), until: r.until || null, note: r.note }));
      onSaved(await apiFetch(`/api/users/${u.id}/access`, { method: 'PUT', body: JSON.stringify({ access }) }));
    } catch (e: any) { setErr(e?.message || 'Could not save'); }
    setBusy(false);
  };
  const sel: React.CSSProperties = { padding: '5px 6px', fontSize: 12, border: '1px solid #CBD5E1', borderRadius: 6, background: '#fff', color: '#1E293B', width: '100%' };
  return (
    <div className="modal-overlay" onClick={() => !busy && onClose()}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: 'min(980px, 96vw)', padding: 22, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginBottom: 10 }}>
          <ShieldCheck size={20} color="#4F46E5" style={{ marginTop: 2 }}/>
          <div><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>Module access — {u.name}</div>
            <div style={{ fontSize: 12, color: '#64748B' }}>{u.loginId} · role default applies where nothing is set · {custom} module{custom === 1 ? '' : 's'} set for this login</div></div>
          <button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button>
        </div>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', fontSize: 11, color: '#475569', marginBottom: 10 }}>
          {LEVELS.map((l, i) => <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><LevelChip level={i} custom/> <b>{l}</b> — {LEVEL_HELP[i]}{i < 4 ? ' ·' : ''}</span>)}
        </div>
        {!canEdit && <div style={{ fontSize: 12, padding: '8px 10px', borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', color: '#475569', marginBottom: 10 }}>View only — only the Super Admin can change module access.</div>}
        {canEdit && <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', fontSize: 12 }}>
          <span style={{ color: '#475569', fontWeight: 600 }}>Set all modules to</span>
          <select style={{ ...sel, width: 180 }} value="" onChange={e => e.target.value !== 'x' && setAll(e.target.value === 'd' ? '' : e.target.value)}>
            <option value="x">choose…</option><option value="d">Role default</option>{LEVELS.map((l, i) => <option key={l} value={i}>{l}</option>)}</select>
          <button type="button" className="btn-secondary" onClick={() => setAll('')} style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}><RotateCcw size={12}/> Reset all to role default</button>
        </div>}
        {!info ? <div style={{ padding: 20, color: '#64748B' }}>Loading modules…</div> : (
          <table className="data-table" style={{ fontSize: 12, width: '100%' }}>
            <thead><tr><th>Module</th><th style={{ width: 160 }}>{base ? `Level: ${baseLabel || ''}` : 'Role default'}</th><th style={{ width: 220 }}>Access for this login</th><th style={{ width: 150 }}>Until (optional)</th><th>Note</th></tr></thead>
            <tbody>{groups.map(([g, mods]) => [
              <tr key={g}><td colSpan={5} style={{ background: '#F8FAFC', fontSize: 10.5, fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5 }}>{g}</td></tr>,
              ...mods.map(m => { const r = rows[m.key] || { level: '', until: '', note: '' }, def = base ? (base[m.key] ?? 0) : (m.defaults[u.role] ?? 0), set_ = r.level !== '';
                return <tr key={m.key} style={{ background: set_ ? '#FAFAFF' : undefined }}>
                  <td style={{ fontWeight: 600, color: '#1E293B' }}>{m.label}</td>
                  <td style={{ whiteSpace: 'nowrap' }}><LevelChip level={def}/> <span style={{ fontSize: 11, color: '#64748B' }}>{LEVELS[def]}</span></td>
                  <td><select disabled={!canEdit} style={{ ...sel, fontWeight: set_ ? 700 : 400, borderColor: set_ ? LV_C[Number(r.level)][2] : '#CBD5E1' }} value={r.level} onChange={e => set(m.key, { level: e.target.value, ...(e.target.value === '' ? { until: '' } : {}) })}>
                    <option value="">{base ? 'Level' : 'Role default'} ({LEVELS[def]})</option>{LEVELS.map((l, i) => <option key={l} value={i}>{l}</option>)}</select></td>
                  <td><input type="date" disabled={!canEdit || !set_} min={today()} value={r.until} onChange={e => set(m.key, { until: e.target.value })} style={{ ...sel, opacity: set_ ? 1 : 0.4 }} title="After this day the role default applies again"/></td>
                  <td><input disabled={!canEdit || !set_} value={r.note} maxLength={200} onChange={e => set(m.key, { note: e.target.value })} placeholder={set_ ? 'e.g. profile update work' : ''} style={{ ...sel, opacity: set_ ? 1 : 0.4 }}/></td>
                </tr>; }),
            ])}</tbody>
          </table>)}
        <div style={{ fontSize: 11, color: '#64748B', marginTop: 8 }}>An end date gives temporary access: after that day the role default applies again by itself. The change works within a minute for the person; the server checks every change they make. User Logins and the Activity log stay Manager / Deputy Manager only.</div>
        {err && <div style={{ marginTop: 8, fontSize: 12, color: '#B91C1C' }}>{err}</div>}
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 800, color: '#334155', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}><History size={13}/> Access history</div>
          {!hist ? <div style={{ fontSize: 12, color: '#94A3B8' }}>Loading…</div> : hist.length === 0 ? <div style={{ fontSize: 12, color: '#94A3B8' }}>No changes yet.</div> :
            <div style={{ maxHeight: 160, overflowY: 'auto', fontSize: 11.5 }}>{hist.slice(0, 50).map((h, i) => <div key={i} style={{ padding: '3px 0', borderBottom: '1px solid #F1F5F9', color: '#334155' }}>
              <span style={{ color: '#64748B' }}>{fmtDT(h.at)} · {h.by}</span> — <b>{h.label}</b>: {h.from} → <b>{h.to}</b>{h.note ? <span style={{ color: '#64748B' }}> ({h.note})</span> : null}</div>)}</div>}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button className="btn-secondary" onClick={onClose} style={{ fontSize: 13 }}>{canEdit ? 'Cancel' : 'Close'}</button>
          {canEdit && <button className="btn-primary" disabled={busy || !info} onClick={save} style={{ fontSize: 13 }}>{busy ? 'Saving…' : 'Save access'}</button>}
        </div>
      </div>
    </div>
  );
}

// All logins × all modules at a glance
export function AccessMatrix({ users, onOpen, levels }: { users: AccessUser[]; onOpen: (u: AccessUser) => void; levels?: Record<string, { modules: Record<string, number> }> }) {
  const info = useAccessModules();
  if (!info) return <div style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>Loading…</div>;
  return (
    <div style={{ overflowX: 'auto' }}>
      <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 12, width: '100%' }}>
        <thead><tr>
          <th style={{ position: 'sticky', left: 0, zIndex: 2, background: '#F1F5F9', padding: '8px 12px', textAlign: 'left', minWidth: 190, fontSize: 11, color: '#475569', textTransform: 'uppercase' }}>Login</th>
          {info.modules.map(m => <th key={m.key} title={m.label} style={{ background: '#F1F5F9', padding: '6px 4px', fontSize: 10, color: '#475569', fontWeight: 700, minWidth: 64, maxWidth: 80, lineHeight: 1.2, verticalAlign: 'bottom' }}>{m.label.replace(/\s*\(.*\)$/, '')}</th>)}
        </tr></thead>
        <tbody>{users.map(u => (
          <tr key={u.id} onClick={() => !u.isSuperAdmin && onOpen(u)} style={{ cursor: u.isSuperAdmin ? 'default' : 'pointer' }}>
            <td style={{ position: 'sticky', left: 0, background: '#fff', padding: '6px 12px', borderBottom: '1px solid #F1F5F9' }}><div style={{ fontWeight: 700, color: '#1E293B' }}>{u.name}</div><div style={{ fontSize: 10.5, color: '#94A3B8' }}>{u.isSuperAdmin ? 'Super Admin — full access' : u.loginId}</div></td>
            {info.modules.map(m => { const g = (u.access || []).find(x => x.module === m.key && isActive(x)); const fromLevel = !g && !u.isSuperAdmin && u.role !== 'manager' && !!u.levelKey && levels?.[u.levelKey]?.modules[m.key] !== undefined;
              const lv = u.isSuperAdmin ? 4 : g ? Number(g.level) : fromLevel ? Number(levels![u.levelKey!].modules[m.key]) : (m.defaults[u.role] ?? 0);
              return <td key={m.key} style={{ textAlign: 'center', padding: '6px 2px', borderBottom: '1px solid #F1F5F9' }}><LevelChip level={lv} custom={!!g} byLevel={fromLevel} until={g?.until}/></td>; })}
          </tr>))}</tbody>
      </table>
      <div style={{ fontSize: 11, color: '#64748B', padding: '8px 12px' }}>Bold border = special case for this login (Super Admin) · thin border = from its access level · dashed = role default · <span style={{ whiteSpace: 'nowrap' }}><Clock size={10} style={{ display: 'inline-block', verticalAlign: -1 }}/> = temporary (end date)</span> · R = Read · R+W = Read &amp; Write · Full = Delete (everything). Click a login to open its access.</div>
    </div>
  );
}

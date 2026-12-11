import { useEffect, useMemo, useState } from 'react';
import { Save, RotateCcw, Undo2, Layers } from 'lucide-react';
import { apiFetch } from '../../utils/api';
import { LEVEL_ORDER, MODULE_PAGES, type LevelKey } from '../../config/modules';

// User Logins → Access level: what each level opens, module by module, and which pages (sub-modules) it hides.
// A login follows its level; its own special cases (Access matrix, Super Admin) sit on top. Manager / Super Admin: always full.

export interface LevelDef { modules: Record<string, number>; hidden: string[] }
export interface LevelsInfo {
  keys: LevelKey[]; labels: Record<LevelKey, string>; roles: Record<LevelKey, string>; levels: Record<LevelKey, LevelDef>; defaults: Record<LevelKey, LevelDef>;
  counts: Record<LevelKey, number>; modules: { key: string; label: string; group: string }[];
}
let cache: LevelsInfo | null = null;
const listeners = new Set<(x: LevelsInfo) => void>();
export const loadLevels = async () => { cache = await apiFetch('/api/access-levels'); listeners.forEach(f => f(cache!)); return cache!; };
/** the access levels (shared by the login form, the matrix and the Access level tab) */
export function useAccessLevels() {
  const [x, setX] = useState<LevelsInfo | null>(cache);
  useEffect(() => { listeners.add(setX); if (!cache) loadLevels().catch(() => {}); return () => { listeners.delete(setX); }; }, []);
  return x;
}

const OPTS: [number, string][] = [[0, 'None'], [1, 'R'], [2, 'R+W'], [3, 'Edit'], [4, 'Full']];
const C: Record<number, [string, string]> = { 0: ['#F1F5F9', '#94A3B8'], 1: ['#EFF6FF', '#1D4ED8'], 2: ['#ECFDF5', '#047857'], 3: ['#FFFBEB', '#B45309'], 4: ['#F5F3FF', '#6D28D9'] };
const clone = (l: Record<string, LevelDef>) => JSON.parse(JSON.stringify(l)) as Record<LevelKey, LevelDef>;

export function AccessLevelsTab() {
  const info = useAccessLevels();
  const [draft, setDraft] = useState<Record<LevelKey, LevelDef> | null>(null);
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<[string, boolean] | null>(null);
  useEffect(() => { loadLevels().catch(e => setMsg([e.message, false])); }, []);   // always fresh when the tab opens
  useEffect(() => { if (info && !draft) setDraft(clone(info.levels)); }, [info]);   // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => { const g = new Map<string, LevelsInfo['modules']>(); (info?.modules || []).forEach(m => g.set(m.group, [...(g.get(m.group) || []), m])); return [...g.entries()]; }, [info]);
  if (!info || !draft) return <div style={{ padding: 30, textAlign: 'center', color: '#64748B' }}>{msg ? msg[0] : 'Loading…'}</div>;
  const saved = info.levels;
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const setMod = (k: LevelKey, m: string, v: number) => setDraft(d => d && ({ ...d, [k]: { ...d[k], modules: { ...d[k].modules, [m]: v } } }));
  const setPage = (k: LevelKey, p: string, show: boolean) => setDraft(d => d && ({ ...d, [k]: { ...d[k], hidden: show ? d[k].hidden.filter(x => x !== p) : [...d[k].hidden, p] } }));
  const save = async () => {
    setBusy(true); setMsg(null);
    try { const r = await apiFetch('/api/access-levels', { method: 'PUT', body: JSON.stringify({ levels: draft }) }); await loadLevels(); setDraft(clone(r.levels)); setMsg([`Saved — ${r.changes} change(s). Logins on these levels get it within a minute (next page load).`, true]); }
    catch (e: any) { setMsg([e.message || 'Could not save', false]); }
    setBusy(false);
  };
  const sel: React.CSSProperties = { padding: '4px 4px', fontSize: 12, borderRadius: 6, background: '#fff', width: '100%', minWidth: 64, fontWeight: 700 };
  return (
    <div>
      <div style={{ padding: '10px 16px', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid #E5E7EB' }}>
        <div style={{ fontSize: 12, color: '#475569', flex: '1 1 320px' }}><Layers size={13} style={{ verticalAlign: -2 }}/> Each login follows a level (a login with no level follows its role's column). <b>R</b> view · <b>R+W</b> view + add · <b>Edit</b> + change / approve · <b>Full</b> + delete. A hidden page leaves the sidebar and its link is blocked. Special cases set for one login (Access matrix) still apply on top.</div>
        <button className="btn-secondary" disabled={busy || !dirty} onClick={() => setDraft(clone(saved))} style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}><Undo2 size={13}/>Undo changes</button>
        <button className="btn-secondary" disabled={busy} data-standard onClick={() => window.confirm('Put every level back to the standard setting? Nothing is saved until you press Save.') && setDraft(clone(info.defaults))} style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}><RotateCcw size={13}/>Standard setting</button>
        <button className="btn-primary" disabled={busy || !dirty} data-save-levels onClick={save} style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}><Save size={13}/>{busy ? 'Saving…' : 'Save'}</button>
      </div>
      {msg && <div data-level-msg style={{ margin: '8px 16px 0', fontSize: 12, fontWeight: 600, color: msg[1] ? '#15803D' : '#B91C1C' }}>{msg[0]}</div>}
      <div style={{ overflowX: 'auto' }}>
        <table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 12, width: '100%', minWidth: 820 }}>
          <thead><tr>
            <th style={{ position: 'sticky', left: 0, zIndex: 2, background: '#F1F5F9', padding: '8px 12px', textAlign: 'left', minWidth: 220, fontSize: 11, color: '#475569', textTransform: 'uppercase' }}>Module / page</th>
            {LEVEL_ORDER.map(k => <th key={k} style={{ background: '#F1F5F9', padding: '6px 6px', fontSize: 11, color: '#334155', fontWeight: 800, minWidth: 92, textAlign: 'center' }}>
              {info.labels[k]}<div style={{ fontWeight: 500, fontSize: 10, color: '#64748B' }}>{info.counts[k] || 0} login{info.counts[k] === 1 ? '' : 's'}</div></th>)}
          </tr></thead>
          <tbody>{groups.map(([g, mods]) => [
            <tr key={g}><td colSpan={LEVEL_ORDER.length + 1} style={{ background: '#F8FAFC', padding: '5px 12px', fontSize: 10.5, fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5 }}>{g}</td></tr>,
            ...mods.flatMap(m => [
              <tr key={m.key}>
                <td style={{ position: 'sticky', left: 0, background: '#fff', padding: '6px 12px', fontWeight: 800, color: '#1E293B', borderTop: '1px solid #F1F5F9' }}>{m.label}</td>
                {LEVEL_ORDER.map(k => { const v = draft[k].modules[m.key] ?? 0, ch = v !== (saved[k].modules[m.key] ?? 0);
                  return <td key={k} style={{ padding: '4px 6px', borderTop: '1px solid #F1F5F9' }}>
                    <select data-lvl={`${k}:${m.key}`} value={v} onChange={e => setMod(k, m.key, Number(e.target.value))}
                      style={{ ...sel, background: C[v][0], color: C[v][1], border: ch ? '2px solid #F97316' : '1px solid #CBD5E1' }}>{OPTS.map(([n, t]) => <option key={n} value={n}>{t}</option>)}</select></td>; })}
              </tr>,
              ...(MODULE_PAGES[m.key] || []).length > 1 ? (MODULE_PAGES[m.key] || []).map(([p, label]) => (
                <tr key={m.key + p}>
                  <td style={{ position: 'sticky', left: 0, background: '#fff', padding: '3px 12px 3px 26px', color: '#475569' }}>{label} <span style={{ color: '#94A3B8', fontSize: 10.5 }}>{p}</span></td>
                  {LEVEL_ORDER.map(k => { const off = (draft[k].modules[m.key] ?? 0) === 0, show = !draft[k].hidden.includes(p), ch = show !== !saved[k].hidden.includes(p);
                    return <td key={k} style={{ textAlign: 'center', padding: '2px 6px' }}>{off ? <span style={{ color: '#CBD5E1' }}>—</span> :
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, color: show ? '#15803D' : '#B91C1C', cursor: 'pointer', padding: '1px 5px', borderRadius: 5, outline: ch ? '2px solid #F97316' : 'none' }}>
                        <input type="checkbox" data-page={`${k}:${p}`} checked={show} onChange={e => setPage(k, p, e.target.checked)}/>{show ? 'Show' : 'Hidden'}</label>}</td>; })}
                </tr>)) : [],
            ]),
          ])}</tbody>
        </table>
      </div>
      <div style={{ fontSize: 11, color: '#64748B', padding: '8px 16px' }}>Orange outline = changed, not saved yet. Manager and Super Admin always have full access. Approvals inside a module still follow the role (an Assistant Manager approves like an Engineer).</div>
    </div>
  );
}

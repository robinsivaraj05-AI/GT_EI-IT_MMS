// Access levels — a named set of module access (0–4, see config/modules.ts) and hidden pages that a login follows.
// Edited in User Logins → Access level. A login's own special cases (Super Admin, Access matrix) sit on top.
// A login without a level follows the column of its role: Deputy Manager → deputy, Engineer → engineer, User → user.
import { MODULES, type Level } from './modules';

export const LEVEL_KEYS = ['deputy', 'asst_mgr', 'engineer', 'team', 'guest', 'user'] as const;
export type LevelKey = typeof LEVEL_KEYS[number];
export const LEVEL_LABELS: Record<LevelKey, string> = { deputy: 'Deputy Manager', asst_mgr: 'Assistant Manager', engineer: 'Engineer', team: 'Team member', guest: 'Guest (view all)', user: 'User' };
// the role a login on each level has (the role still decides approvals inside the modules)
export const LEVEL_ROLE: Record<LevelKey, string> = { deputy: 'deputy_manager', asst_mgr: 'shift_engineer', engineer: 'shift_engineer', team: 'guest', guest: 'guest', user: 'guest' };
export const ROLE_LEVEL: Record<string, LevelKey | ''> = { deputy_manager: 'deputy', shift_engineer: 'engineer', guest: 'user', manager: '' };
export interface LevelDef { modules: Record<string, Level>; hidden: string[] }

const all = (v: Level, over: Record<string, Level> = {}) => Object.fromEntries(MODULES.map(m => [m.key, over[m.key] ?? v])) as Record<string, Level>;
export const DEFAULT_LEVELS: Record<LevelKey, LevelDef> = {
  deputy:   { modules: all(4), hidden: [] },
  asst_mgr: { modules: all(2, { finance: 1, reports: 1 }), hidden: [] },
  engineer: { modules: all(0, { tasks: 2, jobs: 2, material: 2, tools: 2, spares: 2, loadcard: 2, safety: 2, outsource: 2, rental: 2, purchase: 2, attendance: 1 }), hidden: [] },
  team:     { modules: all(0, { jobs: 2, material: 2, spares: 2, safety: 2, tools: 1, outsource: 1, rental: 1, purchase: 1, attendance: 1 }), hidden: [] },
  guest:    { modules: all(1), hidden: [] },
  user:     { modules: all(0, { safety: 1 }), hidden: [] },
};
export const isLevelKey = (k: any): k is LevelKey => LEVEL_KEYS.includes(k);

/** validate what the app sends; anything missing or wrong takes the default */
export function cleanLevels(raw: any): Record<LevelKey, LevelDef> {
  const out = {} as Record<LevelKey, LevelDef>;
  for (const k of LEVEL_KEYS) {
    const r = raw?.[k] || {}, d = DEFAULT_LEVELS[k];
    const modules = Object.fromEntries(MODULES.map(m => { const v = Number(r.modules?.[m.key]); return [m.key, ([0, 1, 2, 3, 4].includes(v) ? v : d.modules[m.key]) as Level]; })) as Record<string, Level>;
    const hidden = [...new Set((Array.isArray(r.hidden) ? r.hidden : d.hidden).map(String).filter((p: string) => /^\/[a-z0-9/_-]{1,80}$/i.test(p)))].slice(0, 200) as string[];
    out[k] = { modules, hidden };
  }
  return out;
}

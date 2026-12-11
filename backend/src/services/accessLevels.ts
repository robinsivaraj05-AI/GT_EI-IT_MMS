import AccessLevelDef from '../models/AccessLevelDef';
import { cleanLevels, DEFAULT_LEVELS, ROLE_LEVEL, isLevelKey, type LevelKey, type LevelDef } from '../config/accessLevels';
import { MODULES, roleDefault, activeGrants, type Grant } from '../config/modules';

// The access levels, cached 10 s (the server may run as several copies; the Access level tab reads fresh)
let cache: { levels: Record<LevelKey, LevelDef>; at: number } | null = null;
export const forgetLevels = () => { cache = null; };
export async function getLevels(fresh = false): Promise<Record<LevelKey, LevelDef>> {
  if (!fresh && cache && Date.now() - cache.at < 10000) return cache.levels;
  let levels = cleanLevels(DEFAULT_LEVELS);
  try { const r: any = AccessLevelDef.findOne({ key: 'levels' }); const d: any = typeof r?.lean === 'function' ? await r.lean() : await r; if (d?.levels) levels = cleanLevels(d.levels); }
  catch (e: any) { console.error('access levels:', e?.message); }
  cache = { levels, at: Date.now() };
  return levels;
}
/** the level a login follows: its own, else the column of its role (Manager / Super Admin: none — always full) */
export function levelKeyOf(u: any): LevelKey | '' {
  if (!u || u.isSuperAdmin || u.role === 'manager') return '';
  if (isLevelKey(u.accessLevel)) return u.accessLevel;
  return ROLE_LEVEL[u.role] || '';
}
/**
 * The access a login really has: its own special cases (active), plus the level's modules where the level differs from the
 * role default (where it is the same, the role rules keep working exactly as before). Level entries are marked byLevel.
 */
export async function effectiveAccess(u: any): Promise<{ access: (Grant & { byLevel?: boolean })[]; hiddenPages: string[]; levelKey: LevelKey | '' }> {
  const own = activeGrants(u?.access).map((g: any) => ({ module: g.module, level: Number(g.level) || 0, until: g.until || null }));
  const key = levelKeyOf(u);
  if (!key) return { access: own, hiddenPages: [], levelKey: '' };
  const lv = (await getLevels())[key];
  const extra = MODULES.filter(m => !own.some(g => g.module === m.key) && lv.modules[m.key] !== roleDefault(u.role, m.key))
    .map(m => ({ module: m.key, level: lv.modules[m.key], until: null, byLevel: true }));
  return { access: [...own, ...extra], hiddenPages: lv.hidden, levelKey: key };
}

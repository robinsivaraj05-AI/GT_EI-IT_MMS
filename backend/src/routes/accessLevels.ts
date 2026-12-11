import { Router, Request, Response } from 'express';
import AccessLevelDef from '../models/AccessLevelDef';
import User from '../models/User';
import { LEVEL_KEYS, LEVEL_LABELS, LEVEL_ROLE, DEFAULT_LEVELS, cleanLevels } from '../config/accessLevels';
import { MODULES, LEVELS } from '../config/modules';
import { getLevels, forgetLevels, levelKeyOf } from '../services/accessLevels';
import { forgetAllUserAccess } from '../middleware/auth';
import { logActivity } from '../middleware/activityLog';

// /api/access-levels — User Logins → Access level: Manager, Deputy Manager and Super Admin
const router = Router();
const me = (req: Request) => (req as any).user || {};
router.use((req, res, next) => ['manager', 'deputy_manager'].includes(me(req).baseRole || me(req).role) ? next() : res.status(403).json({ message: 'Only the Manager or Deputy Manager can open the access levels' }));

router.get('/', async (_req: Request, res: Response) => {
  const levels = await getLevels(true);
  const users: any[] = (await (User as any).find({})) || [];
  const counts = Object.fromEntries(LEVEL_KEYS.map(k => [k, users.filter(u => levelKeyOf(u) === k).length]));
  res.set('Cache-Control', 'no-store').json({ keys: LEVEL_KEYS, labels: LEVEL_LABELS, roles: LEVEL_ROLE, levels, defaults: cleanLevels(DEFAULT_LEVELS), counts,
    modules: MODULES.map(m => ({ key: m.key, label: m.label, group: m.group })), levelNames: LEVELS });
});

router.put('/', async (req: Request, res: Response) => {
  if (!req.body?.levels || typeof req.body.levels !== 'object') return res.status(400).json({ message: 'Nothing to save' });
  const before = await getLevels(true), levels = cleanLevels(req.body.levels);
  const by = `${me(req).name || ''} (${me(req).email || ''})`;
  await (AccessLevelDef as any).findOneAndUpdate({ key: 'levels' }, { $set: { key: 'levels', levels, updatedBy: by } }, { upsert: true, new: true });
  forgetLevels(); forgetAllUserAccess();
  const saved = await getLevels(true);
  if (JSON.stringify(saved) !== JSON.stringify(levels)) return res.status(500).json({ message: 'The access levels were not stored — please try again' });
  const changes: string[] = [];
  for (const k of LEVEL_KEYS) {
    MODULES.forEach(m => { if (before[k].modules[m.key] !== saved[k].modules[m.key]) changes.push(`${LEVEL_LABELS[k]} · ${m.label}: ${LEVELS[before[k].modules[m.key]]} → ${LEVELS[saved[k].modules[m.key]]}`); });
    saved[k].hidden.filter(p => !before[k].hidden.includes(p)).forEach(p => changes.push(`${LEVEL_LABELS[k]} · ${p}: hidden`));
    before[k].hidden.filter(p => !saved[k].hidden.includes(p)).forEach(p => changes.push(`${LEVEL_LABELS[k]} · ${p}: shown`));
  }
  if (changes.length) logActivity({ userId: me(req).id, role: me(req).role, userName: by, module: 'Login & Users', action: 'Access levels changed', item: changes.join('; ').slice(0, 2000), path: req.originalUrl, method: req.method });
  res.json({ levels: saved, changes: changes.length });
});

export default router;

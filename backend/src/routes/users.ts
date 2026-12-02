import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import User from '../models/User';
import { authorize, forgetUserStatus, forgetUserAccess } from '../middleware/auth';
import { MODULES, LEVELS, roleDefault, activeGrants } from '../config/modules';
import { logActivity } from '../middleware/activityLog';

// /api/users — login management for the Manager and Deputy Manager:
// create a login for each team member, edit, reset password, put on hold / activate, delete.
const router = Router();
router.use(authorize('manager', 'deputy_manager'));

const ROLES = ['manager', 'deputy_manager', 'shift_engineer', 'guest'];
const ROLE_LABEL: Record<string, string> = { manager: 'Manager', deputy_manager: 'Deputy Manager', shift_engineer: 'Engineer', guest: 'User' };
const view = (u: any) => ({
  id: String(u._id), name: u.name, loginId: u.email, role: u.role, department: u.department, employeeId: u.employeeId, shift: u.shift || '', phone: u.phone || '',
  isActive: u.isActive !== false, holdReason: u.holdReason || '', mustChangePassword: !!u.mustChangePassword, lastLoginAt: u.lastLoginAt || null, createdAt: u.createdAt || null,
  isSuperAdmin: !!u.isSuperAdmin,
  access: (u.access || []).map((g: any) => ({ module: g.module, level: Number(g.level) || 0, until: g.until || null, note: g.note || '', by: g.by || '', at: g.at || null })),
  activeAccess: activeGrants(u.access).length,
});
const me = (req: Request) => (req as any).user || {};
const isMgr = (req: Request) => me(req).role === 'manager';
const isSuper = async (req: Request) => { try { const x: any = await User.findById(me(req).id); return !!x?.isSuperAdmin; } catch { return false; } };
const SA_ONLY = 'Only the Super Admin can change the Super Admin login';
// Deputy Manager manages everyone except Manager logins, and can't make someone Manager
const mayTouch = (req: Request, target: any) => isMgr(req) || target.role !== 'manager';
const log = (req: Request, action: string, item: string) => logActivity({ userId: me(req).id, role: me(req).role, userName: `${me(req).name} (${me(req).email})`, module: 'Login & Users', action, item, path: req.originalUrl, method: req.method });
// readable temporary password: 3 letters + 4 digits + 1 symbol, e.g. "Kmt4821#"
function tempPassword(): string {
  const L = 'ABCDEFGHJKMNPQRSTUVWXYZ', l = 'abcdefghjkmnpqrstuvwxyz', S = '#@$%';
  const r = (s: string) => s[crypto.randomInt(s.length)];
  return r(L) + r(l) + r(l) + String(crypto.randomInt(1000, 10000)) + r(S);
}
const cleanId = (s: any) => String(s || '').trim().toLowerCase();
const validId = (s: string) => /^[a-z0-9][a-z0-9._@-]{2,63}$/.test(s);
async function all(): Promise<any[]> { return (await (User as any).find({})) || []; }
async function activeManagers(exceptId?: string) { return (await all()).filter(u => u.role === 'manager' && u.isActive !== false && String(u._id) !== exceptId).length; }

router.get('/', async (_req: Request, res: Response) => {
  const list = (await all()).map(view).sort((a, b) => ROLES.indexOf(a.role) - ROLES.indexOf(b.role) || a.name.localeCompare(b.name));
  res.json(list);
});

// ── Module access (Super Admin) ──
// List of modules, levels and each role's default — for the access editor
router.get('/access/modules', async (req: Request, res: Response) => {
  const roles = ['manager', 'deputy_manager', 'shift_engineer', 'guest'];
  res.json({ levels: LEVELS, modules: MODULES.map(m => ({ key: m.key, label: m.label, group: m.group, defaults: Object.fromEntries(roles.map(r => [r, roleDefault(r, m.key)])) })),
    canEdit: await isSuper(req) });
});
// Set one login's access per module: [{ module, level (0-4) | null = role default, until?: 'YYYY-MM-DD', note? }]
router.put('/:id/access', async (req: Request, res: Response) => {
  if (!(await isSuper(req))) return res.status(403).json({ message: 'Only the Super Admin can change module access' });
  const u: any = await User.findById(req.params.id);
  if (!u) return res.status(404).json({ message: 'Login not found' });
  if (u.isSuperAdmin) return res.status(400).json({ message: 'The Super Admin always has full access' });
  const rows: any[] = Array.isArray(req.body?.access) ? req.body.access : null as any;
  if (!rows) return res.status(400).json({ message: 'Nothing to save' });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' });
  const by = `${me(req).name || ''}`.trim() || 'Super Admin', now = new Date();
  const next: any[] = [];
  for (const r of rows) {
    const mod = MODULES.find(m => m.key === r?.module); if (!mod) return res.status(400).json({ message: `Unknown module ${r?.module}` });
    if (r.level === null || r.level === undefined || r.level === '') continue;      // role default
    const level = Number(r.level); if (![0, 1, 2, 3, 4].includes(level)) return res.status(400).json({ message: `${mod.label}: choose an access level` });
    let until: Date | null = null;
    if (r.until) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.until))) return res.status(400).json({ message: `${mod.label}: invalid end date` });
      if (String(r.until) < today) return res.status(400).json({ message: `${mod.label}: the end date is in the past` });
      until = new Date(`${r.until}T23:59:59+04:00`);                                  // valid until the end of that day (UAE)
    }
    const old = (u.access || []).find((g: any) => g.module === mod.key);
    const same = old && Number(old.level) === level && String(old.until ? new Date(old.until).getTime() : '') === String(until ? until.getTime() : '');
    next.push(same ? { ...old.toObject?.() ?? old, note: String(r.note || old.note || '').slice(0, 200) } : { module: mod.key, level, until, note: String(r.note || '').slice(0, 200), by, at: now });
  }
  // history: what changed per module
  const label = (lv: any, role: string, key: string) => lv === undefined ? `role default (${LEVELS[roleDefault(role, key)]})` : LEVELS[Number(lv)] || '?';
  const changes: any[] = [];
  for (const m of MODULES) {
    const a = (u.access || []).find((g: any) => g.module === m.key), b = next.find(g => g.module === m.key);
    const fa = a ? `${label(a.level, u.role, m.key)}${a.until ? ` until ${new Date(a.until).toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })}` : ''}` : label(undefined, u.role, m.key);
    const fb = b ? `${label(b.level, u.role, m.key)}${b.until ? ` until ${new Date(b.until).toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })}` : ''}` : label(undefined, u.role, m.key);
    if (fa !== fb) changes.push({ at: now, by, module: m.key, from: fa, to: fb, until: b?.until || null, note: b?.note || '' });
  }
  if (!changes.length) return res.json(view(u));
  u.access = next;
  u.accessLog = [...changes, ...(u.accessLog || [])].slice(0, 300);
  await u.save(); forgetUserAccess(String(u._id));
  log(req, 'Module access changed', `${u.name} (${u.email}) — ${changes.map(c => `${MODULES.find(m => m.key === c.module)?.label}: ${c.to}`).join('; ')}`);
  res.json(view(u));
});
// Access change history of one login
router.get('/:id/access-log', async (req: Request, res: Response) => {
  const u: any = await User.findById(req.params.id);
  if (!u) return res.status(404).json({ message: 'Login not found' });
  res.json((u.accessLog || []).map((x: any) => ({ at: x.at, by: x.by, module: x.module, label: MODULES.find(m => m.key === x.module)?.label || x.module, from: x.from, to: x.to, note: x.note || '' })));
});

router.post('/', async (req: Request, res: Response) => {
  const b = req.body || {};
  const loginId = cleanId(b.loginId), name = String(b.name || '').trim(), employeeId = String(b.employeeId || '').trim(), role = String(b.role || 'guest');
  if (!name) return res.status(400).json({ message: 'Enter the name' });
  if (!validId(loginId)) return res.status(400).json({ message: 'Login ID: 3–64 characters — letters, numbers, . _ - @ (e.g. gt-74 or aniket.s)' });
  if (!employeeId) return res.status(400).json({ message: 'Enter the employee ID' });
  if (!ROLES.includes(role)) return res.status(400).json({ message: 'Select the role' });
  if (role === 'manager' && !isMgr(req)) return res.status(403).json({ message: 'Only the Manager can create a Manager login' });
  const users = await all();
  if (users.some(u => u.email === loginId)) return res.status(400).json({ message: `Login ID "${loginId}" is already used` });
  if (users.some(u => String(u.employeeId).toLowerCase() === employeeId.toLowerCase())) return res.status(400).json({ message: `Employee ${employeeId} already has a login` });
  const pw = String(b.password || '') || tempPassword();
  if (pw.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters' });
  const user = await (User as any).create({ name, email: loginId, password: pw, role, employeeId, department: String(b.department || 'Electrical & Instrumentation'),
    phone: String(b.phone || ''), shift: String(b.shift || ''), mustChangePassword: true, isActive: true });
  log(req, 'Login created', `${name} (${loginId}) — ${ROLE_LABEL[role]}`);
  res.status(201).json({ user: view(user), tempPassword: pw });
});

router.put('/:id', async (req: Request, res: Response) => {
  const u: any = await User.findById(req.params.id);
  if (!u) return res.status(404).json({ message: 'Login not found' });
  if (!mayTouch(req, u)) return res.status(403).json({ message: 'Only the Manager can change a Manager login' });
  if (u.isSuperAdmin && !(await isSuper(req))) return res.status(403).json({ message: SA_ONLY });
  const b = req.body || {};
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) return res.status(400).json({ message: 'Select the role' });
    if (b.role === 'manager' && !isMgr(req)) return res.status(403).json({ message: 'Only the Manager can give the Manager role' });
    if (u.role === 'manager' && b.role !== 'manager' && await activeManagers(String(u._id)) === 0) return res.status(400).json({ message: 'Keep at least one active Manager login' });
    if (String(u._id) === me(req).id && b.role !== u.role) return res.status(400).json({ message: 'You cannot change your own role' });
  }
  if (b.loginId !== undefined) {
    const id = cleanId(b.loginId);
    if (!validId(id)) return res.status(400).json({ message: 'Login ID: 3–64 characters — letters, numbers, . _ - @' });
    if (id !== u.email && (await all()).some(x => x.email === id)) return res.status(400).json({ message: `Login ID "${id}" is already used` });
    u.email = id;
  }
  if (b.employeeId !== undefined) {
    const e = String(b.employeeId).trim();
    if (!e) return res.status(400).json({ message: 'Enter the employee ID' });
    if (e.toLowerCase() !== String(u.employeeId).toLowerCase() && (await all()).some(x => String(x.employeeId).toLowerCase() === e.toLowerCase())) return res.status(400).json({ message: `Employee ${e} already has a login` });
    u.employeeId = e;
  }
  for (const k of ['name', 'role', 'department', 'phone', 'shift']) if (b[k] !== undefined) u[k] = String(b[k]).trim();
  if (!u.name) return res.status(400).json({ message: 'Enter the name' });
  await u.save(); forgetUserStatus(String(u._id));
  log(req, 'Login edited', `${u.name} (${u.email}) — ${ROLE_LABEL[u.role]}`);
  res.json(view(u));
});

router.post('/:id/reset-password', async (req: Request, res: Response) => {
  const u: any = await User.findById(req.params.id);
  if (!u) return res.status(404).json({ message: 'Login not found' });
  if (!mayTouch(req, u)) return res.status(403).json({ message: 'Only the Manager can reset a Manager password' });
  if (u.isSuperAdmin && !(await isSuper(req))) return res.status(403).json({ message: SA_ONLY });
  const pw = String(req.body?.password || '') || tempPassword();
  if (pw.length < 8) return res.status(400).json({ message: 'Password must be at least 8 characters' });
  u.password = pw; u.mustChangePassword = true; u.sessionsValidAfter = new Date(); u.tokenVersion = (Number(u.tokenVersion) || 0) + 1;
  await u.save(); forgetUserStatus(String(u._id));
  log(req, 'Password reset', `${u.name} (${u.email})`);
  res.json({ user: view(u), tempPassword: pw });
});

router.post('/:id/status', async (req: Request, res: Response) => {
  const u: any = await User.findById(req.params.id);
  if (!u) return res.status(404).json({ message: 'Login not found' });
  if (!mayTouch(req, u)) return res.status(403).json({ message: 'Only the Manager can hold a Manager login' });
  if (u.isSuperAdmin && !(await isSuper(req))) return res.status(403).json({ message: SA_ONLY });
  const active = !!req.body?.active;
  if (!active) {
    if (String(u._id) === me(req).id) return res.status(400).json({ message: 'You cannot put your own login on hold' });
    if (u.role === 'manager' && await activeManagers(String(u._id)) === 0) return res.status(400).json({ message: 'Keep at least one active Manager login' });
    if (!String(req.body?.reason || '').trim()) return res.status(400).json({ message: 'Give a reason (e.g. long leave, resigned)' });
  }
  u.isActive = active; u.holdReason = active ? '' : String(req.body.reason).trim();
  if (!active) { u.sessionsValidAfter = new Date(); u.tokenVersion = (Number(u.tokenVersion) || 0) + 1; }
  await u.save(); forgetUserStatus(String(u._id));
  log(req, active ? 'Login activated' : 'Login put on hold', `${u.name} (${u.email})${active ? '' : ` — ${u.holdReason}`}`);
  res.json(view(u));
});

router.delete('/:id', async (req: Request, res: Response) => {
  const u: any = await User.findById(req.params.id);
  if (!u) return res.status(404).json({ message: 'Login not found' });
  if (!mayTouch(req, u)) return res.status(403).json({ message: 'Only the Manager can delete a Manager login' });
  if (u.isSuperAdmin && !(await isSuper(req))) return res.status(403).json({ message: SA_ONLY });
  if (String(u._id) === me(req).id) return res.status(400).json({ message: 'You cannot delete your own login' });
  if (u.role === 'manager' && await activeManagers(String(u._id)) === 0) return res.status(400).json({ message: 'Keep at least one active Manager login' });
  await (User as any).findByIdAndDelete(String(u._id)); forgetUserStatus(String(u._id));
  log(req, 'Login deleted', `${u.name} (${u.email})`);
  res.json({ message: 'Deleted' });
});

export default router;

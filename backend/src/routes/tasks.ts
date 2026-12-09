import { Router, Request } from 'express';
import { notifyAssignment, closeFor } from '../services/notify';
import { Task, TaskTemplate } from '../models/Task';
import User from '../models/User';

// /api/tasks — Task list: routine (from the Task Master: once / daily / weekly / monthly / quarterly / yearly)
// and manual tasks, for Managers and Engineers
const router = Router();
const out = (d: any) => { const o = d?.toObject ? d.toObject() : d; return { ...o, id: String(o._id) }; };
const role = (req: Request) => (req as any).user?.role;
const isManager = (req: Request) => ['manager', 'deputy_manager'].includes(role(req));
async function who(req: Request): Promise<string> {
  const u = (req as any).user || {};
  if (u.name) return `${u.name} (${u.email})`;
  try { const x: any = await User.findById(u.id); return x ? `${x.name} (${x.email})` : 'Unknown'; } catch { return 'Unknown'; }
}
// Manager tasks: Manager / Deputy only. Engineer tasks: everyone can see; engineers + managers can work on them.
const canSee = (req: Request, audience: string) => audience === 'engineer' || isManager(req);
const canWork = (req: Request, audience: string) => isManager(req) || (audience === 'engineer' && role(req) === 'shift_engineer');

// ── dates (UAE time) ──
const pad = (n: number) => String(n).padStart(2, '0');
const ymd = (d: Date) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const uaeNow = () => new Date(Date.now() + 4 * 3600000);
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();   // m = 1..12
function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const day = t.getUTCDay() || 7; t.setUTCDate(t.getUTCDate() + 4 - day);
  const y0 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return { year: t.getUTCFullYear(), week: Math.ceil(((t.getTime() - y0.getTime()) / 86400000 + 1) / 7) };
}
// start of the next period after `now` (used to skip a period whose due day passed before the routine was assigned)
function nextStart(t: any, now: Date): Date {
  const y = now.getUTCFullYear(), m = now.getUTCMonth();
  switch (t.frequency) {
    case 'daily': return new Date(Date.UTC(y, m, now.getUTCDate() + 1));
    case 'weekly': return new Date(Date.UTC(y, m, now.getUTCDate() + 7));
    case 'quarterly': return new Date(Date.UTC(y, Math.floor(m / 3) * 3 + 3, 1));
    case 'yearly': return new Date(Date.UTC(y + 1, 0, 1));
    default: return new Date(Date.UTC(y, m + 1, 1));
  }
}
// current period of a routine and its due date — if this period's due day is before the routine started, the next period
export function periodOf(t: any, now = uaeNow()): { period: string; due: string } {
  const p = rawPeriod(t, now);
  if (t.frequency !== 'once' && t.startFrom && p.due < t.startFrom) return rawPeriod(t, nextStart(t, now));
  return p;
}
function rawPeriod(t: any, now: Date): { period: string; due: string } {
  const y = now.getUTCFullYear(), m = now.getUTCMonth() + 1;
  const dom = (yy: number, mm: number) => `${yy}-${pad(mm)}-${pad(Math.min(Math.max(1, Number(t.dueDay) || 1), lastDay(yy, mm)))}`;
  switch (t.frequency) {
    case 'once': return { period: 'once', due: /^\d{4}-\d{2}-\d{2}$/.test(t.onceDate || '') ? t.onceDate : ymd(now) };
    case 'daily': return { period: ymd(now), due: ymd(now) };
    case 'weekly': {
      const { year, week } = isoWeek(now);
      const mon = new Date(Date.UTC(y, now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() || 7) - 1)));
      mon.setUTCDate(mon.getUTCDate() + Math.min(7, Math.max(1, Number(t.dueDay) || 1)) - 1);
      return { period: `${year}-W${pad(week)}`, due: ymd(mon) };
    }
    case 'quarterly': { const q = Math.floor((m - 1) / 3); return { period: `${y}-Q${q + 1}`, due: dom(y, q * 3 + 1) }; }
    case 'yearly': return { period: `${y}`, due: dom(y, Math.min(12, Math.max(1, Number(t.dueMonth) || 1))) };
    default: return { period: `${y}-${pad(m)}`, due: dom(y, m) };
  }
}
// create the current period's task of a routine (once)
async function ensureOne(t: any) {
  const { period, due } = periodOf(t);
  if (await Task.findOne({ templateId: String(t._id), period }).lean()) return;
  await Task.create({ templateId: String(t._id), period, source: 'routine', title: t.title, description: t.description, audience: t.audience, frequency: t.frequency, dueDate: due,
    link: t.link, category: t.category, priority: t.priority, assignedTo: t.assignedTo, assignedEmpId: t.assignedEmpId, status: 'Open', createdBy: 'Task master' });
}
async function ensureCurrent(audience: string) {
  const tpls: any[] = await TaskTemplate.find({ audience, active: true }).lean();
  for (const t of tpls) { try { await ensureOne(t); } catch { /* already created by a parallel request */ } }
}

// Standard routines for the E&I department
const STD: [string, string, string, string, number, number, string, string, string][] = [
  // audience, title, frequency, link, dueDay, dueMonth, priority, category, description
  ['manager', 'Review last month\'s management report', 'monthly', '/reports', 2, 1, 'High', 'Reports', 'Attendance, accessories cost, pending purchases and jobs of the previous month'],
  ['manager', 'Approve last month\'s attendance & overtime', 'monthly', '/attendance', 3, 1, 'High', 'Team', 'Check attendance sheet, leave and OT before payroll'],
  ['manager', 'Send monthly PPE request to Safety', 'monthly', '/safety/ppe', 3, 1, 'High', 'Safety', 'Create the month from standard quantities, check and send the PDF to Safety'],
  ['manager', 'Approve employee tool self-audits', 'monthly', '/tool-custody', 10, 1, 'Normal', 'Tools', 'Self-audits waiting for approval; act on damaged / missing tools'],
  ['manager', 'Tools master monthly audit — save', 'monthly', '/tools-master', 25, 1, 'High', 'Tools', 'Audit every tool, enter audit date and auditor, then Save audit'],
  ['manager', 'Calibration due next month — plan', 'monthly', '/tools-master', 20, 1, 'Normal', 'Tools', 'Instruments due for calibration in the next 30 days'],
  ['manager', 'Purchase status follow-up', 'monthly', '/purchase/followup', 5, 1, 'Normal', 'Purchase', 'Follow up pending PRs / POs older than 30 days'],
  ['manager', 'Spares below minimum — raise MR', 'monthly', '/spare-parts', 8, 1, 'Normal', 'Stores', 'Check minimum stock and raise material requests'],
  ['manager', 'Pending jobs review with engineers', 'weekly', '/job-tracker', 1, 1, 'Normal', 'Maintenance', 'Overdue and high / critical jobs by department'],
  ['manager', 'ISO / IMS document review', 'quarterly', '/iso', 15, 1, 'Normal', 'ISO', 'Expired / due documents for ISO 9001, 14001, 45001'],
  ['engineer', 'Tool self-audit', 'monthly', '/tool-custody', 20, 1, 'High', 'Tools', 'Check every tool issued to you and send for approval'],
  ['engineer', 'Return overdue tools', 'weekly', '/tools-log', 5, 1, 'Normal', 'Tools', 'Temporary tools past their return date'],
  ['engineer', 'Update job tracker', 'daily', '/job-tracker', 1, 1, 'Normal', 'Maintenance', 'Update progress / close completed jobs of your shift'],
  ['engineer', 'Spare consumption entry', 'weekly', '/spare-consumption', 6, 1, 'Normal', 'Stores', 'Record spares issued / used this week'],
  ['engineer', 'Check own PPE — raise request if damaged', 'monthly', '/safety/ppe', 15, 1, 'Low', 'Safety', 'Helmet, gloves, shoes, glasses in good condition'],
];

// ── tasks ──
router.get('/', async (req, res) => {
  const audience = String(req.query.audience || 'engineer');
  if (!canSee(req, audience)) return res.status(403).json({ message: 'Manager tasks are for the Manager / Deputy Manager' });
  try { await ensureCurrent(audience); } catch (e: any) { console.error('tasks ensure:', e?.message); }
  res.json((await Task.find({ audience }).sort({ dueDate: 1 }).lean()).map(out));
});

// tell the person a task is assigned to (manual tasks); close it when done / skipped
const tellTask = (req: any, t: any) => notifyAssignment({ req, refType: 'task', refId: String(t._id), kind: 'task', toName: t.assignedTo, toEmpId: t.assignedEmpId,
  title: `Task assigned to you: ${t.title}`, body: t.description || '', link: t.audience === 'manager' ? '/tasks/manager' : '/tasks/engineer',
  priority: t.priority === 'High' ? 'High' : 'Normal', dueDate: t.dueDate || '' });
const FIELDS = ['title', 'description', 'dueDate', 'link', 'category', 'priority', 'assignedTo', 'assignedEmpId'];
const pick = (b: any) => Object.fromEntries(FIELDS.filter(k => b?.[k] !== undefined).map(k => [k, String(b[k]).trim()]));
router.post('/', async (req, res) => {
  const audience = String(req.body?.audience || '');
  if (!['manager', 'engineer'].includes(audience)) return res.status(400).json({ message: 'Audience must be manager or engineer' });
  if (!canWork(req, audience)) return res.status(403).json({ message: 'You cannot add tasks here' });
  const b: any = pick(req.body);
  if (!b.title) return res.status(400).json({ message: 'Enter the task' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.dueDate || '')) return res.status(400).json({ message: 'Select the due date' });
  if (b.priority && !['High', 'Normal', 'Low'].includes(b.priority)) b.priority = 'Normal';
  const doc = await Task.create({ ...b, audience, source: 'manual', status: 'Open', createdBy: await who(req) });
  if (b.assignedTo || b.assignedEmpId) await tellTask(req, doc);
  res.status(201).json(out(doc));
});
router.put('/:id', async (req, res) => {
  const t: any = await Task.findById(req.params.id).lean();
  if (!t) return res.status(404).json({ message: 'Task not found' });
  if (!canWork(req, t.audience)) return res.status(403).json({ message: 'Not allowed' });
  const b: any = pick(req.body);
  if (b.title === '') return res.status(400).json({ message: 'Enter the task' });
  const n: any = await Task.findByIdAndUpdate(req.params.id, { $set: b }, { new: true });
  if (n && n.status === 'Open' && (n.assignedTo || n.assignedEmpId) && (n.assignedTo !== t.assignedTo || n.assignedEmpId !== t.assignedEmpId)) await tellTask(req, n);
  res.json(out(n));
});
// complete / skip / reopen
router.post('/:id/status', async (req, res) => {
  const t: any = await Task.findById(req.params.id).lean();
  if (!t) return res.status(404).json({ message: 'Task not found' });
  if (!canWork(req, t.audience)) return res.status(403).json({ message: 'Not allowed' });
  const status = String(req.body?.status || '');
  if (!['Open', 'Completed', 'Skipped'].includes(status)) return res.status(400).json({ message: 'Bad status' });
  const remarks = String(req.body?.remarks || '').trim();
  if (status === 'Skipped' && !remarks) return res.status(400).json({ message: 'Give a reason for skipping' });
  if (status === 'Open' && !isManager(req) && t.completedBy && !t.completedBy.includes(`(${(req as any).user?.email})`)) return res.status(403).json({ message: 'Only the person who completed it or a manager can reopen it' });
  const set: any = status === 'Open' ? { status, completedAt: null, completedBy: '' } : { status, completedAt: new Date(), completedBy: await who(req), remarks };
  const n: any = await Task.findByIdAndUpdate(req.params.id, { $set: set }, { new: true });
  if (status !== 'Open') await closeFor('task', String(n._id), `Task ${status.toLowerCase()}`);
  res.json(out(n));
});
router.delete('/:id', async (req, res) => {
  const t: any = await Task.findById(req.params.id).lean();
  if (!t) return res.status(404).json({ message: 'Task not found' });
  const own = t.source === 'manual' && String(t.createdBy || '').includes(`(${(req as any).user?.email})`);
  if (!isManager(req) && !own) return res.status(403).json({ message: 'Only a manager or the person who added it can delete it' });
  await Task.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

// ── Task master (routines) — Manager / Deputy ──
const TFIELDS = ['title', 'description', 'frequency', 'dueDay', 'dueMonth', 'onceDate', 'link', 'category', 'priority', 'assignedTo', 'assignedEmpId', 'active'];
const FREQS = ['once', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly'];
function checkRoutine(b: any): string {
  if (b.title !== undefined && !String(b.title).trim()) return 'Enter the task';
  if (b.frequency !== undefined && !FREQS.includes(b.frequency)) return 'Select how often';
  if (b.frequency === 'once' && !/^\d{4}-\d{2}-\d{2}$/.test(String(b.onceDate || ''))) return 'Select the date for a one-time task';
  return '';
}
const managerOnly = (req: Request, res: any, next: any) => isManager(req) ? next() : res.status(403).json({ message: 'Only the Manager or Deputy Manager can change the task master' });
// all routines for the Manager / Deputy; engineers see the engineer ones
router.get('/routines', async (req, res) => {
  const q: any = isManager(req) ? (req.query.audience ? { audience: String(req.query.audience) } : {}) : { audience: 'engineer' };
  res.json((await TaskTemplate.find(q).sort({ frequency: 1, dueDay: 1 }).lean()).map(t => ({ ...out(t), next: periodOf(t) })));
});
router.post('/routines/standard', managerOnly, async (req, res) => {
  const audience = String(req.body?.audience || '');
  const have: any[] = await TaskTemplate.find({}).lean();
  let added = 0;
  for (const [aud, title, frequency, link, dueDay, dueMonth, priority, category, description] of STD) {
    if (audience && aud !== audience) continue;
    if (have.some(h => h.audience === aud && String(h.title).toLowerCase() === title.toLowerCase())) continue;
    await TaskTemplate.create({ audience: aud, title, frequency, link, dueDay, dueMonth, priority, category, description, createdBy: 'Standard list', startFrom: ymd(uaeNow()) });
    added++;
  }
  res.json({ added });
});
router.post('/routines', managerOnly, async (req, res) => {
  const b: any = Object.fromEntries(TFIELDS.filter(k => req.body?.[k] !== undefined).map(k => [k, req.body[k]]));
  if (!String(b.title || '').trim()) return res.status(400).json({ message: 'Enter the task' });
  const err = checkRoutine(b); if (err) return res.status(400).json({ message: err });
  const audience = String(req.body?.audience || '');
  if (!['manager', 'engineer'].includes(audience)) return res.status(400).json({ message: 'Select Manager tasks or Engineer tasks' });
  const doc: any = await TaskTemplate.create({ ...b, audience, createdBy: await who(req), startFrom: ymd(uaeNow()) });
  try { if (doc.active !== false) await ensureOne(doc.toObject ? doc.toObject() : doc); } catch { /* shows on next load */ }   // reflects in the task list straight away
  res.status(201).json(out(doc));
});
router.put('/routines/:id', managerOnly, async (req, res) => {
  const b: any = Object.fromEntries(TFIELDS.filter(k => req.body?.[k] !== undefined).map(k => [k, req.body[k]]));
  if (req.body?.audience && ['manager', 'engineer'].includes(req.body.audience)) b.audience = req.body.audience;
  const prev: any = await TaskTemplate.findById(req.params.id).lean();
  if (!prev) return res.status(404).json({ message: 'Routine not found' });
  const err = checkRoutine({ ...prev, ...b }); if (err) return res.status(400).json({ message: err });
  const doc: any = await TaskTemplate.findByIdAndUpdate(req.params.id, { $set: b }, { new: true, runValidators: true });
  // keep this period's open task in line with the master
  const t: any = doc.toObject ? doc.toObject() : doc; const p = periodOf(t);
  const cur: any = (await Task.findOne({ templateId: String(t._id), period: p.period }).lean())
    || (prev.frequency !== t.frequency ? await Task.findOne({ templateId: String(t._id), period: periodOf(prev).period, status: 'Open' }).lean() : null);
  if (cur && cur.status === 'Open') {
    if (t.active === false) await Task.findByIdAndDelete(String(cur._id));
    else await Task.findByIdAndUpdate(String(cur._id), { $set: { title: t.title, description: t.description, dueDate: p.due, period: p.period, link: t.link, category: t.category, priority: t.priority,
      assignedTo: t.assignedTo, assignedEmpId: t.assignedEmpId, audience: t.audience, frequency: t.frequency } });
  } else if (!cur && t.active !== false) { try { await ensureOne(t); } catch { /* next load */ } }
  res.json(out(doc));
});
router.delete('/routines/:id', managerOnly, async (req, res) => {
  const doc = await TaskTemplate.findByIdAndDelete(req.params.id);
  if (!doc) return res.status(404).json({ message: 'Routine not found' });
  // open tasks of it are removed; completed ones stay in the completed list
  const open: any[] = await Task.find({ templateId: req.params.id, status: 'Open' }).lean();
  for (const o of open) await Task.findByIdAndDelete(String(o._id));
  res.json({ message: 'Deleted (completed tasks stay in the completed list)' });
});

export default router;

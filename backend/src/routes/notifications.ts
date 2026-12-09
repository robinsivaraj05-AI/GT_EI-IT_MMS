import { Router, Request, Response } from 'express';
import mongoose from 'mongoose';
import Notification from '../models/Notification';
import User from '../models/User';
import { actor } from '../services/notify';
import { logActivity } from '../middleware/activityLog';
import { teamRequests } from '../services/teamRequests';

// /api/notifications
//  everyone:          GET /mine, GET /summary, POST /:id/read, POST /read-all, POST /:id/ack
//  Manager / Deputy:  GET /board, GET /recipients, POST /send, POST /:id/remind, DELETE /:id
const router = Router();
const me = (req: Request) => String((req as any).user?.id || '');
const isMgr = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
const str = (v: unknown, max = 300) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
const all = async (q: any = {}) => { const r: any = Notification.find(q); return (typeof r?.lean === 'function' ? await r.lean() : await r) as any[]; };
const ACK_HOURS: Record<string, number> = { Urgent: 4, High: 12, Normal: 24 };
// time by which it should be acknowledged, and whether that has passed
const ackDue = (n: any) => new Date(new Date(n.remindedAt || n.sentAt || n.createdAt).getTime() + (ACK_HOURS[n.priority] || 24) * 3600_000);
const out = (n: any) => {
  const o = n.toObject ? n.toObject() : n;
  const waiting = o.requireAck && !o.ackAt && !o.closedAt;
  const status = o.ackAt ? 'acknowledged' : o.closedAt ? 'closed' : o.readAt ? 'read' : 'unread';
  return { ...o, id: String(o._id), status, ackDueAt: waiting ? ackDue(o) : null, overdue: waiting && ackDue(o).getTime() < Date.now() };
};
const newest = (a: any, b: any) => String(b.sentAt || b.createdAt).localeCompare(String(a.sentAt || a.createdAt));
const who = (req: Request) => { const u: any = (req as any).user || {}; return { userId: String(u.id || ''), role: u.role, userName: `${u.name || ''} (${u.email || ''})`, module: 'Notifications' }; };

router.get('/mine', async (req: Request, res: Response) => {
  const rows = (await all({ toUserId: me(req) })).sort(newest).slice(0, 300);
  res.json(rows.map(out));
});

// for the bell and the menu badge
router.get('/summary', async (req: Request, res: Response) => {
  const mine = (await all({ toUserId: me(req) })).map(out);
  const unread = mine.filter(n => n.status === 'unread').length;
  const toAck = mine.filter(n => n.requireAck && !n.ackAt && !n.closedAt).length;
  const latest = mine.filter(n => n.status === 'unread' || (n.requireAck && !n.ackAt && !n.closedAt)).sort(newest).slice(0, 8)
    .map(n => ({ id: n.id, title: n.title, body: n.body.slice(0, 140), kind: n.kind, priority: n.priority, sentAt: n.sentAt, status: n.status, link: n.link, overdue: n.overdue }));
  let team: any = undefined;
  if (isMgr(req)) {
    const rows = (await all({})).map(out).filter(n => n.toUserId !== me(req));
    team = { waiting: rows.filter(n => n.requireAck && !n.ackAt && !n.closedAt).length, overdue: rows.filter(n => n.overdue).length, noLogin: rows.filter(n => !n.toUserId && !n.closedAt && !n.ackAt).length };
  }
  // Manager / Deputy: requests from the team waiting for them (live from each module). A gate pass whose approval
  // notification is still unread is already counted in `unread`, so it is not counted twice.
  let requests = 0, requestsAll = 0;
  if (isMgr(req)) {
    const unreadRefs = new Set(mine.filter(n => n.status === 'unread' && n.refType === 'service-order').map(n => n.refId));
    const all = await teamRequests((req as any).user?.role);
    requestsAll = all.length;   // shown on the Team requests tab and in the bell
    requests = all.filter(r => !(r.type === 'gatepass' && unreadRefs.has(r.refId))).length;   // added to the badge total
  }
  res.json({ unread, toAck, latest, team, requests, requestsAll, total: toAck + (unread - mine.filter(n => n.status === 'unread' && n.requireAck).length) + requests });
});

const own = async (req: Request, res: Response) => {
  if (!mongoose.isValidObjectId(req.params.id)) { res.status(404).json({ message: 'Notification not found' }); return null; }
  const n: any = await Notification.findById(req.params.id).lean();
  if (!n) { res.status(404).json({ message: 'Notification not found' }); return null; }
  if (n.toUserId !== me(req)) { res.status(403).json({ message: 'This notification is for someone else' }); return null; }
  return n;
};
router.post('/:id/read', async (req: Request, res: Response) => {
  const n = await own(req, res); if (!n) return;
  if (n.readAt) return res.json(out(n));
  res.json(out(await Notification.findByIdAndUpdate(n._id, { $set: { readAt: new Date() } }, { new: true })));
});
router.post('/read-all', async (req: Request, res: Response) => {
  const rows = (await all({ toUserId: me(req) })).filter(n => !n.readAt);
  for (const n of rows) await Notification.findByIdAndUpdate(n._id, { $set: { readAt: new Date() } });
  res.json({ ok: true, count: rows.length });
});
router.post('/:id/ack', async (req: Request, res: Response) => {
  const n = await own(req, res); if (!n) return;
  if (n.ackAt) return res.json(out(n));
  if (n.refType === 'shift-handover') return res.status(400).json({ message: 'Open the shift handover, tick the jobs you take over and press Accept' });
  const now = new Date(), note = str(req.body?.note, 500);
  const u = await Notification.findByIdAndUpdate(n._id, { $set: { ackAt: now, readAt: n.readAt || now, ackNote: note } }, { new: true });
  logActivity({ ...who(req), action: 'Acknowledged', item: n.title, details: note, path: req.originalUrl, method: 'POST' });
  res.json(out(u));
});

// ── Manager / Deputy ──
router.use((req: Request, res: Response, next) => { if (!isMgr(req)) return res.status(403).json({ message: 'Only the Manager / Deputy Manager can do this' }); next(); });

// requests raised by the team, waiting for the Manager / Deputy (gate pass, material, tools, PPE, budget)
router.get('/requests', async (req: Request, res: Response) => res.json(await teamRequests((req as any).user?.role)));

router.get('/board', async (req: Request, res: Response) => {
  const days = Math.min(365, Math.max(1, Number(req.query.days) || 60));
  const since = Date.now() - days * 86400_000;
  const rows = (await all({})).filter(n => new Date(n.sentAt || n.createdAt).getTime() >= since || (n.requireAck && !n.ackAt && !n.closedAt)).sort(newest).slice(0, 2000);
  res.json(rows.map(out));
});
router.get('/recipients', async (_req: Request, res: Response) => {
  const r: any = User.find({}); const users: any[] = typeof r?.lean === 'function' ? await r.lean() : await r;
  res.json(users.filter(u => u.isActive !== false && u.role !== 'guest' && !u.isSuperAdmin).map(u => ({ id: String(u._id), name: u.name, role: u.role, employeeId: u.employeeId || '' }))
    .sort((a, b) => a.name.localeCompare(b.name)));
});
router.post('/send', async (req: Request, res: Response) => {
  const b = req.body || {}, title = str(b.title, 200), body = str(b.body, 1500);
  if (!title) return res.status(400).json({ message: 'Enter the subject' });
  const ids: string[] = Array.isArray(b.to) ? [...new Set(b.to.map((x: unknown) => String(x)))] as string[] : [];
  const r: any = User.find({}); const users: any[] = typeof r?.lean === 'function' ? await r.lean() : await r;
  const to = users.filter(u => u.isActive !== false && ids.includes(String(u._id)));
  if (!to.length) return res.status(400).json({ message: 'Select at least one person' });
  const batchId = String(new mongoose.Types.ObjectId()), from = actor(req), now = new Date();
  const priority = ['Urgent', 'High'].includes(b.priority) ? b.priority : 'Normal';
  const due = /^\d{4}-\d{2}-\d{2}$/.test(String(b.dueDate || '')) ? String(b.dueDate) : '';
  const made = [];
  for (const u of to) made.push(await Notification.create({ toUserId: String(u._id), toName: u.name, toEmpId: u.employeeId || '', kind: 'message', title, body, link: str(b.link, 120),
    priority, dueDate: due, requireAck: b.requireAck !== false, batchId, sentAt: now, ...from }));
  logActivity({ ...who(req), action: 'Message sent', item: title, details: `to ${to.map(u => u.name).join(', ')}`, path: req.originalUrl, method: 'POST' });
  res.status(201).json(made.map(out));
});
router.post('/:id/remind', async (req: Request, res: Response) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Notification not found' });
  const n: any = await Notification.findById(req.params.id).lean();
  if (!n) return res.status(404).json({ message: 'Notification not found' });
  if (n.ackAt || n.closedAt) return res.status(400).json({ message: 'Already acknowledged / closed' });
  const now = new Date();   // back to the top of their list, unread
  res.json(out(await Notification.findByIdAndUpdate(n._id, { $set: { remindCount: (n.remindCount || 0) + 1, remindedAt: now, sentAt: now, readAt: null } }, { new: true })));
});
router.delete('/:id', async (req: Request, res: Response) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ message: 'Notification not found' });
  const n: any = await Notification.findByIdAndDelete(req.params.id);
  if (!n) return res.status(404).json({ message: 'Notification not found' });
  logActivity({ ...who(req), action: 'Notification withdrawn', item: `${n.title} — ${n.toName}`, path: req.originalUrl, method: 'DELETE' });
  res.json({ ok: true });
});

export default router;

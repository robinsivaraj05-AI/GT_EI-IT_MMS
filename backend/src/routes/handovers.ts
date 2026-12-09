import { Router, Request, Response } from 'express';
import mongoose from 'mongoose';
import ShiftHandover from '../models/ShiftHandover';
import PendingJob from '../models/PendingJob';
import User from '../models/User';
import Notification from '../models/Notification';
import { notifyAssignment, closeFor } from '../services/notify';
import { logActivity } from '../middleware/activityLog';

// /api/handovers — shift handover between engineers.
//  GET  /                list (everyone: all handovers; the register is the record of who took over what)
//  GET  /open-jobs       open jobs for a new handover (own ones first)
//  GET  /people          logins to hand over to
//  POST /                outgoing engineer hands over → incoming engineer is notified
//  PUT  /:id             outgoing engineer corrects a pending / returned handover and sends it again
//  POST /:id/accept      incoming engineer: { jobs: [{ refId, takeOver, incomingNote }], note } → taken-over jobs move to them
//  POST /:id/return      incoming engineer: { note } — a question back to the outgoing engineer
//  POST /:id/cancel      outgoing engineer or Manager / Deputy, while not accepted
//  DELETE /:id           Manager / Deputy
const router = Router();
const str = (v: unknown, max = 300) => String(v ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim().slice(0, max);
const me = (req: Request) => String((req as any).user?.id || '');
const myName = (req: Request) => { const u: any = (req as any).user || {}; return String(u.name || u.email || 'user'); };
const isMgr = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
const list = async (M: any, q: any = {}) => { const r: any = M.find(q); return (typeof r?.lean === 'function' ? await r.lean() : await r) as any[]; };
const DONE = ['Completed', 'Cancelled'];
const SHIFTS = ['A', 'B', 'C', 'G'];
const day = (v: unknown) => { const s = str(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : new Date().toISOString().slice(0, 10); };
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/\b(mr|mrs|ms|miss|dr|eng|engr)\b\.?/g, '').replace(/[^a-z0-9]/g, '');
const audit = (req: Request, action: string, item: string, details = '') => {
  const u: any = (req as any).user || {};
  logActivity({ userId: me(req), role: u.role, userName: `${u.name || ''} (${u.email || ''})`, module: 'Shift Handover', action, item, details, path: req.originalUrl, method: req.method });
};
const out = (d: any, req: Request) => {
  const o = d.toObject ? d.toObject() : d;
  return { ...o, id: String(o._id), mineOut: o.fromUserId === me(req), mineIn: o.toUserId === me(req) };
};
async function nextNo() {
  const prefix = `HO-${new Date().getFullYear()}-`;
  const rows = await list(ShiftHandover, { handoverNo: new RegExp(`^${prefix}`) });
  return prefix + String(rows.reduce((m, r) => Math.max(m, Number(String(r.handoverNo).slice(prefix.length)) || 0), 0) + 1).padStart(4, '0');
}
async function load(req: Request, res: Response) {
  if (!mongoose.isValidObjectId(req.params.id)) { res.status(404).json({ message: 'Handover not found' }); return null; }
  const d: any = await ShiftHandover.findById(req.params.id).lean();
  if (!d) { res.status(404).json({ message: 'Handover not found' }); return null; }
  return d;
}
const save = (d: any, set: any) => ShiftHandover.findByIdAndUpdate(d._id, { $set: set }, { new: true });
const tell = (req: Request, d: any, again = false) => notifyAssignment({
  req, refType: 'shift-handover', refId: String(d._id), kind: 'handover', toName: d.toName, toUserId: d.toUserId,
  title: `Shift handover ${d.handoverNo} from ${d.fromName}${again ? ' (sent again)' : ''}`,
  body: `Shift ${d.shift} · ${d.date} · ${d.jobs.length} open job${d.jobs.length === 1 ? '' : 's'}${d.safety ? ` · Safety: ${d.safety}` : ''}`.slice(0, 600),
  link: `/handover?open=${encodeURIComponent(d.handoverNo)}`, priority: d.jobs.some((j: any) => j.priority === 'Critical') || d.safety ? 'High' : 'Normal',
});

// open jobs (not completed / cancelled), the caller's own first
async function openJobs(req: Request) {
  const mine = norm(myName(req));
  return (await list(PendingJob)).filter(j => !DONE.includes(j.status))
    .map(j => ({ refId: String(j._id), jobId: j.jobId || '', asset: j.asset || '', description: j.description || '', priority: j.priority || 'Medium',
      status: j.status || 'Open', inCharge: j.completedBy || '', dueDate: j.dueDate || '', mine: !!mine && norm(j.completedBy) === mine }))
    .sort((a, b) => Number(b.mine) - Number(a.mine) || a.jobId.localeCompare(b.jobId));
}
// the jobs chosen by the outgoing engineer, taken from the live job list (with their note)
async function pickJobs(req: Request, raw: unknown) {
  const want = new Map<string, string>((Array.isArray(raw) ? raw : []).slice(0, 200).map((x: any) => [str(x?.refId, 40), str(x?.note, 500)]));
  return (await openJobs(req)).filter(j => want.has(j.refId))
    .map(j => ({ refId: j.refId, jobId: j.jobId, asset: j.asset, description: j.description, priority: j.priority, status: j.status, inCharge: j.inCharge, note: want.get(j.refId) || '', takeOver: false, incomingNote: '' }));
}
function body(b: any) {
  return { date: day(b?.date), shift: SHIFTS.includes(b?.shift) ? b.shift : 'A', plantStatus: str(b?.plantStatus, 1500), safety: str(b?.safety, 1500), notes: str(b?.notes, 1500) };
}

router.get('/', async (req: Request, res: Response) => {
  const rows = (await list(ShiftHandover)).sort((a, b) => String(b.sentAt || b.createdAt).localeCompare(String(a.sentAt || a.createdAt))).slice(0, 500);
  res.json(rows.map(d => out(d, req)));
});
router.get('/open-jobs', async (req: Request, res: Response) => res.json(await openJobs(req)));
router.get('/people', async (req: Request, res: Response) => {
  const users = (await list(User)).filter((u: any) => u.isActive !== false && !['guest'].includes(u.role) && !u.isSuperAdmin && String(u._id) !== me(req));
  res.json(users.map((u: any) => ({ id: String(u._id), name: u.name, role: u.role, empId: u.employeeId || '' })).sort((a, b) => a.name.localeCompare(b.name)));
});

router.post('/', async (req: Request, res: Response) => {
  const b = req.body || {};
  const to: any = (await list(User)).find((u: any) => String(u._id) === str(b?.toUserId, 40));
  if (!to || to.isActive === false) return res.status(400).json({ message: 'Choose the incoming engineer' });
  if (String(to._id) === me(req)) return res.status(400).json({ message: 'You cannot hand over to yourself' });
  const jobs = await pickJobs(req, b.jobs);
  const h = body(b);
  if (!jobs.length && !h.notes && !h.plantStatus && !h.safety) return res.status(400).json({ message: 'Add at least one job or a note' });
  const now = new Date();
  const d: any = await (ShiftHandover as any).create({ ...h, jobs, handoverNo: await nextNo(), fromUserId: me(req), fromName: myName(req),
    toUserId: String(to._id), toName: to.name, toEmpId: to.employeeId || '', status: 'pending', sentAt: now,
    history: [{ at: now, by: myName(req), action: `Handed over to ${to.name}`, note: `${jobs.length} job(s)` }] });
  await tell(req, d);
  audit(req, 'Handed over', d.handoverNo, `to ${to.name} · ${jobs.length} job(s)`);
  res.status(201).json(out(d, req));
});

router.put('/:id', async (req: Request, res: Response) => {
  const d = await load(req, res); if (!d) return;
  if (d.fromUserId !== me(req) && !isMgr(req)) return res.status(403).json({ message: 'Only the person who handed over can change it' });
  if (!['pending', 'returned'].includes(d.status)) return res.status(400).json({ message: `Already ${d.status}` });
  const jobs = await pickJobs(req, req.body?.jobs);
  const now = new Date();
  const u: any = await save(d, { ...body(req.body), jobs, status: 'pending', sentAt: now, returnedAt: null,
    history: [...(d.history || []), { at: now, by: myName(req), action: d.status === 'returned' ? 'Answered and sent again' : 'Corrected and sent again', note: str(req.body?.reply, 500) }] });
  await tell(req, u, true);
  res.json(out(u, req));
});

router.post('/:id/accept', async (req: Request, res: Response) => {
  const d = await load(req, res); if (!d) return;
  if (d.toUserId !== me(req)) return res.status(403).json({ message: `Only ${d.toName} can accept this handover` });
  if (d.status !== 'pending') return res.status(400).json({ message: `This handover is ${d.status}` });
  const pick = new Map<string, any>((Array.isArray(req.body?.jobs) ? req.body.jobs : []).map((x: any) => [str(x?.refId, 40), x]));
  const now = new Date(), name = d.toName, note = str(req.body?.note, 800);
  const jobs = d.jobs.map((j: any) => { const x = pick.get(j.refId); return { ...j, takeOver: x ? x.takeOver !== false : true, incomingNote: str(x?.incomingNote, 500) }; });
  let moved = 0;
  for (const j of jobs.filter((j: any) => j.takeOver)) {
    const job: any = mongoose.isValidObjectId(j.refId) ? await PendingJob.findById(j.refId).lean() : null;
    if (!job || DONE.includes(job.status)) continue;   // finished meanwhile — nothing to take over
    const set: any = { completedBy: name, takenOverFrom: job.completedBy || d.fromName, takenOverAt: now, handoverNo: d.handoverNo };
    if (j.incomingNote) set.remarks = [job.remarks, `${d.handoverNo}: ${j.incomingNote}`].filter(Boolean).join(' | ').slice(0, 1000);
    await PendingJob.findByIdAndUpdate(j.refId, { $set: set });
    await closeFor('pending-job', j.refId, `Taken over by ${name} at handover ${d.handoverNo}`);
    moved++;
  }
  const u: any = await save(d, { jobs, status: 'accepted', acceptedAt: now, acceptNote: note,
    history: [...(d.history || []), { at: now, by: name, action: `Accepted — took over ${moved} of ${jobs.length} job(s)`, note }] });
  // the handover notification counts as acknowledged; the outgoing engineer is told
  for (const n of (await list(Notification, { refType: 'shift-handover', refId: String(d._id) })).filter(n => !n.ackAt && !n.closedAt))
    await Notification.findByIdAndUpdate(n._id, { $set: { ackAt: now, readAt: n.readAt || now, ackNote: note || `Accepted — took over ${moved} job(s)` } });
  if (d.fromUserId) await (Notification as any).create({ toUserId: d.fromUserId, toName: d.fromName, kind: 'handover', requireAck: false, refType: 'shift-handover-reply', refId: String(d._id),
    title: `${name} accepted your handover ${d.handoverNo}`, body: `Took over ${moved} of ${jobs.length} job(s)${note ? ` — “${note}”` : ''}`, link: `/handover?open=${encodeURIComponent(d.handoverNo)}`,
    priority: 'Normal', fromUserId: me(req), fromName: name, sentAt: now });
  audit(req, 'Accepted handover', d.handoverNo, `took over ${moved} of ${jobs.length} job(s)`);
  res.json(out(u, req));
});

router.post('/:id/return', async (req: Request, res: Response) => {
  const d = await load(req, res); if (!d) return;
  if (d.toUserId !== me(req)) return res.status(403).json({ message: `Only ${d.toName} can return this handover` });
  if (d.status !== 'pending') return res.status(400).json({ message: `This handover is ${d.status}` });
  const note = str(req.body?.note, 800); if (!note) return res.status(400).json({ message: 'Write what is unclear or missing' });
  const now = new Date();
  const u: any = await save(d, { status: 'returned', returnedAt: now, returnNote: note, history: [...(d.history || []), { at: now, by: d.toName, action: 'Returned with a query', note }] });
  await closeFor('shift-handover', String(d._id), 'Returned with a query');
  if (d.fromUserId) await (Notification as any).create({ toUserId: d.fromUserId, toName: d.fromName, kind: 'handover', requireAck: true, refType: 'shift-handover-reply', refId: String(d._id),
    title: `${d.toName} has a query on handover ${d.handoverNo}`, body: note, link: `/handover?open=${encodeURIComponent(d.handoverNo)}`, priority: 'High', fromUserId: me(req), fromName: d.toName, sentAt: now });
  audit(req, 'Returned handover', d.handoverNo, note);
  res.json(out(u, req));
});

router.post('/:id/cancel', async (req: Request, res: Response) => {
  const d = await load(req, res); if (!d) return;
  if (d.fromUserId !== me(req) && !isMgr(req)) return res.status(403).json({ message: 'Only the person who handed over, or the Manager / Deputy, can cancel' });
  if (!['pending', 'returned'].includes(d.status)) return res.status(400).json({ message: `This handover is ${d.status}` });
  const now = new Date(), note = str(req.body?.note, 300);
  const u: any = await save(d, { status: 'cancelled', history: [...(d.history || []), { at: now, by: myName(req), action: 'Cancelled', note }] });
  await closeFor('shift-handover', String(d._id), 'Handover cancelled');
  await closeFor('shift-handover-reply', String(d._id), 'Handover cancelled');
  audit(req, 'Cancelled handover', d.handoverNo, note);
  res.json(out(u, req));
});

router.delete('/:id', async (req: Request, res: Response) => {
  if (!isMgr(req)) return res.status(403).json({ message: 'Only the Manager / Deputy Manager can delete a handover' });
  const d = await load(req, res); if (!d) return;
  await ShiftHandover.findByIdAndDelete(d._id);
  await closeFor('shift-handover', String(d._id), 'Handover deleted');
  await closeFor('shift-handover-reply', String(d._id), 'Handover deleted');
  audit(req, 'Deleted handover', d.handoverNo);
  res.json({ ok: true });
});

export default router;

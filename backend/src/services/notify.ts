import Notification from '../models/Notification';
import User from '../models/User';
import Employee from '../models/Employee';

// Who gets it: the name / employee id on a job or task is matched to a login —
// employee id first (Employee list → login with that employee id), then the name (ignoring Mr./Ms., dots, spaces, case).
const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/\b(mr|mrs|ms|miss|dr|eng|engr)\b\.?/g, '').replace(/[^a-z0-9]/g, '');
const all = async (M: any, q: any = {}) => { const r: any = M.find(q); return typeof r?.lean === 'function' ? await r.lean() : await r; };

export interface Recipient { userId: string; name: string; empId: string }
export async function findRecipient(name: string, empId = '', userId = ''): Promise<Recipient | null> {
  const n = norm(name); if (!n && !empId && !userId) return null;
  const users: any[] = (await all(User)).filter((u: any) => u.isActive !== false);
  const byId = userId && users.find(x => String(x._id) === userId);
  if (byId) return { userId, name: byId.name, empId: String(byId.employeeId || '') };
  const emps: any[] = await all(Employee);
  const emp = emps.find(e => (empId && e.empId === empId)) || emps.find(e => n && norm(e.name) === n);
  const eid = empId || emp?.empId || '';
  const u = users.find(x => eid && String(x.employeeId || '') === eid) || users.find(x => n && norm(x.name) === n);
  if (u) return { userId: String(u._id), name: u.name, empId: String(u.employeeId || eid) };
  return { userId: '', name: emp?.name || name, empId: eid };   // no login: stays on the board so the Manager can tell them directly
}
export const actor = (req: any) => ({ fromUserId: String(req?.user?.id || ''), fromName: String(req?.user?.name || req?.user?.email || 'MMS') });

// Assignment of a job / task / follow-up / approval: one open notification per record and person
// (an edit updates it instead of sending again). Reassigning closes the earlier person's notification.
export async function notifyAssignment(o: {
  req: any; refType: string; refId: string; kind: 'job' | 'task' | 'followup' | 'approval' | 'handover'; toName: string; toEmpId?: string; toUserId?: string;
  title: string; body?: string; link?: string; priority?: string; dueDate?: string; requireAck?: boolean;
}) {
  try {
    const r = await findRecipient(o.toName, o.toEmpId || '', o.toUserId || '');
    if (!r) return null;
    const from = actor(o.req);
    if (r.userId && r.userId === from.fromUserId) return null;   // assigned to yourself — nothing to tell
    const open: any[] = await all(Notification, { refType: o.refType, refId: o.refId });
    for (const x of open.filter((x: any) => !x.closedAt && !x.ackAt && (x.toUserId || x.toName) !== (r.userId || r.name)))
      if (o.kind !== 'approval') await Notification.findByIdAndUpdate(x._id, { $set: { closedAt: new Date(), closedNote: `Reassigned to ${r.name}` } });
    const mine = open.find((x: any) => (x.toUserId || x.toName) === (r.userId || r.name) && !x.closedAt && !x.ackAt);
    const prio = ['Urgent', 'High'].includes(String(o.priority)) ? String(o.priority) : /critical|urgent/i.test(String(o.priority)) ? 'Urgent' : 'Normal';
    const data = { toUserId: r.userId, toName: r.name, toEmpId: r.empId, kind: o.kind, title: o.title.slice(0, 200), body: String(o.body || '').slice(0, 1500),
      link: o.link || '', refType: o.refType, refId: o.refId, priority: prio, dueDate: o.dueDate || '', requireAck: o.requireAck !== false, ...from };
    if (mine) return Notification.findByIdAndUpdate(mine._id, { $set: { ...data, sentAt: new Date() } }, { new: true });
    return (Notification as any).create({ ...data, sentAt: new Date() });
  } catch (e: any) { console.error('notify:', e?.message); return null; }
}
// The record is finished (job completed, task done, gate pass decided): open notifications no longer need an acknowledgement
export async function closeFor(refType: string, refId: string, note: string) {
  try {
    const open: any[] = await all(Notification, { refType, refId });
    for (const x of open.filter((x: any) => !x.closedAt && !x.ackAt)) await Notification.findByIdAndUpdate(x._id, { $set: { closedAt: new Date(), closedNote: note } });
  } catch (e: any) { console.error('notify close:', e?.message); }
}
// Tell every Manager / Deputy (e.g. a gate pass waiting for approval)
export async function notifyApprovers(o: { req: any; refType: string; refId: string; title: string; body?: string; link?: string; priority?: string }) {
  try {
    const users: any[] = (await all(User)).filter((u: any) => u.isActive !== false && ['manager', 'deputy_manager'].includes(u.role));
    for (const u of users) await notifyAssignment({ ...o, kind: 'approval', toName: u.name, toUserId: String(u._id), requireAck: false });
  } catch (e: any) { console.error('notify approvers:', e?.message); }
}

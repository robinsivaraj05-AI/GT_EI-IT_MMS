import { Router, Request } from 'express';
import nodemailer from 'nodemailer';
import mongoose from 'mongoose';
import { PpeItem, PpeRequest, PpeSetting, PpeIndividual, PpeStockTxn } from '../models/Ppe';
import User from '../models/User';
import { createRfq } from './safetyStock';

// /api/ppe — PPE master list, monthly / project PPE requests to the Safety team
const router = Router();
const out = (d: any) => { const o = d?.toObject ? d.toObject() : d; return { ...o, id: String(o._id) }; };
const isManager = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
const managerOnly = (req: Request, res: any, next: any) => isManager(req) ? next() : res.status(403).json({ message: 'Only the Manager or Deputy Manager can change PPE requests' });
async function who(req: Request): Promise<string> {
  const u = (req as any).user || {};
  if (u.name) return `${u.name} (${u.email})`;
  try { const x: any = await User.findById(u.id); return x ? `${x.name} (${x.email})` : 'Unknown'; } catch { return 'Unknown'; }
}
const pick = (b: any, keys: string[]) => Object.fromEntries(keys.filter(k => b?.[k] !== undefined).map(k => [k, b[k]]));

// Standard E&I PPE (electrical work, hot climate) — loaded with "Load standard list"
export const STANDARD_PPE = [
  ['Head', 'Safety helmet with chin strap', 'Non-conductive, Class E / EN 50365 (1000 V)', 'Nos', '', 1, 24, 1, 'project'],
  ['Eye & face', 'Safety glasses — clear, anti-fog', 'EN 166 / ANSI Z87.1', 'Nos', '', 1, 3, 1, 'project'],
  ['Eye & face', 'Safety glasses — tinted (outdoor)', 'EN 172, UV protection', 'Nos', '', 1, 6, 0, 'none'],
  ['Arc flash', 'Arc flash face shield with hard hat', 'Min. 8 cal/cm², IEC 61482', 'Nos', '', 1, 0, 0, 'none'],
  ['Arc flash', 'Arc flash suit kit (jacket, trouser, hood)', 'PPE Cat 2 / 8 cal/cm², NFPA 70E', 'Set', '', 1, 0, 0, 'none'],
  ['Hand', 'Electrical insulating gloves Class 0', '1000 V AC, IEC 60903 / EN 60903', 'Pair', 'glove', 1, 6, 1, 'project'],
  ['Hand', 'Leather protector over-gloves', 'For insulating gloves, EN 60903', 'Pair', 'glove', 1, 6, 1, 'project'],
  ['Hand', 'General work gloves — cotton / knitted', 'EN 388, free size', 'Pair', '', 4, 1, 1, 'week'],
  ['Hand', 'Cut-resistant gloves', 'EN 388 level C', 'Pair', '', 1, 1, 1, 'month'],
  ['Foot', 'Safety shoes — electrical hazard (EH)', 'EN ISO 20345 S1P / ASTM F2413 EH', 'Pair', 'shoe', 1, 12, 1, 'project'],
  ['Body', 'FR coverall (flame resistant)', 'IEC 61482-2 / NFPA 2112, cotton', 'Nos', 'coverall', 2, 6, 2, 'project'],
  ['Body', 'High-visibility reflective vest', 'EN ISO 20471 Class 2', 'Nos', '', 1, 6, 1, 'project'],
  ['Hearing', 'Ear plugs — disposable', 'SNR ≥ 30 dB', 'Pair', '', 20, 1, 1, 'day'],
  ['Hearing', 'Ear muffs', 'SNR ≥ 27 dB, EN 352-1', 'Nos', '', 1, 12, 0, 'none'],
  ['Respiratory', 'Dust mask', 'FFP2 / N95', 'Nos', '', 10, 1, 1, 'day'],
  ['Fall protection', 'Full body harness with double lanyard', 'EN 361 / EN 355, shock absorber', 'Set', '', 1, 0, 0, 'none'],
  ['Other', 'Personal LOTO padlock with tag', 'Non-conductive body, keyed different', 'Set', '', 1, 24, 1, 'project'],
  ['Heat stress', 'Cooling towel / neck sun cover', 'Hot weather work', 'Nos', '', 1, 3, 1, 'project'],
  ['Heat stress', 'Sunscreen SPF 50', '100 ml tube', 'Nos', '', 1, 1, 1, 'month'],
] as const;

// ── master list ──
const ITEM_FIELDS = ['name', 'category', 'spec', 'unit', 'sized', 'sizeType', 'qtyPerIssue', 'everyMonths', 'projectQty', 'projectPer', 'active', 'sortOrder', 'minStock', 'remarks'];
// One-time fix: cotton / cut-resistant gloves from the first standard list asked for a glove size — they are free size
async function freeSizeGlovesOnce() {
  if (await PpeSetting.findOne({ key: 'fix-free-size-gloves' }).lean()) return;
  for (const name of ['General work gloves — cotton / knitted', 'Cut-resistant gloves']) {
    const it: any = await PpeItem.findOne({ name, sizeType: 'glove' }).lean();
    if (it) await PpeItem.findByIdAndUpdate(String(it._id), { $set: { sizeType: '', sized: false } });
  }
  await PpeSetting.create({ key: 'fix-free-size-gloves', value: true });
}
router.get('/items', async (_req, res) => {
  try { await freeSizeGlovesOnce(); } catch { /* not critical */ }
  res.json((await PpeItem.find().sort({ sortOrder: 1, name: 1 }).lean()).map(out));
});
router.post('/items/standard', managerOnly, async (_req, res) => {
  const have: any[] = await PpeItem.find().lean();
  const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  let added = 0, n = have.length;
  for (const [category, name, spec, unit, sizeType, qtyPerIssue, everyMonths, projectQty, projectPer] of STANDARD_PPE) {
    if (have.some(h => key(h.name) === key(name))) continue;
    await PpeItem.create({ category, name, spec, unit, sized: !!sizeType, sizeType, qtyPerIssue, everyMonths, projectQty, projectPer, sortOrder: ++n });
    added++;
  }
  res.json({ added, items: (await PpeItem.find().sort({ sortOrder: 1, name: 1 }).lean()).map(out) });
});
router.post('/items', managerOnly, async (req, res) => {
  const b: any = pick(req.body, ITEM_FIELDS);
  if (!String(b.name || '').trim()) return res.status(400).json({ message: 'Enter the PPE item name' });
  if (b.sortOrder === undefined) b.sortOrder = (await PpeItem.countDocuments({})) + 1;
  res.status(201).json(out(await PpeItem.create(b)));
});
router.put('/items/:id', managerOnly, async (req, res) => {
  const doc = await PpeItem.findByIdAndUpdate(req.params.id, { $set: pick(req.body, ITEM_FIELDS) }, { new: true, runValidators: true });
  if (!doc) return res.status(404).json({ message: 'Item not found' });
  res.json(out(doc));
});
router.delete('/items/:id', managerOnly, async (req, res) => {
  const doc = await PpeItem.findByIdAndDelete(req.params.id);
  if (!doc) return res.status(404).json({ message: 'Item not found' });
  res.json({ message: 'Deleted (old requests keep their copy of the item)' });
});

// ── requests ──
const REQ_FIELDS = ['type', 'month', 'items', 'lines', 'project', 'projLines', 'notes'];
router.get('/requests', async (_req, res) => {
  res.json((await PpeRequest.find().sort({ createdAt: -1 }).lean()).map(out));
});
async function nextNo(): Promise<string> {
  const year = new Date().getFullYear();
  const rows: any[] = await PpeRequest.find({ requestNo: new RegExp(`^PPE-${year}-`) }).lean();
  const n = Math.max(0, ...rows.map(r => parseInt(String(r.requestNo).split('-')[2]) || 0)) + 1;
  return `PPE-${year}-${String(n).padStart(3, '0')}`;
}
function validate(b: any): string {
  if (!['Monthly', 'Project'].includes(b.type)) return 'Type must be Monthly or Project';
  if (b.type === 'Monthly' && !/^\d{4}-\d{2}$/.test(String(b.month || ''))) return 'Select the month';
  if (b.type === 'Project') {
    if (!String(b.project?.name || '').trim()) return 'Enter the project name';
    if (!(Number(b.project?.manpower) > 0)) return 'Enter the manpower';
    if (!b.project?.startDate || !b.project?.endDate || b.project.endDate < b.project.startDate) return 'Enter the project start and end dates';
  }
  return '';
}
router.post('/requests', managerOnly, async (req, res) => {
  const b: any = pick(req.body, REQ_FIELDS);
  const err = validate(b); if (err) return res.status(400).json({ message: err });
  if (b.type === 'Monthly') {
    const dup: any = await PpeRequest.findOne({ type: 'Monthly', month: b.month }).lean();
    if (dup) return res.status(400).json({ message: `The PPE request for ${b.month} already exists (${dup.requestNo}) — open it to edit` });
  }
  const by = await who(req);
  const doc = await PpeRequest.create({ ...b, requestNo: await nextNo(), status: 'Draft', createdBy: by, history: [{ action: 'Created', by, at: new Date(), comment: '' }] });
  res.status(201).json(out(doc));
});
router.put('/requests/:id', managerOnly, async (req, res) => {
  const cur: any = await PpeRequest.findById(req.params.id).lean();
  if (!cur) return res.status(404).json({ message: 'Request not found' });
  const b: any = pick(req.body, REQ_FIELDS.filter(k => k !== 'type'));
  const err = validate({ ...cur, ...b }); if (err) return res.status(400).json({ message: err });
  if (b.month && b.month !== cur.month && await PpeRequest.findOne({ type: 'Monthly', month: b.month }).lean()) return res.status(400).json({ message: `A request for ${b.month} already exists` });
  const doc = await PpeRequest.findByIdAndUpdate(req.params.id, { $set: b, $push: { history: { action: cur.status === 'Draft' ? 'Edited' : `Edited after ${cur.status.toLowerCase()}`, by: await who(req), at: new Date(), comment: '' } } }, { new: true });
  res.json(out(doc));
});
router.delete('/requests/:id', managerOnly, async (req, res) => {
  const doc = await PpeRequest.findByIdAndDelete(req.params.id);
  if (!doc) return res.status(404).json({ message: 'Request not found' });
  res.json({ message: 'Deleted' });
});
router.post('/requests/:id/received', managerOnly, async (req, res) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date || '')) ? String(req.body.date) : new Date().toISOString().slice(0, 10);
  const doc = await PpeRequest.findByIdAndUpdate(req.params.id, { $set: { status: 'Received', receivedAt: date }, $push: { history: { action: 'PPE received from Safety', by: await who(req), at: new Date(), comment: String(req.body?.comment || '') } } }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Request not found' });
  res.json(out(doc));
});

// Mark as sent without e-mail from the app (e.g. sent from own Outlook with the downloaded PDF)
router.post('/requests/:id/mark-sent', managerOnly, async (req, res) => {
  const to = String(req.body?.to || '').trim();
  const doc = await PpeRequest.findByIdAndUpdate(req.params.id, { $set: { status: 'Sent', sentAt: new Date(), sentTo: to }, $push: { history: { action: 'Marked as sent', by: await who(req), at: new Date(), comment: to ? `to ${to} (own e-mail)` : 'own e-mail' } } }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Request not found' });
  res.json(out(doc));
});

// E-mail the PDF to the Safety team (uses the server mail account: MAIL_USER / MAIL_PASS)
const emails = (s: string) => String(s || '').split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
const okMail = (e: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
router.post('/requests/:id/send', managerOnly, async (req, res) => {
  const r: any = await PpeRequest.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Request not found' });
  const b = req.body || {};
  const to = emails(b.to), cc = emails(b.cc);
  if (!to.length || ![...to, ...cc].every(okMail)) return res.status(400).json({ message: 'Enter valid e-mail address(es) for the Safety team' });
  const pdf = String(b.pdfBase64 || '').replace(/^data:application\/pdf;[^,]*,/, '');
  if (pdf.length < 100) return res.status(400).json({ message: 'PDF missing' });
  if (!process.env.MAIL_USER || !process.env.MAIL_PASS) return res.status(422).json({ code: 'NO_MAIL', message: 'E-mail is not set up on the server (MAIL_USER / MAIL_PASS). Download the PDF and send it from your own e-mail, then use “Mark as sent”.' });
  const by = await who(req);
  const name = by.replace(/\s*\(.*\)$/, '');
  const replyTo = (by.match(/\(([^)]+@[^)]+)\)/) || [])[1];
  try {
    const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.MAIL_USER, pass: process.env.MAIL_PASS } });
    const message = String(b.message || '');
    await transporter.sendMail({
      from: `"E&I MMS — ${name}" <${process.env.MAIL_USER}>`, to: to.join(', '), cc: cc.length ? cc.join(', ') : undefined, replyTo,
      subject: String(b.subject || `PPE request ${r.requestNo}`),
      text: message,
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;white-space:pre-wrap">${message.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as any)[c])}</div>`,
      attachments: [{ filename: String(b.fileName || `${r.requestNo}.pdf`).replace(/[^\w.\- ]/g, '_'), content: Buffer.from(pdf, 'base64'), contentType: 'application/pdf' }],
    });
  } catch (e: any) {
    return res.status(502).json({ message: `E-mail could not be sent: ${e?.message || e}` });
  }
  const doc = await PpeRequest.findByIdAndUpdate(req.params.id, { $set: { status: r.status === 'Received' ? 'Received' : 'Sent', sentAt: new Date(), sentTo: to.join(', '), sentCc: cc.join(', ') },
    $push: { history: { action: 'E-mailed to Safety', by, at: new Date(), comment: `to ${to.join(', ')}${cc.length ? ` cc ${cc.join(', ')}` : ''}` } } }, { new: true });
  res.json(out(doc));
});

// ── standard monthly quantities (master for every month) ──
router.get('/standard', async (_req, res) => {
  const s: any = await PpeSetting.findOne({ key: 'monthlyStandard' }).lean();
  res.json(s ? { lines: s.value?.lines || [], updatedBy: s.updatedBy, updatedAt: s.updatedAt } : { lines: [] });
});
router.put('/standard', managerOnly, async (req, res) => {
  const lines = Array.isArray(req.body?.lines) ? req.body.lines.map((l: any) => ({
    empId: String(l.empId || ''), empName: String(l.empName || ''), shoeSize: String(l.shoeSize || ''), coverallSize: String(l.coverallSize || ''), gloveSize: String(l.gloveSize || ''),
    qty: Object.fromEntries(Object.entries(l.qty || {}).filter(([, q]) => Number(q) > 0).map(([k, q]) => [k, Math.floor(Number(q))])),
  })) : null;
  if (!lines) return res.status(400).json({ message: 'Nothing to save' });
  const by = await who(req);
  const cur: any = await PpeSetting.findOne({ key: 'monthlyStandard' }).lean();
  if (cur) await PpeSetting.findByIdAndUpdate(String(cur._id), { $set: { value: { lines }, updatedBy: by } });
  else await PpeSetting.create({ key: 'monthlyStandard', value: { lines }, updatedBy: by });
  res.json({ lines, updatedBy: by, updatedAt: new Date() });
});

// ── individual / additional PPE requests ──
const nkey = (s: string) => String(s || '').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/, '').replace(/[^a-z]/g, '');
async function isSelf(req: Request, empId: string, name: string): Promise<boolean> {
  const u = (req as any).user || {};
  let x: any = null; try { x = await User.findById(u.id); } catch { /* token only */ }
  const myEmp = String(x?.employeeId || ''), myName = String(x?.name || u.name || '');
  return (!!empId && !!myEmp && myEmp === empId) || (!!myName && nkey(myName) === nkey(name));
}
const REASONS = ['Damaged', 'Lost', 'Worn out', 'Size change', 'New joiner', 'Special job', 'Visitor / guest', 'Other'];
router.get('/individual', async (_req, res) => {
  res.json((await PpeIndividual.find().sort({ createdAt: -1 }).lean()).map(out));
});
router.post('/individual', async (req, res) => {
  const b = req.body || {};
  const useType = b.useType === 'General' ? 'General' : 'Personal';
  const empName = String(b.empName || '').trim(), empId = String(b.empId || '');
  if (!empName) return res.status(400).json({ message: 'Select who the PPE is for' });
  if (!isManager(req) && !(await isSelf(req, empId, empName))) return res.status(403).json({ message: 'You can raise a PPE request only for yourself (the Manager can raise for others)' });
  if (!REASONS.includes(String(b.reason))) return res.status(400).json({ message: 'Select the reason' });
  if (['Other', 'Special job', 'Damaged', 'Lost'].includes(b.reason) && !String(b.details || '').trim()) return res.status(400).json({ message: 'Explain the reason in the details' });
  const items = (Array.isArray(b.items) ? b.items : []).map((i: any) => ({ itemId: String(i.itemId || ''), name: String(i.name || '').trim(), unit: String(i.unit || 'Nos'), qty: Math.floor(Number(i.qty) || 0), size: String(i.size || ''), special: !i.itemId }))
    .filter((i: any) => i.name && i.qty > 0);
  if (!items.length) return res.status(400).json({ message: 'Add at least one PPE item with quantity' });
  const year = new Date().getFullYear();
  const rows: any[] = await PpeIndividual.find({ reqNo: new RegExp(`^PR-${year}-`) }).lean();
  const reqNo = `PR-${year}-${String(Math.max(0, ...rows.map(r => parseInt(String(r.reqNo).split('-')[2]) || 0)) + 1).padStart(3, '0')}`;
  const by = await who(req);
  const doc = await PpeIndividual.create({ reqNo, empId, empName, designation: String(b.designation || ''), useType, reason: b.reason, details: String(b.details || '').trim(), neededBy: String(b.neededBy || ''),
    items, status: 'Pending', raisedBy: by, raisedById: (req as any).user?.id || '', history: [{ action: 'Requested', by, at: new Date(), comment: `${useType} use — ${b.reason}` }] });
  res.status(201).json(out(doc));
});
// Approve (quantities may be changed) / reject — Manager & Deputy
router.post('/individual/:id/decision', managerOnly, async (req, res) => {
  const r: any = await PpeIndividual.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Request not found' });
  if (r.status !== 'Pending') return res.status(400).json({ message: `Already ${String(r.status).toLowerCase()}` });
  const decision = String(req.body?.decision || ''), comment = String(req.body?.comment || '').trim();
  if (!['Approved', 'Rejected'].includes(decision)) return res.status(400).json({ message: 'Decision must be Approved or Rejected' });
  if (decision === 'Rejected' && !comment) return res.status(400).json({ message: 'Give a reason for rejecting' });
  let items = r.items;
  if (decision === 'Approved' && Array.isArray(req.body?.items)) {
    items = r.items.map((i: any, n: number) => ({ ...i, qty: Math.max(0, Math.floor(Number(req.body.items[n]?.qty ?? i.qty) || 0)) }));
    if (!items.some((i: any) => i.qty > 0)) return res.status(400).json({ message: 'All quantities are 0 — reject instead' });
  }
  const by = await who(req);
  const doc = await PpeIndividual.findByIdAndUpdate(req.params.id, { $set: { status: decision, decidedBy: by, decidedAt: new Date(), decisionComment: comment, items },
    $push: { history: { action: decision, by, at: new Date(), comment } } }, { new: true });
  res.json(out(doc));
});
router.post('/individual/:id/handover', managerOnly, async (req, res) => {
  const r: any = await PpeIndividual.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Request not found' });
  if (r.status !== 'Approved') return res.status(400).json({ message: r.status === 'Pending' ? 'Approve it first' : `Request is ${String(r.status).toLowerCase()}` });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date || '')) ? String(req.body.date) : new Date().toISOString().slice(0, 10);
  const by = await who(req), to = String(req.body?.receivedBy || r.empName);
  // the PPE leaves the department store
  const lines = (r.items || []).filter((i: any) => Number(i.qty) > 0).map((i: any) => ({ itemId: i.itemId || '', name: i.name, unit: i.unit, size: i.size || '', qty: Number(i.qty) }));
  if (lines.length) await addTxns(lines.map((l: any) => ({ ...l, qty: -l.qty })), { date, kind: 'Issue', source: 'Employee request', refType: 'individual', refId: String(r._id), refNo: r.reqNo, party: to, empId: r.empId || '', remarks: `${r.useType} use — ${r.reason}`, by });
  const doc = await PpeIndividual.findByIdAndUpdate(req.params.id, { $set: { status: 'Handed over', handedOverAt: date, handedOverBy: String(req.body?.handedOverBy || by.replace(/\s*\(.*\)$/, '')), receivedBy: String(req.body?.receivedBy || r.empName) },
    $push: { history: { action: 'Handed over', by, at: new Date(), comment: `on ${date} to ${req.body?.receivedBy || r.empName}` } } }, { new: true });
  res.json(out(doc));
});
router.delete('/individual/:id', async (req, res) => {
  const r: any = await PpeIndividual.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Request not found' });
  const own = r.status === 'Pending' && r.raisedById && r.raisedById === (req as any).user?.id;
  if (!own && !isManager(req)) return res.status(403).json({ message: 'Only the Manager / Deputy, or the person who raised a pending request, can delete it' });
  await PpeIndividual.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

// ── department PPE store (stock) ──
const isoDate = (v: any) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : new Date().toISOString().slice(0, 10);
const keyOf = (l: any) => l.itemId ? `id:${l.itemId}` : `name:${String(l.name || '').trim().toLowerCase()}`;
async function nextTxnNo(): Promise<string> {
  const year = new Date().getFullYear();
  const rows: any[] = await PpeStockTxn.find({ txnNo: new RegExp(`^ST-${year}-`) }).lean();
  return `ST-${year}-${String(Math.max(0, ...rows.map(r => parseInt(String(r.txnNo).split('-')[2]) || 0)) + 1).padStart(3, '0')}`;
}
async function addTxns(lines: any[], h: any) {
  const groupId = String(new mongoose.Types.ObjectId()), txnNo = await nextTxnNo();
  for (const l of lines) await PpeStockTxn.create({ ...h, txnNo, groupId, itemId: l.itemId || '', name: String(l.name).trim(), unit: l.unit || 'Nos', size: String(l.size || '').trim(), qty: l.qty });
  return { groupId, txnNo };
}
const cleanLines = (arr: any, signed = false) => (Array.isArray(arr) ? arr : []).map((l: any) => ({ itemId: String(l.itemId || ''), name: String(l.name || '').trim(), unit: String(l.unit || 'Nos'), size: String(l.size || '').trim(), qty: signed ? Math.trunc(Number(l.qty) || 0) : Math.floor(Number(l.qty) || 0) }))
  .filter((l: any) => l.name && (signed ? l.qty !== 0 : l.qty > 0));
async function balances(): Promise<Map<string, number>> {
  const m = new Map<string, number>();
  (await PpeStockTxn.find({}).lean() as any[]).forEach(t => m.set(keyOf(t), (m.get(keyOf(t)) || 0) + (Number(t.qty) || 0)));
  return m;
}
// requested quantities of a monthly / project request, per item
function requestedOf(r: any): Map<string, { itemId: string; name: string; unit: string; qty: number }> {
  const m = new Map<string, { itemId: string; name: string; unit: string; qty: number }>();
  if (r.type === 'Monthly') (r.items || []).forEach((i: any) => { const q = (r.lines || []).reduce((s: number, l: any) => s + (Number(l.qty?.[i.itemId]) || 0), 0); if (q > 0) m.set(i.itemId, { itemId: i.itemId, name: i.name, unit: i.unit, qty: q }); });
  else (r.projLines || []).filter((l: any) => l.include && Number(l.qty) > 0).forEach((l: any) => m.set(l.itemId, { itemId: l.itemId, name: l.name, unit: l.unit, qty: Number(l.qty) }));
  return m;
}
// request status from what has been received into stock (and what Safety will not supply) against it
async function syncRequestStatus(id: string, by: string, comment: string, action?: string) {
  const r: any = await PpeRequest.findById(id).lean(); if (!r) return null;
  const got = new Map<string, number>(), rej = new Map<string, number>(); let last = '';
  (await PpeStockTxn.find({ refType: 'request', refId: id, kind: 'Receipt' }).lean() as any[]).forEach(t => { got.set(t.itemId, (got.get(t.itemId) || 0) + t.qty); if (t.date > last) last = t.date; });
  (r.rejected || []).forEach((x: any) => rej.set(x.itemId, (rej.get(x.itemId) || 0) + (Number(x.qty) || 0)));
  const req = [...requestedOf(r).values()], anyGot = [...got.values()].some(q => q > 0), anyRej = [...rej.values()].some(q => q > 0);
  const full = req.length > 0 && req.every(x => (got.get(x.itemId) || 0) + (rej.get(x.itemId) || 0) >= x.qty);
  const status = full ? (anyRej ? 'Closed' : 'Received') : anyGot || anyRej ? 'Partly received' : r.sentAt ? 'Sent' : r.status === 'Received' ? 'Received' : 'Draft';
  const act = action || (status === 'Received' ? 'Received into stock (complete)' : status === 'Closed' ? 'Closed — balance not supplied' : status === 'Partly received' ? 'Received into stock (partial)' : 'Stock receipt removed');
  return PpeRequest.findByIdAndUpdate(id, { $set: { status, receivedAt: anyGot ? last : (status === 'Received' ? r.receivedAt : '') }, $push: { history: { action: act, by, at: new Date(), comment } } }, { new: true });
}
// Re-order done: a PPE item on RFQ is cleared once its stock is above the re-order level again
async function clearPpeRfq(ids: string[]) {
  const want = [...new Set(ids.filter(Boolean))]; if (!want.length) return;
  const bal = await balances();
  for (const id of want) {
    let it: any = null; try { it = await PpeItem.findById(id).lean(); } catch { /* bad id */ }
    if (!it?.rfqNo) continue;
    const stock = [...bal.entries()].filter(([k]) => k === `id:${id}` || k.startsWith(`id:${id}|`)).reduce((s, [, v]) => s + v, 0);
    if (!(Number(it.minStock) > 0 && stock <= Number(it.minStock))) await PpeItem.findByIdAndUpdate(id, { $set: { rfqId: '', rfqNo: '' } });
  }
}
// RFQ for PPE at the re-order level → a Draft RFQ in Purchase → RFQ (Manager / Deputy)
router.post('/rfq', managerOnly, async (req, res) => {
  try {
    const ids: string[] = [...new Set<string>((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))];
    if (!ids.length) return res.status(400).json({ message: 'Select at least one PPE item' });
    const items: any[] = (await PpeItem.find({}).lean() as any[]).filter(i => ids.includes(String(i._id)));
    if (items.length !== ids.length) return res.status(404).json({ message: 'Some PPE items were not found — refresh and try again' });
    const done = items.filter(i => i.rfqNo).map(i => `${i.name} (${i.rfqNo})`);
    if (done.length) return res.status(400).json({ message: `RFQ already raised for ${done.join(', ')}` });
    const { rfq, rfqNo } = await createRfq(req.body, items.map(i => `PPE: ${i.name}`));
    for (const i of items) await PpeItem.findByIdAndUpdate(String(i._id), { $set: { rfqId: String(rfq._id), rfqNo, rfqAt: new Date() } });
    res.status(201).json({ rfq: out(rfq) });
  } catch (err: any) { res.status(err.status || 400).json({ message: err.message }); }
});
router.get('/stock', async (_req, res) => {
  res.json((await PpeStockTxn.find({}).sort({ createdAt: -1 }).lean()).map(out));
});
// Receive PPE into the store — against a monthly / project request (partial or full) or direct
router.post('/stock/receive', managerOnly, async (req, res) => {
  const b = req.body || {}, lines = cleanLines(b.lines), rejects = cleanLines(b.rejects), reason = String(b.rejectReason || '').trim();
  if (!lines.length && !rejects.length) return res.status(400).json({ message: 'Enter the received quantity for at least one item' });
  if (rejects.length && !b.requestId) return res.status(400).json({ message: 'Items can be marked "not supplied" only against a PPE request' });
  if (rejects.length && !reason) return res.status(400).json({ message: 'Give the reason why Safety will not supply the balance' });
  const by = await who(req), date = isoDate(b.date);
  let r: any = null;
  if (b.requestId) { r = await PpeRequest.findById(String(b.requestId)).lean(); if (!r) return res.status(404).json({ message: 'PPE request not found' }); }
  if (rejects.length) {
    const add = rejects.map((x: any) => ({ rid: String(new mongoose.Types.ObjectId()), itemId: x.itemId, name: x.name, unit: x.unit, size: x.size, qty: x.qty, reason, date, by: by.replace(/\s*\(.*\)$/, '') }));
    await PpeRequest.findByIdAndUpdate(String(r._id), { $set: { rejected: [...(r.rejected || []), ...add] } });
  }
  const rejTxt = rejects.length ? `not supplied: ${rejects.map((l: any) => `${l.qty} ${l.name}${l.size ? ` (${l.size})` : ''}`).join(', ')} — ${reason}` : '';
  if (!lines.length) {
    const synced = await syncRequestStatus(String(r._id), by, rejTxt);
    return res.status(201).json({ txnNo: '', groupId: '', request: synced ? out(synced) : null, txns: [] });
  }
  const g = await addTxns(lines, { date, kind: 'Receipt', source: r ? `${r.type} request` : 'Direct receipt', refType: r ? 'request' : '', refId: r ? String(r._id) : '', refNo: r ? r.requestNo : String(b.refNo || '').trim(), party: String(b.party || '').trim() || 'Safety department', remarks: String(b.remarks || '').trim(), by });
  await clearPpeRfq(lines.map((l: any) => l.itemId));
  const synced = r ? await syncRequestStatus(String(r._id), by, `${g.txnNo}: ${lines.map(l => `${l.qty} ${l.name}${l.size ? ` (${l.size})` : ''}`).join(', ')}${rejTxt ? ` · ${rejTxt}` : ''}`) : null;
  const request = synced ? out(synced) : null;
  res.status(201).json({ ...g, request, txns: (await PpeStockTxn.find({ groupId: g.groupId }).lean()).map(out) });
});
// Issue PPE from the store to one or more employees (or general use); a monthly request can be issued as per its list
router.post('/stock/issue', managerOnly, async (req, res) => {
  const b = req.body || {}, date = isoDate(b.date), by = await who(req);
  const issues = (Array.isArray(b.issues) ? b.issues : [b]).map((x: any) => ({ empId: String(x.empId || ''), empName: String(x.empName || '').trim(), lines: cleanLines(x.lines) })).filter((x: any) => x.lines.length);
  if (!issues.length) return res.status(400).json({ message: 'Enter the quantity to issue for at least one item' });
  if (issues.some((x: any) => !x.empName)) return res.status(400).json({ message: 'Select who receives the PPE' });
  const bal = await balances(), need = new Map<string, { name: string; qty: number }>();
  issues.forEach((x: any) => x.lines.forEach((l: any) => { const k = keyOf(l); need.set(k, { name: l.name, qty: (need.get(k)?.qty || 0) + l.qty }); }));
  const short = [...need.entries()].filter(([k, v]) => (bal.get(k) || 0) < v.qty).map(([k, v]) => `${v.name}: need ${v.qty}, in stock ${bal.get(k) || 0}`);
  if (short.length && !b.allowShort) return res.status(400).json({ message: `Not enough in stock — ${short.join('; ')}` });
  let r: any = null; if (b.requestId) r = await PpeRequest.findById(String(b.requestId)).lean();
  const groups = [];
  for (const x of issues) groups.push(await addTxns(x.lines.map((l: any) => ({ ...l, qty: -l.qty })), { date, kind: 'Issue', source: r ? 'Monthly issue' : 'Issue', refType: r ? 'request' : '', refId: r ? String(r._id) : '', refNo: r ? r.requestNo : '', party: x.empName, empId: x.empId, remarks: String(b.remarks || '').trim(), by }));
  res.status(201).json({ groups, txns: (await PpeStockTxn.find({}).sort({ createdAt: -1 }).lean()).map(out) });
});
// Physical stock count: correct the balance (+ found extra, − missing / damaged / expired)
router.post('/stock/adjust', managerOnly, async (req, res) => {
  const b = req.body || {}, lines = cleanLines(b.lines, true), remarks = String(b.remarks || '').trim();
  if (!lines.length) return res.status(400).json({ message: 'Enter at least one correction (+ or −)' });
  if (!remarks) return res.status(400).json({ message: 'Give the reason for the correction (e.g. stock count, damaged, expired)' });
  const g = await addTxns(lines, { date: isoDate(b.date), kind: 'Adjustment', source: 'Stock count', party: '', remarks, by: await who(req) });
  res.status(201).json({ ...g, txns: (await PpeStockTxn.find({ groupId: g.groupId }).lean()).map(out) });
});
// Undo a "not supplied" entry — the balance is open again
router.delete('/requests/:id/rejected/:rid', managerOnly, async (req, res) => {
  const r: any = await PpeRequest.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Request not found' });
  const x = (r.rejected || []).find((y: any) => y.rid === req.params.rid);
  if (!x) return res.status(404).json({ message: 'Entry not found' });
  await PpeRequest.findByIdAndUpdate(req.params.id, { $set: { rejected: r.rejected.filter((y: any) => y.rid !== req.params.rid) } });
  const synced = await syncRequestStatus(String(req.params.id), await who(req), `${x.qty} ${x.name}${x.size ? ` (${x.size})` : ''} open again`, '"Not supplied" removed');
  res.json(synced ? out(synced) : null);
});
// Undo a stock entry (all lines saved together); a receipt against a request updates the request status again
router.delete('/stock/:groupId', managerOnly, async (req, res) => {
  const rows: any[] = await PpeStockTxn.find({ groupId: req.params.groupId }).lean();
  if (!rows.length) return res.status(404).json({ message: 'Stock entry not found' });
  for (const t of rows) await PpeStockTxn.findByIdAndDelete(String(t._id));
  const t0 = rows[0];
  const synced = t0.refType === 'request' && t0.kind === 'Receipt' ? await syncRequestStatus(t0.refId, await who(req), `${t0.txnNo} removed`) : null;
  const request = synced ? out(synced) : null;
  res.json({ message: 'Deleted', request });
});

export default router;

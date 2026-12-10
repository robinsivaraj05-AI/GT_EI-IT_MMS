import { Router, Request } from 'express';
import SparePart from '../models/SparePart';
import SpareIssue from '../models/SpareIssue';
import Notification from '../models/Notification';
import { actor } from '../services/notify';

// /api/spare-issues — issue slips (spare consumption). Issuing reduces the spare stock;
// returning unused quantity or cancelling a wrong slip puts it back.
// A slip made by an engineer waits for the Manager / Deputy ('Pending approval'): the stock is reserved, not taken,
// until it is approved; it counts in the consumption cost only once approved. Manager / Deputy slips are issued at once.
const router = Router();
const out = (d: any) => { const o = d?.toObject ? d.toObject() : d; return { ...o, id: String(o._id) }; };
const who = (req: Request) => { const u = (req as any).user || {}; return u.name ? `${u.name} (${u.email})` : 'Unknown'; };
// The login's REAL role decides. A Super Admin "Edit" / "Delete" level on Spare Parts runs the request with
// Deputy rights (user.baseRole keeps the real role) — that must not let an engineer skip or give the slip approval.
const realRole = (req: Request) => (req as any).user?.baseRole || (req as any).user?.role;
const isManager = (req: Request) => ['manager', 'deputy_manager'].includes(realRole(req));
const today = () => new Date().toISOString().slice(0, 10);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const r2 = (n: number) => Math.round(n * 100) / 100;
const uid = (req: Request) => String((req as any).user?.id || '');
const PENDING = 'Pending approval';
const list = async (q: any) => { const r: any = SpareIssue.find(q); return (typeof r?.lean === 'function' ? await r.lean() : await r) as any[]; };
// Quantity of a spare already asked for on other slips that wait for approval (reserved)
const reserved = async (spareId: string, except = '') =>
  (await list({ spareId, status: PENDING })).filter(d => d.status === PENDING && String(d._id) !== except).reduce((a, d) => a + (Number(d.quantity) || 0), 0);
// Tell the engineer who made the slip that it was approved / rejected
async function tellRequester(req: Request, iss: any, title: string, body: string) {
  if (!iss.issuedById || iss.issuedById === uid(req)) return;
  try {
    await (Notification as any).create({ toUserId: iss.issuedById, toName: String(iss.issuedBy || '').replace(/\s*\([^)]*\)\s*$/, ''), kind: 'info', title, body,
      link: `/spare-requests?q=${encodeURIComponent(iss.slipNo)}`, refType: 'spare-issue', refId: String(iss._id), priority: 'Normal', requireAck: false, sentAt: new Date(), ...actor(req) });
  } catch (e: any) { console.error('spare notify:', e?.message); }
}

// Move stock of a spare by delta (negative = issue, positive = return) and keep the totals in line
async function moveStock(spare: any, delta: number) {
  const issuedQty = Math.max(0, (Number(spare.issuedQty) || 0) - delta);
  const currentStock = (Number(spare.currentStock) || 0) + delta;
  await SparePart.findByIdAndUpdate(spare._id, { $set: { issuedQty, currentStock, totalValue: r2(currentStock * (Number(spare.unitPrice) || 0)) } });
  return currentStock;
}

router.get('/', async (req, res) => {
  const q: any = {};
  const from = String(req.query.from || ''), to = String(req.query.to || '');
  if (DATE.test(from) || DATE.test(to)) q.issueDate = { ...(DATE.test(from) ? { $gte: from } : {}), ...(DATE.test(to) ? { $lte: to } : {}) };
  if (req.query.spareId) q.spareId = String(req.query.spareId);
  if (req.query.status) q.status = String(req.query.status);
  const me = uid(req);
  res.json((await SpareIssue.find(q).sort({ createdAt: -1 }).lean()).filter((d: any) => !q.status || d.status === q.status)
    .map((d: any) => ({ ...out(d), mine: !!me && d.issuedById === me })));
});

// Issue (full or partial quantity)
router.post('/', async (req, res) => {
  const b = req.body || {};
  const spare: any = await SparePart.findById(String(b.spareId || '')).lean();
  if (!spare) return res.status(404).json({ message: 'Spare not found' });
  const qty = Number(b.quantity);
  const stock = Number(spare.currentStock) || 0;
  if (!(qty > 0)) return res.status(400).json({ message: 'Enter the quantity to issue' });
  if (qty > stock) return res.status(400).json({ message: `Only ${stock} ${spare.unit || ''} in stock` });
  const needsApproval = !isManager(req);
  const held = needsApproval ? await reserved(String(spare._id)) : 0;
  if (needsApproval && qty > stock - held) return res.status(400).json({ message: `Only ${Math.max(0, stock - held)} ${spare.unit || ''} free — ${held} already asked for on slips waiting for approval` });
  if (!String(b.issuedToName || '').trim()) return res.status(400).json({ message: 'Select who takes the spare' });
  if (!String(b.purpose || '').trim() && !String(b.equipment || '').trim()) return res.status(400).json({ message: 'Enter where / why it is used (equipment or purpose)' });
  const issueDate = DATE.test(String(b.issueDate || '')) ? String(b.issueDate) : today();
  if (issueDate > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) return res.status(400).json({ message: 'Issue date cannot be in the future' });   // 1-day margin: server runs on UTC
  const year = issueDate.slice(0, 4);
  const last: any = await SpareIssue.findOne({ slipNo: new RegExp(`^SI-${year}-`) }).sort({ createdAt: -1 }).lean();
  const n = last ? (parseInt(String(last.slipNo).split('-')[2]) || 0) + 1 : 1;
  const stockAfter = needsApproval ? stock : await moveStock(spare, -qty);
  const doc = await SpareIssue.create({
    slipNo: `SI-${year}-${String(n).padStart(3, '0')}`, spareId: String(spare._id), spareCode: spare.spareCode, itemName: spare.itemName,
    category: spare.category, storeName: spare.storeName, unit: spare.unit, unitPrice: Number(spare.unitPrice) || 0, quantity: qty,
    issueDate, issuedToName: String(b.issuedToName).trim(), issuedToEmpId: String(b.issuedToEmpId || ''), area: String(b.area || ''),
    equipment: String(b.equipment || '').trim(), purpose: String(b.purpose || '').trim(), jobRef: String(b.jobRef || '').trim(), remarks: String(b.remarks || '').trim(),
    stockBefore: stock, stockAfter: needsApproval ? stock - qty : stockAfter, issuedBy: who(req), issuedById: uid(req),
    status: needsApproval ? PENDING : 'Issued', requested: needsApproval, ...(needsApproval ? {} : { approvedBy: who(req), approvedAt: new Date() }),
  });
  res.status(201).json(out(doc));
});

// Return unused quantity to stock
router.post('/:id/return', async (req, res) => {
  const iss: any = await SpareIssue.findById(req.params.id).lean();
  if (!iss) return res.status(404).json({ message: 'Issue slip not found' });
  if (iss.status === 'Cancelled') return res.status(400).json({ message: 'This slip is cancelled' });
  if (iss.status === PENDING || iss.status === 'Rejected') return res.status(400).json({ message: 'This slip is not issued (not approved)' });
  const open = iss.quantity - (iss.returnedQty || 0);
  const qty = Number(req.body?.qty);
  if (!(qty > 0) || qty > open) return res.status(400).json({ message: `Return quantity must be 1 – ${open}` });
  const date = DATE.test(String(req.body?.date || '')) ? String(req.body.date) : today();
  const spare: any = await SparePart.findById(iss.spareId).lean();
  if (!spare) return res.status(400).json({ message: 'The spare no longer exists in the inventory' });
  await moveStock(spare, qty);
  const returnedQty = (iss.returnedQty || 0) + qty;
  const doc = await SpareIssue.findByIdAndUpdate(req.params.id, {
    $set: { returnedQty, status: returnedQty >= iss.quantity ? 'Returned' : 'Partly returned' },
    $push: { returns: { qty, date, by: who(req), remarks: String(req.body?.remarks || '').trim(), at: new Date() } },
  }, { new: true });
  res.json(out(doc));
});

// Cancel a wrong slip (Manager / Deputy): the quantity still out goes back to stock
router.post('/:id/cancel', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can cancel an issue slip' });
  const iss: any = await SpareIssue.findById(req.params.id).lean();
  if (!iss) return res.status(404).json({ message: 'Issue slip not found' });
  if (iss.status === 'Cancelled') return res.status(400).json({ message: 'Already cancelled' });
  if (iss.status === PENDING || iss.status === 'Rejected') return res.status(400).json({ message: 'This slip is not issued — approve or reject it instead' });
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({ message: 'Give the reason for cancelling' });
  const open = iss.quantity - (iss.returnedQty || 0);
  const spare: any = await SparePart.findById(iss.spareId).lean();
  if (spare && open > 0) await moveStock(spare, open);
  const doc = await SpareIssue.findByIdAndUpdate(req.params.id, { $set: { status: 'Cancelled', cancelledBy: who(req), cancelReason: reason, cancelledAt: new Date() } }, { new: true });
  res.json(out(doc));
});

// Approve an engineer's slip (Manager / Deputy): the stock is taken now
router.post('/:id/approve', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can approve an issue slip' });
  const iss: any = await SpareIssue.findById(req.params.id).lean();
  if (!iss) return res.status(404).json({ message: 'Issue slip not found' });
  if (iss.status !== PENDING) return res.status(400).json({ message: `This slip is already ${String(iss.status).toLowerCase()}` });
  const spare: any = await SparePart.findById(iss.spareId).lean();
  if (!spare) return res.status(400).json({ message: 'The spare no longer exists in the inventory' });
  const stock = Number(spare.currentStock) || 0;
  if (iss.quantity > stock) return res.status(400).json({ message: `Only ${stock} ${spare.unit || ''} in stock now — reject the slip or add stock first` });
  const stockAfter = await moveStock(spare, -iss.quantity);
  const doc: any = await SpareIssue.findByIdAndUpdate(req.params.id, { $set: { status: 'Issued', stockBefore: stock, stockAfter, unitPrice: Number(spare.unitPrice) || iss.unitPrice || 0,
    approvedBy: who(req), approvedAt: new Date() } }, { new: true });
  await tellRequester(req, iss, `Spare issue approved — ${iss.slipNo}`, `${iss.quantity} ${iss.unit} ${iss.itemName} approved by ${(req as any).user?.name || 'Manager'}. Collect it from the store.`);
  res.json(out(doc));
});

// Reject an engineer's slip (Manager / Deputy) — nothing leaves the store
router.post('/:id/reject', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can reject an issue slip' });
  const iss: any = await SpareIssue.findById(req.params.id).lean();
  if (!iss) return res.status(404).json({ message: 'Issue slip not found' });
  if (iss.status !== PENDING) return res.status(400).json({ message: `This slip is already ${String(iss.status).toLowerCase()}` });
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({ message: 'Give the reason for rejecting' });
  const doc = await SpareIssue.findByIdAndUpdate(req.params.id, { $set: { status: 'Rejected', rejectedBy: who(req), rejectReason: reason, rejectedAt: new Date() } }, { new: true });
  await tellRequester(req, iss, `Spare issue rejected — ${iss.slipNo}`, `${iss.quantity} ${iss.unit} ${iss.itemName}: ${reason}`);
  res.json(out(doc));
});

// The engineer withdraws their own slip while it still waits for approval
router.post('/:id/withdraw', async (req, res) => {
  const iss: any = await SpareIssue.findById(req.params.id).lean();
  if (!iss) return res.status(404).json({ message: 'Issue slip not found' });
  if (iss.status !== PENDING) return res.status(400).json({ message: 'Only a slip waiting for approval can be withdrawn' });
  if (iss.issuedById !== uid(req) && !isManager(req)) return res.status(403).json({ message: 'You can withdraw only your own slip' });
  const doc = await SpareIssue.findByIdAndUpdate(req.params.id, { $set: { status: 'Cancelled', cancelledBy: who(req), cancelReason: 'Withdrawn before approval', cancelledAt: new Date() } }, { new: true });
  res.json(out(doc));
});

export default router;

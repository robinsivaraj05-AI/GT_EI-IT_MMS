import { Router, Request, Response } from 'express';
import ServiceOrder, { SERVICE_PURPOSES } from '../models/ServiceOrder';

// /api/service-orders — material sent out for service / repair, with a returnable gate pass.
// Engineers raise requests, send, follow up and receive; Manager / Deputy approve the gate pass, close and delete.
const router = Router();

const str = (v: unknown, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0; };
const day = (v: unknown) => { const s = str(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; };
const who = (req: Request) => { const u: any = (req as any).user || {}; return u.name || u.email || 'user'; };
const isApprover = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
const out = (d: any) => { const o = d.toObject ? d.toObject() : d; return { ...o, id: String(o._id) }; };

function cleanItems(arr: unknown) {
  if (!Array.isArray(arr)) return [];
  return arr.slice(0, 50).map((i: any) => ({
    description: str(i?.description, 200), make: str(i?.make, 120), serialNo: str(i?.serialNo, 80), assetTag: str(i?.assetTag, 80),
    qty: num(i?.qty) || 1, unit: str(i?.unit, 12) || 'No', fault: str(i?.fault, 300), estValue: num(i?.estValue),
    receivedQty: num(i?.receivedQty), returnCondition: str(i?.returnCondition, 60),
  })).filter(i => i.description);
}
function header(b: any) {
  return {
    purpose: (SERVICE_PURPOSES as readonly string[]).includes(b?.purpose) ? b.purpose : 'Repair',
    priority: b?.priority === 'Urgent' ? 'Urgent' : 'Normal',
    returnable: b?.returnable !== false,
    vendor: str(b?.vendor, 120), vendorContact: str(b?.vendorContact, 80), vendorPhone: str(b?.vendorPhone, 40), vendorAddress: str(b?.vendorAddress, 300),
    section: str(b?.section, 80), requestedBy: str(b?.requestedBy, 80), reason: str(b?.reason, 600), expectedReturn: day(b?.expectedReturn),
  };
}

// next running number for a prefix, e.g. SRV-2026- → SRV-2026-0007
async function nextNo(field: 'srNo' | 'gatePassNo', prefix: string) {
  const rows: any[] = await ServiceOrder.find({ [field]: new RegExp(`^${prefix}`) }, { [field]: 1 }).lean();
  const max = rows.reduce((m, r) => Math.max(m, Number(String(r[field]).slice(prefix.length)) || 0), 0);
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}

router.get('/', async (_req: Request, res: Response) => {
  const rows: any[] = await ServiceOrder.find({}).lean();
  res.json(rows.map(out).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
});

router.get('/:id', async (req: Request, res: Response) => {
  const d = await ServiceOrder.findById(req.params.id).lean().catch(() => null);
  if (!d) return res.status(404).json({ message: 'Record not found' });
  res.json(out(d));
});

router.post('/', async (req: Request, res: Response) => {
  const h = header(req.body), items = cleanItems(req.body?.items);
  if (!h.vendor) return res.status(400).json({ message: 'Enter the vendor / service company' });
  if (!items.length) return res.status(400).json({ message: 'Add at least one item' });
  const srNo = await nextNo('srNo', `SRV-${new Date().getFullYear()}-`);
  const submit = req.body?.submit === true;
  const d: any = new ServiceOrder({ ...h, items, srNo, requestedBy: h.requestedBy || who(req), createdBy: who(req), status: submit ? 'pending_approval' : 'draft',
    history: [{ at: new Date(), by: who(req), action: 'Created', note: '' }, ...(submit ? [{ at: new Date(), by: who(req), action: 'Sent for gate pass approval', note: '' }] : [])] });
  await d.save();
  res.status(201).json(out(d));
});

// edit the request (vendor, items, dates) — only before the material has left
router.put('/:id', async (req: Request, res: Response) => {
  const d: any = await ServiceOrder.findById(req.params.id).catch(() => null);
  if (!d) return res.status(404).json({ message: 'Record not found' });
  const before = ['draft', 'pending_approval', 'approved'].includes(d.status);
  if (!before) {   // after dispatch only the expected return date, vendor contact and reason can change
    const b = req.body || {};
    if (b.expectedReturn !== undefined) d.expectedReturn = day(b.expectedReturn);
    for (const k of ['vendorContact', 'vendorPhone', 'vendorAddress'] as const) if (b[k] !== undefined) d[k] = str(b[k], k === 'vendorAddress' ? 300 : 80);
    d.history.push({ at: new Date(), by: who(req), action: 'Details updated', note: '' });
    await d.save(); return res.json(out(d));
  }
  const h = header({ ...d.toObject(), ...req.body }), items = req.body?.items !== undefined ? cleanItems(req.body.items) : d.items;
  if (!h.vendor) return res.status(400).json({ message: 'Enter the vendor / service company' });
  if (!items.length) return res.status(400).json({ message: 'Add at least one item' });
  Object.assign(d, h); d.items = items;
  // a change after approval needs a new approval (the printed gate pass would be wrong)
  if (d.status === 'approved') { d.status = 'pending_approval'; d.history.push({ at: new Date(), by: who(req), action: 'Changed after approval — approval needed again', note: '' }); }
  else d.history.push({ at: new Date(), by: who(req), action: 'Edited', note: '' });
  await d.save();
  res.json(out(d));
});

// workflow actions
router.post('/:id/action', async (req: Request, res: Response) => {
  const d: any = await ServiceOrder.findById(req.params.id).catch(() => null);
  if (!d) return res.status(404).json({ message: 'Record not found' });
  const b = req.body || {}, a = String(b.action || ''), note = str(b.note, 600), by = who(req), now = new Date();
  const need = (...st: string[]) => st.includes(d.status);
  const bad = (m: string, code = 400) => res.status(code).json({ message: m });
  const log = (action: string, n = note) => d.history.push({ at: now, by, action, note: n });

  switch (a) {
    case 'submit':
      if (!need('draft')) return bad(`Cannot send for approval from "${d.status}"`);
      d.status = 'pending_approval'; log('Sent for gate pass approval'); break;
    case 'approve':
      if (!isApprover(req)) return bad('Only the Manager / Deputy Manager can approve the gate pass', 403);
      if (!need('pending_approval')) return bad('Nothing to approve');
      d.status = 'approved'; d.approvedBy = by; d.approvedAt = now;
      if (!d.gatePassNo) d.gatePassNo = await nextNo('gatePassNo', `GP-${now.getFullYear()}-`);
      log(`Gate pass ${d.gatePassNo} approved`); break;
    case 'reject':
      if (!isApprover(req)) return bad('Only the Manager / Deputy Manager can return the request', 403);
      if (!need('pending_approval', 'approved')) return bad('Nothing to return');
      if (!note) return bad('Give a reason');
      d.status = 'draft'; log('Returned to draft', note); break;
    case 'send': {
      if (!need('approved')) return bad('The gate pass must be approved before the material leaves');
      d.status = d.returnable ? 'sent' : 'closed';
      d.sentAt = b.sentAt ? new Date(b.sentAt) : now; if (isNaN(d.sentAt.getTime())) d.sentAt = now;
      d.vehicleNo = str(b.vehicleNo, 30); d.carrier = str(b.carrier, 80); d.securityName = str(b.securityName, 80);
      if (!d.returnable) d.closedAt = now;
      log(d.returnable ? 'Material sent out (gate)' : 'Material sent out — non-returnable, closed', [d.vehicleNo && `Vehicle ${d.vehicleNo}`, d.carrier, note].filter(Boolean).join(' · ')); break;
    }
    case 'quotation':
      if (!need('sent', 'at_vendor')) return bad('The material is not at the vendor');
      d.status = 'at_vendor'; d.quoteAmount = num(b.amount); d.quoteRef = str(b.quoteRef, 60); d.quoteAt = now;
      log('Quotation received', [`Amount ${d.quoteAmount}`, d.quoteRef, note].filter(Boolean).join(' · ')); break;
    case 'repair_approved':
      if (!need('sent', 'at_vendor')) return bad('The material is not at the vendor');
      d.status = 'at_vendor'; d.poNumber = str(b.poNumber, 60); d.repairApprovedAt = now; if (b.amount !== undefined) d.quoteAmount = num(b.amount) || d.quoteAmount;
      log('Repair approved', [d.poNumber && `PO ${d.poNumber}`, note].filter(Boolean).join(' · ')); break;
    case 'followup': {
      if (need('closed', 'cancelled')) return bad('This record is finished');
      if (!note) return bad('Write what the vendor said');
      const nextDate = day(b.nextDate);
      d.followUps.push({ at: now, by, note, nextDate }); d.nextFollowUp = nextDate;
      if (b.expectedReturn !== undefined && day(b.expectedReturn)) d.expectedReturn = day(b.expectedReturn);
      log('Follow-up', note + (nextDate ? ` · next ${nextDate}` : '')); break;
    }
    case 'receive': {
      if (!need('sent', 'at_vendor', 'partially_received')) return bad('Nothing is out to receive');
      const lines = Array.isArray(b.items) ? b.items : [];
      const got: any[] = [];
      for (const l of lines) {
        const it = d.items[Number(l?.idx)]; const q = num(l?.qty); if (!it || !q) continue;
        const room = Math.max(0, (it.qty || 0) - (it.receivedQty || 0)), take = Math.min(q, room); if (!take) continue;
        it.receivedQty = (it.receivedQty || 0) + take; it.returnCondition = str(l?.condition, 60) || it.returnCondition || 'Repaired OK';
        got.push({ idx: Number(l.idx), qty: take, condition: it.returnCondition });
      }
      if (!got.length) return bad('Enter the quantity received');
      d.receipts.push({ at: b.receivedAt ? new Date(b.receivedAt) : now, by, dcNo: str(b.dcNo, 60), items: got, inspection: str(b.inspection, 40) || 'OK', note });
      const all = d.items.every((it: any) => (it.receivedQty || 0) >= (it.qty || 0));
      d.status = all ? 'received' : 'partially_received'; if (all) d.receivedAt = now;
      log(all ? 'Received back (all items)' : 'Partly received back', [b.dcNo && `DC ${str(b.dcNo, 60)}`, `Inspection: ${str(b.inspection, 40) || 'OK'}`, note].filter(Boolean).join(' · ')); break;
    }
    case 'not_repairable':
      if (!need('sent', 'at_vendor', 'partially_received')) return bad('The material is not at the vendor');
      if (!note) return bad('Write what the vendor reported');
      d.status = 'not_repairable'; log('Not repairable', note); break;
    case 'close':
      if (!isApprover(req)) return bad('Only the Manager / Deputy Manager can close', 403);
      if (!need('received', 'not_repairable', 'partially_received')) return bad('Receive the material first');
      d.status = 'closed'; d.closedAt = now; d.finalCost = num(b.finalCost) || d.quoteAmount || 0; d.warrantyMonths = Math.min(60, Math.round(num(b.warrantyMonths)));
      log('Closed', [`Final cost ${d.finalCost}`, d.warrantyMonths ? `warranty ${d.warrantyMonths} months` : '', note].filter(Boolean).join(' · ')); break;
    case 'cancel':
      if (!need('draft', 'pending_approval', 'approved')) return bad('Material already sent — use "Not repairable" or receive it back');
      if (!note) return bad('Give a reason');
      d.status = 'cancelled'; log('Cancelled', note); break;
    default: return bad('Unknown action');
  }
  await d.save();
  res.json(out(d));
});

router.delete('/:id', async (req: Request, res: Response) => {
  if (!isApprover(req)) return res.status(403).json({ message: 'Only the Manager / Deputy Manager can delete' });
  const d: any = await ServiceOrder.findById(req.params.id).catch(() => null);
  if (!d) return res.status(404).json({ message: 'Record not found' });
  if (!['draft', 'cancelled'].includes(d.status)) return res.status(409).json({ message: 'Only a draft or cancelled record can be deleted' });
  await d.deleteOne();
  res.json({ ok: true });
});

export default router;

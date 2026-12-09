import { Router, Request, Response } from 'express';
import ServiceOrder, { SERVICE_PURPOSES } from '../models/ServiceOrder';
import { signatureOf } from './signature';
import { notifyApprovers, notifyAssignment, closeFor } from '../services/notify';

// /api/service-orders — material sent out for service / repair, with a returnable gate pass.
// Engineers raise requests, send, follow up and receive; Manager / Deputy approve the gate pass, close and delete.
// Signing: the requester signs when sending for approval, the approver signs when approving (each with their own
// e-signature, password checked through the signature token). Both are stored on the record and printed on every
// copy of the gate pass. A Manager / Deputy may raise and approve their own request (marked self-approved).
// Any change after sending (edit or return) puts the request back to draft and removes both signatures.
// Edit / delete: Manager / Deputy at any stage. Engineers may only correct their own draft (not yet sent) and cannot delete.
const router = Router();

const str = (v: unknown, max = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0; };
const day = (v: unknown) => { const s = str(v, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; };
const who = (req: Request) => { const u: any = (req as any).user || {}; return u.name || u.email || 'user'; };
const isApprover = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
const uid = (req: Request) => String((req as any).user?.id || '');
// the list leaves the signature images out (only whether there is one); a single record carries them for printing
// `mine`: raised by the calling login (the app's user id is the employee id, so the server decides this)
const out = (d: any, list = false, me = '') => {
  const o = d.toObject ? d.toObject() : d;
  const sg = (x: any) => x && (list ? { name: x.name, byLine: x.byLine, at: x.at, signed: !!x.image } : { ...x, signed: !!x.image });
  return { ...o, id: String(o._id), preparedSign: sg(o.preparedSign), approvedSign: sg(o.approvedSign), mine: !!me && o.requestedById === me };
};
// stamp for a step: name / designation / time, plus the e-signature image when the user chose to sign
async function stamp(req: Request, wantSign: boolean) {
  const u: any = (req as any).user || {};
  if (!wantSign) return { ok: true as const, s: { name: who(req), byLine: '', at: new Date(), image: '' } };
  const sig = await signatureOf(req);
  if (!sig) return { ok: false as const, s: null };
  return { ok: true as const, s: { name: sig.name || u.name || who(req), byLine: sig.byLine, at: new Date(), image: sig.image } };
}
const clearSigns = (d: any) => { d.preparedSign = undefined; d.approvedSign = undefined; d.approvedBy = ''; d.approvedAt = undefined; d.selfApproved = false; };
const SIGN_AGAIN = 'Enter your password again to sign (or save a signature in the e-Signature module first)';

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

// tell Manager / Deputy that a gate pass is waiting for them
async function askApprovers(req: any, d: any) {
  const items = (d.items || []).map((i: any) => `${i.qty ?? ''} ${i.unit ?? ''} ${i.description}`.trim()).join('; ');
  await notifyApprovers({ req, refType: 'service-order', refId: String(d._id), title: `Gate pass approval: ${d.srNo} — ${d.vendor}`, body: `${d.purpose || ''}${d.priority === 'Urgent' ? ' (URGENT)' : ''} · ${items}`, link: `/purchase/service?open=${encodeURIComponent(d.srNo)}`, priority: d.priority === 'Urgent' ? 'Urgent' : 'Normal' });
}

router.get('/', async (req: Request, res: Response) => {
  const rows: any[] = await ServiceOrder.find({}).lean();
  res.json(rows.map(r => out(r, true, uid(req))).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))));
});

// what is waiting for me — for the menu badge
router.get('/counts', async (req: Request, res: Response) => {
  const rows: any[] = await ServiceOrder.find({}, { status: 1, requestedById: 1, history: 1 }).lean();
  const me = uid(req), mine = rows.filter(r => r.requestedById && r.requestedById === me);
  const approval = isApprover(req) ? rows.filter(r => r.status === 'pending_approval').length : 0;
  const ready = mine.filter(r => r.status === 'approved').length;
  const returned = mine.filter(r => r.status === 'draft' && /^Returned/.test(r.history?.[r.history.length - 1]?.action || '')).length;
  res.json({ approval, ready, returned, total: approval + ready + returned });
});

router.get('/:id', async (req: Request, res: Response) => {
  const d = await ServiceOrder.findById(req.params.id).lean().catch(() => null);
  if (!d) return res.status(404).json({ message: 'Record not found' });
  res.json(out(d, false, uid(req)));
});

router.post('/', async (req: Request, res: Response) => {
  const h = header(req.body), items = cleanItems(req.body?.items);
  if (!h.vendor) return res.status(400).json({ message: 'Enter the vendor / service company' });
  if (!items.length) return res.status(400).json({ message: 'Add at least one item' });
  const srNo = await nextNo('srNo', `SRV-${new Date().getFullYear()}-`);
  const submit = req.body?.submit === true || req.body?.approve === true;
  const selfApprove = req.body?.approve === true;
  if (selfApprove && !isApprover(req)) return res.status(403).json({ message: 'Only the Manager / Deputy Manager can approve the gate pass' });
  const st = submit ? await stamp(req, req.body?.sign === true) : null;
  if (st && !st.ok) return res.status(400).json({ message: SIGN_AGAIN });
  const now = new Date();
  const d: any = new ServiceOrder({ ...h, items, srNo, requestedBy: h.requestedBy || who(req), requestedById: uid(req), createdBy: who(req), status: submit ? 'pending_approval' : 'draft',
    history: [{ at: now, by: who(req), action: 'Created', note: '' }, ...(submit ? [{ at: now, by: who(req), action: `Sent for gate pass approval${st?.s?.image ? ' (signed)' : ''}`, note: '' }] : [])] });
  if (st) d.preparedSign = st.s;
  if (selfApprove) {   // Manager / Deputy raising their own request: prepared and approved in one step, same signature
    d.status = 'approved'; d.approvedBy = who(req); d.approvedAt = now; d.approvedSign = st!.s; d.selfApproved = true;
    d.gatePassNo = await nextNo('gatePassNo', `GP-${now.getFullYear()}-`);
    d.history.push({ at: now, by: who(req), action: `Gate pass ${d.gatePassNo} approved (self-approved${st!.s.image ? ', signed' : ''})`, note: '' });
  }
  await d.save();
  if (d.status === 'pending_approval') await askApprovers(req, d);
  res.status(201).json(out(d, false, uid(req)));
});

// edit the request — Manager / Deputy at any stage; an engineer only their own draft
router.put('/:id', async (req: Request, res: Response) => {
  const d: any = await ServiceOrder.findById(req.params.id).catch(() => null);
  if (!d) return res.status(404).json({ message: 'Record not found' });
  const approver = isApprover(req);
  if (!approver && !(d.status === 'draft' && (!d.requestedById || d.requestedById === uid(req))))
    return res.status(403).json({ message: 'Only the Manager / Deputy Manager can edit this entry' });
  const b = req.body || {};
  const h = header({ ...d.toObject(), ...b });
  if (!h.vendor) return res.status(400).json({ message: 'Enter the vendor / service company' });
  const before = ['draft', 'pending_approval', 'approved'].includes(d.status);
  if (!before) {
    // material already out / back: Manager / Deputy correct the record; the status stays, the change is in the history
    if (b.items !== undefined) {
      const items = cleanItems(b.items);
      if (!items.length) return res.status(400).json({ message: 'Add at least one item' });
      // keep what was already received against each line (by position)
      items.forEach((it: any, k: number) => { const old = d.items[k]; it.receivedQty = old ? old.receivedQty || 0 : 0; it.returnCondition = old ? old.returnCondition || '' : ''; });
      const over = items.find((it: any) => it.receivedQty > it.qty);
      if (over) return res.status(400).json({ message: `"${over.description}": quantity cannot be less than already received (${over.receivedQty})` });
      d.items = items;
      if (['partially_received', 'received'].includes(d.status)) {
        const all = items.every((it: any) => it.receivedQty >= it.qty);
        d.status = all ? 'received' : 'partially_received'; if (all && !d.receivedAt) d.receivedAt = new Date();
      }
    }
    Object.assign(d, h);
    for (const k of ['vehicleNo', 'carrier', 'securityName', 'quoteRef', 'poNumber'] as const) if (b[k] !== undefined) d[k] = str(b[k], 80);
    for (const k of ['quoteAmount', 'finalCost'] as const) if (b[k] !== undefined) d[k] = num(b[k]);
    if (b.warrantyMonths !== undefined) d.warrantyMonths = Math.min(60, Math.round(num(b.warrantyMonths)));
    d.history.push({ at: new Date(), by: who(req), action: 'Edited by Manager / Deputy (after dispatch)', note: str(b.editNote, 300) });
    await d.save(); return res.json(out(d, false, uid(req)));
  }
  const items = b.items !== undefined ? cleanItems(b.items) : d.items;
  if (!items.length) return res.status(400).json({ message: 'Add at least one item' });
  Object.assign(d, h); d.items = items;
  // a change after sending for approval goes back to draft: signatures removed, sign and approve again
  if (d.status !== 'draft') {
    const was = d.status; d.status = 'draft'; clearSigns(d);
    d.history.push({ at: new Date(), by: who(req), action: `Changed ${was === 'approved' ? 'after approval' : 'while waiting for approval'} — back to draft, send for approval again`, note: '' });
  } else d.history.push({ at: new Date(), by: who(req), action: 'Edited', note: '' });
  await d.save();
  res.json(out(d, false, uid(req)));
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
    case 'submit': {
      if (!need('draft')) return bad(`Cannot send for approval from "${d.status}"`);
      const st = await stamp(req, b.sign === true); if (!st.ok) return bad(SIGN_AGAIN);
      d.status = 'pending_approval'; d.preparedSign = st.s; if (!d.requestedById) d.requestedById = uid(req);
      log(`Sent for gate pass approval${st.s.image ? ' (signed)' : ''}`); break;
    }
    case 'approve': {
      if (!isApprover(req)) return bad('Only the Manager / Deputy Manager can approve the gate pass', 403);
      if (!need('pending_approval')) return bad('Nothing to approve');
      const st = await stamp(req, b.sign === true); if (!st.ok) return bad(SIGN_AGAIN);
      d.status = 'approved'; d.approvedBy = by; d.approvedAt = now; d.approvedSign = st.s;
      d.selfApproved = !!d.requestedById && d.requestedById === uid(req);
      if (!d.gatePassNo) d.gatePassNo = await nextNo('gatePassNo', `GP-${now.getFullYear()}-`);
      log(`Gate pass ${d.gatePassNo} approved${d.selfApproved ? ' (self-approved' + (st.s.image ? ', signed)' : ')') : st.s.image ? ' (signed)' : ''}`); break;
    }
    case 'reject':
      if (!isApprover(req)) return bad('Only the Manager / Deputy Manager can return the request', 403);
      if (!need('pending_approval', 'approved')) return bad('Nothing to return');
      if (!note) return bad('Give a reason');
      d.status = 'draft'; clearSigns(d); log('Returned to draft', note); break;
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
  // notifications: gate pass waiting → Manager / Deputy; decided → the approvers' ones close and the requester is told
  const link = `/purchase/service?open=${encodeURIComponent(d.srNo)}`;
  if (a === 'submit') await askApprovers(req, d);
  if (a === 'approve' || a === 'reject' || a === 'cancel') {
    await closeFor('service-order', String(d._id), a === 'approve' ? `Approved by ${by}` : a === 'reject' ? `Returned by ${by}` : 'Cancelled');
    if (a !== 'cancel' && d.requestedById && d.requestedById !== uid(req)) {
      const name = d.preparedSign?.name || d.requestedBy || d.createdBy;
      await notifyAssignment({ req, refType: 'service-order-reply', refId: String(d._id), kind: 'approval', toName: name, toUserId: d.requestedById, requireAck: false, link,
        title: a === 'approve' ? `Gate pass ${d.gatePassNo} approved — ${d.srNo}` : `${d.srNo} returned to you`, body: a === 'approve' ? 'Print the gate pass and send the material out.' : `Reason: ${note}` });
    }
  }
  res.json(out(d, false, uid(req)));
});

router.delete('/:id', async (req: Request, res: Response) => {
  if (!isApprover(req)) return res.status(403).json({ message: 'Only the Manager / Deputy Manager can delete' });
  const d: any = await ServiceOrder.findById(req.params.id).catch(() => null);
  if (!d) return res.status(404).json({ message: 'Record not found' });
  await d.deleteOne();   // Manager / Deputy: any stage (the activity log keeps who deleted what)
  res.json({ ok: true });
});

export default router;

import { Router } from 'express';
import SparePart from '../models/SparePart';
import PurchaseRFQ from '../models/PurchaseRFQ';
import { nextRfqNo } from '../services/rfqNo';
import SpareIssue from '../models/SpareIssue';
import { SPARE_CAT_CODES, STANDARD_CODE } from '../config/spareCategories';

const router = Router();

function calcStocks(body: any, existing?: any) {
  const open  = Number(body.openingStock  ?? existing?.openingStock  ?? 0);
  const recv  = Number(body.receivedQty   ?? existing?.receivedQty   ?? 0);
  const iss   = Number(body.issuedQty     ?? existing?.issuedQty     ?? 0);
  const price = Number(body.unitPrice     ?? existing?.unitPrice     ?? 0);
  const currentStock = open + recv - iss;
  const totalValue   = currentStock * price;
  return { currentStock, totalValue };
}

// GET all with optional filters
router.get('/', async (req, res) => {
  try {
    const { storeName, category, search, page = '1', limit = '1000' } = req.query;
    const filter: Record<string, any> = {};
    if (storeName && storeName !== 'All Stores') filter.storeName = storeName;
    if (category  && category  !== 'all')        filter.category  = category;
    if (search) {
      filter.$or = [
        { spareCode: { $regex: search, $options: 'i' } },
        { oldCodes:  { $regex: search, $options: 'i' } },
        { itemName:  { $regex: search, $options: 'i' } },
        { category:  { $regex: search, $options: 'i' } },
        { supplier:  { $regex: search, $options: 'i' } },
      ];
    }
    const skip  = (Number(page) - 1) * Number(limit);
    const total = await SparePart.countDocuments(filter);
    const items = await SparePart.find(filter).sort({ itemName: 1 }).skip(skip).limit(Number(limit));
    res.json({ items, total, page: Number(page), pages: Math.ceil(total / Number(limit)) });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err });
  }
});

const isManager = (req: any) => ['manager', 'deputy_manager'].includes(req?.user?.role);
const who = (req: any) => { const u = req?.user || {}; return u.name ? `${u.name} (${u.email})` : 'Unknown'; };
const r2 = (n: number) => Math.round(n * 100) / 100;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const lean = async (q: any) => (typeof q?.lean === 'function' ? await q.lean() : await q);

// POST /rfq — raise ONE RFQ for several spares that reached the minimum stock (Manager / Deputy).
// Body: { ids: [spare ids], rfq: { subject, requiredBy, contactPerson, ..., items: [{ spareId, description, category, make, quantity, unit, criticalRemarks }] } }
const RFQ_HEADER = ['subject', 'date', 'from', 'contactPerson', 'contactEmail', 'contactPhone', 'purposeOfRFQ', 'scopeOfWork', 'vendors', 'estimatedBudget', 'requiredBy', 'submissionDeadline', 'remarks'];
router.post('/rfq', async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can raise an RFQ' });
    const ids: string[] = [...new Set<string>((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))];
    if (!ids.length) return res.status(400).json({ message: 'Select at least one spare' });
    const spares: any[] = (await lean(SparePart.find({ _id: { $in: ids } }))).filter((s: any) => ids.includes(String(s._id)));
    if (spares.length !== ids.length) return res.status(404).json({ message: 'Some spares were not found — refresh and try again' });
    const done = spares.filter(s => s.rfqNo).map(s => `${s.spareCode} (${s.rfqNo})`);
    if (done.length) return res.status(400).json({ message: `RFQ already raised for ${done.join(', ')}` });
    const r = req.body?.rfq || {};
    const header = Object.fromEntries(RFQ_HEADER.filter(k => r[k] !== undefined).map(k => [k, r[k]]));
    if (!String(header.subject || '').trim()) return res.status(400).json({ message: 'RFQ subject is required' });
    const items = (Array.isArray(r.items) ? r.items : []).map((it: any, i: number) => ({
      slNo: i + 1, category: String(it.category || ''), description: String(it.description || '').trim(), make: String(it.make || ''),
      quantity: Number(it.quantity) || 0, unit: String(it.unit || 'Nos'), criticalRemarks: String(it.criticalRemarks || ''),
    }));
    if (!items.length || items.some((it: any) => !it.description || !(it.quantity > 0))) return res.status(400).json({ message: 'Every RFQ line needs a description and quantity' });
    const rfqNo = await nextRfqNo();
    const codes = spares.map(s => s.spareCode).sort();
    const rfq: any = await PurchaseRFQ.create({ ...header, rfqNo, date: header.date || new Date().toISOString().slice(0, 10), items, status: 'draft', sourceSpares: codes });
    for (const s of spares) await SparePart.findByIdAndUpdate(s._id, { $set: { rfqId: String(rfq._id), rfqNo, rfqAt: new Date() } });
    const o = rfq.toObject ? rfq.toObject() : rfq;
    res.status(201).json({ rfq: { ...o, id: String(o._id) }, spares: (await lean(SparePart.find({ _id: { $in: ids } }))).filter((s: any) => ids.includes(String(s._id))) });
  } catch (err: any) { res.status(400).json({ message: err.message }); }
});

// POST /recode — convert old spare codes to the standard GT-<ELE|INST>-<cat>-<00001> (Manager / Deputy).
// Body: { changes: [{ id, discipline: 'ELE' | 'INST' }] } in the order to number them.
// The server gives the numbers: next free number per discipline + category, continuing after codes already in use.
// The old code is kept in oldCodes (searchable) and issue slips of the spare get the new code.
router.post('/recode', async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can convert spare codes' });
    const changes: any[] = Array.isArray(req.body?.changes) ? req.body.changes : [];
    if (!changes.length) return res.status(400).json({ message: 'Nothing to convert' });
    if (changes.length > 5000) return res.status(400).json({ message: 'Too many at once' });
    const all: any[] = await lean(SparePart.find({}));
    const byId = new Map(all.map(s => [String(s._id), s]));
    const max = new Map<string, number>();   // prefix → highest number in use
    for (const s of all) { const m = String(s.spareCode || '').match(STANDARD_CODE); if (m) { const p = `GT-${m[1]}-${m[2]}-`; max.set(p, Math.max(max.get(p) || 0, parseInt(m[3], 10))); } }
    const problems: string[] = [], plan: { s: any; code: string; disc: string }[] = [], seen = new Set<string>();
    for (const c of changes) {
      const s = byId.get(String(c?.id || ''));
      if (!s || seen.has(String(s._id))) continue;
      seen.add(String(s._id));
      const disc = ['ELE', 'INST'].includes(c?.discipline) ? c.discipline : '';
      const cat = SPARE_CAT_CODES[String(s.category || '')];
      if (!disc) { problems.push(`${s.spareCode}: choose Electrical or Instrumentation`); continue; }
      if (!cat) { problems.push(`${s.spareCode}: category "${s.category || ''}" is not a standard category — review the category first`); continue; }
      if (STANDARD_CODE.test(String(s.spareCode || ''))) continue;   // already standard
      const p = `GT-${disc}-${cat}-`; const n = (max.get(p) || 0) + 1; max.set(p, n);
      plan.push({ s, code: p + String(n).padStart(5, '0'), disc });
    }
    if (problems.length) return res.status(400).json({ message: problems.slice(0, 5).join('; ') + (problems.length > 5 ? ` … (+${problems.length - 5} more)` : '') });
    const by = who(req), done: any[] = [];
    for (const { s, code, disc } of plan) {
      await SparePart.findByIdAndUpdate(s._id, { $set: { spareCode: code, discipline: disc }, $push: { oldCodes: s.spareCode } });
      await SpareIssue.updateMany({ spareId: String(s._id) }, { $set: { spareCode: code } });
      done.push({ id: String(s._id), from: s.spareCode, to: code });
    }
    console.log(`spare codes converted by ${by}: ${done.length}`);
    res.json({ updated: done.length, changes: done });
  } catch (err: any) { res.status(400).json({ message: err?.code === 11000 ? 'A new code is already used — refresh and try again' : err.message }); }
});

// POST /:id/receive — more stock of the same spare arrived (purchase): adds to the stock with the same spare code.
// The unit price becomes the weighted average of the stock on hand and the new purchase, so the stock value stays right.
// Body: { qty, date, poNumber, supplier, unitPrice, remarks }
router.post('/:id/receive', async (req, res) => {
  try {
    const s: any = await lean(SparePart.findById(req.params.id));
    if (!s) return res.status(404).json({ message: 'Spare not found' });
    const b = req.body || {};
    const qty = Number(b.qty);
    if (!(qty > 0)) return res.status(400).json({ message: 'Enter the quantity received' });
    const date = DATE.test(String(b.date || '')) ? String(b.date) : new Date().toISOString().slice(0, 10);
    if (date > new Date(Date.now() + 86400000).toISOString().slice(0, 10)) return res.status(400).json({ message: 'Received date cannot be in the future' });
    const before = Number(s.currentStock) || 0, oldPrice = Number(s.unitPrice) || 0;
    const price = b.unitPrice === '' || b.unitPrice == null ? oldPrice : Number(b.unitPrice);
    if (!(price >= 0)) return res.status(400).json({ message: 'Enter a valid unit price' });
    const after = before + qty;
    const unitPrice = after > 0 ? r2((Math.max(0, before) * oldPrice + qty * price) / after) : price;
    const poNumber = String(b.poNumber || '').trim(), supplier = String(b.supplier || '').trim();
    const set: any = { receivedQty: (Number(s.receivedQty) || 0) + qty, currentStock: after, unitPrice, totalValue: r2(after * unitPrice) };
    if (poNumber && !/oem/i.test(String(s.poNumber || ''))) set.poNumber = poNumber;    // latest PO; OEM marking is kept
    if (supplier) set.supplier = supplier;
    const rfqNo = String(s.rfqNo || '');
    if (rfqNo && !(Number(s.minStock) > 0 && after <= Number(s.minStock))) Object.assign(set, { rfqId: '', rfqNo: '' });   // re-order done
    const receipt = { qty, date, poNumber, supplier, unitPrice: price, rfqNo, remarks: String(b.remarks || '').trim(), stockBefore: before, stockAfter: after, by: who(req), at: new Date() };
    const doc = await SparePart.findByIdAndUpdate(req.params.id, { $set: set, $push: { receipts: receipt } }, { new: true });
    res.json(doc);
  } catch (err: any) { res.status(400).json({ message: err.message }); }
});

// POST /bulk-category — set the category of many spares at once (Manager / Deputy).
// Body: { changes: [{ id, category }] }
router.post('/bulk-category', async (req, res) => {
  if (!['manager', 'deputy_manager'].includes((req as any).user?.role)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can re-categorise spares in bulk' });
  const changes: any[] = Array.isArray(req.body?.changes) ? req.body.changes : [];
  if (!changes.length) return res.status(400).json({ message: 'Nothing to change' });
  if (changes.length > 5000) return res.status(400).json({ message: 'Too many changes at once' });
  let updated = 0;
  for (const c of changes) {
    const category = String(c?.category || '').trim();
    if (!c?.id || !category) continue;
    const r: any = await SparePart.findByIdAndUpdate(String(c.id), { $set: { category } });
    if (r) updated++;
  }
  res.json({ updated });
});

// GET single
router.get('/:id', async (req, res) => {
  try {
    const part = await SparePart.findById(req.params.id);
    if (!part) return res.status(404).json({ message: 'Not found' });
    res.json(part);
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err });
  }
});

// POST create
router.post('/', async (req, res) => {
  try {
    const { currentStock, totalValue } = calcStocks(req.body);
    const part = new SparePart({ ...req.body, currentStock, totalValue });
    await part.save();
    res.status(201).json(part);
  } catch (err: any) {
    if (err?.code === 11000) return res.status(400).json({ message: `Spare Code ${String(req.body?.spareCode || '').trim()} is already used — enter another code` });
    res.status(400).json({ message: err.message });
  }
});

// PUT update
router.put('/:id', async (req, res) => {
  try {
    const existing = await SparePart.findById(req.params.id);
    if (!existing) return res.status(404).json({ message: 'Not found' });
    for (const k of ['receipts', 'rfqId', 'rfqNo', 'rfqAt', 'oldCodes']) delete req.body?.[k];   // kept by receive / RFQ, not by the edit form
    const { currentStock, totalValue } = calcStocks(req.body, existing);
    const updated = await SparePart.findByIdAndUpdate(
      req.params.id,
      { ...req.body, currentStock, totalValue },
      { new: true, runValidators: true }
    );
    res.json(updated);
  } catch (err: any) {
    res.status(400).json({ message: err.message });
  }
});

// DELETE
router.delete('/:id', async (req, res) => {
  try {
    if (!['manager', 'deputy_manager'].includes((req as any).user?.role)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can delete a spare' });
    const part = await SparePart.findByIdAndDelete(req.params.id);
    if (!part) return res.status(404).json({ message: 'Not found' });
    res.json({ message: 'Deleted successfully' });
  } catch (err) {
    res.status(500).json({ message: 'Server error', error: err });
  }
});

export default router;

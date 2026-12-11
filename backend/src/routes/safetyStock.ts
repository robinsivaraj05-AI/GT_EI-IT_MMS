import { Router, Request } from 'express';
import mongoose from 'mongoose';
import { SafetyItem, SafetyTxn, SafetySlip, SafetyFlag } from '../models/SafetyStock';
import PurchaseRFQ from '../models/PurchaseRFQ';
import Notification from '../models/Notification';
import { actor } from '../services/notify';
import { nextRfqNo } from '../services/rfqNo';
import { SAFETY_CAT_CODES, SAFETY_CATEGORIES, STANDARD_SAFETY, RECEIPT_2026_01_01 } from '../config/safetyCategories';

// /api/safety-stock — Safety → Safety Stock: electrical safety components.
// Items (GT-SAF-… codes), the stock ledger (every receipt / issue / return / correction is a movement),
// issue slips with approval (an engineer's slip waits for the Manager / Deputy; the stock leaves the store only when it is approved),
// returns of returnable devices (padlocks, hasps, testers …) and RFQ for items at the re-order level.
const router = Router();
const out = (d: any) => { const o = d?.toObject ? d.toObject() : d; return { ...o, id: String(o._id) }; };
const who = (req: Request) => { const u = (req as any).user || {}; return u.name ? `${u.name} (${u.email})` : 'Unknown'; };
const uid = (req: Request) => String((req as any).user?.id || '');
// Maintaining the item list follows the module access level (role); approving slips needs the login's REAL role
const isManager = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
const realManager = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.baseRole || (req as any).user?.role);
const managerOnly = (req: Request, res: any, next: any) => isManager(req) ? next() : res.status(403).json({ message: 'Only the Manager or Deputy Manager can change the safety stock' });
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);
const dateOf = (s: any) => DATE.test(String(s || '')) ? String(s) : today();
const future = (d: string) => d > new Date(Date.now() + 86400000).toISOString().slice(0, 10);
const r2 = (n: number) => Math.round(n * 100) / 100;
const PENDING = 'Pending approval';
const list = async (M: any, q: any = {}) => { const r: any = M.find(q); return ((typeof r?.lean === 'function' ? await r.lean() : await r) || []) as any[]; };
const one = async (M: any, id: string) => { try { const r: any = M.findById(id); return (typeof r?.lean === 'function' ? await r.lean() : await r) as any; } catch { return null; } };
const nameOnly = (s: string) => String(s || '').replace(/\s*\([^)]*\)\s*$/, '');
const ITEM_FIELDS = ['name', 'category', 'brand', 'modelNo', 'hsCode', 'unit', 'unitPrice', 'minStock', 'returnable', 'location', 'supplier', 'remarks', 'active'];

function cleanItem(b: any) {
  const o: any = {};
  ITEM_FIELDS.forEach(k => { if (b?.[k] !== undefined) o[k] = b[k]; });
  ['name', 'brand', 'modelNo', 'hsCode', 'unit', 'location', 'supplier', 'remarks'].forEach(k => { if (o[k] !== undefined) o[k] = String(o[k] ?? '').trim(); });
  if (o.category !== undefined) o.category = SAFETY_CATEGORIES.includes(String(o.category)) ? String(o.category) : 'OTHERS';
  if (o.unitPrice !== undefined) o.unitPrice = Math.max(0, Number(o.unitPrice) || 0);
  if (o.minStock !== undefined) o.minStock = Math.max(0, Math.floor(Number(o.minStock) || 0));
  if (o.returnable !== undefined) o.returnable = !!o.returnable;
  if (o.active !== undefined) o.active = o.active !== false;
  if (o.unit === '') o.unit = 'Nos';
  return o;
}
async function nextCode(category: string, taken: Set<string>) {
  const c = SAFETY_CAT_CODES[category] || 'OTH', re = new RegExp(`^GT-SAF-${c}-(\\d{5})$`);
  let n = Math.max(0, ...[...taken].map(x => Number(re.exec(x)?.[1] || 0)));
  let code = ''; do { code = `GT-SAF-${c}-${String(++n).padStart(5, '0')}`; } while (taken.has(code));
  taken.add(code); return code;
}
const allCodes = async () => new Set((await list(SafetyItem)).map(i => String(i.code)));

// stock per item from the ledger, and what slips waiting for approval have asked for (reserved)
async function balances() {
  const m = new Map<string, number>();
  (await list(SafetyTxn)).forEach(t => m.set(t.itemId, (m.get(t.itemId) || 0) + (Number(t.qty) || 0)));
  return m;
}
async function reservedMap(except = '') {
  const m = new Map<string, number>();
  (await list(SafetySlip, { status: PENDING })).filter(s => s.status === PENDING && String(s._id) !== except)
    .forEach(s => (s.lines || []).forEach((l: any) => m.set(l.itemId, (m.get(l.itemId) || 0) + (Number(l.qty) || 0))));
  return m;
}
async function nextNo(M: any, field: string, prefix: string, year: string) {
  const re = new RegExp(`^${prefix}-${year}-(\\d+)$`);
  const n = Math.max(0, ...(await list(M, { [field]: new RegExp(`^${prefix}-${year}-`) })).map(d => Number(re.exec(String(d[field]))?.[1] || 0)));
  return `${prefix}-${year}-${String(n + 1).padStart(3, '0')}`;
}
// Save movements (all lines together share a txn no. / group)
async function addTxns(lines: { item: any; qty: number; unitPrice?: number }[], meta: any) {
  const groupId = String(new mongoose.Types.ObjectId()), txnNo = await nextNo(SafetyTxn, 'txnNo', 'ST', String(meta.date || today()).slice(0, 4));
  const bal = await balances(), rows = [];
  for (const l of lines) {
    const after = (bal.get(String(l.item._id)) || 0) + l.qty; bal.set(String(l.item._id), after);
    rows.push(await SafetyTxn.create({ ...meta, txnNo, groupId, itemId: String(l.item._id), code: l.item.code, name: l.item.name, unit: l.item.unit, qty: l.qty,
      unitPrice: l.unitPrice ?? (Number(l.item.unitPrice) || 0), stockAfter: after }));
  }
  return { groupId, txnNo, rows };
}
async function tellRequester(req: Request, s: any, title: string, body: string) {
  if (!s.requestedById || s.requestedById === uid(req)) return;
  try {
    await (Notification as any).create({ toUserId: s.requestedById, toName: nameOnly(s.requestedBy), kind: 'info', title, body,
      link: `/safety/stock?tab=slips&q=${encodeURIComponent(s.slipNo)}`, refType: 'safety-slip', refId: String(s._id), priority: 'Normal', requireAck: false, sentAt: new Date(), ...actor(req) });
  } catch (e: any) { console.error('safety notify:', e?.message); }
}

// ── stock received on 01 Jan 2026 (Belfast QTAA250079) — once per database ──
// Items not in the list yet are added from the standard list; then one receipt for all 27 lines.
// Skipped if this receipt is already in the ledger (entered by hand). A later delete of the entry is not undone.
let receiptJob: Promise<void> | null = null;
async function receipt20260101() {
  const R = RECEIPT_2026_01_01;
  if ((await list(SafetyFlag, { key: R.key })).some(f => f.key === R.key)) return;
  const already = (await list(SafetyTxn, { refNo: R.refNo })).some(t => t.refNo === R.refNo && t.kind === 'Receipt');
  if (!already) {
    const items = await list(SafetyItem), taken = new Set(items.map(i => String(i.code))), lines: { item: any; qty: number }[] = [];
    const norm = (x: string) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    for (let n = 0; n < R.qty.length; n++) {
      const [category, name, brand, modelNo, hsCode, unit, minStock, returnable] = STANDARD_SAFETY[n];
      let item = items.find(i => modelNo ? norm(i.modelNo) === norm(modelNo) : !i.modelNo && norm(i.name) === norm(name));
      if (!item) { item = await SafetyItem.create({ category, name, brand, modelNo, hsCode, unit, minStock, returnable, code: await nextCode(category, taken), createdBy: 'System (stock received 01-Jan-2026)' }); items.push(item); }
      lines.push({ item, qty: R.qty[n] });
    }
    await addTxns(lines, { date: R.date, kind: 'Receipt', refNo: R.refNo, supplier: R.supplier, party: R.supplier,
      remarks: `Stock received on 01 Jan 2026 — ${R.supplier} quotation ${R.refNo}`, by: 'System (stock received 01-Jan-2026)' });
    for (const l of lines) if (!l.item.supplier) await SafetyItem.findByIdAndUpdate(String(l.item._id), { $set: { supplier: R.supplier } });
  }
  await (SafetyFlag as any).create({ key: R.key, note: already ? 'receipt already entered by hand' : '27 lines received' });
}
const ensureReceipt = async () => {
  if (!receiptJob) receiptJob = receipt20260101().catch(e => { console.error('safety receipt 2026-01-01:', e?.message); receiptJob = null; });
  await receiptJob;
};

// ── items ──
router.get('/items', async (_req, res) => {
  await ensureReceipt();
  const bal = await balances(), held = await reservedMap(), txns = await list(SafetyTxn);
  const last = new Map<string, string>(), issued = new Map<string, number>();
  txns.forEach(t => { if ((t.date || '') > (last.get(t.itemId) || '')) last.set(t.itemId, t.date); if (t.kind === 'Issue') issued.set(t.itemId, (issued.get(t.itemId) || 0) - t.qty); });
  // returnable devices still out with people (issued − returned on open slips)
  const outNow = new Map<string, number>();
  (await list(SafetySlip)).filter(s => ['Issued', 'Partly returned'].includes(s.status))
    .forEach(s => (s.lines || []).filter((l: any) => l.returnable).forEach((l: any) => outNow.set(l.itemId, (outNow.get(l.itemId) || 0) + Math.max(0, l.qty - (l.returnedQty || 0)))));
  const items = (await list(SafetyItem)).sort((a, b) => String(a.code).localeCompare(String(b.code)));
  res.json(items.map(i => { const id = String(i._id), stock = bal.get(id) || 0, { photo, ...rest } = i;   // the photo is fetched on its own
    return { ...out(rest), hasPhoto: !!photo, stock, reserved: held.get(id) || 0, free: stock - (held.get(id) || 0), value: r2(Math.max(0, stock) * (Number(i.unitPrice) || 0)), issuedQty: issued.get(id) || 0, withPeople: outNow.get(id) || 0, lastMove: last.get(id) || '' }; }));
});
router.post('/items', managerOnly, async (req, res) => {
  const b = req.body || {}, o = cleanItem(b);
  if (!o.name) return res.status(400).json({ message: 'Enter the item description' });
  o.category = o.category || 'OTHERS';
  const items = await list(SafetyItem);
  const dup = items.find(i => i.name.trim().toLowerCase() === o.name.toLowerCase() && String(i.modelNo || '').toLowerCase() === String(o.modelNo || '').toLowerCase());
  if (dup) return res.status(400).json({ message: `Already in the list as ${dup.code}` });
  const code = await nextCode(o.category, new Set(items.map(i => String(i.code))));
  const doc: any = await SafetyItem.create({ ...o, code, createdBy: who(req) });
  const opening = Math.floor(Number(b.openingStock) || 0);
  if (opening > 0) await addTxns([{ item: doc, qty: opening }], { date: dateOf(b.date), kind: 'Opening', party: '', remarks: 'Opening stock', by: who(req) });
  res.status(201).json(out(doc));
});
// Load the standard list / import from Excel: rows not already in the list (same description + model no.) are added
router.post('/items/import', managerOnly, async (req, res) => {
  const std = req.body?.standard === true;
  const rows: any[] = std ? STANDARD_SAFETY.map(([category, name, brand, modelNo, hsCode, unit, minStock, returnable]) => ({ category, name, brand, modelNo, hsCode, unit, minStock, returnable }))
    : (Array.isArray(req.body?.rows) ? req.body.rows : []);
  if (!rows.length) return res.status(400).json({ message: 'Nothing to import' });
  const items = await list(SafetyItem), taken = new Set(items.map(i => String(i.code)));
  const key = (x: any) => `${String(x.name || '').trim().toLowerCase()}|${String(x.modelNo || '').trim().toLowerCase()}`;
  const have = new Set(items.map(key));
  let added = 0, skipped = 0; const by = who(req), date = today();
  for (const r of rows) {
    const o = cleanItem(r); o.category = o.category || 'OTHERS';
    if (!o.name || have.has(key(o))) { skipped++; continue; }
    have.add(key(o));
    const doc: any = await SafetyItem.create({ ...o, code: await nextCode(o.category, taken), createdBy: by });
    const opening = Math.floor(Number(r.openingStock) || 0);
    if (opening > 0) await addTxns([{ item: doc, qty: opening }], { date, kind: 'Opening', remarks: std ? 'Opening stock' : 'Opening stock (Excel import)', by });
    added++;
  }
  res.status(201).json({ added, skipped });
});
router.put('/items/:id', managerOnly, async (req, res) => {
  const i = await one(SafetyItem, String(req.params.id));
  if (!i) return res.status(404).json({ message: 'Item not found' });
  const o = cleanItem(req.body || {});
  if (o.name === '') return res.status(400).json({ message: 'Enter the item description' });
  // a new category gives a new code; the stock and its history stay with the item
  if (o.category && o.category !== i.category) o.code = await nextCode(o.category, await allCodes());
  const doc = await SafetyItem.findByIdAndUpdate(req.params.id, { $set: o }, { new: true });
  res.json(out(doc));
});
// Delete an item — the Manager / Deputy Manager (their own role). Needs a reason.
// Not while it is on a slip waiting for approval or still out with someone (finish or cancel the slip first).
// Its stock record (receipts, issues, returns) stays in Stock entries as history; an item never moved is removed with its opening entry.
router.delete('/items/:id', async (req, res) => {
  if (!realManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can delete an item' });
  const i = await one(SafetyItem, String(req.params.id));
  if (!i) return res.status(404).json({ message: 'Item not found' });
  const id = String(i._id), reason = String(req.body?.reason || req.query?.reason || '').trim();
  const open = (await list(SafetySlip)).filter(s => ['Pending approval', 'Issued', 'Partly returned'].includes(s.status) && (s.lines || []).some((l: any) => l.itemId === id && (s.status === 'Pending approval' || l.returnable && (l.qty - (l.returnedQty || 0)) > 0)));
  if (open.length) return res.status(400).json({ message: `${i.code} is on slip ${open.map(s => s.slipNo).join(', ')} (${open[0].status.toLowerCase()}) — finish or cancel the slip first` });
  const txns = (await list(SafetyTxn, { itemId: id })).filter(t => t.itemId === id);
  const moved = txns.some(t => t.kind !== 'Opening');
  if (moved && !reason) return res.status(400).json({ message: 'Give the reason for deleting this item (its stock record is kept)' });
  if (!moved) for (const t of txns) await SafetyTxn.findByIdAndDelete(String(t._id));
  else { const stock = txns.reduce((a, t) => a + (Number(t.qty) || 0), 0);
    for (const t of txns) await SafetyTxn.findByIdAndUpdate(String(t._id), { $set: { remarks: [t.remarks, `item deleted ${today()} by ${nameOnly(who(req))}: ${reason}${stock ? ` (stock then ${stock} ${i.unit})` : ''}`].filter(Boolean).join(' · ') } }); }
  await SafetyItem.findByIdAndDelete(id);
  res.json({ message: 'Deleted', kept: moved ? txns.length : 0 });
});

// ── price list: set unit prices from an Excel price list (Manager / Deputy) ──
// Rows match an item by code, else model no., else description. The unit price is set on the item and on the
// stock receipt lines of that price list's reference (e.g. QTAA250079) that have no price yet, so the stock value is right.
// Prices live only in the database (the code is public).
router.post('/prices', managerOnly, async (req, res) => {
  const rows: any[] = Array.isArray(req.body?.rows) ? req.body.rows : [], ref = String(req.body?.ref || '').trim().slice(0, 60);
  if (!rows.length) return res.status(400).json({ message: 'The price list is empty' });
  const norm = (x: any) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const items = await list(SafetyItem), txns = await list(SafetyTxn);
  const updated: any[] = [], notFound: string[] = [], bad: string[] = [], seen = new Set<string>();
  for (const r of rows) {
    const label = String(r.code || r.modelNo || r.name || '').trim() || '(blank row)';
    const price = Number(String(r.unitPrice ?? '').replace(/[, ]/g, ''));
    if (String(r.unitPrice ?? '').trim() === '' || !Number.isFinite(price) || price < 0) { bad.push(label); continue; }
    const it = (r.code && items.find(i => norm(i.code) === norm(r.code)))
      || (r.modelNo && items.find(i => i.modelNo && norm(i.modelNo) === norm(r.modelNo)))
      || (r.name && items.find(i => norm(i.name) === norm(r.name)));
    if (!it) { notFound.push(label); continue; }
    const id = String(it._id); if (seen.has(id)) continue; seen.add(id);
    const p = r2(price);
    await SafetyItem.findByIdAndUpdate(id, { $set: { unitPrice: p, priceRef: ref || 'Price list', priceAt: new Date() } });
    let lines = 0;
    for (const t of txns) if (t.itemId === id && t.kind === 'Receipt' && !(Number(t.unitPrice) > 0) && (!ref || t.refNo === ref || t.poNumber === ref)) { await SafetyTxn.findByIdAndUpdate(String(t._id), { $set: { unitPrice: p } }); lines++; }
    updated.push({ code: it.code, name: it.name, from: Number(it.unitPrice) || 0, to: p, receiptLines: lines });
  }
  res.json({ updated: updated.length, items: updated, notFound, bad });
});

// ── item photo ──
router.get('/items/:id/photo', async (req, res) => {
  const i = await one(SafetyItem, String(req.params.id));
  if (!i) return res.status(404).json({ message: 'Item not found' });
  res.json({ photo: i.photo || '' });
});
// add / replace (a small JPEG data URL) or remove ('') — Manager / Deputy
router.put('/items/:id/photo', managerOnly, async (req, res) => {
  const photo = String(req.body?.photo ?? '');
  if (photo && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) return res.status(400).json({ message: 'Send a JPEG, PNG or WebP picture' });
  if (photo.length > 400000) return res.status(400).json({ message: 'The picture is too large — use a smaller one' });
  const doc = await SafetyItem.findByIdAndUpdate(String(req.params.id), photo ? { $set: { photo, photoAt: new Date() } } : { $set: { photo: '' }, $unset: { photoAt: 1 } }, { new: true });
  if (!doc) return res.status(404).json({ message: 'Item not found' });
  res.json({ message: photo ? 'Photo saved' : 'Photo removed' });
});

// ── stock movements ──
router.get('/txns', async (req, res) => {
  const itemId = String(req.query.itemId || '');
  const rows = (await list(SafetyTxn, itemId ? { itemId } : {})).filter(t => !itemId || t.itemId === itemId);
  res.json(rows.sort((a, b) => String(b.date).localeCompare(String(a.date)) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map(out));
});
async function linesOf(raw: any, signed = false) {
  const want = (Array.isArray(raw) ? raw : []).map((l: any) => ({ itemId: String(l.itemId || ''), qty: signed ? Math.trunc(Number(l.qty) || 0) : Math.floor(Number(l.qty) || 0), unitPrice: l.unitPrice }))
    .filter((l: any) => l.itemId && (signed ? l.qty !== 0 : l.qty > 0));
  const items = new Map((await list(SafetyItem)).map(i => [String(i._id), i]));
  const missing = want.filter((l: any) => !items.has(l.itemId));
  return { lines: want.filter((l: any) => items.has(l.itemId)).map((l: any) => ({ ...l, item: items.get(l.itemId) })), missing: missing.length };
}
// Receive stock (purchase / RFQ / direct): adds to the stock; the unit price becomes the weighted average
router.post('/receive', managerOnly, async (req, res) => {
  const b = req.body || {}, { lines, missing } = await linesOf(b.lines);
  if (missing) return res.status(404).json({ message: 'Some items were not found — refresh and try again' });
  if (!lines.length) return res.status(400).json({ message: 'Enter the received quantity for at least one item' });
  const date = dateOf(b.date); if (future(date)) return res.status(400).json({ message: 'Received date cannot be in the future' });
  if (lines.some((l: any) => l.unitPrice !== undefined && l.unitPrice !== '' && !(Number(l.unitPrice) >= 0))) return res.status(400).json({ message: 'Enter a valid unit price' });
  const bal = await balances(), poNumber = String(b.poNumber || '').trim(), supplier = String(b.supplier || '').trim();
  for (const l of lines) {
    const before = Math.max(0, bal.get(l.itemId) || 0), old = Number(l.item.unitPrice) || 0;
    const price = l.unitPrice === undefined || l.unitPrice === '' ? old : Number(l.unitPrice);
    l.price = price;
    const after = before + l.qty, set: any = { unitPrice: after > 0 ? r2((before * old + l.qty * price) / after) : price };
    if (supplier) set.supplier = supplier;
    if (l.item.rfqNo && !(Number(l.item.minStock) > 0 && after <= Number(l.item.minStock))) Object.assign(set, { rfqId: '', rfqNo: '' });   // re-order done
    await SafetyItem.findByIdAndUpdate(l.itemId, { $set: set });
  }
  const g = await addTxns(lines.map((l: any) => ({ item: l.item, qty: l.qty, unitPrice: l.price })), { date, kind: 'Receipt', refNo: poNumber, poNumber, supplier,
    rfqNo: String(b.rfqNo || lines.find((l: any) => l.item.rfqNo)?.item.rfqNo || '').trim(), party: supplier, remarks: String(b.remarks || '').trim(), by: who(req) });
  res.status(201).json({ txnNo: g.txnNo, groupId: g.groupId, txns: g.rows.map(out) });
});
// Physical stock count: + found / − missing, damaged, expired (reason required)
router.post('/adjust', managerOnly, async (req, res) => {
  const b = req.body || {}, { lines, missing } = await linesOf(b.lines, true), remarks = String(b.remarks || '').trim();
  if (missing) return res.status(404).json({ message: 'Some items were not found — refresh and try again' });
  if (!lines.length) return res.status(400).json({ message: 'Enter at least one correction (+ or −)' });
  if (!remarks) return res.status(400).json({ message: 'Give the reason for the correction (e.g. stock count, damaged, expired)' });
  const bal = await balances(), neg = lines.filter((l: any) => (bal.get(l.itemId) || 0) + l.qty < 0);
  if (neg.length) return res.status(400).json({ message: `Stock cannot go below 0 — ${neg.map((l: any) => `${l.item.name}: in stock ${bal.get(l.itemId) || 0}`).join('; ')}` });
  const g = await addTxns(lines.map((l: any) => ({ item: l.item, qty: l.qty })), { date: dateOf(b.date), kind: 'Adjustment', remarks, by: who(req) });
  res.status(201).json({ txnNo: g.txnNo, groupId: g.groupId, txns: g.rows.map(out) });
});
// Undo a receipt / correction / opening entry (all lines saved together). Issues and returns are undone on the slip.
router.delete('/txns/:groupId', managerOnly, async (req, res) => {
  const rows = (await list(SafetyTxn, { groupId: req.params.groupId })).filter(t => t.groupId === req.params.groupId);
  if (!rows.length) return res.status(404).json({ message: 'Stock entry not found' });
  if (rows.some(t => t.refType === 'slip')) return res.status(400).json({ message: 'This entry belongs to an issue slip — cancel or return on the slip instead' });
  const bal = await balances(), neg = rows.filter(t => (bal.get(t.itemId) || 0) - t.qty < 0);
  if (neg.length) return res.status(400).json({ message: `Cannot remove — the stock would go below 0 (${neg.map(t => t.name).join(', ')} already issued)` });
  for (const t of rows) await SafetyTxn.findByIdAndDelete(String(t._id));
  res.json({ message: 'Deleted' });
});

// ── issue slips ──
router.get('/slips', async (req, res) => {
  const me = uid(req);
  res.json((await list(SafetySlip)).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()).map(s => ({ ...out(s), mine: !!me && s.requestedById === me })));
});
const lineText = (s: any) => (s.lines || []).map((l: any) => `${l.qty} ${l.unit} ${l.name}`).join(', ');
async function issueSlip(req: Request, s: any, by: string) {
  await addTxns(s.lines.map((l: any) => ({ item: { _id: l.itemId, code: l.code, name: l.name, unit: l.unit }, qty: -l.qty, unitPrice: l.unitPrice })),
    { date: today(), kind: 'Issue', refType: 'slip', refId: String(s._id), refNo: s.slipNo, party: s.issuedToName, remarks: [s.area, s.equipment, s.purpose].filter(Boolean).join(' · '), by });
}
router.post('/slips', async (req, res) => {
  const b = req.body || {}, { lines, missing } = await linesOf(b.lines);
  if (missing) return res.status(404).json({ message: 'Some items were not found — refresh and try again' });
  if (!lines.length) return res.status(400).json({ message: 'Add at least one item with quantity' });
  if (new Set(lines.map((l: any) => l.itemId)).size !== lines.length) return res.status(400).json({ message: 'The same item is added twice — put the total quantity on one line' });
  if (!String(b.issuedToName || '').trim()) return res.status(400).json({ message: 'Select who takes the items' });
  if (!String(b.purpose || '').trim() && !String(b.equipment || '').trim()) return res.status(400).json({ message: 'Enter where / why it is used (equipment or purpose)' });
  const date = dateOf(b.date); if (future(date)) return res.status(400).json({ message: 'Date cannot be in the future' });
  const direct = realManager(req), bal = await balances(), held = direct ? new Map<string, number>() : await reservedMap();
  const short = lines.filter((l: any) => l.qty > (bal.get(l.itemId) || 0) - (held.get(l.itemId) || 0));
  if (short.length) return res.status(400).json({ message: `Not enough in stock — ${short.map((l: any) => { const st = bal.get(l.itemId) || 0, h = held.get(l.itemId) || 0; return `${l.item.name}: ${Math.max(0, st - h)} ${l.item.unit} free${h ? ` (${h} on slips waiting for approval)` : ''}`; }).join('; ')}` });
  const by = who(req), slipNo = await nextNo(SafetySlip, 'slipNo', 'SS', date.slice(0, 4));
  const doc: any = await SafetySlip.create({
    slipNo, date, lines: lines.map((l: any) => ({ itemId: l.itemId, code: l.item.code, name: l.item.name, unit: l.item.unit, category: l.item.category, qty: l.qty, unitPrice: Number(l.item.unitPrice) || 0, returnedQty: 0, returnable: !!l.item.returnable })),
    issuedToName: String(b.issuedToName).trim(), issuedToEmpId: String(b.issuedToEmpId || ''), area: String(b.area || '').trim(), equipment: String(b.equipment || '').trim(), purpose: String(b.purpose || '').trim(),
    permitNo: String(b.permitNo || '').trim(), returnBy: DATE.test(String(b.returnBy || '')) ? String(b.returnBy) : '', remarks: String(b.remarks || '').trim(),
    status: direct ? 'Issued' : PENDING, requestedBy: by, requestedById: uid(req), ...(direct ? { decidedBy: by, decidedAt: new Date() } : {}),
    history: [{ action: direct ? 'Issued (Manager / Deputy)' : 'Requested', by, at: new Date(), comment: `for ${String(b.issuedToName).trim()}` }],
  });
  if (direct) await issueSlip(req, doc, by);
  res.status(201).json(out(doc));
});
// Approve (quantities may be reduced) → the stock leaves the store now
router.post('/slips/:id/approve', async (req, res) => {
  if (!realManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can approve an issue slip' });
  const s = await one(SafetySlip, String(req.params.id));
  if (!s) return res.status(404).json({ message: 'Issue slip not found' });
  if (s.status !== PENDING) return res.status(400).json({ message: `This slip is already ${String(s.status).toLowerCase()}` });
  let lines = s.lines;
  if (Array.isArray(req.body?.qty)) {
    lines = s.lines.map((l: any, n: number) => ({ ...l, qty: Math.min(l.qty, Math.max(0, Math.floor(Number(req.body.qty[n] ?? l.qty) || 0))) })).filter((l: any) => l.qty > 0);
    if (!lines.length) return res.status(400).json({ message: 'All quantities are 0 — reject instead' });
  }
  const bal = await balances(), short = lines.filter((l: any) => l.qty > (bal.get(l.itemId) || 0));
  if (short.length) return res.status(400).json({ message: `Not enough in stock now — ${short.map((l: any) => `${l.name}: ${bal.get(l.itemId) || 0} ${l.unit}`).join('; ')}. Receive stock first or reduce the quantity.` });
  const items = new Map((await list(SafetyItem)).map(i => [String(i._id), i]));
  lines = lines.map((l: any) => ({ ...l, unitPrice: Number(items.get(l.itemId)?.unitPrice) || l.unitPrice || 0 }));
  const by = who(req), comment = String(req.body?.comment || '').trim(), changed = lines.length !== s.lines.length || lines.some((l: any, n: number) => l.qty !== s.lines[n]?.qty);
  const doc: any = await SafetySlip.findByIdAndUpdate(req.params.id, { $set: { status: 'Issued', lines, decidedBy: by, decidedAt: new Date(), decisionComment: comment },
    $push: { history: { action: 'Approved & issued', by, at: new Date(), comment: [changed ? `quantity changed: ${lineText({ lines })}` : '', comment].filter(Boolean).join(' · ') } } }, { new: true });
  await issueSlip(req, { ...s, lines }, by);
  await tellRequester(req, s, `Safety issue approved — ${s.slipNo}`, `${lineText({ lines })} approved by ${(req as any).user?.name || 'Manager'}. Collect it from the safety store.`);
  res.json(out(doc));
});
router.post('/slips/:id/reject', async (req, res) => {
  if (!realManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can reject an issue slip' });
  const s = await one(SafetySlip, String(req.params.id));
  if (!s) return res.status(404).json({ message: 'Issue slip not found' });
  if (s.status !== PENDING) return res.status(400).json({ message: `This slip is already ${String(s.status).toLowerCase()}` });
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({ message: 'Give the reason for rejecting' });
  const by = who(req);
  const doc = await SafetySlip.findByIdAndUpdate(req.params.id, { $set: { status: 'Rejected', decidedBy: by, decidedAt: new Date(), decisionComment: reason }, $push: { history: { action: 'Rejected', by, at: new Date(), comment: reason } } }, { new: true });
  await tellRequester(req, s, `Safety issue rejected — ${s.slipNo}`, `${lineText(s)}: ${reason}`);
  res.json(out(doc));
});
router.post('/slips/:id/withdraw', async (req, res) => {
  const s = await one(SafetySlip, String(req.params.id));
  if (!s) return res.status(404).json({ message: 'Issue slip not found' });
  if (s.status !== PENDING) return res.status(400).json({ message: 'Only a slip waiting for approval can be withdrawn' });
  if (s.requestedById !== uid(req) && !realManager(req)) return res.status(403).json({ message: 'You can withdraw only your own slip' });
  const by = who(req);
  const doc = await SafetySlip.findByIdAndUpdate(req.params.id, { $set: { status: 'Cancelled' }, $push: { history: { action: 'Withdrawn', by, at: new Date(), comment: 'Withdrawn before approval' } } }, { new: true });
  res.json(out(doc));
});
// Return items to the store (returnable devices after the job, or unused quantity)
router.post('/slips/:id/return', async (req, res) => {
  const s = await one(SafetySlip, String(req.params.id));
  if (!s) return res.status(404).json({ message: 'Issue slip not found' });
  if (!['Issued', 'Partly returned'].includes(s.status)) return res.status(400).json({ message: 'Only an issued slip can be returned' });
  const want: number[] = (Array.isArray(req.body?.qty) ? req.body.qty : []).map((q: any) => Math.max(0, Math.floor(Number(q) || 0)));
  const bad = s.lines.find((l: any, n: number) => (want[n] || 0) > l.qty - (l.returnedQty || 0));
  if (bad) return res.status(400).json({ message: `${bad.name}: only ${bad.qty - (bad.returnedQty || 0)} ${bad.unit} still out` });
  if (!want.some(q => q > 0)) return res.status(400).json({ message: 'Enter the quantity returned' });
  const date = dateOf(req.body?.date), by = who(req), cond = String(req.body?.remarks || '').trim();
  const back = s.lines.map((l: any, n: number) => ({ l, q: want[n] || 0 })).filter((x: any) => x.q > 0);
  await addTxns(back.map((x: any) => ({ item: { _id: x.l.itemId, code: x.l.code, name: x.l.name, unit: x.l.unit }, qty: x.q, unitPrice: x.l.unitPrice })),
    { date, kind: 'Return', refType: 'slip', refId: String(s._id), refNo: s.slipNo, party: s.issuedToName, remarks: cond || 'Returned to store', by });
  const lines = s.lines.map((l: any, n: number) => ({ ...l, returnedQty: (l.returnedQty || 0) + (want[n] || 0) }));
  // done when every returnable device is back (consumables on the slip are used up); a slip with only consumables needs all of it back
  const keep = lines.some((l: any) => l.returnable) ? lines.filter((l: any) => l.returnable) : lines;
  const all = keep.every((l: any) => l.returnedQty >= l.qty);
  const doc = await SafetySlip.findByIdAndUpdate(req.params.id, { $set: { lines, status: all ? 'Returned' : 'Partly returned' },
    $push: { history: { action: all ? 'Returned (all)' : 'Returned (part)', by, at: new Date(), comment: `${back.map((x: any) => `${x.q} ${x.l.unit} ${x.l.name}`).join(', ')}${cond ? ` — ${cond}` : ''}` } } }, { new: true });
  res.json(out(doc));
});
// Cancel a wrong slip (Manager / Deputy): what is still out goes back to stock
router.post('/slips/:id/cancel', async (req, res) => {
  if (!realManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can cancel an issue slip' });
  const s = await one(SafetySlip, String(req.params.id));
  if (!s) return res.status(404).json({ message: 'Issue slip not found' });
  if (!['Issued', 'Partly returned'].includes(s.status)) return res.status(400).json({ message: s.status === PENDING ? 'Approve or reject it instead' : `This slip is ${String(s.status).toLowerCase()}` });
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({ message: 'Give the reason for cancelling' });
  const by = who(req), open = s.lines.map((l: any) => ({ l, q: l.qty - (l.returnedQty || 0) })).filter((x: any) => x.q > 0);
  if (open.length) await addTxns(open.map((x: any) => ({ item: { _id: x.l.itemId, code: x.l.code, name: x.l.name, unit: x.l.unit }, qty: x.q, unitPrice: x.l.unitPrice })),
    { date: today(), kind: 'Return', refType: 'slip', refId: String(s._id), refNo: s.slipNo, party: s.issuedToName, remarks: `Slip cancelled — ${reason}`, by });
  const doc = await SafetySlip.findByIdAndUpdate(req.params.id, { $set: { status: 'Cancelled' }, $push: { history: { action: 'Cancelled', by, at: new Date(), comment: reason } } }, { new: true });
  res.json(out(doc));
});

// ── RFQ for items at the re-order level → a Draft RFQ in Purchase → RFQ ──
const RFQ_HEADER = ['subject', 'date', 'from', 'contactPerson', 'contactEmail', 'contactPhone', 'purposeOfRFQ', 'scopeOfWork', 'vendors', 'estimatedBudget', 'requiredBy', 'submissionDeadline', 'remarks'];
export async function createRfq(body: any, codes: string[]) {
  const r = body?.rfq || {};
  const header = Object.fromEntries(RFQ_HEADER.filter(k => r[k] !== undefined).map(k => [k, r[k]]));
  if (!String(header.subject || '').trim()) throw Object.assign(new Error('RFQ subject is required'), { status: 400 });
  const items = (Array.isArray(r.items) ? r.items : []).map((it: any, i: number) => ({ slNo: i + 1, category: String(it.category || ''), description: String(it.description || '').trim(),
    make: String(it.make || ''), quantity: Number(it.quantity) || 0, unit: String(it.unit || 'Nos'), criticalRemarks: String(it.criticalRemarks || '') }));
  if (!items.length || items.some((it: any) => !it.description || !(it.quantity > 0))) throw Object.assign(new Error('Every RFQ line needs a description and quantity'), { status: 400 });
  const rfqNo = await nextRfqNo();
  const rfq: any = await PurchaseRFQ.create({ ...header, rfqNo, date: header.date || today(), items, status: 'draft', sourceSpares: codes });
  return { rfq, rfqNo };
}
router.post('/rfq', async (req, res) => {
  try {
    if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can raise an RFQ' });
    const ids: string[] = [...new Set<string>((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String))];
    if (!ids.length) return res.status(400).json({ message: 'Select at least one item' });
    const items = (await list(SafetyItem)).filter(i => ids.includes(String(i._id)));
    if (items.length !== ids.length) return res.status(404).json({ message: 'Some items were not found — refresh and try again' });
    const done = items.filter(i => i.rfqNo).map(i => `${i.code} (${i.rfqNo})`);
    if (done.length) return res.status(400).json({ message: `RFQ already raised for ${done.join(', ')}` });
    const { rfq, rfqNo } = await createRfq(req.body, items.map(i => i.code).sort());
    for (const i of items) await SafetyItem.findByIdAndUpdate(String(i._id), { $set: { rfqId: String(rfq._id), rfqNo, rfqAt: new Date() } });
    res.status(201).json({ rfq: out(rfq) });
  } catch (err: any) { res.status(err.status || 400).json({ message: err.message }); }
});

export default router;

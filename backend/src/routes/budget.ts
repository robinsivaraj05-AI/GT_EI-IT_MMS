import { Router, Request, Response } from 'express';
import Budget, { BUDGET_TYPES } from '../models/Budget';
import PurchasePO from '../models/PurchasePO';
import Employee from '../models/Employee';
import { authorize } from '../middleware/auth';

// /api/budget — E&I yearly budget (Fixed / Variable / Project), monthly actuals, year-on-year roll-over.
// Read: anyone who may open the Budget page. Plan + actuals: Manager / Deputy Manager (or a login the Super Admin
// gave "Edit" on Finance). Approve / delete: Manager only. An approved plan is locked; "Revise" re-opens it.
const router = Router();
const MANAGE = authorize('manager', 'deputy_manager');
const MANAGER = authorize('manager');

const yearOf = (v: unknown) => { const y = Number(v); return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : 0; };
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Math.max(-1e10, Math.min(1e10, Math.round(n * 100) / 100)) : 0; };
const str = (v: unknown, max = 200) => String(v ?? '').trim().slice(0, max);
const twelve = (a: unknown) => Array.from({ length: 12 }, (_, i) => num(Array.isArray(a) ? a[i] : 0));
const sum = (a: number[] = []) => a.reduce((s, x) => s + (Number(x) || 0), 0);
const who = (req: Request) => { const u: any = (req as any).user || {}; return u.name || u.email || 'user'; };
const lineTotal = (l: any) => sum(l.planned);
const planTotal = (b: any) => sum((b.lines || []).map(lineTotal));

function cleanLine(l: any) {
  const type = BUDGET_TYPES.includes(l?.type) ? l.type : 'variable';
  return {
    ...(l?._id && /^[0-9a-f]{24}$/i.test(String(l._id)) ? { _id: String(l._id) } : {}),
    type, category: str(l?.category, 80), description: str(l?.description, 200), costCenter: str(l?.costCenter, 80),
    owner: str(l?.owner, 80), nature: l?.nature === 'CAPEX' ? 'CAPEX' : (type === 'project' && l?.nature !== 'OPEX' ? 'CAPEX' : 'OPEX'),
    basis: str(l?.basis, 200), poNumber: str(l?.poNumber, 60), projectRef: str(l?.projectRef, 40), planned: twelve(l?.planned), actual: twelve(l?.actual),
    priorActual: num(l?.priorActual), remarks: str(l?.remarks, 300),
    payFreq: FREQS.includes(l?.payFreq) ? l.payFreq : 'monthly', payStart: Math.min(11, Math.max(0, Math.round(num(l?.payStart)))),
  };
}

// Payment months for a frequency + first payment month (monthly = start month to Dec; others repeat through the year)
const FREQS = ['monthly', 'quarterly', 'half-yearly', 'yearly'];
function freqMonths(freq: string, start: number) {
  if (freq === 'monthly') return Array.from({ length: 12 - start }, (_, i) => start + i);
  const step = freq === 'quarterly' ? 3 : freq === 'half-yearly' ? 6 : 12;
  return Array.from({ length: 12 / step }, (_, k) => (start + k * step) % 12).sort((a, b) => a - b);
}
// equal payments rounded to `step`; the last payment takes the difference so the total stays exact
function phaseRound(total: number, months: number[], step: number) {
  const out = Array(12).fill(0), n = months.length; if (!n) return out;
  // a smaller line can't take a big round step (11 × 3,000 + 7,584): step down 1000 → 100 → 10 → 1 until the last payment is close
  for (let st = Math.max(1, step || 1); ; st = Math.max(1, Math.floor(st / 10))) {
    let each = Math.round(total / n / st) * st;
    if (each * (n - 1) > total) each = Math.floor(total / n / st) * st;
    const last = Math.round(total) - each * (n - 1);
    if (st === 1 || Math.abs(last - each) <= Math.max(1, each * 0.1)) { months.forEach(m => { out[m] = each; }); out[months[n - 1]] = last; return out; }
  }
}
const ROUNDS = [1, 10, 100, 1000];

// Spread an annual amount over 12 months, following a shape (or evenly); whole dirhams, total kept exact.
function phase(total: number, shape?: number[]) {
  const s = shape && sum(shape) > 0 ? shape.map(x => Math.max(0, x)) : Array(12).fill(1);
  const t = sum(s);
  const out = s.map(x => Math.round(total * x / t));
  out[11] += Math.round(total) - sum(out);
  return out;
}

// E&I starting template — the usual cost heads (amounts filled in by the team)
const TEMPLATE: Array<[string, string, string]> = [
  ['fixed', 'AMC contracts', 'Annual maintenance contracts (DG, UPS, HVAC, fire alarm, lifts…)'],
  ['fixed', 'Contract manpower', 'Outsourced technicians / helpers on monthly contract'],
  ['fixed', 'Calibration contracts', 'Instrument calibration — yearly contract'],
  ['fixed', 'Software & licences', 'SCADA / PLC / CMMS licences and subscriptions'],
  ['fixed', 'Long-term rentals', 'Equipment on monthly rent'],
  ['fixed', 'Statutory inspections', 'Third-party inspections, certificates, insurance'],
  ['variable', 'Spare parts', 'Electrical & instrumentation spares'],
  ['variable', 'Consumables', 'Cables, lugs, tapes, cleaning and small items'],
  ['variable', 'Breakdown repairs', 'External repairs, rewinding, service visits'],
  ['variable', 'Outsource jobs', 'On-call contractor jobs'],
  ['variable', 'Tools & instruments', 'New / replacement tools and test instruments'],
  ['variable', 'PPE & safety', 'PPE, LOTO, arc-flash items'],
  ['variable', 'Training', 'Courses, certification, authorisations'],
];

const summary = (b: any) => {
  const t: any = { year: b.year, status: b.status, currency: b.currency, contingencyPct: b.contingencyPct, fixed: 0, variable: 0, project: 0, actual: 0, lines: (b.lines || []).length };
  for (const l of b.lines || []) { t[l.type] += lineTotal(l); t.actual += sum(l.actual); }
  t.total = t.fixed + t.variable + t.project;
  return t;
};

// ── names for the Owner dropdown: active staff only, name + designation (no photos or personal data) ──
// ── purchase orders for the PO number field (suggestions): not cancelled, newest first ──
router.get('/pos', async (_req: Request, res: Response) => {
  const rows: any[] = await PurchasePO.find({ status: { $ne: 'cancelled' } }, { poNo: 1, poDate: 1, vendor: 1, totalValue: 1, createdAt: 1 }).lean();
  res.json(rows.filter(p => p.poNo).map(p => ({ poNo: String(p.poNo), vendor: p.vendor || '', value: Math.round(Number(p.totalValue) || 0), date: p.poDate || '' }))
    .sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 1000));
});

router.get('/people', async (_req: Request, res: Response) => {
  const rows: any[] = await Employee.find({}, 'name designation section status').lean();
  res.json(rows.filter(e => e.name && !['resigned', 'suspended'].includes(e.status))
    .map(e => ({ name: String(e.name).trim(), designation: e.designation || '', section: e.section || '' }))
    .sort((a, b) => a.name.localeCompare(b.name)));
});

// ── list of years (for the year picker and year-on-year) ──
router.get('/', async (_req: Request, res: Response) => {
  const all = await Budget.find().sort({ year: 1 }).lean();
  res.json(all.map(summary));
});

router.get('/:year', async (req: Request, res: Response) => {
  const year = yearOf(req.params.year); if (!year) return res.status(400).json({ message: 'Invalid year' });
  const b = await Budget.findOne({ year }).lean();
  if (!b) return res.status(404).json({ message: `No budget for ${year} yet` });
  res.json(b);
});

// Purchase orders raised in the year, per month (committed spend — reference for the actuals)
router.get('/:year/purchase', async (req: Request, res: Response) => {
  const year = yearOf(req.params.year); if (!year) return res.status(400).json({ message: 'Invalid year' });
  const pos = await PurchasePO.find({ status: { $ne: 'cancelled' } }, { poDate: 1, totalValue: 1, createdAt: 1 }).lean();
  const m = Array(12).fill(0); let count = 0;
  for (const p of pos as any[]) {
    const d = new Date(p.poDate || p.createdAt);
    if (isNaN(d.getTime()) || d.getFullYear() !== year) continue;
    m[d.getMonth()] += Number(p.totalValue) || 0; count++;
  }
  res.json({ year, monthly: m.map(x => Math.round(x)), total: Math.round(sum(m)), count });
});

// ── create a year: empty, from the E&I template, or from earlier years (experience) + uplift ──
//   method: 'template' | 'empty' | 'budget' (last year's budget) | 'actual' (last year's actual, annualised if
//   the year is not finished) | 'avg3' (average actual of up to 3 earlier years)
router.post('/', MANAGE, async (req: Request, res: Response) => {
  const b = req.body || {};
  const year = yearOf(b.year); if (!year) return res.status(400).json({ message: 'Enter a year between 2000 and 2100' });
  if (await Budget.exists({ year })) return res.status(409).json({ message: `The ${year} budget already exists` });
  const method = ['template', 'empty', 'budget', 'actual', 'avg3'].includes(b.method) ? b.method : 'template';
  const uplift = Math.max(-50, Math.min(100, num(b.upliftPct)));
  const includeProjects = !!b.includeProjects;
  let lines: any[] = [], basedOn = '';
  let inflationPct = 3, contingencyPct = 5, amberPct = 5, redPct = 10, roundTo = 100;

  if (method === 'template') { lines = TEMPLATE.map(([type, category, description]) => cleanLine({ type, category, description })); basedOn = 'E&I template'; }
  else if (method !== 'empty') {
    const fromYear = yearOf(b.fromYear) || year - 1;
    const src: any = await Budget.findOne({ year: fromYear }).lean();
    if (!src) return res.status(400).json({ message: `There is no ${fromYear} budget to start from` });
    ({ inflationPct, contingencyPct, amberPct, redPct } = src); roundTo = src.roundTo ?? 100;
    // months with actuals entered in the source year (to annualise a year that is still running)
    const filled = Math.max(0, ...src.lines.map((l: any) => { let k = 0; l.actual.forEach((v: number, i: number) => { if (v) k = i + 1; }); return k; }));
    const older: any[] = method === 'avg3' ? await Budget.find({ year: { $in: [fromYear - 1, fromYear - 2] } }).lean() : [];
    const key = (l: any) => `${l.type}|${(l.category || '').toLowerCase()}|${(l.description || '').toLowerCase()}`;
    for (const l of src.lines) {
      if (l.type === 'project' && !includeProjects) continue;
      const act = sum(l.actual), annualised = filled > 0 && filled < 12 ? act * 12 / filled : act;
      let base = lineTotal(l);
      if (method === 'actual' && filled > 0) base = annualised;   // no actuals entered yet → the budget is the only experience
      if (method === 'avg3' && filled > 0) {
        const vals = [annualised, ...older.map(o => { const m = o.lines.find((x: any) => key(x) === key(l)); return m ? sum(m.actual) : null; }).filter((v): v is number => v !== null && v > 0)];
        base = vals.reduce((s, v) => s + v, 0) / vals.length;
      }
      const total = Math.round(base * (1 + uplift / 100));
      lines.push(cleanLine({ ...l, _id: undefined, poNumber: '', planned: l.payFreq ? phaseRound(total, freqMonths(l.payFreq, l.payStart || 0), roundTo) : phase(total, l.planned), actual: [], priorActual: Math.round(act) }));
    }
    const label = { budget: 'budget', actual: filled === 0 ? 'budget (no actuals entered yet)' : filled < 12 ? `actual (Jan–${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][filled - 1]} annualised)` : 'actual', avg3: filled === 0 ? 'budget (no actuals entered yet)' : '3-year average actual' }[method as 'budget' | 'actual' | 'avg3'];
    basedOn = `${fromYear} ${label} ${uplift >= 0 ? '+' : ''}${uplift}%${includeProjects ? ' (projects included)' : ''}`;
  }
  const doc = await Budget.create({ year, lines, basedOn, inflationPct, contingencyPct, amberPct, redPct, roundTo, preparedBy: who(req),
    history: [{ at: new Date(), by: who(req), action: 'Created', note: basedOn, total: sum(lines.map(lineTotal)) }] });
  res.status(201).json(doc);
});

// ── save the plan (header + lines). Approved / closed: only notes and the colour limits can change ──
router.put('/:year', MANAGE, async (req: Request, res: Response) => {
  const year = yearOf(req.params.year); if (!year) return res.status(400).json({ message: 'Invalid year' });
  const doc: any = await Budget.findOne({ year }); if (!doc) return res.status(404).json({ message: 'Budget not found' });
  const b = req.body || {};
  if (b.notes !== undefined) doc.notes = str(b.notes, 2000);
  if (b.amberPct !== undefined) doc.amberPct = Math.max(0, Math.min(100, num(b.amberPct)));
  if (b.redPct !== undefined) doc.redPct = Math.max(doc.amberPct, Math.min(200, num(b.redPct)));
  const locked = ['approved', 'closed'].includes(doc.status);
  if (!locked) {
    if (b.inflationPct !== undefined) doc.inflationPct = Math.max(-50, Math.min(100, num(b.inflationPct)));
    if (b.contingencyPct !== undefined) doc.contingencyPct = Math.max(0, Math.min(50, num(b.contingencyPct)));
    if (b.roundTo !== undefined && ROUNDS.includes(num(b.roundTo))) (doc as any).roundTo = num(b.roundTo);
    if (Array.isArray(b.lines)) {
      if (b.lines.length > 500) return res.status(400).json({ message: 'Too many lines (max 500)' });
      // actuals are kept from the saved lines — they are changed only from Monthly tracking
      const old = new Map(doc.lines.map((l: any) => [String(l._id), l]));
      doc.lines = b.lines.map((l: any) => { const c: any = cleanLine(l); const o: any = c._id && old.get(c._id); c.actual = o ? twelve(o.actual) : Array(12).fill(0); return c; });
    }
  } else if (Array.isArray(b.lines)) return res.status(409).json({ message: 'This budget is approved — use "Revise" to change the plan' });
  await doc.save();
  res.json(doc);
});

// ── monthly actuals (Monthly tracking grid): [{ lineId, month 0-11, value }] ──
router.patch('/:year/actual', MANAGE, async (req: Request, res: Response) => {
  const year = yearOf(req.params.year); if (!year) return res.status(400).json({ message: 'Invalid year' });
  const doc: any = await Budget.findOne({ year }); if (!doc) return res.status(404).json({ message: 'Budget not found' });
  if (doc.status === 'closed') return res.status(409).json({ message: 'This year is closed' });
  const entries = Array.isArray(req.body?.entries) ? req.body.entries.slice(0, 6000) : [];
  let n = 0;
  for (const e of entries) {
    const l = doc.lines.id(String(e?.lineId || '')); const m = Number(e?.month);
    if (!l || !Number.isInteger(m) || m < 0 || m > 11) continue;
    const a = twelve(l.actual); a[m] = num(e.value); l.actual = a; n++;
  }
  await doc.save();
  res.json({ updated: n, budget: doc });
});

// ── workflow: submit (Deputy / Manager) → approve (Manager) → close; revise re-opens the plan ──
router.post('/:year/status', MANAGE, async (req: Request, res: Response) => {
  const year = yearOf(req.params.year); if (!year) return res.status(400).json({ message: 'Invalid year' });
  const doc: any = await Budget.findOne({ year }); if (!doc) return res.status(404).json({ message: 'Budget not found' });
  const to = String(req.body?.status || ''), note = str(req.body?.note, 300), role = (req as any).user?.role;
  const allowed: Record<string, string[]> = { draft: ['submitted'], submitted: ['approved', 'draft'], approved: ['draft', 'closed'], closed: ['approved'] };
  if (!allowed[doc.status]?.includes(to)) return res.status(400).json({ message: `Cannot change from ${doc.status} to ${to}` });
  if (['approved', 'closed'].includes(to) && role !== 'manager') return res.status(403).json({ message: 'Only the Manager can approve or close a budget' });
  if (doc.status === 'closed' && role !== 'manager') return res.status(403).json({ message: 'Only the Manager can re-open a closed year' });
  if (to === 'draft' && doc.status === 'approved' && !note) return res.status(400).json({ message: 'Give a reason for the revision' });
  const from = doc.status;
  doc.status = to;
  if (to === 'approved') { doc.approvedBy = who(req); doc.approvedAt = new Date(); }
  const action = { submitted: 'Submitted for approval', approved: 'Approved', draft: from === 'approved' ? 'Revised (re-opened)' : 'Returned to draft', closed: 'Year closed' }[to as 'draft'];
  doc.history.push({ at: new Date(), by: who(req), action, note, total: planTotal(doc) });
  await doc.save();
  res.json(doc);
});

router.delete('/:year', MANAGER, async (req: Request, res: Response) => {
  const year = yearOf(req.params.year); if (!year) return res.status(400).json({ message: 'Invalid year' });
  const doc: any = await Budget.findOne({ year }); if (!doc) return res.status(404).json({ message: 'Budget not found' });
  if (doc.status !== 'draft') return res.status(409).json({ message: 'Only a draft budget can be deleted' });
  await doc.deleteOne();
  res.json({ ok: true });
});

export default router;

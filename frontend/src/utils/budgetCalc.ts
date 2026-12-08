// E&I budget maths — shared by the Budget page and its Excel export.
//
// Forecast (rolling, like earned-value "estimate at completion"):
//   Fixed + Project lines: actual so far + the rest of the plan (contracts / projects run as agreed)
//   Variable lines:        actual so far + the rest of the plan × spend rate so far (actual ÷ budget, kept 0.5–2)
// Status colours use the year's amber / red limits on the variance against budget.

export type BudgetType = 'fixed' | 'variable' | 'project';
export interface BudgetLine {
  _id?: string; key?: string; type: BudgetType; category: string; description: string; costCenter: string; owner: string;
  nature: 'OPEX' | 'CAPEX'; basis: string; poNumber?: string; projectRef: string; planned: number[]; actual: number[]; priorActual: number; remarks: string;
  payFreq?: Freq; payStart?: number;
}
export interface BudgetDoc {
  _id?: string; year: number; status: 'draft' | 'submitted' | 'approved' | 'closed'; currency: string;
  inflationPct: number; contingencyPct: number; amberPct: number; redPct: number; roundTo?: number; notes: string; basedOn: string;
  lines: BudgetLine[]; history: { at: string; by: string; action: string; note: string; total: number }[];
  preparedBy: string; approvedBy: string; approvedAt?: string; updatedAt?: string;
}
export interface YearSummary { year: number; status: string; currency: string; contingencyPct: number; fixed: number; variable: number; project: number; total: number; actual: number; lines: number }

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const TYPES: BudgetType[] = ['fixed', 'variable', 'project'];
export const TYPE_LABEL: Record<BudgetType, string> = { fixed: 'Fixed', variable: 'Variable', project: 'Project' };
export const TYPE_HELP: Record<BudgetType, string> = {
  fixed: 'Same every month — contracts, AMC, licences, manpower',
  variable: 'Moves with the work load — spares, repairs, consumables',
  project: 'One-off jobs and CAPEX — new installations, upgrades',
};
// chart colours (validated: colour-blind safe, used with labels / table)
export const TYPE_COLOR: Record<BudgetType, string> = { fixed: '#6a4ce2', variable: '#00b894', project: '#f2a600' };
export const C_BUDGET = '#257de0', C_ACTUAL = '#f47230';
export const STATUS_COLOR = { good: '#0aac23', warn: '#fbb315', bad: '#dc3c3d', under: '#64748B' };

export const sum = (a: number[] = []) => a.reduce((s, x) => s + (Number(x) || 0), 0);
export const sumTo = (a: number[] = [], m: number) => sum(a.slice(0, m));
export const fmt = (n: number) => Math.round(n || 0).toLocaleString('en-US');
export const fmtK = (n: number) => { const a = Math.abs(n || 0); return a >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : a >= 1e4 ? `${(n / 1e3).toFixed(1)}K` : fmt(n); };
export const pct = (n: number, d = 1) => `${n > 0 ? '+' : ''}${(n || 0).toFixed(d)}%`;

// Spread an annual amount over 12 months (evenly, or following a shape) — whole numbers, total kept exact.
export function phase(total: number, shape?: number[]) {
  const s = shape && sum(shape) > 0 ? shape.map(x => Math.max(0, x)) : Array(12).fill(1);
  const t = sum(s), out = s.map(x => Math.round((total * x) / t));
  out[11] += Math.round(total) - sum(out);
  return out;
}

/** last month (1–12) that has any actual entered, 0 if none */
export const lastActualMonth = (lines: BudgetLine[]) => Math.max(0, ...lines.map(l => { let k = 0; (l.actual || []).forEach((v, i) => { if (v) k = i + 1; }); return k; }));

export type Rag = 'good' | 'warn' | 'bad' | 'under' | 'none';
export function rag(variancePct: number, budget: number, amber: number, red: number): Rag {
  if (!budget) return 'none';
  if (variancePct > red) return 'bad';
  if (variancePct > amber) return 'warn';
  if (variancePct < -red) return 'under';
  return 'good';
}
export const RAG_LABEL: Record<Rag, string> = { good: 'On track', warn: 'Watch', bad: 'Over budget', under: 'Under-spent', none: '—' };

export interface LineCalc { annual: number; ytdB: number; ytdA: number; varA: number; varP: number; forecast: number; fyVar: number; fyVarP: number; util: number; rag: Rag; yoy: number | null }
export function lineCalc(l: BudgetLine, m: number, amber: number, red: number): LineCalc {
  const annual = sum(l.planned), ytdB = sumTo(l.planned, m), ytdA = sumTo(l.actual, m), rest = annual - ytdB;
  const rate = l.type === 'variable' && ytdB > 0 ? Math.min(2, Math.max(0.5, ytdA / ytdB)) : 1;
  const forecast = ytdA + rest * (m > 0 ? rate : 1);
  const varA = ytdA - ytdB, varP = ytdB ? (varA / ytdB) * 100 : 0, fyVar = forecast - annual, fyVarP = annual ? (fyVar / annual) * 100 : 0;
  return { annual, ytdB, ytdA, varA, varP, forecast, fyVar, fyVarP, util: annual ? (ytdA / annual) * 100 : 0,
    rag: m > 0 ? rag(varP, ytdB, amber, red) : 'none', yoy: l.priorActual ? ((annual - l.priorActual) / l.priorActual) * 100 : null };
}

export interface Totals { annual: number; ytdB: number; ytdA: number; forecast: number; prior: number; count: number }
const zero = (): Totals => ({ annual: 0, ytdB: 0, ytdA: 0, forecast: 0, prior: 0, count: 0 });
const add = (t: Totals, l: BudgetLine, c: LineCalc) => { t.annual += c.annual; t.ytdB += c.ytdB; t.ytdA += c.ytdA; t.forecast += c.forecast; t.prior += l.priorActual || 0; t.count++; };

export function yearCalc(doc: BudgetDoc, m: number) {
  const all = zero(), byType: Record<BudgetType, Totals> = { fixed: zero(), variable: zero(), project: zero() };
  const byCat = new Map<string, Totals & { type: BudgetType }>();
  const lines = doc.lines.map(l => { const c = lineCalc(l, m, doc.amberPct, doc.redPct); add(all, l, c); add(byType[l.type], l, c);
    const k = `${l.type}|${l.category || NO_CATEGORY}`; if (!byCat.has(k)) byCat.set(k, { ...zero(), type: l.type }); add(byCat.get(k)!, l, c); return { line: l, c }; });
  const monthly = MONTHS.map((_, i) => ({ month: MONTHS[i], budget: sum(doc.lines.map(l => l.planned[i] || 0)), actual: sum(doc.lines.map(l => l.actual[i] || 0)),
    ...Object.fromEntries(TYPES.map(t => [t, sum(doc.lines.filter(l => l.type === t).map(l => l.planned[i] || 0))])) as Record<BudgetType, number> }));
  const contingency = (all.annual * (doc.contingencyPct || 0)) / 100;
  return { all, byType, byCat: [...byCat.entries()].map(([k, v]) => ({ category: k.split('|')[1], ...v })), lines, monthly, contingency, envelope: all.annual + contingency };
}

/** benchmark checks (good practice for a maintenance budget) — each with pass / warn / fail and a hint */
export interface Check { label: string; state: 'pass' | 'warn' | 'fail'; value: string; hint: string }
export function benchmarkChecks(doc: BudgetDoc, m: number, prev?: YearSummary): Check[] {
  const y = yearCalc(doc, m), out: Check[] = [];
  const fyVarP = y.all.annual ? ((y.all.forecast - y.all.annual) / y.all.annual) * 100 : 0;
  out.push({ label: 'Year-end forecast within limits', state: Math.abs(fyVarP) <= doc.amberPct ? 'pass' : Math.abs(fyVarP) <= doc.redPct ? 'warn' : 'fail', value: m ? pct(fyVarP) : 'no actuals yet', hint: `Forecast vs budget within ±${doc.amberPct}% (red beyond ±${doc.redPct}%)` });
  out.push({ label: 'Contingency reserve 5–10%', state: doc.contingencyPct >= 5 && doc.contingencyPct <= 10 ? 'pass' : doc.contingencyPct > 0 ? 'warn' : 'fail', value: `${doc.contingencyPct}%`, hint: 'Management reserve for breakdowns and price changes' });
  if (prev && prev.total) {
    const g = ((y.all.annual - prev.total) / prev.total) * 100, lim = (doc.inflationPct || 0) + 2;
    out.push({ label: 'Growth vs last year in line with inflation', state: g <= lim ? 'pass' : g <= lim + 5 ? 'warn' : 'fail', value: pct(g), hint: `Budget growth ≤ inflation (${doc.inflationPct}%) + 2% unless explained by projects` });
  }
  const fixedShare = y.all.annual ? (y.byType.fixed.annual / y.all.annual) * 100 : 0;
  out.push({ label: 'Fixed costs share', state: fixedShare <= 60 ? 'pass' : fixedShare <= 75 ? 'warn' : 'fail', value: `${fixedShare.toFixed(0)}%`, hint: 'Fixed above ~60% leaves little room to save — review contracts at renewal' });
  const noOwner = doc.lines.filter(l => sum(l.planned) > 0 && !l.owner.trim()).length;
  out.push({ label: 'Every line has an owner', state: noOwner ? (noOwner <= 2 ? 'warn' : 'fail') : 'pass', value: noOwner ? `${noOwner} without owner` : 'all lines', hint: 'One accountable person per cost line' });
  const noBasis = doc.lines.filter(l => l.type !== 'fixed' && sum(l.planned) > 0 && !(l.basis || '').trim() && !(l.remarks || '').trim() && !(l.poNumber || '').trim()).length;
  out.push({ label: 'Variable / project lines explained', state: noBasis ? (noBasis <= 2 ? 'warn' : 'fail') : 'pass', value: noBasis ? `${noBasis} without remark / PO` : 'all lines', hint: 'Each line has a remark on how it was worked out (quantity × rate, quote, last year + %) or a PO number' });
  const now = new Date(), expect = doc.year < now.getFullYear() ? 12 : doc.year === now.getFullYear() ? now.getMonth() : 0, last = lastActualMonth(doc.lines);
  if (expect > 0) out.push({ label: 'Actuals up to date', state: last >= expect ? 'pass' : last >= expect - 1 ? 'warn' : 'fail', value: last ? `to ${MONTHS[last - 1]}` : 'none', hint: `Close each month by entering actuals (expected to ${MONTHS[expect - 1]})` });
  out.push({ label: 'Budget approved', state: ['approved', 'closed'].includes(doc.status) ? 'pass' : doc.status === 'submitted' ? 'warn' : 'fail', value: doc.status, hint: 'Approved by the Manager before the year starts' });
  return out;
}

// ── Categories (dropdown) — Description is the item itself (e.g. "AMC - UPS"), Category groups items for reports ──
export const CATEGORIES: Record<BudgetType, string[]> = {
  fixed: ['AMC contracts', 'Contract manpower', 'Calibration contracts', 'Software & licences', 'Long-term rentals', 'Statutory inspections', 'Insurance'],
  variable: ['Spare parts', 'Consumables', 'Breakdown repairs', 'Outsource jobs', 'Tools & instruments', 'PPE & safety', 'Training', 'Short-term rentals', 'Utilities'],
  project: ['Electrical', 'Instrumentation', 'Automation', 'Energy saving', 'Safety upgrade', 'Infrastructure'],
};
export const NO_CATEGORY = '(No category)';
const GUESS: Array<[RegExp, string]> = [
  [/\bamc\b|maintenance contract/i, 'AMC contracts'], [/manpower|technician|helper/i, 'Contract manpower'], [/calibrat/i, 'Calibration contracts'],
  [/licen[cs]e|software|subscription/i, 'Software & licences'], [/insurance/i, 'Insurance'], [/inspection|statutory|third.?party/i, 'Statutory inspections'],
  [/spare/i, 'Spare parts'], [/consumab|lugs?\b|tapes?\b/i, 'Consumables'], [/repair|rewind|breakdown/i, 'Breakdown repairs'], [/outsourc|contractor|on.?call/i, 'Outsource jobs'],
  [/\btools?\b|test instrument/i, 'Tools & instruments'], [/\bppe\b|loto|arc.?flash/i, 'PPE & safety'], [/training|course|certification/i, 'Training'],
  [/power bill|electricity|utility|diesel|water/i, 'Utilities'],
  [/plc|scada|automation|\bdcs\b|drive|vfd/i, 'Automation'], [/instrumentation|transmitter|analy[sz]er/i, 'Instrumentation'], [/\bled\b|energy|saving|solar/i, 'Energy saving'],
  [/fire|safety/i, 'Safety upgrade'], [/civil|building|infra/i, 'Infrastructure'], [/electric|\bmcc\b|panel|cable|transformer/i, 'Electrical'],
  [/rent/i, 'Long-term rentals'],
];
/** best standard category for an item name (within the line's type), '' if none fits */
export function guessCategory(text: string, type: BudgetType): string {
  const hits = GUESS.filter(([re]) => re.test(text)).map(([, c]) => c === 'Long-term rentals' && type === 'variable' ? 'Short-term rentals' : c);
  return hits.find(c => CATEGORIES[type].includes(c)) || '';
}

/** descriptions of the E&I template lines (backend routes/budget.ts) — generic text, not an item name */
export const TEMPLATE_DESCRIPTIONS = new Set([
  'Annual maintenance contracts (DG, UPS, HVAC, fire alarm, lifts…)', 'Outsourced technicians / helpers on monthly contract', 'Instrument calibration — yearly contract',
  'SCADA / PLC / CMMS licences and subscriptions', 'Equipment on monthly rent', 'Third-party inspections, certificates, insurance', 'Electrical & instrumentation spares',
  'Cables, lugs, tapes, cleaning and small items', 'External repairs, rewinding, service visits', 'On-call contractor jobs', 'New / replacement tools and test instruments',
  'PPE, LOTO, arc-flash items', 'Courses, certification, authorisations',
]);

// ── Payment frequency (Budget plan): how often a line is paid → which months, in round amounts ──
export type Freq = 'monthly' | 'quarterly' | 'half-yearly' | 'yearly';
export const FREQS: Array<[Freq, string]> = [['monthly', 'Monthly'], ['quarterly', 'Every 3 months'], ['half-yearly', 'Half-yearly'], ['yearly', 'Once a year']];
export const ROUNDS = [1, 10, 100, 1000];
/** payment months (0–11). Monthly = start month to Dec; the others repeat through the year (Nov start → Feb, May, Aug, Nov) */
export function freqMonths(f: Freq, start: number): number[] {
  const s = Math.min(11, Math.max(0, start || 0));
  if (f === 'monthly') return MONTHS.map((_, i) => i).filter(i => i >= s);
  const step = f === 'quarterly' ? 3 : f === 'half-yearly' ? 6 : 12;
  return Array.from({ length: 12 / step }, (_, k) => (s + k * step) % 12).sort((a, b) => a - b);
}
/** equal payments rounded to `step` over `months`; the last payment takes the difference so the total stays exact */
export function phaseRound(total: number, months: number[], step: number): number[] {
  const out = Array(12).fill(0), n = months.length; if (!n) return out;
  // a smaller line can't take a big round step (11 × 3,000 + 7,584): step down 1000 → 100 → 10 → 1 until the last payment is close
  for (let st = Math.max(1, step || 1); ; st = Math.max(1, Math.floor(st / 10))) {
    let each = Math.round(total / n / st) * st;
    if (each * (n - 1) > total) each = Math.floor(total / n / st) * st;
    const last = Math.round(total) - each * (n - 1);
    if (st === 1 || Math.abs(last - each) <= Math.max(1, each * 0.1)) { months.forEach(m => { out[m] = each; }); out[months[n - 1]] = last; return out; }
  }
}
export const linePhase = (total: number, l: { payFreq?: Freq; payStart?: number }, step: number) => phaseRound(total, freqMonths(l.payFreq || 'monthly', l.payStart || 0), step);
/** best guess of the frequency of an existing month plan (older lines saved before the setting existed) */
export function inferFreq(planned: number[]): { payFreq: Freq; payStart: number } {
  const nz = planned.map((v, i) => (v ? i : -1)).filter(i => i >= 0);
  for (const f of ['yearly', 'half-yearly', 'quarterly'] as Freq[]) if (nz.length && JSON.stringify(freqMonths(f, nz[0])) === JSON.stringify(nz)) return { payFreq: f, payStart: nz[0] };
  return { payFreq: 'monthly', payStart: nz.length && nz.every((m, i) => m === nz[0] + i) && nz[nz.length - 1] === 11 ? nz[0] : 0 };
}
/** "4 × 111,000" when the payments are equal (last one may differ by the rounding), otherwise null */
export function perPayment(planned: number[]): { n: number; each: number } | null {
  const v = planned.filter(x => x); if (!v.length) return null;
  const first = v[0]; return v.slice(0, -1).every(x => x === first) && Math.abs(v[v.length - 1] - first) <= Math.max(1, first * 0.1) ? { n: v.length, each: first } : null;
}

/** Change month i to v but keep the annual total: the difference is spread over the other payment months not set by hand
 *  (rounded to `step`). Returns null when it can't be balanced (no free month left or v too large). */
export function balanceMonth(planned: number[], i: number, v: number, fixed: number[], payMonths: number[], step = 1): number[] | null {
  const annual = sum(planned), keep = new Set(fixed.filter(m => m !== i));
  let free = payMonths.filter(m => m !== i && !keep.has(m));
  if (!free.length) free = MONTHS.map((_, m) => m).filter(m => m !== i && !keep.has(m) && planned[m] > 0);
  const rest = annual - v - sum([...keep].map(m => planned[m] || 0));
  if (!free.length || rest < 0) return null;
  const spread = phaseRound(rest, free, step), out = [...planned];
  MONTHS.forEach((_, m) => { if (m !== i && !keep.has(m)) out[m] = spread[m]; }); out[i] = v;
  return out;
}

/** category rows of one type for reports: every standard category (zero when not used) plus custom ones;
 *  categories with money first (biggest overspend first), then the unused ones in list order */
export type CatRow = Totals & { type: BudgetType; category: string };
export function catRows(y: ReturnType<typeof yearCalc>, t: BudgetType): CatRow[] {
  const have = y.byCat.filter(c => c.type === t);
  const names = [...CATEGORIES[t], ...have.map(c => c.category).filter(n => !CATEGORIES[t].includes(n))];
  const rows = names.map(n => have.find(c => c.category === n) || { ...zero(), type: t, category: n });
  const used = rows.filter(r => r.annual || r.ytdA), unused = rows.filter(r => !r.annual && !r.ytdA);
  return [...used.sort((p, q) => (q.ytdA - q.ytdB) - (p.ytdA - p.ytdB)), ...unused];
}
/** status of a category / type to date */
export const ragOf = (t: Totals, m: number, amber: number, red: number): Rag => {
  if (!m || !t.ytdB) return 'none';
  const vp = ((t.ytdA - t.ytdB) / t.ytdB) * 100;
  return vp > red ? 'bad' : vp > amber ? 'warn' : vp < -red ? 'under' : 'good';
};

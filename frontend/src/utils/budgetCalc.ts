// E&I budget maths — shared by the Budget page and its Excel export.
//
// Forecast (rolling, like earned-value "estimate at completion"):
//   Fixed + Project lines: actual so far + the rest of the plan (contracts / projects run as agreed)
//   Variable lines:        actual so far + the rest of the plan × spend rate so far (actual ÷ budget, kept 0.5–2)
// Status colours use the year's amber / red limits on the variance against budget.

export type BudgetType = 'fixed' | 'variable' | 'project';
export interface BudgetLine {
  _id?: string; key?: string; type: BudgetType; category: string; description: string; costCenter: string; owner: string;
  nature: 'OPEX' | 'CAPEX'; basis: string; projectRef: string; planned: number[]; actual: number[]; priorActual: number; remarks: string;
}
export interface BudgetDoc {
  _id?: string; year: number; status: 'draft' | 'submitted' | 'approved' | 'closed'; currency: string;
  inflationPct: number; contingencyPct: number; amberPct: number; redPct: number; notes: string; basedOn: string;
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
  const noBasis = doc.lines.filter(l => l.type !== 'fixed' && sum(l.planned) > 0 && !l.basis.trim()).length;
  out.push({ label: 'Variable / project lines have a basis', state: noBasis ? (noBasis <= 2 ? 'warn' : 'fail') : 'pass', value: noBasis ? `${noBasis} without basis` : 'all lines', hint: 'Driver-based budgeting: quantity × rate, quote or last year actual' });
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

// ── Payment schedule patterns (Budget plan → monthly phasing) ──
export type Pattern = 'monthly' | 'monthly-from' | 'quarterly' | 'half-yearly' | 'yearly';
export const PATTERNS: Array<[Pattern, string]> = [
  ['monthly', 'Monthly (all 12 months)'], ['monthly-from', 'Monthly from start month to Dec'],
  ['quarterly', 'Quarterly (every 3 months)'], ['half-yearly', 'Half-yearly (every 6 months)'], ['yearly', 'Once a year (one payment)'],
];
/** months (0–11) that get a payment; quarterly / half-yearly repeat from the start month through the year (Nov start → Nov, Feb, May, Aug) */
export function patternMonths(p: Pattern, start: number): number[] {
  const s = Math.min(11, Math.max(0, start));
  if (p === 'monthly') return MONTHS.map((_, i) => i);
  if (p === 'monthly-from') return MONTHS.map((_, i) => i).filter(i => i >= s);
  const step = p === 'quarterly' ? 3 : p === 'half-yearly' ? 6 : 12;
  return Array.from({ length: 12 / step }, (_, k) => (s + k * step) % 12).sort((a, b) => a - b);
}
export const patternShape = (p: Pattern, start: number) => { const m = patternMonths(p, start); return MONTHS.map((_, i) => (m.includes(i) ? 1 : 0)); };

/** Change month i to v but keep the annual total: the difference is spread equally over the months not fixed by hand
 *  (`fixed` = months already typed in). Returns null when it can't be balanced (no free month left or v too large). */
export function balanceMonth(planned: number[], i: number, v: number, fixed: number[]): number[] | null {
  const annual = sum(planned), keep = new Set(fixed.filter(m => m !== i));
  const free = MONTHS.map((_, m) => m).filter(m => m !== i && !keep.has(m));
  const rest = annual - v - sum([...keep].map(m => planned[m] || 0));
  if (!free.length || rest < 0) return null;
  const out = [...planned]; out[i] = v;
  const each = Math.floor(rest / free.length);
  free.forEach(m => { out[m] = each; }); out[free[free.length - 1]] += rest - each * free.length;
  return out;
}

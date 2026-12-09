import { Fragment, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { Wallet, Plus, Save, Send, CheckCircle2, RotateCcw, Lock, Trash2, Download, TrendingUp, TrendingDown, CalendarRange,
  LayoutDashboard, ListChecks, History as HistoryIcon, Wand2, BarChart3, AlertTriangle, XCircle, MinusCircle, ChevronDown, ChevronRight, FolderKanban, Info, Equal, FileText, PenLine, Copy } from 'lucide-react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Legend, LineChart, Line, ReferenceLine } from 'recharts';
import * as XLSX from 'xlsx';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { exportBudgetReportPDF, budgetSummaryText } from '../utils/budgetReportPDF';
import { levelOf } from '../config/modules';
import {
  type BudgetDoc, type BudgetLine, type BudgetType, type YearSummary, type Rag, MONTHS, TYPES, TYPE_LABEL, TYPE_HELP, TYPE_COLOR, C_BUDGET, C_ACTUAL,
  STATUS_COLOR, RAG_LABEL, CATEGORIES, NO_CATEGORY, FREQS, ROUNDS, freqMonths, linePhase, inferFreq, perPayment, balanceMonth, type Freq, TEMPLATE_DESCRIPTIONS, guessCategory, catRows, ragOf, sum, sumTo, fmt, fmtK, pct, phase, lastActualMonth, lineCalc, yearCalc, benchmarkChecks,
} from '../utils/budgetCalc';

// E&I Budget: yearly plan (Fixed / Variable / Project) for management, monthly actual tracking,
// rolling year-end forecast, benchmark checks, and year-on-year roll-over based on experience (last year's actual).

const STATUS_STYLE: Record<string, [string, string, string]> = {   // bg, border, text
  draft: ['#F1F5F9', '#CBD5E1', '#475569'], submitted: ['#FEF3C7', '#FCD34D', '#92400E'],
  approved: ['#DCFCE7', '#86EFAC', '#166534'], closed: ['#E0E7FF', '#A5B4FC', '#3730A3'],
};
const card: React.CSSProperties = { padding: 16 };
const th: React.CSSProperties = { padding: '7px 8px', fontSize: 11, fontWeight: 700, color: '#475569', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0', textAlign: 'right', whiteSpace: 'nowrap', position: 'sticky', top: 0 };
const td: React.CSSProperties = { padding: '6px 8px', fontSize: 12, borderBottom: '1px solid #F1F5F9', textAlign: 'right', whiteSpace: 'nowrap', color: '#1E293B' };
const tdL: React.CSSProperties = { ...td, textAlign: 'left' };
const inp: React.CSSProperties = { padding: '5px 7px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 12, width: '100%', boxSizing: 'border-box', background: '#fff' };
const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' });
const uid = () => Math.random().toString(36).slice(2, 10);
const newLine = (type: BudgetType, extra: Partial<BudgetLine> = {}): BudgetLine => ({ key: uid(), type, category: '', description: '', costCenter: '', owner: '', nature: type === 'project' ? 'CAPEX' : 'OPEX', basis: '', projectRef: '', planned: Array(12).fill(0), actual: Array(12).fill(0), priorActual: 0, remarks: '', ...extra });
// lines saved before the payment setting existed: take the frequency from their month plan
// the old Basis column is now written in Remarks: move it there (saved with the next Save changes)
const basisToRemarks = (l: BudgetLine): BudgetLine => {
  const b = (l.basis || '').trim(); if (!b) return l;
  const r = (l.remarks || '').trim();
  return { ...l, basis: '', remarks: r.includes(b) ? r : (r ? `${b} · ${r}` : b).slice(0, 300) };
};
const withFreq = (l0: BudgetLine): BudgetLine => {
  const l = basisToRemarks(l0);
  const nz = l.planned.map((v, i) => (v ? i : -1)).filter(i => i >= 0);
  if (!nz.length || JSON.stringify(freqMonths(l.payFreq || 'monthly', l.payStart || 0)) === JSON.stringify(nz) || (!l.payFreq || l.payFreq === 'monthly') && nz.length === 12) return { ...l, payFreq: l.payFreq || 'monthly', payStart: l.payStart || 0 };
  return { ...l, ...inferFreq(l.planned) };
};
const keyOf = (l: BudgetLine) => l._id || l.key || '';

function RagBadge({ r }: { r: Rag }) {
  if (r === 'none') return <span style={{ color: '#94A3B8', fontSize: 11 }}>—</span>;
  const Icon = r === 'good' ? CheckCircle2 : r === 'warn' ? AlertTriangle : r === 'bad' ? XCircle : MinusCircle;
  const c = STATUS_COLOR[r];
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700, color: r === 'warn' ? '#92400E' : c }}><Icon size={12} color={c}/>{RAG_LABEL[r]}</span>;
}
function Kpi({ label, value, sub, accent, tone }: { label: string; value: string; sub?: React.ReactNode; accent: string; tone?: string }) {
  return (
    <div className={`glass-card kpi-card kpi-${accent}`} style={{ padding: '14px 16px', flex: '1 1 180px', minWidth: 170 }}>
      <div style={{ fontSize: 11, color: '#64748B', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 0.4 }}>{label}</div>
      <div style={{ fontSize: 21, fontWeight: 800, color: tone || '#0F172A', marginTop: 4 }}>{value}</div>
      {sub && <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 3 }}>{sub}</div>}
    </div>
  );
}
const VarText = ({ v, p }: { v: number; p?: number }) => <span style={{ color: v > 0.5 ? '#B91C1C' : v < -0.5 ? '#166534' : '#475569', fontWeight: 600 }}>{v > 0 ? '+' : ''}{fmt(v)}{p !== undefined && <span style={{ fontWeight: 400, color: '#64748B' }}> ({pct(p)})</span>}</span>;

export default function Budget() {
  const { user } = useAuth();
  // plan + actuals: Manager / Deputy, or a login given "Edit" on Finance by the Super Admin (the server checks the same)
  const canEdit = !!user && user.role !== 'guest' && levelOf(user.role, 'finance') >= 3;
  const isManager = user?.role === 'manager';
  const [years, setYears] = useState<YearSummary[]>([]);
  const [year, setYear] = useState<number>(new Date().getFullYear());
  const [doc, setDoc] = useState<BudgetDoc | null>(null);
  const [missing, setMissing] = useState(false), [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'overview' | 'plan' | 'tracking' | 'yoy' | 'history'>('overview');
  // link from Notifications → Team requests: ?year=2027&tab=plan opens the submitted plan
  const [params, setParams] = useSearchParams();
  const linkYear = useMemo(() => Number(params.get('year')) || 0, []);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = params.get('tab'); if (!t && !params.get('year')) return;
    if (t && ['overview', 'plan', 'tracking', 'yoy', 'history'].includes(t)) setTab(t as 'plan'); setParams({}, { replace: true }); }, [params]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [po, setPo] = useState<{ monthly: number[]; total: number; count: number } | null>(null);
  const [showNew, setShowNew] = useState(false), [showReport, setShowReport] = useState(false);

  const loadYears = () => apiFetch('/api/budget').then((r: YearSummary[]) => { setYears(r); return r; }).catch(() => [] as YearSummary[]);
  const loadYear = async (y: number) => {
    setLoading(true); setMissing(false);
    try { const d = await apiFetch(`/api/budget/${y}`); setDoc(d); }
    catch { setDoc(null); setMissing(true); }
    apiFetch(`/api/budget/${y}/purchase`).then(setPo).catch(() => setPo(null));
    setLoading(false);
  };
  useEffect(() => { loadYears().then(r => { const now = new Date().getFullYear(); const y = linkYear && r.some(x => x.year === linkYear) ? linkYear : r.some(x => x.year === now) || !r.length ? now : r[r.length - 1].year; setYear(y); loadYear(y); }); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (y: number) => { setYear(y); loadYear(y); };
  const refresh = (d: BudgetDoc) => { setDoc(d); setMissing(false); loadYears(); };

  // months counted as "to date": the last month with actuals (or the current month for this year)
  const now = new Date();
  const defaultM = doc ? Math.max(lastActualMonth(doc.lines), doc.year < now.getFullYear() ? 12 : doc.year === now.getFullYear() ? now.getMonth() : 0) : 0;
  const [asOf, setAsOf] = useState<number | null>(null);
  useEffect(() => setAsOf(null), [year]);
  const m = asOf ?? defaultM;

  const setStatus = async (status: string) => {
    let note = '';
    if (status === 'draft' && doc?.status === 'approved') { note = window.prompt('Reason for the revision (shown in History)') || ''; if (!note.trim()) return; }
    if (status === 'closed' && !window.confirm(`Close ${year}? Actuals can no longer be changed.`)) return;
    try { refresh(await apiFetch(`/api/budget/${year}/status`, { method: 'POST', body: JSON.stringify({ status, note }) })); toast.success(`Budget ${status === 'draft' ? 're-opened' : status}`); }
    catch (e: any) { toast.error(e.message); }
  };
  const remove = async () => {
    if (!window.confirm(`Delete the ${year} draft budget? This cannot be undone.`)) return;
    try { await apiFetch(`/api/budget/${year}`, { method: 'DELETE' }); toast.success('Deleted'); const r = await loadYears(); pick(r.length ? r[r.length - 1].year : year); }
    catch (e: any) { toast.error(e.message); }
  };

  const yearList = [...new Set([...years.map(y => y.year), year])].sort((a, b) => b - a);
  const prev = years.find(y => y.year === year - 1);
  const st = doc ? STATUS_STYLE[doc.status] : STATUS_STYLE.draft;
  const tabs: [typeof tab, string, any][] = [['overview', 'Overview', LayoutDashboard], ['plan', 'Budget plan', ListChecks], ['tracking', 'Monthly tracking', CalendarRange], ['yoy', 'Year on year', BarChart3], ['history', 'History', HistoryIcon]];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {/* header */}
      <div className="glass-card" style={{ padding: '14px 18px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#EFF6FF', color: '#1D4ED8', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Wallet size={22}/></div>
        <div style={{ marginRight: 'auto' }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>E&amp;I Budget</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Fixed · Variable · Project — yearly plan, monthly tracking, rolling forecast, year-on-year</div>
        </div>
        <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>Year
          <select value={year} onChange={e => pick(Number(e.target.value))} style={{ ...inp, width: 'auto', fontWeight: 700, fontSize: 13 }}>
            {yearList.map(y => <option key={y} value={y}>{y}{years.some(x => x.year === y) ? '' : ' (none)'}</option>)}
          </select></label>
        {doc && <span style={{ padding: '4px 10px', borderRadius: 20, background: st[0], border: `1px solid ${st[1]}`, color: st[2], fontSize: 11.5, fontWeight: 800, textTransform: 'capitalize', display: 'inline-flex', alignItems: 'center', gap: 4 }}>{['approved', 'closed'].includes(doc.status) && <Lock size={11}/>}{doc.status}</span>}
        {doc && <button onClick={() => setShowReport(true)} title="PDF report for management, with or without your e-signature" style={btn('#fff', '#C7D2FE', '#4338CA')}><FileText size={13}/> Report</button>}
        {doc && <button onClick={() => exportExcel(doc, m, po)} style={btn('#fff', '#CBD5E1', '#334155')}><Download size={13}/> Excel</button>}
        {canEdit && <button onClick={() => setShowNew(true)} style={btn('#1D4ED8', '#1D4ED8', '#fff')}><Plus size={13}/> New year budget</button>}
      </div>

      {doc && canEdit && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: '#475569' }}>
          <span>Workflow:</span>
          {doc.status === 'draft' && <button onClick={() => setStatus('submitted')} style={btn('#fff', '#FCD34D', '#92400E')}><Send size={13}/> Submit for approval</button>}
          {doc.status === 'submitted' && isManager && <button onClick={() => setStatus('approved')} style={btn('#16A34A', '#16A34A', '#fff')}><CheckCircle2 size={13}/> Approve</button>}
          {doc.status === 'submitted' && <button onClick={() => setStatus('draft')} style={btn('#fff', '#CBD5E1', '#475569')}><RotateCcw size={13}/> Back to draft</button>}
          {doc.status === 'submitted' && !isManager && <span style={{ color: '#92400E' }}>Waiting for the Manager's approval</span>}
          {doc.status === 'approved' && <button onClick={() => setStatus('draft')} style={btn('#fff', '#CBD5E1', '#475569')}><RotateCcw size={13}/> Revise plan</button>}
          {doc.status === 'approved' && isManager && <button onClick={() => setStatus('closed')} style={btn('#fff', '#A5B4FC', '#3730A3')}><Lock size={13}/> Close year</button>}
          {doc.status === 'closed' && isManager && <button onClick={() => setStatus('approved')} style={btn('#fff', '#CBD5E1', '#475569')}><RotateCcw size={13}/> Re-open</button>}
          {doc.status === 'draft' && isManager && <button onClick={remove} style={{ ...btn('#fff', '#FECACA', '#DC2626'), marginLeft: 'auto' }}><Trash2 size={13}/> Delete draft</button>}
          {doc.approvedBy && ['approved', 'closed'].includes(doc.status) && <span style={{ marginLeft: doc.status === 'draft' ? 0 : 'auto' }}>Approved by <b>{doc.approvedBy}</b>{doc.approvedAt ? ` on ${new Date(doc.approvedAt).toLocaleDateString('en-GB')}` : ''}</span>}
        </div>)}

      {loading ? <div className="glass-card" style={{ ...card, color: '#64748B' }}>Loading…</div>
        : missing || !doc ? (
          <div className="glass-card" style={{ padding: 34, textAlign: 'center', color: '#475569' }}>
            <Wallet size={34} color="#93C5FD" style={{ display: 'inline-block' }}/>
            <div style={{ fontSize: 16, fontWeight: 800, marginTop: 8 }}>No budget for {year} yet</div>
            <div style={{ fontSize: 12.5, marginTop: 4 }}>{years.length ? 'Start it from an earlier year (actual spend + uplift) or from the E&I template.' : 'Start with the E&I template (the usual cost heads) and fill in the amounts.'}</div>
            {canEdit ? <button onClick={() => setShowNew(true)} style={{ ...btn('#1D4ED8', '#1D4ED8', '#fff'), marginTop: 14 }}><Plus size={13}/> Create {year} budget</button>
              : <div style={{ fontSize: 12, marginTop: 10, color: '#94A3B8' }}>The Manager / Deputy Manager prepares the budget.</div>}
          </div>
        ) : (<>
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', borderBottom: '1px solid #E2E8F0' }}>
            {tabs.map(([k, label, Icon]) => (
              <button key={k} onClick={() => setTab(k)} style={{ padding: '8px 14px', border: 'none', borderBottom: tab === k ? '2.5px solid #1D4ED8' : '2.5px solid transparent', background: 'none', color: tab === k ? '#1D4ED8' : '#64748B', fontWeight: 700, fontSize: 13, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}><Icon size={14}/>{label}</button>))}
            {(tab === 'overview' || tab === 'tracking') && (
              <label style={{ marginLeft: 'auto', fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0' }}>To date: end of
                <select value={m} onChange={e => setAsOf(Number(e.target.value))} style={{ ...inp, width: 'auto' }}>
                  <option value={0}>— (no months)</option>{MONTHS.map((mo, i) => <option key={mo} value={i + 1}>{mo}</option>)}</select></label>)}
          </div>
          {tab === 'overview' && <Overview doc={doc} m={m} po={po} prev={prev} years={years}/>}
          {tab === 'plan' && <Plan doc={doc} canEdit={canEdit} onSaved={refresh}/>}
          {tab === 'tracking' && <Tracking doc={doc} m={m} po={po} canEdit={canEdit} onSaved={refresh}/>}
          {tab === 'yoy' && <YearOnYear years={years} current={doc} canEdit={canEdit} onNew={() => setShowNew(true)}/>}
          {tab === 'history' && <HistoryTab doc={doc} canEdit={canEdit} onSaved={refresh}/>}
        </>)}

      {showReport && doc && <ReportDialog doc={doc} m={m} prev={prev} po={po} userName={user?.name || ''} onClose={() => setShowReport(false)}/>}
      {showNew && <NewYear years={years} suggested={years.some(y => y.year === year) ? Math.max(...years.map(y => y.year)) + 1 : year}
        onClose={() => setShowNew(false)} onCreated={d => { setShowNew(false); setYear(d.year); refresh(d); setTab('plan'); }}/>}
    </div>
  );
}

// ────────────────────────────── Overview ──────────────────────────────
function Overview({ doc, m, po, prev, years }: { doc: BudgetDoc; m: number; po: { monthly: number[]; total: number; count: number } | null; prev?: YearSummary; years: YearSummary[] }) {
  const y = useMemo(() => yearCalc(doc, m), [doc, m]);
  const checks = useMemo(() => benchmarkChecks(doc, m, prev), [doc, m, prev]);
  const a = y.all, varA = a.ytdA - a.ytdB, varP = a.ytdB ? (varA / a.ytdB) * 100 : 0, fyVar = a.forecast - a.annual, fyVarP = a.annual ? (fyVar / a.annual) * 100 : 0;
  const burn = m ? a.ytdA / m : 0, runRate = burn * 12, remaining = y.envelope - a.ytdA;
  const cur = doc.currency || 'AED';
  const poYtd = po ? sumTo(po.monthly, m) : 0;
  let cb = 0, ca = 0;
  const cum = y.monthly.map((r, i) => { cb += r.budget; ca += r.actual; return { month: r.month, budget: Math.round(cb), actual: i < m ? Math.round(ca) : null as number | null, forecast: null as number | null }; });
  // forecast line: from the last actual month to the year-end forecast
  if (m > 0 && m < 12) { const restPlan = y.monthly.slice(m).map(r => r.budget), totRest = sum(restPlan), extra = a.forecast - a.ytdA; let run = a.ytdA; cum[m - 1].forecast = Math.round(run); for (let i = m; i < 12; i++) { run += totRest ? extra * restPlan[i - m] / totRest : extra / (12 - m); cum[i].forecast = Math.round(run); } }
  const ragAll = m ? (Math.abs(fyVarP) <= doc.amberPct ? 'good' : Math.abs(fyVarP) <= doc.redPct ? 'warn' : 'bad') : 'none';
  const prevYear = prev ? years.find(x => x.year === prev.year) : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <Kpi accent="blue" label={`Annual budget ${doc.year}`} value={`${cur} ${fmtK(a.annual)}`} sub={<>+ contingency {doc.contingencyPct}% = <b>{fmtK(y.envelope)}</b>{prevYear ? <> · vs {prevYear.year}: <b>{pct(prevYear.total ? (a.annual - prevYear.total) / prevYear.total * 100 : 0)}</b></> : null}</>}/>
        <Kpi accent="orange" label={`Actual to ${m ? MONTHS[m - 1] : '—'}`} value={`${cur} ${fmtK(a.ytdA)}`} sub={<>budget to date {fmtK(a.ytdB)} · used <b>{a.annual ? (a.ytdA / a.annual * 100).toFixed(1) : 0}%</b> of year</>}/>
        <Kpi accent={varA > 0 ? 'red' : 'green'} label="Variance to date" value={`${varA > 0 ? '+' : ''}${fmtK(varA)}`} tone={varA > 0 ? '#B91C1C' : '#166534'} sub={<>{m ? pct(varP) : 'no actuals yet'} · {varA > 0 ? 'over' : 'under'} budget</>}/>
        <Kpi accent="purple" label="Year-end forecast" value={`${cur} ${fmtK(a.forecast)}`} sub={<span style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}><VarText v={fyVar} p={fyVarP}/> <RagBadge r={ragAll as Rag}/></span>}/>
        <Kpi accent="cyan" label="Burn rate / month" value={`${cur} ${fmtK(burn)}`} sub={<>run-rate year {fmtK(runRate)} · left {fmtK(remaining)}{burn ? ` ≈ ${(remaining / burn).toFixed(1)} months` : ''}</>}/>
        {po && <Kpi accent="green" label="PO committed to date" value={`${cur} ${fmtK(poYtd)}`} sub={<>{po.count} purchase orders in {doc.year} · year {fmtK(po.total)}</>}/>}
      </div>

      {/* split by type */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {TYPES.map(t => { const s = y.byType[t], share = a.annual ? s.annual / a.annual * 100 : 0, v = s.ytdA - s.ytdB; return (
          <div key={t} className="glass-card" style={{ padding: 14, flex: '1 1 240px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ width: 10, height: 10, borderRadius: 3, background: TYPE_COLOR[t] }}/>
              <b style={{ fontSize: 14, color: '#1E293B' }}>{TYPE_LABEL[t]} budget</b>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: '#475569', fontWeight: 700 }}>{share.toFixed(1)}% of total</span>
            </div>
            <div style={{ fontSize: 11, color: '#94A3B8', margin: '2px 0 8px' }}>{TYPE_HELP[t]} · {s.count} lines</div>
            <div style={{ height: 8, background: '#F1F5F9', borderRadius: 4, overflow: 'hidden', marginBottom: 8 }} title={`${(s.annual ? s.ytdA / s.annual * 100 : 0).toFixed(1)}% used`}>
              <div style={{ width: `${Math.min(100, s.annual ? s.ytdA / s.annual * 100 : 0)}%`, height: '100%', background: TYPE_COLOR[t], borderRadius: 4 }}/>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12 }}><tbody>
              <tr><td style={{ color: '#64748B' }}>Annual</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{fmt(s.annual)}</td></tr>
              <tr><td style={{ color: '#64748B' }}>Budget to date</td><td style={{ textAlign: 'right' }}>{fmt(s.ytdB)}</td></tr>
              <tr><td style={{ color: '#64748B' }}>Actual to date</td><td style={{ textAlign: 'right' }}>{fmt(s.ytdA)}</td></tr>
              <tr><td style={{ color: '#64748B' }}>Variance</td><td style={{ textAlign: 'right' }}><VarText v={v} p={s.ytdB ? v / s.ytdB * 100 : 0}/></td></tr>
              <tr><td style={{ color: '#64748B' }}>Year-end forecast</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{fmt(s.forecast)}</td></tr>
              {s.prior > 0 && <tr><td style={{ color: '#64748B' }}>Last year actual</td><td style={{ textAlign: 'right' }}>{fmt(s.prior)} <span style={{ color: '#64748B' }}>({pct((s.annual - s.prior) / s.prior * 100)})</span></td></tr>}
            </tbody></table>
          </div>); })}
      </div>

      {/* charts */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div className="glass-card" style={{ ...card, flex: '1 1 460px', minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 13.5, color: '#1E293B' }}>Monthly budget vs actual ({cur})</div>
          <div style={{ height: 260, marginTop: 6 }}>
            <ResponsiveContainer><BarChart data={y.monthly} barGap={2} margin={{ left: 4, right: 8, top: 10 }}>
              <CartesianGrid vertical={false}/><XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={11}/><YAxis tickFormatter={fmtK} tickLine={false} axisLine={false} fontSize={11} width={52}/>
              <Tooltip formatter={(v: any) => fmt(Number(v))} cursor={{ fill: 'rgba(148,163,184,.12)' }}/><Legend wrapperStyle={{ fontSize: 12 }}/>
              <Bar dataKey="budget" name="Budget" fill={C_BUDGET} radius={[4, 4, 0, 0]} maxBarSize={18}/>
              <Bar dataKey="actual" name="Actual" fill={C_ACTUAL} radius={[4, 4, 0, 0]} maxBarSize={18}/>
            </BarChart></ResponsiveContainer>
          </div>
        </div>
        <div className="glass-card" style={{ ...card, flex: '1 1 460px', minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 13.5, color: '#1E293B' }}>Cumulative spend and year-end forecast ({cur})</div>
          <div style={{ height: 260, marginTop: 6 }}>
            <ResponsiveContainer><LineChart data={cum} margin={{ left: 4, right: 12, top: 10 }}>
              <CartesianGrid vertical={false}/><XAxis dataKey="month" tickLine={false} axisLine={false} fontSize={11}/><YAxis tickFormatter={fmtK} tickLine={false} axisLine={false} fontSize={11} width={52}/>
              <Tooltip formatter={(v: any) => v === null ? '—' : fmt(Number(v))}/><Legend wrapperStyle={{ fontSize: 12 }}/>
              <ReferenceLine y={y.envelope} stroke="#94A3B8" strokeDasharray="4 4" label={{ value: `with contingency ${fmtK(y.envelope)}`, position: 'insideTopLeft', fontSize: 10, fill: '#64748B' }}/>
              <Line dataKey="budget" name="Budget" stroke={C_BUDGET} strokeWidth={2} dot={false}/>
              <Line dataKey="actual" name="Actual" stroke={C_ACTUAL} strokeWidth={2} dot={{ r: 3 }} connectNulls={false}/>
              <Line dataKey="forecast" name="Forecast" stroke={C_ACTUAL} strokeWidth={2} strokeDasharray="5 4" dot={false} connectNulls={false}/>
            </LineChart></ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* month table: every value */}
      <div className="glass-card" style={card}>
        <div style={{ fontWeight: 800, fontSize: 13.5, color: '#1E293B', marginBottom: 8 }}>Month by month ({cur})</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 900 }}>
            <thead><tr><th style={{ ...th, textAlign: 'left' }}>&nbsp;</th>{MONTHS.map((mo, i) => <th key={mo} style={{ ...th, background: i < m ? '#F8FAFC' : '#fff', color: i < m ? '#475569' : '#94A3B8' }}>{mo}</th>)}<th style={th}>Year</th></tr></thead>
            <tbody>
              {TYPES.map(t => <tr key={t}><td style={{ ...tdL, color: '#475569' }}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: TYPE_COLOR[t], marginRight: 6 }}/>{TYPE_LABEL[t]} budget</td>{y.monthly.map((r, i) => <td key={i} style={{ ...td, color: '#475569' }}>{fmt(r[t])}</td>)}<td style={{ ...td, fontWeight: 700 }}>{fmt(y.byType[t].annual)}</td></tr>)}
              <tr style={{ background: '#EFF6FF' }}><td style={{ ...tdL, fontWeight: 800 }}>Total budget</td>{y.monthly.map((r, i) => <td key={i} style={{ ...td, fontWeight: 700 }}>{fmt(r.budget)}</td>)}<td style={{ ...td, fontWeight: 800 }}>{fmt(a.annual)}</td></tr>
              <tr style={{ background: '#FFF7ED' }}><td style={{ ...tdL, fontWeight: 800 }}>Actual</td>{y.monthly.map((r, i) => <td key={i} style={{ ...td, fontWeight: 700, color: i < m ? '#1E293B' : '#CBD5E1' }}>{i < m || r.actual ? fmt(r.actual) : '—'}</td>)}<td style={{ ...td, fontWeight: 800 }}>{fmt(sum(y.monthly.map(r => r.actual)))}</td></tr>
              <tr><td style={tdL}>Variance</td>{y.monthly.map((r, i) => <td key={i} style={td}>{i < m ? <VarText v={r.actual - r.budget}/> : '—'}</td>)}<td style={td}><VarText v={varA}/></td></tr>
              <tr><td style={tdL}>Variance %</td>{y.monthly.map((r, i) => <td key={i} style={{ ...td, color: '#64748B' }}>{i < m && r.budget ? pct((r.actual - r.budget) / r.budget * 100) : '—'}</td>)}<td style={{ ...td, color: '#64748B' }}>{m ? pct(varP) : '—'}</td></tr>
              <tr><td style={tdL}>Cumulative budget</td>{cum.map((r, i) => <td key={i} style={{ ...td, color: '#475569' }}>{fmt(r.budget)}</td>)}<td style={td}/></tr>
              <tr><td style={tdL}>Cumulative actual</td>{cum.map((r, i) => <td key={i} style={{ ...td, color: '#475569' }}>{r.actual === null ? '—' : fmt(r.actual)}</td>)}<td style={td}/></tr>
              {po && <tr><td style={{ ...tdL, color: '#475569' }} title="Purchase orders raised in the month (not cancelled) — committed spend">PO committed</td>{po.monthly.map((v, i) => <td key={i} style={{ ...td, color: '#475569' }}>{v ? fmt(v) : '—'}</td>)}<td style={{ ...td, fontWeight: 700 }}>{fmt(po.total)}</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
        {/* category status */}
        <div className="glass-card" style={{ ...card, flex: '2 1 560px', minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 13.5, color: '#1E293B' }}>By category — Fixed, Variable and Project separately</div>
          <div style={{ fontSize: 11.5, color: '#64748B', marginBottom: 8 }}>Every category is listed, also when it has no budget (0). Biggest overspend first within each type.</div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 720 }}>
              <thead><tr><th style={{ ...th, textAlign: 'left' }}>Category</th><th style={th}>Annual</th><th style={th}>Budget to date</th><th style={th}>Actual to date</th><th style={th}>Variance</th><th style={th}>Forecast</th><th style={th}>Used</th><th style={{ ...th, textAlign: 'left' }}>Status</th></tr></thead>
              {TYPES.map(t => { const rows = catRows(y, t), tt = y.byType[t], tv = tt.ytdA - tt.ytdB; return (
                <tbody key={t} data-type={t}>
                  <tr><td colSpan={8} style={{ ...tdL, paddingTop: 12, fontWeight: 800, color: '#1E293B', borderBottom: `2px solid ${TYPE_COLOR[t]}` }}><span style={{ display: 'inline-block', width: 9, height: 9, borderRadius: 2, background: TYPE_COLOR[t], marginRight: 6 }}/>{TYPE_LABEL[t]} budget <span style={{ fontWeight: 400, color: '#64748B', fontSize: 11.5 }}>· {rows.filter(r => r.annual).length} of {rows.length} categories used</span></td></tr>
                  {rows.map(c => { const v = c.ytdA - c.ytdB, vp = c.ytdB ? v / c.ytdB * 100 : 0, zeroRow = !c.annual && !c.ytdA; return (
                    <tr key={c.category} style={zeroRow ? { color: '#94A3B8' } : undefined}><td style={{ ...tdL, fontWeight: zeroRow ? 400 : 600, paddingLeft: 22, color: zeroRow ? '#94A3B8' : undefined }}>{c.category}</td>
                      <td style={td}>{fmt(c.annual)}</td><td style={td}>{fmt(c.ytdB)}</td><td style={td}>{fmt(c.ytdA)}</td><td style={td}>{zeroRow ? '0' : <VarText v={v} p={vp}/>}</td><td style={td}>{fmt(c.forecast)}</td>
                      <td style={td}>{c.annual ? (c.ytdA / c.annual * 100).toFixed(0) : 0}%</td><td style={tdL}><RagBadge r={ragOf(c, m, doc.amberPct, doc.redPct)}/></td></tr>); })}
                  <tr style={{ background: '#F8FAFC' }}><td style={{ ...tdL, fontWeight: 800 }}>{TYPE_LABEL[t]} total</td><td style={{ ...td, fontWeight: 800 }}>{fmt(tt.annual)}</td><td style={{ ...td, fontWeight: 700 }}>{fmt(tt.ytdB)}</td><td style={{ ...td, fontWeight: 700 }}>{fmt(tt.ytdA)}</td><td style={td}><VarText v={tv} p={tt.ytdB ? tv / tt.ytdB * 100 : 0}/></td><td style={{ ...td, fontWeight: 700 }}>{fmt(tt.forecast)}</td><td style={td}>{tt.annual ? (tt.ytdA / tt.annual * 100).toFixed(0) : 0}%</td><td style={tdL}><RagBadge r={ragOf(tt, m, doc.amberPct, doc.redPct)}/></td></tr>
                </tbody>); })}
              <tbody><tr style={{ background: '#EFF6FF' }}><td style={{ ...tdL, fontWeight: 800 }}>Grand total</td><td style={{ ...td, fontWeight: 800 }}>{fmt(a.annual)}</td><td style={{ ...td, fontWeight: 700 }}>{fmt(a.ytdB)}</td><td style={{ ...td, fontWeight: 700 }}>{fmt(a.ytdA)}</td><td style={td}><VarText v={varA} p={varP}/></td><td style={{ ...td, fontWeight: 700 }}>{fmt(a.forecast)}</td><td style={td}>{a.annual ? (a.ytdA / a.annual * 100).toFixed(0) : 0}%</td><td style={tdL}/></tr></tbody>
            </table>
          </div>
        </div>
        {/* benchmark checks */}
        <div className="glass-card" style={{ ...card, flex: '1 1 300px' }}>
          <div style={{ fontWeight: 800, fontSize: 13.5, color: '#1E293B' }}>Benchmark checks</div>
          <div style={{ fontSize: 11.5, color: '#64748B', marginBottom: 8 }}>Good-practice targets for a maintenance budget</div>
          {checks.map(c => { const Icon = c.state === 'pass' ? CheckCircle2 : c.state === 'warn' ? AlertTriangle : XCircle; const col = c.state === 'pass' ? STATUS_COLOR.good : c.state === 'warn' ? STATUS_COLOR.warn : STATUS_COLOR.bad; return (
            <div key={c.label} style={{ display: 'flex', gap: 8, padding: '7px 0', borderTop: '1px solid #F1F5F9' }} title={c.hint}>
              <Icon size={16} color={col} style={{ flexShrink: 0, marginTop: 1 }}/>
              <div style={{ flex: 1 }}><div style={{ fontSize: 12.5, fontWeight: 700, color: '#1E293B' }}>{c.label}</div><div style={{ fontSize: 11, color: '#64748B' }}>{c.hint}</div></div>
              <div style={{ fontSize: 12, fontWeight: 700, color: c.state === 'warn' ? '#92400E' : col, textAlign: 'right', textTransform: 'capitalize' }}>{c.value}<div style={{ fontSize: 10, fontWeight: 600 }}>{c.state === 'pass' ? 'Pass' : c.state === 'warn' ? 'Watch' : 'Action'}</div></div>
            </div>); })}
        </div>
      </div>
    </div>
  );
}

// lines whose Category looks like an item name: not a standard category and used on this line only
// and whose description is generic (empty, the template text, or the same text on several lines)
const itemNameLines = (lines: BudgetLine[], t: BudgetType) => lines.filter(l => {
  if (l.type !== t || !l.category || CATEGORIES[t].includes(l.category)) return false;
  if (lines.filter(x => x.type === t && x.category === l.category).length > 1) return false;
  const d = l.description.trim();
  return !d || TEMPLATE_DESCRIPTIONS.has(d) || lines.filter(x => x.type === t && x.description.trim() === d).length > 1;
});

// Category dropdown: standard heads for the type, categories already used in this budget, or a new one
function CategorySelect({ type, value, used, onChange }: { type: BudgetType; value: string; used: string[]; onChange: (v: string) => void }) {
  const std = CATEGORIES[type], extra = [...new Set(used.filter(c => c && !std.includes(c)))].sort();
  return (
    <select value={value} onChange={e => { const v = e.target.value; if (v !== '__new') return onChange(v); const n = (window.prompt('New category name') || '').trim().slice(0, 80); if (n) onChange(n); }}
      style={{ ...inp, color: value ? '#1E293B' : '#94A3B8' }}>
      <option value="">— Select —</option>
      {std.map(c => <option key={c} value={c}>{c}</option>)}
      {extra.length > 0 && <optgroup label="Used in this budget">{extra.map(c => <option key={c} value={c}>{c}</option>)}</optgroup>}
      <option value="__new">+ New category…</option>
    </select>
  );
}

// Basis = how the annual amount was worked out, so management can check it and next year it can be repeated
const BASIS_HELP = 'How the annual amount was worked out, e.g. contract / PO value, quotation number, quantity × rate, or last year actual + %. Management can check the figure, and next year the same basis is re-used.';
const REMARK_EG: Record<BudgetType, string> = { fixed: 'Remarks — how worked out, e.g. AMC contract 4 visits × 5,000', variable: 'Remarks — how worked out, e.g. 12 motors × 4,500 or 2026 actual + 5%', project: 'Remarks — e.g. Quotation Q-1234 from ABC Electrical' };

// Owner: pick from the active employees (name saved as text); a name that is not in the list is kept and shown
export interface Person { name: string; designation: string; section: string }
function OwnerSelect({ value, people, onChange }: { value: string; people: Person[]; onChange: (v: string) => void }) {
  const known = people.some(p => p.name === value);
  return (
    <select value={value} onChange={e => { const v = e.target.value; if (v !== '__other') return onChange(v); const n = (window.prompt('Owner name (not in the employee list)', value) || '').trim().slice(0, 80); if (n) onChange(n); }}
      style={{ ...inp, color: value ? '#1E293B' : '#94A3B8' }} title={people.find(p => p.name === value)?.designation || (value && !known ? 'Not in the employee list' : 'Who is accountable for this line')}>
      <option value="">— Select —</option>
      {value && !known && <optgroup label="Not in the employee list"><option value={value}>{value}</option></optgroup>}
      {[...new Set(people.map(p => p.designation || 'Other staff'))].sort().map(d => <optgroup key={d} label={d}>{people.filter(p => (p.designation || 'Other staff') === d).map(p => <option key={p.name} value={p.name}>{p.name}</option>)}</optgroup>)}
      <option value="__other">+ Other name…</option>
    </select>
  );
}

// ────────────────────────────── Budget plan ──────────────────────────────
function Plan({ doc, canEdit, onSaved }: { doc: BudgetDoc; canEdit: boolean; onSaved: (d: BudgetDoc) => void }) {
  const locked = ['approved', 'closed'].includes(doc.status), editable = canEdit && !locked;
  const [lines, setLines] = useState<BudgetLine[]>(() => doc.lines.map(withFreq));
  const [hdr, setHdr] = useState({ inflationPct: doc.inflationPct, contingencyPct: doc.contingencyPct, amberPct: doc.amberPct, redPct: doc.redPct, roundTo: doc.roundTo ?? 100 });
  const [open, setOpen] = useState<string>(''), [dirty, setDirty] = useState(false), [saving, setSaving] = useState(false);
  const [projects, setProjects] = useState<any[] | null>(null), [people, setPeople] = useState<Person[]>([]);
  const [pos, setPos] = useState<{ poNo: string; vendor: string; value: number; date: string }[]>([]);
  useEffect(() => { apiFetch('/api/budget/pos').then(r => setPos(Array.isArray(r) ? r : [])).catch(() => {}); }, []);
  const poTitle = (n?: string) => { const p = n && pos.find(x => x.poNo === n.trim()); return p ? `${p.poNo} · ${p.vendor || 'vendor —'} · ${fmt(p.value)}${p.date ? ' · ' + p.date : ''}` : (n ? 'Not found in Purchase POs (typed)' : 'Purchase order for this line'); };
  useEffect(() => { if (editable) apiFetch('/api/budget/people').then(r => setPeople(Array.isArray(r) ? r : [])).catch(() => {}); }, [editable]);
  useEffect(() => { setLines(doc.lines.map(withFreq)); setHdr({ inflationPct: doc.inflationPct, contingencyPct: doc.contingencyPct, amberPct: doc.amberPct, redPct: doc.redPct, roundTo: doc.roundTo ?? 100 }); setDirty(false); }, [doc]);
  useEffect(() => { if (!dirty) return; const h = (e: BeforeUnloadEvent) => { e.preventDefault(); }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [dirty]);

  const upd = (k: string, patch: Partial<BudgetLine>) => { setLines(x => x.map(l => keyOf(l) === k ? { ...l, ...patch } : l)); setDirty(true); };
  const step = hdr.roundTo || 1;
  const setAnnual = (l: BudgetLine, v: number) => { setFixed(f => ({ ...f, [keyOf(l)]: [] })); upd(keyOf(l), { planned: linePhase(v, l, step) }); };
  // payment frequency / first month changed → recalculate the months in round amounts
  const setPay = (l: BudgetLine, patch: { payFreq?: Freq; payStart?: number }) => { const n = { ...l, ...patch }; setFixed(f => ({ ...f, [keyOf(l)]: [] })); upd(keyOf(l), { ...patch, planned: linePhase(sum(l.planned), n, step) }); };
  // months typed in by hand per line (kept while balancing the others); auto-balance keeps the annual total
  const [fixedM, setFixed] = useState<Record<string, number[]>>({}), [autoBal, setAutoBal] = useState(true);
  const setMonth = (l: BudgetLine, i: number, v: number) => {
    const k = keyOf(l), fx = fixedM[k] || [];
    const b = autoBal && sum(l.planned) > 0 ? balanceMonth(l.planned, i, v, fx, freqMonths(l.payFreq || 'monthly', l.payStart || 0), step) : null;
    if (autoBal && sum(l.planned) > 0 && !b) toast('No other month left to balance — the annual amount changes', { id: 'bal' });
    const p = b || l.planned.map((x, m) => (m === i ? v : x));
    setFixed(f => ({ ...f, [k]: [...new Set([...fx, i])] })); upd(k, { planned: p });
  };
  const spreadEqual = (types: BudgetType[]) => {
    const ls = lines.filter(l => types.includes(l.type) && sum(l.planned) > 0);
    const what = types.length === 1 ? `all ${ls.length} ${TYPE_LABEL[types[0]].toLowerCase()} line(s)` : `all ${ls.length} fixed and variable line(s)`;
    if (!ls.length) { toast('No lines with an amount'); return; }
    if (!window.confirm(`Recalculate ${what} from their Payment setting (monthly / every 3 months / half-yearly / once a year), in round amounts of ${fmt(step)}?\n\nThe annual amounts stay the same; changes typed into single months are replaced. Nothing is saved until you press Save changes.`)) return;
    setLines(x => x.map(l => ls.includes(l) ? { ...l, planned: linePhase(sum(l.planned), l, step) } : l));
    setFixed(f => { const n = { ...f }; ls.forEach(l => { delete n[keyOf(l)]; }); return n; });
    setDirty(true); toast.success('Recalculated — check, then Save changes');
  };
  const save = async () => {
    setSaving(true);
    try { const d = await apiFetch(`/api/budget/${doc.year}`, { method: 'PUT', body: JSON.stringify({ ...hdr, lines: lines.map(({ key, ...l }) => l) }) }); onSaved(d); toast.success('Budget saved'); }
    catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };
  const addProjects = async () => {
    if (!projects) { try { setProjects(await apiFetch('/api/projects')); } catch { toast.error('Could not load projects'); } return; }
    setProjects(null);
  };
  const addProject = (p: any) => {
    // spread the project budget over its months inside this year (evenly), or over the whole year
    const s = new Date(p.startDate), e = new Date(p.endDate), shape = MONTHS.map((_, i) => {
      const ms = new Date(doc.year, i, 1), me = new Date(doc.year, i + 1, 0);
      return (isNaN(s.getTime()) || s <= me) && (isNaN(e.getTime()) || e >= ms) ? 1 : 0; });
    const rest = Math.max(0, (Number(p.budget) || 0) - (Number(p.spent) || 0));
    setLines(x => [...x, newLine('project', { category: p.type ? String(p.type).replace(/\b\w/g, (c: string) => c.toUpperCase()) : 'Project', description: p.name, projectRef: p.projectNo || '', owner: p.projectManager || '', remarks: `Projects module: budget ${fmt(p.budget)}, spent ${fmt(p.spent || 0)}`, planned: phase(rest, sum(shape) ? shape : undefined), payFreq: 'monthly', payStart: Math.max(0, shape.indexOf(1)) })]);
    setDirty(true); toast.success(`Added ${p.name}`);
  };
  // older lines kept the item name in Category (e.g. "AMC-UPS"): move it to Description and pick a standard category
  const tidy = (t: BudgetType) => {
    const hit = itemNameLines(lines, t);
    if (!hit.length || !window.confirm(`Move the item names of ${hit.length} ${TYPE_LABEL[t].toLowerCase()} line(s) from Category to Description, and choose a matching category?\n\nThe old description goes to Remarks. Nothing is saved until you press Save changes.`)) return;
    setLines(x => x.map(l => { if (!hit.includes(l)) return l;
      const old = l.description.trim();
      return { ...l, description: l.category, category: guessCategory(`${l.category} ${old}`, t), remarks: old && !TEMPLATE_DESCRIPTIONS.has(old) && !l.remarks.includes(old) ? (l.remarks ? `${l.remarks} · ${old}` : old) : l.remarks }; }));
    setDirty(true); toast.success('Moved — check the categories, then Save changes');
  };
  const tot = sum(lines.map(l => sum(l.planned))), cont = tot * (hdr.contingencyPct || 0) / 100;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {locked && <div style={{ padding: '10px 14px', borderRadius: 10, background: '#F0FDF4', border: '1px solid #BBF7D0', color: '#166534', fontSize: 12.5, display: 'flex', gap: 8, alignItems: 'center' }}><Lock size={14}/> This plan is {doc.status}. Monthly actuals can still be entered; use <b>Revise plan</b> to change amounts.</div>}
      <div className="glass-card" style={{ ...card, display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        {([['inflationPct', 'Inflation / price rise %', 'Used when planning from last year'], ['contingencyPct', 'Contingency %', 'Reserve on top (5–10% typical)'], ['amberPct', 'Amber over %', 'Variance shown as "Watch"'], ['redPct', 'Red over %', 'Variance shown as "Over budget"']] as const).map(([k, label, help]) => (
          <label key={k} style={{ fontSize: 11.5, color: '#475569', fontWeight: 700, display: 'flex', flexDirection: 'column', gap: 3, width: 150 }} title={help}>{label}
            <input type="number" step="0.5" value={hdr[k]} disabled={!canEdit || (locked && (k === 'inflationPct' || k === 'contingencyPct'))} onChange={e => { setHdr(h => ({ ...h, [k]: Number(e.target.value) })); setDirty(true); }} style={inp}/></label>))}
        <label style={{ fontSize: 11.5, color: '#475569', fontWeight: 700, display: 'flex', flexDirection: 'column', gap: 3, width: 150 }} title="Payments are rounded to this; the last payment of the year takes the difference">Round payments to
          <select value={hdr.roundTo} disabled={!editable} onChange={e => { setHdr(h => ({ ...h, roundTo: Number(e.target.value) })); setDirty(true); }} style={inp}>{ROUNDS.map(r => <option key={r} value={r}>{r === 1 ? 'No rounding' : `Nearest ${fmt(r)}`}</option>)}</select></label>
        <div style={{ marginLeft: 'auto', textAlign: 'right', fontSize: 12, color: '#475569' }}>
          Lines <b>{fmt(tot)}</b> + contingency <b>{fmt(cont)}</b><div style={{ fontSize: 16, fontWeight: 800, color: '#0F172A' }}>{doc.currency} {fmt(tot + cont)}</div>
          {doc.basedOn && <div style={{ fontSize: 11, color: '#94A3B8' }}>Based on: {doc.basedOn}</div>}
        </div>
        {editable && <button onClick={() => spreadEqual(['fixed', 'variable'])} title="Fixed and variable lines: spread each annual amount by its Payment setting, in round amounts (projects keep their schedule)" style={btn('#fff', '#C7D2FE', '#4338CA')}><Equal size={13}/> Recalculate all by payment</button>}
        {canEdit && <button disabled={!dirty || saving} onClick={save} style={{ ...btn(dirty ? '#1D4ED8' : '#fff', dirty ? '#1D4ED8' : '#CBD5E1', dirty ? '#fff' : '#94A3B8') }}><Save size={13}/> {saving ? 'Saving…' : dirty ? 'Save changes' : 'Saved'}</button>}
      </div>

      <datalist id="budget-pos">{pos.map(p => <option key={p.poNo} value={p.poNo}>{[p.vendor, fmt(p.value), p.date].filter(Boolean).join(' · ')}</option>)}</datalist>
      {editable && <div data-help="basis" style={{ padding: '9px 12px', borderRadius: 10, background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: 12, color: '#475569', display: 'flex', gap: 8, alignItems: 'flex-start' }}><Info size={14} style={{ flexShrink: 0, marginTop: 1, color: '#64748B' }}/>
        <span><b>Owner</b> — the person accountable for the line (pick from the employee list). <b>PO number</b> — the purchase order for the line (suggestions from Purchase POs, or type it). <b>Remarks</b> (open the row with ▸) — how the annual amount was worked out, so management can check it and next year it can be repeated: quantity × rate (e.g. <i>12 motors × 4,500</i>), quotation, contract value or last year actual + % (e.g. <i>2026 actual + 5%</i>).</span></div>}
      {TYPES.map(t => { const ls = lines.filter(l => l.type === t), st = sum(ls.map(l => sum(l.planned))), sp = sum(ls.map(l => l.priorActual || 0)); return (
        <div key={t} className="glass-card" style={card}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <span style={{ width: 11, height: 11, borderRadius: 3, background: TYPE_COLOR[t] }}/>
            <b style={{ fontSize: 14, color: '#1E293B' }}>{TYPE_LABEL[t]} budget</b>
            <span style={{ fontSize: 11.5, color: '#94A3B8' }}>{TYPE_HELP[t]}</span>
            {editable && ls.length > 0 && <button onClick={() => spreadEqual([t])} title={`Spread each ${TYPE_LABEL[t].toLowerCase()} line by its Payment setting, in round amounts`} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '3px 9px', fontSize: 11.5 }}><Equal size={12}/> Recalculate by payment</button>}
            <span style={{ marginLeft: 'auto', fontSize: 13, fontWeight: 800 }}>{fmt(st)} <span style={{ fontWeight: 400, color: '#64748B', fontSize: 11.5 }}>({tot ? (st / tot * 100).toFixed(1) : 0}%{sp ? ` · last year actual ${fmt(sp)}` : ''})</span></span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 980 }}>
              <thead><tr>
                <th style={{ ...th, width: 22 }}/><th style={{ ...th, textAlign: 'left', minWidth: 210 }}>Description</th><th style={{ ...th, textAlign: 'left', minWidth: 170 }}>Category <span style={{ fontWeight: 400, color: '#94A3B8' }}>(optional)</span></th>
                <th style={{ ...th, textAlign: 'left', minWidth: 150 }} title="The person accountable for this cost line">Owner</th><th style={{ ...th, textAlign: 'left', minWidth: 150 }} title="Purchase order for this line — pick from Purchase POs or type it">PO number</th>
                <th style={{ ...th, textAlign: 'left', minWidth: 92 }}>Nature</th><th style={{ ...th, textAlign: 'left', minWidth: 190 }} title="Choose how it is paid first; the months are worked out from it">Payment</th><th style={{ ...th, minWidth: 100 }}>Annual</th><th style={th}>Per payment</th><th style={th}>Last yr actual</th><th style={th}>Change</th>{editable && <th style={th}/>}
              </tr></thead>
              <tbody>
                {ls.map(l => { const k = keyOf(l), a = sum(l.planned), ch = l.priorActual ? (a - l.priorActual) / l.priorActual * 100 : null, pp = perPayment(l.planned), fq = l.payFreq || 'monthly'; return (<Fragment key={k}>
                  <tr>
                    <td style={td}><button title="Monthly phasing" onClick={() => setOpen(open === k ? '' : k)} style={{ border: 'none', background: 'none', cursor: 'pointer', padding: 0, color: '#64748B' }}>{open === k ? <ChevronDown size={14}/> : <ChevronRight size={14}/>}</button></td>
                    <td style={tdL}>{editable ? <input value={l.description} onChange={e => upd(k, { description: e.target.value })} style={inp} placeholder={t === 'fixed' ? 'e.g. AMC - UPS' : t === 'variable' ? 'e.g. VFD spares' : 'e.g. Furnace MCC replacement'}/> : <span style={{ whiteSpace: 'normal', fontWeight: 600 }}>{l.description || <span style={{ color: '#CBD5E1' }}>—</span>}{l.projectRef ? <span style={{ color: '#64748B', fontWeight: 400 }}> · {l.projectRef}</span> : null}</span>}</td>
                    <td style={tdL}>{editable ? <CategorySelect type={t} value={l.category} used={lines.filter(x => x.type === t).map(x => x.category)} onChange={v => upd(k, { category: v })}/> : <span style={{ color: l.category ? '#334155' : '#CBD5E1' }}>{l.category || '—'}</span>}</td>
                    <td style={tdL}>{editable ? <OwnerSelect value={l.owner} people={people} onChange={v => upd(k, { owner: v })}/> : <span style={{ whiteSpace: 'normal' }}>{l.owner || <span style={{ color: '#CBD5E1' }}>—</span>}</span>}</td>
                    <td style={tdL}>{editable ? <input value={l.poNumber || ''} list="budget-pos" onChange={e => upd(k, { poNumber: e.target.value })} style={inp} title={poTitle(l.poNumber)} placeholder="e.g. PO-2026-0153"/> : <span style={{ whiteSpace: 'normal' }} title={poTitle(l.poNumber)}>{l.poNumber || <span style={{ color: '#CBD5E1' }}>—</span>}</span>}</td>
                    <td style={tdL}>{editable ? <select value={l.nature} onChange={e => upd(k, { nature: e.target.value as 'OPEX' | 'CAPEX' })} style={inp}><option>OPEX</option><option>CAPEX</option></select> : l.nature}</td>
                    <td style={tdL}>{editable ? <div style={{ display: 'flex', gap: 4 }}>
                      <select value={fq} onChange={e => setPay(l, { payFreq: e.target.value as Freq })} style={{ ...inp, width: 'auto', flex: 1 }} title="How often it is paid">{FREQS.map(([v, x]) => <option key={v} value={v}>{x}</option>)}</select>
                      <select value={l.payStart || 0} onChange={e => setPay(l, { payStart: Number(e.target.value) })} style={{ ...inp, width: 64 }} title={fq === 'yearly' ? 'Payment month' : fq === 'monthly' ? 'Paid every month from this month to Dec' : 'First payment month'}>{MONTHS.map((m, i) => <option key={m} value={i}>{m}</option>)}</select>
                    </div> : <span>{FREQS.find(x => x[0] === fq)?.[1]}{fq !== 'monthly' || l.payStart ? ` · ${freqMonths(fq, l.payStart || 0).map(m => MONTHS[m]).join(', ')}` : ''}</span>}</td>
                    <td style={td}>{editable ? <input type="number" min={0} value={a || ''} onChange={e => setAnnual(l, Math.max(0, Number(e.target.value) || 0))} style={{ ...inp, textAlign: 'right' }} placeholder="0"/> : <b>{fmt(a)}</b>}</td>
                    <td style={{ ...td, color: '#64748B' }}>{!a ? '—' : pp ? (pp.n === 1 ? `1 × ${fmt(pp.each)}` : `${pp.n} × ${fmt(pp.each)}`) : <span title="Payments differ — open the row to see each month">varies</span>}</td>
                    <td style={{ ...td, color: '#64748B' }}>{l.priorActual ? fmt(l.priorActual) : '—'}</td>
                    <td style={{ ...td, color: ch === null ? '#CBD5E1' : ch > 0 ? '#B91C1C' : '#166534' }}>{ch === null ? '—' : pct(ch)}</td>
                    {editable && <td style={td}><button title="Remove line" onClick={() => { if (a && !window.confirm(`Remove "${l.category || l.description}"?`)) return; setLines(x => x.filter(y => keyOf(y) !== k)); setDirty(true); }} style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#DC2626' }}><Trash2 size={14}/></button></td>}
                  </tr>
                  {open === k && <tr><td/><td colSpan={editable ? 11 : 10} style={{ padding: '8px 8px 12px', background: '#F8FAFC', borderBottom: '1px solid #E2E8F0' }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      {MONTHS.map((mo, i) => <label key={mo} style={{ display: 'flex', flexDirection: 'column', fontSize: 10.5, color: '#64748B', fontWeight: 700, width: 74 }}>{mo}
                        {editable ? <input type="number" min={0} value={l.planned[i] || ''} placeholder="0" title={(fixedM[k] || []).includes(i) ? 'Set by hand' : ''} onChange={e => setMonth(l, i, Math.max(0, Number(e.target.value) || 0))} style={{ ...inp, textAlign: 'right', padding: '4px 5px', ...((fixedM[k] || []).includes(i) ? { borderColor: '#1D4ED8', background: '#EFF6FF', fontWeight: 700 } : {}) }}/>
                          : <span style={{ fontSize: 12, color: '#1E293B', textAlign: 'right' }}>{fmt(l.planned[i])}</span>}</label>)}
                      {editable && <div style={{ flexBasis: '100%', display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 11.5, color: '#475569' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}><input type="checkbox" checked={autoBal} onChange={e => setAutoBal(e.target.checked)}/> Keep annual {fmt(a)} — when I change a month, balance the other months automatically</label>
                        {(fixedM[k] || []).length > 0 && <span style={{ color: '#1D4ED8' }}>Set by hand: {(fixedM[k] || []).slice().sort((x, y) => x - y).map(m => MONTHS[m]).join(', ')}</span>}
                        <button onClick={() => { setFixed(f => ({ ...f, [k]: [] })); upd(k, { planned: linePhase(a, l, step) }); }} disabled={!a} title="Spread again by the Payment setting, in round amounts" style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '3px 9px', fontSize: 11.5 }}><Equal size={12}/> Reset to payment schedule</button>
                      </div>}
                    </div>
                    <div style={{ marginTop: 8 }}>{editable ? <label style={{ display: 'flex', flexDirection: 'column', gap: 3, fontSize: 10.5, fontWeight: 700, color: '#64748B', maxWidth: 640 }}>Remarks — how the amount was worked out<input value={l.remarks} onChange={e => upd(k, { remarks: e.target.value })} placeholder={REMARK_EG[t]} title={BASIS_HELP} style={{ ...inp, maxWidth: 640 }}/></label> : l.remarks && <span style={{ fontSize: 12, color: '#475569' }}>{l.remarks}</span>}</div>
                  </td></tr>}
                </Fragment>); })}
                {!ls.length && <tr><td colSpan={12} style={{ ...tdL, color: '#94A3B8', textAlign: 'center', padding: 14 }}>No {TYPE_LABEL[t].toLowerCase()} lines</td></tr>}
              </tbody>
            </table>
          </div>
          {editable && <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            {itemNameLines(lines, t).length > 0 && <button title="Lines whose Category holds an item name: move it to Description and choose a standard category" onClick={() => tidy(t)} style={btn('#fff', '#A7F3D0', '#047857')}><Wand2 size={13}/> Move item names to Description</button>}
            <button onClick={() => { const l = newLine(t); setLines(x => [...x, l]); setOpen(l.key!); setDirty(true); }} style={btn('#fff', '#C7D2FE', '#4338CA')}><Plus size={13}/> Add {TYPE_LABEL[t].toLowerCase()} line</button>
            {t === 'project' && <button onClick={addProjects} style={btn('#fff', '#FDE68A', '#92400E')}><FolderKanban size={13}/> {projects ? 'Hide projects' : 'Add from Projects'}</button>}
          </div>}
          {t === 'project' && projects && <div style={{ marginTop: 8, border: '1px solid #FDE68A', borderRadius: 10, padding: 8, background: '#FFFBEB', maxHeight: 260, overflowY: 'auto' }}>
            {!projects.length ? <div style={{ fontSize: 12, color: '#92400E' }}>No projects in the Projects module.</div> : projects.map(p => { const added = lines.some(l => l.projectRef && l.projectRef === p.projectNo); return (
              <div key={p._id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, padding: '4px 2px', borderBottom: '1px solid #FEF3C7' }}>
                <b>{p.projectNo}</b><span style={{ flex: 1 }}>{p.name} <span style={{ color: '#92400E' }}>· {p.status} · {p.startDate || '?'} → {p.endDate || '?'}</span></span>
                <span>budget {fmt(p.budget)} · spent {fmt(p.spent || 0)}</span>
                <button disabled={added} onClick={() => addProject(p)} style={{ ...btn('#fff', '#FCD34D', '#92400E'), padding: '3px 8px', opacity: added ? 0.5 : 1 }}>{added ? 'Added' : 'Add'}</button>
              </div>); })}
          </div>}
        </div>); })}
      {canEdit && dirty && <div style={{ position: 'sticky', bottom: 10, display: 'flex', justifyContent: 'flex-end' }}><button onClick={save} disabled={saving} style={{ ...btn('#1D4ED8', '#1D4ED8', '#fff'), boxShadow: '0 4px 14px rgba(29,78,216,.35)', padding: '9px 16px', fontSize: 13 }}><Save size={14}/> {saving ? 'Saving…' : 'Save changes'}</button></div>}
    </div>
  );
}

// ────────────────────────────── Monthly tracking ──────────────────────────────
function Tracking({ doc, m, po, canEdit, onSaved }: { doc: BudgetDoc; m: number; po: { monthly: number[] } | null; canEdit: boolean; onSaved: (d: BudgetDoc) => void }) {
  const now = new Date();
  const [month, setMonth] = useState(() => doc.year === now.getFullYear() ? Math.max(0, now.getMonth() - 1) : doc.year < now.getFullYear() ? 11 : 0);
  const [view, setView] = useState<'entry' | 'grid'>('entry');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const editable = canEdit && doc.status !== 'closed';
  useEffect(() => setDraft({}), [doc, month]);
  const val = (l: BudgetLine) => draft[l._id!] ?? (l.actual[month] ? String(l.actual[month]) : '');
  const dirty = Object.keys(draft).length > 0;
  const save = async () => {
    setSaving(true);
    try { const r = await apiFetch(`/api/budget/${doc.year}/actual`, { method: 'PATCH', body: JSON.stringify({ entries: Object.entries(draft).map(([lineId, v]) => ({ lineId, month, value: Number(v) || 0 })) }) }); onSaved(r.budget); toast.success(`${MONTHS[month]} actuals saved (${r.updated})`); }
    catch (e: any) { toast.error(e.message); }
    setSaving(false);
  };
  const mB = sum(doc.lines.map(l => l.planned[month] || 0)), mA = sum(doc.lines.map(l => Number(val(l)) || 0));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        {(['entry', 'grid'] as const).map(v => <button key={v} onClick={() => setView(v)} style={btn(view === v ? '#1D4ED8' : '#fff', view === v ? '#1D4ED8' : '#CBD5E1', view === v ? '#fff' : '#334155')}>{v === 'entry' ? 'Enter a month' : 'Full year — all values'}</button>)}
        {doc.status === 'closed' && <span style={{ fontSize: 12, color: '#3730A3', display: 'inline-flex', gap: 5, alignItems: 'center' }}><Lock size={13}/> Year closed — actuals are read-only</span>}
      </div>

      {view === 'entry' ? (
        <div className="glass-card" style={card}>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
            {MONTHS.map((mo, i) => { const has = doc.lines.some(l => l.actual[i]); return <button key={mo} onClick={() => { if (dirty && !window.confirm('Discard the unsaved figures?')) return; setMonth(i); }} style={{ ...btn(month === i ? '#1D4ED8' : has ? '#EFF6FF' : '#fff', month === i ? '#1D4ED8' : has ? '#BFDBFE' : '#E2E8F0', month === i ? '#fff' : '#334155'), padding: '5px 10px' }}>{mo}{has && month !== i ? ' ✓' : ''}</button>; })}
          </div>
          <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', fontSize: 12.5, color: '#475569', marginBottom: 10, alignItems: 'center' }}>
            <span>{MONTHS[month]} {doc.year} budget <b style={{ color: '#0F172A' }}>{fmt(mB)}</b></span>
            <span>actual <b style={{ color: '#0F172A' }}>{fmt(mA)}</b></span>
            <span>variance <VarText v={mA - mB} p={mB ? (mA - mB) / mB * 100 : 0}/></span>
            {po && <span title="Purchase orders raised in this month">PO committed <b>{fmt(po.monthly[month])}</b></span>}
            {editable && <button disabled={!dirty || saving} onClick={save} style={{ ...btn(dirty ? '#1D4ED8' : '#fff', dirty ? '#1D4ED8' : '#CBD5E1', dirty ? '#fff' : '#94A3B8'), marginLeft: 'auto' }}><Save size={13}/> {saving ? 'Saving…' : `Save ${MONTHS[month]}`}</button>}
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 760 }}>
              <thead><tr><th style={{ ...th, textAlign: 'left' }}>Type</th><th style={{ ...th, textAlign: 'left' }}>Description · category</th><th style={th}>Budget {MONTHS[month]}</th><th style={{ ...th, minWidth: 120 }}>Actual {MONTHS[month]}</th><th style={th}>Variance</th><th style={th}>Budget to date</th><th style={th}>Actual to date</th><th style={{ ...th, textAlign: 'left' }}>Status to date</th></tr></thead>
              <tbody>{TYPES.flatMap(t => doc.lines.filter(l => l.type === t).map(l => {
                const b = l.planned[month] || 0, a = Number(val(l)) || 0, act = l.actual.map((x, i) => i === month ? a : x), yb = sumTo(l.planned, month + 1), ya = sumTo(act, month + 1), vp = yb ? (ya - yb) / yb * 100 : 0; return (
                <tr key={l._id}>
                  <td style={tdL}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: TYPE_COLOR[t], marginRight: 5 }}/>{TYPE_LABEL[t]}</td>
                  <td style={{ ...tdL, whiteSpace: 'normal' }}><b>{l.description || l.category || '—'}</b>{l.category && l.description && <span style={{ color: '#64748B' }}> · {l.category}</span>}</td>
                  <td style={td}>{fmt(b)}</td>
                  <td style={td}>{editable ? <input type="number" value={val(l)} placeholder="0" onChange={e => setDraft(d => ({ ...d, [l._id!]: e.target.value }))} style={{ ...inp, textAlign: 'right', borderColor: draft[l._id!] !== undefined ? '#60A5FA' : '#CBD5E1' }}/> : fmt(a)}</td>
                  <td style={td}>{a || b ? <VarText v={a - b}/> : '—'}</td>
                  <td style={{ ...td, color: '#475569' }}>{fmt(yb)}</td><td style={{ ...td, color: '#475569' }}>{fmt(ya)}</td>
                  <td style={tdL}><RagBadge r={yb ? (vp > doc.redPct ? 'bad' : vp > doc.amberPct ? 'warn' : vp < -doc.redPct ? 'under' : 'good') : 'none'}/></td>
                </tr>); }))}
                <tr style={{ background: '#F8FAFC' }}><td style={{ ...tdL, fontWeight: 800 }} colSpan={2}>Total</td><td style={{ ...td, fontWeight: 800 }}>{fmt(mB)}</td><td style={{ ...td, fontWeight: 800 }}>{fmt(mA)}</td><td style={td}><VarText v={mA - mB}/></td><td colSpan={3}/></tr>
              </tbody>
            </table>
          </div>
          <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 8, display: 'flex', gap: 6 }}><Info size={13} style={{ flexShrink: 0 }}/> Enter the invoiced / booked cost of each line for the month (credit notes as minus). The PO committed figure is the value of purchase orders raised that month, as a cross-check.</div>
        </div>
      ) : (
        <div className="glass-card" style={card}>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 1300 }}>
              <thead><tr><th style={{ ...th, textAlign: 'left', minWidth: 170 }}>Line</th><th style={{ ...th, textAlign: 'left' }}>&nbsp;</th>{MONTHS.map(mo => <th key={mo} style={th}>{mo}</th>)}<th style={th}>Year</th><th style={th}>To date var.</th><th style={th}>Forecast</th><th style={{ ...th, textAlign: 'left' }}>Status</th></tr></thead>
              <tbody>{TYPES.flatMap(t => doc.lines.filter(l => l.type === t).map(l => { const c = lineCalc(l, m, doc.amberPct, doc.redPct); return [
                <tr key={l._id + 'b'}><td rowSpan={2} style={{ ...tdL, whiteSpace: 'normal', borderBottom: '1px solid #E2E8F0' }}><span style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: TYPE_COLOR[t], marginRight: 5 }}/><b>{l.description || l.category || '—'}</b><div style={{ fontSize: 11, color: '#64748B' }}>{l.description ? l.category : ''}</div></td>
                  <td style={{ ...tdL, color: C_BUDGET, fontWeight: 700, fontSize: 11 }}>Budget</td>{l.planned.map((v, i) => <td key={i} style={{ ...td, color: '#475569' }}>{fmt(v)}</td>)}<td style={{ ...td, fontWeight: 700 }}>{fmt(c.annual)}</td>
                  <td rowSpan={2} style={{ ...td, borderBottom: '1px solid #E2E8F0' }}><VarText v={c.varA} p={c.varP}/></td><td rowSpan={2} style={{ ...td, fontWeight: 700, borderBottom: '1px solid #E2E8F0' }}>{fmt(c.forecast)}</td><td rowSpan={2} style={{ ...tdL, borderBottom: '1px solid #E2E8F0' }}><RagBadge r={c.rag}/></td></tr>,
                <tr key={l._id + 'a'}><td style={{ ...tdL, color: '#C2410C', fontWeight: 700, fontSize: 11, borderBottom: '1px solid #E2E8F0' }}>Actual</td>{l.actual.map((v, i) => <td key={i} style={{ ...td, borderBottom: '1px solid #E2E8F0', color: v > (l.planned[i] || 0) * (1 + doc.amberPct / 100) && v ? '#B91C1C' : '#1E293B' }}>{v ? fmt(v) : i < m ? '0' : '—'}</td>)}<td style={{ ...td, fontWeight: 700, borderBottom: '1px solid #E2E8F0' }}>{fmt(sum(l.actual))}</td></tr>]; }))}
              </tbody>
            </table>
          </div>
        </div>)}
    </div>
  );
}

// ────────────────────────────── Year on year ──────────────────────────────
function YearOnYear({ years, current, canEdit, onNew }: { years: YearSummary[]; current: BudgetDoc; canEdit: boolean; onNew: () => void }) {
  const [docs, setDocs] = useState<Record<number, BudgetDoc>>({});
  useEffect(() => { Promise.all(years.map(y => y.year === current.year ? Promise.resolve(current) : apiFetch(`/api/budget/${y.year}`).catch(() => null)))
    .then(all => setDocs(Object.fromEntries(all.filter(Boolean).map((d: any) => [d.year, d])))); }, [years, current]);
  const rows = years.map((y, i) => { const p = years[i - 1]; return { ...y, growB: p && p.total ? (y.total - p.total) / p.total * 100 : null, growA: p && p.actual ? (y.actual - p.actual) / p.actual * 100 : null, varP: y.total && y.actual ? (y.actual - y.total) / y.total * 100 : null }; });
  const chart = rows.map(r => ({ year: String(r.year), Fixed: r.fixed, Variable: r.variable, Project: r.project, Actual: r.actual }));
  // category comparison across years (actual where present, else budget)
  const cats = new Map<string, Record<number, { b: number; a: number }>>();
  Object.values(docs).forEach(d => d.lines.forEach(l => { const k = `${TYPE_LABEL[l.type]} · ${l.category || NO_CATEGORY}`; if (!cats.has(k)) cats.set(k, {}); const r = cats.get(k)!; r[d.year] = r[d.year] || { b: 0, a: 0 }; r[d.year].b += sum(l.planned); r[d.year].a += sum(l.actual); }));
  const ys = years.map(y => y.year);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div className="glass-card" style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
          <b style={{ fontSize: 13.5, color: '#1E293B' }}>Budget and actual by year</b>
          {canEdit && <button onClick={onNew} style={{ ...btn('#1D4ED8', '#1D4ED8', '#fff'), marginLeft: 'auto' }}><Plus size={13}/> Plan next year from experience</button>}
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 820 }}>
            <thead><tr><th style={{ ...th, textAlign: 'left' }}>Year</th><th style={{ ...th, textAlign: 'left' }}>Status</th><th style={th}>Fixed</th><th style={th}>Variable</th><th style={th}>Project</th><th style={th}>Total budget</th><th style={th}>Budget growth</th><th style={th}>Actual</th><th style={th}>Actual growth</th><th style={th}>Actual vs budget</th></tr></thead>
            <tbody>{[...rows].reverse().map(r => (
              <tr key={r.year} style={{ background: r.year === current.year ? '#EFF6FF' : undefined }}>
                <td style={{ ...tdL, fontWeight: 800 }}>{r.year}</td><td style={{ ...tdL, textTransform: 'capitalize' }}>{r.status}</td>
                <td style={td}>{fmt(r.fixed)}</td><td style={td}>{fmt(r.variable)}</td><td style={td}>{fmt(r.project)}</td><td style={{ ...td, fontWeight: 800 }}>{fmt(r.total)}</td>
                <td style={{ ...td, color: r.growB === null ? '#CBD5E1' : r.growB > 0 ? '#B91C1C' : '#166534' }}>{r.growB === null ? '—' : pct(r.growB)}</td>
                <td style={{ ...td, fontWeight: 700 }}>{fmt(r.actual)}</td>
                <td style={{ ...td, color: r.growA === null ? '#CBD5E1' : r.growA > 0 ? '#B91C1C' : '#166534' }}>{r.growA === null ? '—' : pct(r.growA)}</td>
                <td style={td}>{r.varP === null ? '—' : <VarText v={r.actual - r.total} p={r.varP}/>}</td>
              </tr>))}</tbody>
          </table>
        </div>
        {rows.length > 0 && <div style={{ height: 250, marginTop: 12 }}>
          <ResponsiveContainer><BarChart data={chart} margin={{ left: 4, right: 8, top: 10 }} barGap={4}>
            <CartesianGrid vertical={false}/><XAxis dataKey="year" tickLine={false} axisLine={false} fontSize={12}/><YAxis tickFormatter={fmtK} tickLine={false} axisLine={false} fontSize={11} width={52}/>
            <Tooltip formatter={(v: any) => fmt(Number(v))} cursor={{ fill: 'rgba(148,163,184,.12)' }}/><Legend wrapperStyle={{ fontSize: 12 }}/>
            {TYPES.map((t, i) => <Bar key={t} dataKey={TYPE_LABEL[t]} stackId="b" fill={TYPE_COLOR[t]} maxBarSize={46} stroke="#fff" strokeWidth={2} radius={i === 2 ? [4, 4, 0, 0] : 0}/>)}
            <Bar dataKey="Actual" fill={C_ACTUAL} maxBarSize={46} radius={[4, 4, 0, 0]}/>
          </BarChart></ResponsiveContainer>
        </div>}
      </div>
      {ys.length > 1 && <div className="glass-card" style={card}>
        <b style={{ fontSize: 13.5, color: '#1E293B' }}>Category experience — actual (budget) per year</b>
        <div style={{ fontSize: 11.5, color: '#64748B', margin: '2px 0 8px' }}>Use this when setting next year's lines: the last actual is the best guide for variable costs.</div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ borderCollapse: 'collapse', width: '100%', minWidth: 300 + ys.length * 150 }}>
            <thead><tr><th style={{ ...th, textAlign: 'left' }}>Category</th>{ys.map(y => <th key={y} style={th}>{y}</th>)}<th style={th}>Trend (actual)</th></tr></thead>
            <tbody>{[...cats.entries()].sort().map(([k, r]) => { const acts = ys.map(y => r[y]?.a || 0).filter(Boolean), tr = acts.length > 1 ? (acts[acts.length - 1] - acts[acts.length - 2]) / acts[acts.length - 2] * 100 : null; return (
              <tr key={k}><td style={{ ...tdL, fontWeight: 600 }}>{k}</td>{ys.map(y => <td key={y} style={td}>{r[y] ? <>{fmt(r[y].a)} <span style={{ color: '#94A3B8' }}>({fmt(r[y].b)})</span></> : '—'}</td>)}
                <td style={{ ...td, color: tr === null ? '#CBD5E1' : tr > 0 ? '#B91C1C' : '#166534' }}>{tr === null ? '—' : <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>{tr > 0 ? <TrendingUp size={12}/> : <TrendingDown size={12}/>}{pct(tr)}</span>}</td></tr>); })}</tbody>
          </table>
        </div>
      </div>}
    </div>
  );
}

// ────────────────────────────── History ──────────────────────────────
function HistoryTab({ doc, canEdit, onSaved }: { doc: BudgetDoc; canEdit: boolean; onSaved: (d: BudgetDoc) => void }) {
  const [notes, setNotes] = useState(doc.notes || '');
  useEffect(() => setNotes(doc.notes || ''), [doc]);
  const save = async () => { try { onSaved(await apiFetch(`/api/budget/${doc.year}`, { method: 'PUT', body: JSON.stringify({ notes }) })); toast.success('Notes saved'); } catch (e: any) { toast.error(e.message); } };
  return (
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' }}>
      <div className="glass-card" style={{ ...card, flex: '1 1 420px' }}>
        <b style={{ fontSize: 13.5, color: '#1E293B' }}>Approval history</b>
        <div style={{ marginTop: 8 }}>{[...(doc.history || [])].reverse().map((h, i) => (
          <div key={i} style={{ display: 'flex', gap: 10, padding: '8px 0', borderTop: i ? '1px solid #F1F5F9' : 'none', fontSize: 12.5 }}>
            <div style={{ width: 8, height: 8, borderRadius: 4, background: '#1D4ED8', marginTop: 5, flexShrink: 0 }}/>
            <div style={{ flex: 1 }}><b>{h.action}</b> · {h.by}<div style={{ color: '#64748B', fontSize: 11.5 }}>{new Date(h.at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}{h.note ? ` — ${h.note}` : ''}</div></div>
            <div style={{ fontWeight: 700 }}>{fmt(h.total)}</div>
          </div>))}</div>
      </div>
      <div className="glass-card" style={{ ...card, flex: '1 1 340px' }}>
        <b style={{ fontSize: 13.5, color: '#1E293B' }}>Notes &amp; assumptions</b>
        <textarea value={notes} onChange={e => setNotes(e.target.value)} disabled={!canEdit} rows={8} placeholder="Main assumptions: price increases, new contracts, projects planned, savings targets…" style={{ ...inp, marginTop: 8, fontFamily: 'inherit', resize: 'vertical' }}/>
        {canEdit && <button onClick={save} disabled={notes === (doc.notes || '')} style={{ ...btn('#1D4ED8', '#1D4ED8', '#fff'), marginTop: 8, opacity: notes === (doc.notes || '') ? 0.5 : 1 }}><Save size={13}/> Save notes</button>}
        <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 10 }}>Prepared by {doc.preparedBy || '—'}{doc.updatedAt ? ` · last change ${new Date(doc.updatedAt).toLocaleString('en-GB')}` : ''}</div>
      </div>
    </div>
  );
}

// ────────────────────────────── New year ──────────────────────────────
function NewYear({ years, suggested, onClose, onCreated }: { years: YearSummary[]; suggested: number; onClose: () => void; onCreated: (d: BudgetDoc) => void }) {
  const last = years.length ? years[years.length - 1] : undefined;
  const [year, setYear] = useState(suggested);
  const [method, setMethod] = useState(last ? 'actual' : 'template');
  const [fromYear, setFromYear] = useState(last?.year || suggested - 1);
  const [uplift, setUplift] = useState(3), [inclProj, setInclProj] = useState(false), [busy, setBusy] = useState(false);
  const src = years.find(y => y.year === fromYear);
  const create = async () => {
    setBusy(true);
    try { onCreated(await apiFetch('/api/budget', { method: 'POST', body: JSON.stringify({ year, method, fromYear, upliftPct: uplift, includeProjects: inclProj }) })); toast.success(`${year} budget created`); }
    catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const opts: [string, string, string, boolean][] = [
    ['actual', `From ${fromYear} actual spend`, 'Recommended — real experience. A year still running is annualised (to-date ÷ months × 12).', !!src],
    ['avg3', 'From the 3-year average actual', 'Smooths out one-off years (uses the years available).', !!src],
    ['budget', `From ${fromYear} budget`, 'Carry the plan forward when actuals are not complete.', !!src],
    ['template', 'E&I template', 'Usual cost heads with zero amounts — fill in the figures.', true],
    ['empty', 'Empty', 'Start with no lines.', true],
  ];
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ background: '#fff', padding: 20, width: '100%', maxWidth: 520, maxHeight: '90vh', overflowY: 'auto' }}>
        <div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B', marginBottom: 12 }}>New year budget</div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3, width: 120 }}>Budget year<input type="number" value={year} onChange={e => setYear(Number(e.target.value))} style={inp}/></label>
          {years.length > 0 && <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3, width: 120 }}>Start from year<select value={fromYear} onChange={e => setFromYear(Number(e.target.value))} style={inp}>{years.map(y => <option key={y.year} value={y.year}>{y.year}</option>)}</select></label>}
        </div>
        {opts.map(([k, label, help, ok]) => (
          <label key={k} style={{ display: 'flex', gap: 8, padding: '8px 10px', border: `1px solid ${method === k ? '#93C5FD' : '#E2E8F0'}`, background: method === k ? '#EFF6FF' : '#fff', borderRadius: 10, marginBottom: 6, cursor: ok ? 'pointer' : 'not-allowed', opacity: ok ? 1 : 0.5 }}>
            <input type="radio" name="method" disabled={!ok} checked={method === k} onChange={() => setMethod(k)}/>
            <div><div style={{ fontSize: 13, fontWeight: 700, color: '#1E293B' }}>{label}</div><div style={{ fontSize: 11.5, color: '#64748B' }}>{help}</div></div>
          </label>))}
        {['actual', 'avg3', 'budget'].includes(method) && <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 }}>
          <label style={{ fontSize: 12, fontWeight: 700, color: '#475569', display: 'flex', alignItems: 'center', gap: 6 }}>Uplift %<input type="number" step="0.5" value={uplift} onChange={e => setUplift(Number(e.target.value))} style={{ ...inp, width: 80 }}/></label>
          <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 6 }}><input type="checkbox" checked={inclProj} onChange={e => setInclProj(e.target.checked)}/> Carry project lines too</label>
          {src && <div style={{ fontSize: 11.5, color: '#64748B', flexBasis: '100%' }}>{fromYear}: budget {fmt(src.total)} · actual {fmt(src.actual)} (projects {fmt(src.project)}). Monthly phasing follows last year's plan. Projects are one-off and are left out unless ticked.</div>}
        </div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
          <button onClick={onClose} style={btn('#fff', '#CBD5E1', '#475569')}>Cancel</button>
          <button onClick={create} disabled={busy} style={btn('#1D4ED8', '#1D4ED8', '#fff')}><Plus size={13}/> {busy ? 'Creating…' : `Create ${year}`}</button>
        </div>
      </div>
    </div>
  );
}

// ────────────────────────────── Management report (PDF) ──────────────────────────────
function ReportDialog({ doc, m, prev, po, userName, onClose }: { doc: BudgetDoc; m: number; prev?: YearSummary; po: { monthly: number[]; total: number } | null; userName: string; onClose: () => void }) {
  const y = useMemo(() => yearCalc(doc, m), [doc, m]);
  const [withSig, setWithSig] = useState(true), [pw, setPw] = useState(''), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const [hasSig, setHasSig] = useState<boolean | null>(null), [name, setName] = useState(userName), [byLine, setByLine] = useState('');
  const [lines, setLines] = useState(true);
  const asOf = m ? `actuals Jan–${MONTHS[m - 1]} ${doc.year}` : 'no actuals entered yet';
  const [message, setMessage] = useState(`Dear Sir,\n\nPlease find the E&I budget report for ${doc.year} (${asOf}). The budget is ${doc.currency || 'AED'} ${fmt(y.envelope)} including contingency; the year-end forecast is ${fmt(y.all.forecast)} against the budget of ${fmt(y.all.annual)}.\n\nKindly review.`);
  useEffect(() => { apiFetch('/api/signature').then((r: any) => { setHasSig(!!r.hasSignature); setByLine(r.byLine || r.defaultByLine || ''); if (!r.hasSignature) setWithSig(false); }).catch(() => setHasSig(false)); }, []);
  const make = async () => {
    setErr(''); setBusy(true);
    try {
      let signature = '', token = '';
      if (withSig) {
        if (!pw) { setErr('Enter your login password to use your signature'); setBusy(false); return; }
        const r: any = await apiFetch('/api/signature/unlock', { method: 'POST', body: JSON.stringify({ password: pw }) });
        signature = r.signature || ''; token = r.token || '';
        if (!signature) { setErr('No signature saved — add it in the e-Signature module first'); setBusy(false); return; }
      }
      const file = await exportBudgetReportPDF(doc, { m, prev, po, message, lines, signer: { name: name.trim(), byLine: byLine.trim(), signature } });
      if (token) apiFetch('/api/signature/used', { method: 'POST', body: JSON.stringify({ fileName: file }), headers: { 'x-signature-token': token } }).catch(() => {});
      setPw(''); toast.success(`${file} downloaded`); onClose();
    } catch (e: any) { setErr(e?.message || 'Could not create the report'); }
    setBusy(false);
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(budgetSummaryText(doc, { m, signer: { name, byLine } })); toast.success('Summary copied — paste it into your message'); }
    catch { toast.error('Could not copy'); }
  };
  const opt = (on: boolean): React.CSSProperties => ({ flex: '1 1 200px', padding: '10px 12px', borderRadius: 10, cursor: 'pointer', border: `2px solid ${on ? '#1D4ED8' : '#E2E8F0'}`, background: on ? '#EFF6FF' : '#fff', display: 'flex', gap: 8, alignItems: 'flex-start' });
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ background: '#fff', padding: 20, width: '100%', maxWidth: 560, maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>Budget report {doc.year} for management</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>PDF: key figures, Fixed / Variable / Project with every category, month by month, budget lines, benchmark checks and sign-off. Status: {doc.status} · {asOf}.</div></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <label style={{ ...opt(withSig), opacity: hasSig === false ? 0.5 : 1 }}><input type="radio" name="sig" checked={withSig} disabled={!hasSig} onChange={() => setWithSig(true)} style={{ marginTop: 2 }}/>
            <span><b style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 5 }}><PenLine size={13}/> With my e-signature</b><span style={{ fontSize: 11.5, color: '#64748B', display: 'block' }}>{hasSig === false ? 'No signature saved — add it in e-Signature' : 'Your saved signature and today’s date are placed in "Prepared by"'}</span></span></label>
          <label style={opt(!withSig)}><input type="radio" name="sig" checked={!withSig} onChange={() => setWithSig(false)} style={{ marginTop: 2 }}/>
            <span><b style={{ fontSize: 13 }}>Without signature</b><span style={{ fontSize: 11.5, color: '#64748B', display: 'block' }}>Blank signature line — sign by hand after printing</span></span></label>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <label style={{ flex: '1 1 200px', fontSize: 11.5, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3 }}>Prepared by<input value={name} onChange={e => setName(e.target.value)} style={inp}/></label>
          <label style={{ flex: '1 1 200px', fontSize: 11.5, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3 }}>Designation ("By" line)<input value={byLine} onChange={e => setByLine(e.target.value)} placeholder="By E&I - Deputy Manager" style={inp}/></label>
        </div>
        <label style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3 }}>Covering message (printed at the top)
          <textarea value={message} onChange={e => setMessage(e.target.value)} rows={5} style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }}/></label>
        <label style={{ fontSize: 12.5, color: '#334155', display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={lines} onChange={e => setLines(e.target.checked)}/> Include every budget line (description, category, payment, owner)</label>
        {withSig && <label style={{ fontSize: 11.5, fontWeight: 700, color: '#475569', display: 'flex', flexDirection: 'column', gap: 3 }}><span style={{ display: 'flex', alignItems: 'center', gap: 5 }}><Lock size={12}/> Login password (to use your signature)</span>
          <input type="password" value={pw} autoComplete="current-password" onChange={e => setPw(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') make(); }} style={inp}/></label>}
        {err && <div role="alert" style={{ fontSize: 12.5, color: '#B91C1C', background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: 8, padding: '6px 10px' }}>{err}</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button onClick={copy} title="Short summary text for WhatsApp / e-mail" style={{ ...btn('#fff', '#CBD5E1', '#334155'), marginRight: 'auto' }}><Copy size={13}/> Copy message text</button>
          <button onClick={onClose} style={btn('#fff', '#CBD5E1', '#334155')}>Cancel</button>
          <button onClick={make} disabled={busy} style={btn('#1D4ED8', '#1D4ED8', '#fff')}><Download size={13}/> {busy ? 'Creating…' : withSig ? 'Sign & download PDF' : 'Download PDF'}</button>
        </div>
      </div>
    </div>
  );
}

// ────────────────────────────── Excel export ──────────────────────────────
function exportExcel(doc: BudgetDoc, m: number, po: { monthly: number[] } | null) {
  const y = yearCalc(doc, m), wb = XLSX.utils.book_new(), r0 = (n: number) => Math.round(n);
  const summary: any[][] = [[`E&I Budget ${doc.year}`], [`Status: ${doc.status}`, `Currency: ${doc.currency}`, `To date: ${m ? MONTHS[m - 1] : '—'}`], [],
    ['Type', 'Annual budget', 'Share %', 'Budget to date', 'Actual to date', 'Variance', 'Variance %', 'Year-end forecast', 'Last year actual'],
    ...TYPES.map(t => { const s = y.byType[t]; return [TYPE_LABEL[t], r0(s.annual), +(y.all.annual ? s.annual / y.all.annual * 100 : 0).toFixed(1), r0(s.ytdB), r0(s.ytdA), r0(s.ytdA - s.ytdB), +(s.ytdB ? (s.ytdA - s.ytdB) / s.ytdB * 100 : 0).toFixed(1), r0(s.forecast), r0(s.prior)]; }),
    ['Total', r0(y.all.annual), 100, r0(y.all.ytdB), r0(y.all.ytdA), r0(y.all.ytdA - y.all.ytdB), +(y.all.ytdB ? (y.all.ytdA - y.all.ytdB) / y.all.ytdB * 100 : 0).toFixed(1), r0(y.all.forecast), r0(y.all.prior)],
    [`Contingency ${doc.contingencyPct}%`, r0(y.contingency)], ['Budget incl. contingency', r0(y.envelope)], [],
    ['Month', ...MONTHS, 'Year'], ['Budget', ...y.monthly.map(r => r0(r.budget)), r0(y.all.annual)], ['Actual', ...y.monthly.map(r => r0(r.actual)), r0(sum(y.monthly.map(r => r.actual)))],
    ['Variance', ...y.monthly.map(r => r0(r.actual - r.budget)), r0(sum(y.monthly.map(r => r.actual - r.budget)))],
    ...(po ? [['PO committed', ...po.monthly.map(r0), r0(sum(po.monthly))]] : [])];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(summary), 'Summary');
  const lines = [['Type', 'Description', 'Category', 'Owner', 'PO number', 'Nature', 'Payment', 'Project ref', ...MONTHS.map(x => `Budget ${x}`), 'Annual budget', ...MONTHS.map(x => `Actual ${x}`), 'Actual total', 'Variance to date', 'Forecast', 'Last year actual', 'Status', 'Remarks'],
    ...y.lines.map(({ line: l, c }) => [TYPE_LABEL[l.type], l.description, l.category, l.owner, l.poNumber || '', l.nature, `${FREQS.find(x => x[0] === (l.payFreq || 'monthly'))?.[1]} (${freqMonths(l.payFreq || 'monthly', l.payStart || 0).map(m => MONTHS[m]).join(', ')})`, l.projectRef, ...l.planned.map(r0), r0(c.annual), ...l.actual.map(r0), r0(sum(l.actual)), r0(c.varA), r0(c.forecast), r0(l.priorActual), RAG_LABEL[c.rag], l.remarks])];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(lines), 'Lines');
  XLSX.writeFile(wb, `EI_Budget_${doc.year}.xlsx`);
}

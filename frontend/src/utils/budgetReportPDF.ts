import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { COMPANY_NAME, COMPANY_LOC, DEPT_NAME } from '../config/dept';
import {
  type BudgetDoc, type BudgetType, type YearSummary, type Rag, MONTHS, TYPES, TYPE_LABEL, TYPE_COLOR, RAG_LABEL, STATUS_COLOR, FREQS,
  freqMonths, yearCalc, catRows, ragOf, benchmarkChecks, sum,
} from './budgetCalc';

// Budget report for management (A4 portrait): key figures, Fixed / Variable / Project with every category,
// month by month, optional line details, benchmark checks and a sign-off block (with or without the e-signature).

export interface ReportOptions {
  m: number;                         // months with actuals (as-of)
  prev?: YearSummary;
  message: string;                   // covering note to management
  lines: boolean;                    // include line details
  signer: { name: string; byLine: string; signature?: string };   // signature = PNG data URL, empty → blank sign line
  po?: { monthly: number[]; total: number } | null;
}

type RGB = [number, number, number];
const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const n0 = (v: number) => Math.round(v || 0).toLocaleString('en-US');
const pc = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`;
const varTxt = (v: number, base: number) => (base ? `${v > 0 ? '+' : ''}${n0(v)} (${pc((v / base) * 100)})` : n0(v));
const RAG_RGB: Record<Rag, RGB> = { good: hex(STATUS_COLOR.good), warn: [146, 64, 14], bad: hex(STATUS_COLOR.bad), under: [100, 116, 139], none: [148, 163, 184] };
const HEAD: RGB = [30, 58, 138];
// the built-in PDF font (WinAnsi) has no ≤ ≥ → etc.: swap them for plain text, drop other unsupported characters
const WINANSI = /[^\u0000-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac\u2122]/g;
const safe = (t: string) => String(t ?? '').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/→/g, '->').replace(/←/g, '<-').replace(/−/g, '-').replace(WINANSI, '');
const dateTxt = (d: Date) => d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

async function logoPng(): Promise<string | null> {
  try {
    const svg = await (await fetch('/logo.svg')).text();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    return await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.onload = () => { const c = document.createElement('canvas'); c.width = 1000; c.height = 200; const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, 1000, 200); x.drawImage(img, 0, 0, 1000, 200); URL.revokeObjectURL(url); resolve(c.toDataURL('image/png')); };
      img.onerror = () => { URL.revokeObjectURL(url); reject(); };
      img.src = url;
    });
  } catch { return null; }
}
const imgSize = (src: string) => new Promise<{ w: number; h: number }>(res => { const i = new Image(); i.onload = () => res({ w: i.naturalWidth || 1, h: i.naturalHeight || 1 }); i.onerror = () => res({ w: 3, h: 1 }); i.src = src; });

/** short text summary for a chat / e-mail message to management */
export function budgetSummaryText(doc: BudgetDoc, o: Pick<ReportOptions, 'm' | 'signer'>) {
  const y = yearCalc(doc, o.m), a = y.all, cur = doc.currency || 'AED', v = a.ytdA - a.ytdB, fy = a.forecast - a.annual;
  const asOf = o.m ? `Jan–${MONTHS[o.m - 1]} ${doc.year}` : 'no actuals yet';
  return [
    `${DEPT_NAME} Budget ${doc.year} — status: ${doc.status}`,
    `Budget: ${cur} ${n0(a.annual)} + contingency ${n0(y.contingency)} = ${cur} ${n0(y.envelope)}`,
    ...TYPES.map(t => `• ${TYPE_LABEL[t]}: ${n0(y.byType[t].annual)} (${a.annual ? ((y.byType[t].annual / a.annual) * 100).toFixed(0) : 0}%)`),
    `Actual to date (${asOf}): ${n0(a.ytdA)} vs budget ${n0(a.ytdB)} → ${varTxt(v, a.ytdB)}`,
    `Year-end forecast: ${n0(a.forecast)} → ${varTxt(fy, a.annual)} against the budget`,
    '', `Regards,`, o.signer.name, o.signer.byLine,
  ].join('\n');
}

export async function exportBudgetReportPDF(doc: BudgetDoc, o: ReportOptions) {
  const y = yearCalc(doc, o.m), a = y.all, cur = doc.currency || 'AED', today = new Date();
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight(), M = 12;
  const asOf = o.m ? `Actuals Jan–${MONTHS[o.m - 1]} ${doc.year}` : 'No actuals entered yet';
  const head = { fillColor: HEAD, textColor: 255 as any, fontStyle: 'bold' as const, fontSize: 8 };
  const body = { fontSize: 8, cellPadding: 1.6 };
  let yPos = M;

  // ── header ──
  const logo = await logoPng();
  if (logo) pdf.addImage(logo, 'PNG', M, yPos, 45, 9, undefined, 'FAST');
  pdf.setFont('helvetica', 'bold').setFontSize(15).setTextColor(15, 23, 42).text(`${DEPT_NAME} Budget Report ${doc.year}`, pw - M, yPos + 5, { align: 'right' });
  pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(71, 85, 105)
    .text(`${COMPANY_NAME} · ${COMPANY_LOC}`, pw - M, yPos + 10, { align: 'right' })
    .text(`Status: ${doc.status.toUpperCase()}  ·  ${asOf}  ·  Issued ${dateTxt(today)}`, pw - M, yPos + 14, { align: 'right' });
  yPos += 18; pdf.setDrawColor(...HEAD).setLineWidth(0.6).line(M, yPos, pw - M, yPos); yPos += 5;

  const section = (t: string) => {
    if (yPos > ph - 40) { pdf.addPage(); yPos = M; }
    pdf.setFont('helvetica', 'bold').setFontSize(10.5).setTextColor(...HEAD).text(t, M, yPos); yPos += 2;
  };
  const after = () => { yPos = (pdf as any).lastAutoTable.finalY + 7; };

  // ── covering message ──
  if (o.message.trim()) {
    pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(30, 41, 59);
    const wrapped = pdf.splitTextToSize(safe(o.message.trim()), pw - 2 * M);
    pdf.text(wrapped, M, yPos + 1); yPos += wrapped.length * 4.2 + 4;
  }

  // ── key figures ──
  section('1. Key figures');
  const v = a.ytdA - a.ytdB, fy = a.forecast - a.annual, overall = ragOf(a, o.m, doc.amberPct, doc.redPct);
  const fyRag: Rag = o.m ? (Math.abs((fy / (a.annual || 1)) * 100) <= doc.amberPct ? 'good' : Math.abs((fy / (a.annual || 1)) * 100) <= doc.redPct ? 'warn' : 'bad') : 'none';
  autoTable(pdf, {
    startY: yPos, margin: { left: M, right: M }, theme: 'grid', styles: { ...body, fontSize: 8.5 }, headStyles: head,
    head: [['Item', `Amount (${cur})`, 'Remark']],
    body: [
      ['Budget (all lines)', n0(a.annual), `${doc.lines.filter(l => sum(l.planned) > 0).length} lines${doc.basedOn ? ` · based on ${safe(doc.basedOn)}` : ''}`],
      [`Contingency (${doc.contingencyPct}%)`, n0(y.contingency), 'Management reserve'],
      ['Total budget envelope', n0(y.envelope), safe(doc.approvedBy) ? `Approved by ${safe(doc.approvedBy)}${doc.approvedAt ? ' on ' + dateTxt(new Date(doc.approvedAt)) : ''}` : ''],
      ['Budget to date', n0(a.ytdB), asOf],
      ['Actual to date', n0(a.ytdA), o.m ? `${a.annual ? ((a.ytdA / a.annual) * 100).toFixed(0) : 0}% of the year budget used` : ''],
      ['Variance to date', varTxt(v, a.ytdB), RAG_LABEL[overall]],
      ['Year-end forecast', n0(a.forecast), `${varTxt(fy, a.annual)} vs budget · ${RAG_LABEL[fyRag]}`],
      ...(o.po ? [['PO committed (year)', n0(o.po.total), 'Purchase orders raised, not cancelled']] : []),
      ...(o.prev ? [[`Last year (${o.prev.year}) actual`, n0(o.prev.actual), `budget ${n0(o.prev.total)} · this year ${o.prev.total ? pc(((a.annual - o.prev.total) / o.prev.total) * 100) : '—'} vs last year budget`]] : []),
    ],
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 52 }, 1: { halign: 'right', cellWidth: 40 } },
    didParseCell: d => { if (d.section === 'body' && d.column.index === 2 && d.row.index === 5) d.cell.styles.textColor = RAG_RGB[overall]; if (d.section === 'body' && d.column.index === 2 && d.row.index === 6) d.cell.styles.textColor = RAG_RGB[fyRag]; if (d.section === 'body' && d.row.index === 2) d.cell.styles.fillColor = [239, 246, 255]; },
  }); after();

  // ── by type ──
  section('2. Fixed, Variable and Project budget');
  autoTable(pdf, {
    startY: yPos, margin: { left: M, right: M }, theme: 'grid', styles: body, headStyles: head,
    head: [['Type', 'Annual', 'Share', 'Budget to date', 'Actual to date', 'Variance', 'Forecast', 'Status']],
    body: [...TYPES.map(t => { const tt = y.byType[t]; return [TYPE_LABEL[t], n0(tt.annual), `${a.annual ? ((tt.annual / a.annual) * 100).toFixed(1) : 0}%`, n0(tt.ytdB), n0(tt.ytdA), varTxt(tt.ytdA - tt.ytdB, tt.ytdB), n0(tt.forecast), RAG_LABEL[ragOf(tt, o.m, doc.amberPct, doc.redPct)]]; }),
      ['Total', n0(a.annual), '100%', n0(a.ytdB), n0(a.ytdA), varTxt(v, a.ytdB), n0(a.forecast), RAG_LABEL[overall]]],
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
    didParseCell: d => {
      if (d.section !== 'body') return;
      if (d.row.index === TYPES.length) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [239, 246, 255]; }
      else if (d.column.index === 0) { d.cell.styles.textColor = hex(TYPE_COLOR[TYPES[d.row.index]]); d.cell.styles.fontStyle = 'bold'; }
      if (d.column.index === 7) { const r = d.row.index === TYPES.length ? overall : ragOf(y.byType[TYPES[d.row.index]], o.m, doc.amberPct, doc.redPct); d.cell.styles.textColor = RAG_RGB[r]; }
    },
  }); after();

  // ── by category, one table per type, every category (0 when not used) ──
  section('3. By category (every category listed, 0 = not budgeted)');
  yPos += 2;
  TYPES.forEach((t: BudgetType) => {
    const rows = catRows(y, t), tt = y.byType[t];
    autoTable(pdf, {
      startY: yPos, margin: { left: M, right: M }, theme: 'grid', styles: body, headStyles: { ...head, fillColor: hex(TYPE_COLOR[t]) },
      head: [[`${TYPE_LABEL[t]} — category`, 'Annual', 'Budget to date', 'Actual to date', 'Variance', 'Forecast', 'Used', 'Status']],
      body: [...rows.map(c => [safe(c.category), n0(c.annual), n0(c.ytdB), n0(c.ytdA), varTxt(c.ytdA - c.ytdB, c.ytdB), n0(c.forecast), `${c.annual ? ((c.ytdA / c.annual) * 100).toFixed(0) : 0}%`, c.annual || c.ytdA ? RAG_LABEL[ragOf(c, o.m, doc.amberPct, doc.redPct)] : '—']),
        [`${TYPE_LABEL[t]} total`, n0(tt.annual), n0(tt.ytdB), n0(tt.ytdA), varTxt(tt.ytdA - tt.ytdB, tt.ytdB), n0(tt.forecast), `${tt.annual ? ((tt.ytdA / tt.annual) * 100).toFixed(0) : 0}%`, RAG_LABEL[ragOf(tt, o.m, doc.amberPct, doc.redPct)]]],
      columnStyles: { 0: { cellWidth: 52 }, 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
      didParseCell: d => {
        if (d.section !== 'body') return;
        if (d.row.index === rows.length) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [248, 250, 252]; return; }
        const c = rows[d.row.index];
        if (!c.annual && !c.ytdA) d.cell.styles.textColor = [148, 163, 184];
        else if (d.column.index === 7) d.cell.styles.textColor = RAG_RGB[ragOf(c, o.m, doc.amberPct, doc.redPct)];
      },
    }); yPos = (pdf as any).lastAutoTable.finalY + 4;
  });
  yPos += 3;

  // ── month by month ──
  section('4. Month by month');
  let cb = 0, ca = 0;
  autoTable(pdf, {
    startY: yPos, margin: { left: M, right: M }, theme: 'grid', styles: { ...body, fontSize: 7.6 }, headStyles: { ...head, fontSize: 7.6 },
    head: [['Month', 'Fixed', 'Variable', 'Project', 'Total budget', 'Actual', 'Variance', 'Cum. budget', 'Cum. actual', ...(o.po ? ['PO committed'] : [])]],
    body: [...y.monthly.map((r, i) => { cb += r.budget; ca += r.actual; const done = i < o.m; return [r.month, n0(r.fixed), n0(r.variable), n0(r.project), n0(r.budget), done || r.actual ? n0(r.actual) : '—', done ? n0(r.actual - r.budget) : '—', n0(cb), done ? n0(ca) : '—', ...(o.po ? [o.po.monthly[i] ? n0(o.po.monthly[i]) : '—'] : [])]; }),
      ['Year', n0(y.byType.fixed.annual), n0(y.byType.variable.annual), n0(y.byType.project.annual), n0(a.annual), n0(sum(y.monthly.map(r => r.actual))), n0(v), '', '', ...(o.po ? [n0(o.po.total)] : [])]],
    columnStyles: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [i, { halign: i ? 'right' : 'left' }])) as any,
    didParseCell: d => { if (d.section === 'body' && d.row.index === 12) { d.cell.styles.fontStyle = 'bold'; d.cell.styles.fillColor = [239, 246, 255]; } if (d.section === 'body' && d.column.index === 6 && d.row.index < 12 && d.row.index < o.m) { const r = y.monthly[d.row.index]; d.cell.styles.textColor = r.actual > r.budget ? RAG_RGB.bad : RAG_RGB.good; } },
  }); after();

  // ── line details ──
  let sec = 5;
  if (o.lines) {
    section(`${sec++}. Budget lines`);
    TYPES.forEach(t => {
      const ls = y.lines.filter(x => x.line.type === t && (x.c.annual || x.c.ytdA));
      if (!ls.length) return;
      autoTable(pdf, {
        startY: yPos, margin: { left: M, right: M }, theme: 'grid', styles: { ...body, fontSize: 7.4 }, headStyles: { ...head, fontSize: 7.4, fillColor: hex(TYPE_COLOR[t]) },
        head: [[`${TYPE_LABEL[t]} — description`, 'Category', 'Payment', 'Owner', 'Annual', 'Actual to date', 'Forecast', 'Status']],
        body: ls.map(({ line: l, c }) => { const f = l.payFreq || 'monthly'; return [safe(l.description) || '—', safe(l.category) || '—', `${FREQS.find(x => x[0] === f)?.[1]}${f !== 'monthly' || l.payStart ? ` (${freqMonths(f, l.payStart || 0).map(x => MONTHS[x]).join(', ')})` : ''}`, l.owner || '—', n0(c.annual), n0(c.ytdA), n0(c.forecast), RAG_LABEL[c.rag]]; }),
        columnStyles: { 0: { cellWidth: 46 }, 2: { cellWidth: 30 }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' } },
        didParseCell: d => { if (d.section === 'body' && d.column.index === 7) d.cell.styles.textColor = RAG_RGB[ls[d.row.index].c.rag]; },
      }); yPos = (pdf as any).lastAutoTable.finalY + 4;
    });
    yPos += 3;
  }

  // ── benchmark checks ──
  section(`${sec++}. Benchmark checks`);
  const checks = benchmarkChecks(doc, o.m, o.prev);
  autoTable(pdf, {
    startY: yPos, margin: { left: M, right: M }, theme: 'grid', styles: body, headStyles: head,
    head: [['Check', 'Result', 'Value', 'Target']],
    body: checks.map(c => [safe(c.label), c.state === 'pass' ? 'Pass' : c.state === 'warn' ? 'Watch' : 'Action', safe(c.value), safe(c.hint)]),
    columnStyles: { 0: { cellWidth: 55, fontStyle: 'bold' }, 1: { cellWidth: 16 }, 2: { cellWidth: 28 } },
    didParseCell: d => { if (d.section === 'body' && d.column.index === 1) { const s = checks[d.row.index].state; d.cell.styles.textColor = s === 'pass' ? RAG_RGB.good : s === 'warn' ? RAG_RGB.warn : RAG_RGB.bad; d.cell.styles.fontStyle = 'bold'; } },
  }); after();

  // ── sign-off ──
  if (yPos > ph - 52) { pdf.addPage(); yPos = M + 4; }
  const boxW = (pw - 2 * M - 10) / 2, top = yPos;
  const block = async (x: number, title: string, name: string, role: string, sig: string | undefined, dateStr: string) => {
    pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor(...HEAD).text(title, x, top);
    const lineY = top + 24;
    if (sig) { const s = await imgSize(sig), h = 18, w = Math.min(boxW - 30, (s.w / s.h) * h); pdf.addImage(sig, 'PNG', x, lineY - h - 1, w, h); }
    pdf.setDrawColor(148, 163, 184).setLineWidth(0.3).line(x, lineY, x + boxW - 30, lineY);
    pdf.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(100, 116, 139).text('Signature', x, lineY + 3.5).text('Date', x + boxW - 26, lineY + 3.5);
    pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor(15, 23, 42).text(safe(name || ''), x, lineY + 9);
    pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(51, 65, 85).text(safe(role || ''), x, lineY + 13.5);
    pdf.setFontSize(9).setTextColor(15, 23, 42).text(dateStr, x + boxW - 26, lineY - 1.5);
  };
  await block(M, 'Prepared by', o.signer.name, o.signer.byLine, o.signer.signature, o.signer.signature ? dateTxt(today) : '');
  await block(M + boxW + 10, doc.approvedBy ? 'Approved by' : 'Reviewed / approved by', doc.approvedBy || '', doc.approvedBy ? 'By E&I - Manager' : '', undefined, doc.approvedAt ? dateTxt(new Date(doc.approvedAt)) : '');

  // ── footer on every page ──
  const pages = pdf.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    pdf.setPage(i);
    pdf.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(148, 163, 184)
      .text(`${DEPT_NAME} Budget ${doc.year} · ${asOf} · generated from MMS ${dateTxt(today)}`, M, ph - 6)
      .text(`Page ${i} of ${pages}`, pw - M, ph - 6, { align: 'right' });
  }
  const name = `EI_Budget_Report_${doc.year}${o.signer.signature ? '_signed' : ''}.pdf`;
  pdf.save(name);
  return name;
}

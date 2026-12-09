import { useMemo, useState } from 'react';
import { Download, FileDown, Package, PackagePlus, PackageMinus, Users, XCircle, ClipboardList, Search } from 'lucide-react';
import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { COMPANY_NAME, COMPANY_LOC, DEPT_NAME } from '../../config/dept';
import { GENERAL_ID, monthLabel, stockKey, type PpeItem, type PpeRequest, type PpeIndividual, type PpeStockTxn } from '../../config/ppe';
import { requestRows, requestProgress, balancesOf } from './PpeStore';

// Safety → PPE Requests → Report: one period (month / year / date range) —
// requested vs received vs not supplied vs issued per item, PPE given per employee, employee × item matrix, request status.

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => iso(new Date());
const fmtD = (s?: string) => { if (!s) return '—'; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };
const n0 = (v: number) => (v || 0).toLocaleString('en-US');
const inp: React.CSSProperties = { boxSizing: 'border-box', padding: '7px 9px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '7px 12px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' });
const STAT: Record<string, [string, string]> = { Draft: ['#F1F5F9', '#475569'], Sent: ['#DBEAFE', '#1D4ED8'], 'Partly received': ['#FEF3C7', '#B45309'], Received: ['#DCFCE7', '#15803D'], Closed: ['#E0E7FF', '#4338CA'] };

type Person = { empId: string; empName: string; designation: string };
type Given = { key: string; name: string; sub: string; itemKey: string; item: string; unit: string; size: string; qty: number; date: string; source: string; ref: string };
type View = 'items' | 'employees' | 'matrix' | 'requests';

export default function PpeReport({ items, reqs, indiv, txns, people }: { items: PpeItem[]; reqs: PpeRequest[]; indiv: PpeIndividual[]; txns: PpeStockTxn[]; people: Person[] }) {
  const m0 = today().slice(0, 7);
  const [kind, setKind] = useState<'month' | 'year' | 'range'>('month');
  const [month, setMonth] = useState(m0);
  const [year, setYear] = useState(m0.slice(0, 4));
  const [from, setFrom] = useState(m0 + '-01');
  const [to, setTo] = useState(today());
  const hasIssues = txns.some(t => t.kind === 'Issue');
  const [basis, setBasis] = useState<'issued' | 'requested'>(hasIssues ? 'issued' : 'requested');
  const [drafts, setDrafts] = useState(false);
  const [view, setView] = useState<View>('items');
  const [showAll, setShowAll] = useState(false);
  const [q, setQ] = useState('');

  const [pFrom, pTo] = kind === 'month' ? [month + '-01', month + '-31'] : kind === 'year' ? [year + '-01-01', year + '-12-31'] : [from, to];
  const inP = (d?: string) => !!d && d.slice(0, 10) >= pFrom && d.slice(0, 10) <= pTo;
  const label = kind === 'month' ? monthLabel(month) : kind === 'year' ? `Year ${year}` : `${fmtD(from)} – ${fmtD(to)}`;
  const personOf = (empId: string, name: string) => {
    if (empId === GENERAL_ID || /^general use/i.test(name)) return { key: GENERAL_ID, name: 'General use / store', sub: 'team · visitors · spare' };
    if (empId === 'OTHER') return { key: `other:${name}`, name, sub: 'Other department / person' };
    const p = people.find(x => (empId && x.empId === empId) || x.empName === name);
    return p ? { key: p.empId, name: p.empName, sub: `${p.designation} · ${p.empId}` } : { key: `name:${name}`, name, sub: 'not in current employee list' };
  };
  const itemOf = (itemId: string, name: string, unit: string) => { const m = items.find(i => i.id === itemId); return { itemKey: stockKey({ itemId, name }), item: m?.name || name, unit: m?.unit || unit, category: m?.category || 'Other' }; };

  const data = useMemo(() => {
    // requests in the period: monthly by month, project by start date
    const pReqs = reqs.filter(r => (r.type === 'Monthly' ? inP(r.month + '-01') : inP(r.project?.startDate)) && (drafts || r.status !== 'Draft'));
    // per item: requested / received / not supplied / issued
    const byItem = new Map<string, { itemKey: string; item: string; unit: string; category: string; req: number; got: number; rej: number; out: number }>();
    const row = (itemId: string, name: string, unit: string) => { const it = itemOf(itemId, name, unit); let x = byItem.get(it.itemKey); if (!x) { x = { ...it, req: 0, got: 0, rej: 0, out: 0 }; byItem.set(it.itemKey, x); } return x; };
    pReqs.forEach(r => requestRows(r, items).forEach(x => { row(x.itemId, x.name, x.unit).req += x.requested; }));
    txns.filter(t => inP(t.date)).forEach(t => { const x = row(t.itemId, t.name, t.unit); if (t.kind === 'Receipt') x.got += t.qty; else if (t.kind === 'Issue') x.out -= t.qty; });
    reqs.forEach(r => (r.rejected || []).filter(j => inP(j.date)).forEach(j => { row(j.itemId, j.name, j.unit).rej += Number(j.qty) || 0; }));
    // PPE given per employee
    const given: Given[] = [];
    const push = (empId: string, emp: string, itemId: string, name: string, unit: string, size: string, qty: number, date: string, source: string, ref: string) => {
      if (!qty) return; const p = personOf(empId, emp), it = itemOf(itemId, name, unit);
      given.push({ key: p.key, name: p.name, sub: p.sub, itemKey: it.itemKey, item: it.item, unit: it.unit, size, qty, date, source, ref });
    };
    const handedWithTxn = new Set(txns.filter(t => t.refType === 'individual').map(t => t.refId));
    if (basis === 'issued') {
      txns.filter(t => t.kind === 'Issue' && inP(t.date)).forEach(t => push(t.empId, t.party, t.itemId, t.name, t.unit, t.size, -t.qty, t.date, t.source, t.refNo));
      // hand-overs from before the PPE store existed (no stock entry)
      indiv.filter(r => r.status === 'Handed over' && inP(r.handedOverAt) && !handedWithTxn.has(r.id)).forEach(r => r.items.forEach(i => push(r.useType === 'General' ? GENERAL_ID : r.empId, r.empName, i.itemId, i.name, i.unit, i.size, Number(i.qty) || 0, r.handedOverAt, 'Employee request', r.reqNo)));
    } else {
      pReqs.filter(r => r.type === 'Monthly').forEach(r => r.lines.forEach(l => Object.entries(l.qty || {}).forEach(([id, qq]) => { const it = r.items.find(i => i.itemId === id); push(l.empId, l.empName, id, it?.name || '?', it?.unit || '', '', Number(qq) || 0, r.month + '-01', 'Monthly request', r.requestNo); })));
      indiv.filter(r => r.status === 'Handed over' && inP(r.handedOverAt)).forEach(r => r.items.forEach(i => push(r.useType === 'General' ? GENERAL_ID : r.empId, r.empName, i.itemId, i.name, i.unit, i.size, Number(i.qty) || 0, r.handedOverAt, 'Employee request', r.reqNo)));
    }
    const emps = new Map<string, { key: string; name: string; sub: string; total: number; last: string; items: Map<string, { item: string; unit: string; qty: number }> }>();
    given.forEach(g => { let e = emps.get(g.key); if (!e) { e = { key: g.key, name: g.name, sub: g.sub, total: 0, last: '', items: new Map() }; emps.set(g.key, e); }
      e.total += g.qty; if (g.date > e.last) e.last = g.date; const x = e.items.get(g.itemKey); if (x) x.qty += g.qty; else e.items.set(g.itemKey, { item: g.item, unit: g.unit, qty: g.qty }); });
    const order = (k: string) => { const i = items.findIndex(m => stockKey({ itemId: m.id, name: m.name }) === k); return i < 0 ? 999 : i; };
    const itemRows = [...byItem.values()].filter(x => x.req || x.got || x.rej || x.out).sort((a, b) => order(a.itemKey) - order(b.itemKey));
    const empRows = [...emps.values()].sort((a, b) => (a.key === GENERAL_ID ? 1 : 0) - (b.key === GENERAL_ID ? 1 : 0) || people.findIndex(p => p.empId === a.key) - people.findIndex(p => p.empId === b.key));
    const cols = [...new Set(given.map(g => g.itemKey))].sort((a, b) => order(a) - order(b)).map(k => { const g = given.find(x => x.itemKey === k)!; return { key: k, item: g.item, unit: g.unit }; });
    return { pReqs, itemRows, given, empRows, cols };
  }, [items, reqs, indiv, txns, people, pFrom, pTo, basis, drafts]);   // eslint-disable-line react-hooks/exhaustive-deps

  const bal = useMemo(() => balancesOf(txns), [txns]);
  const T = data.itemRows.reduce((a, x) => ({ req: a.req + x.req, got: a.got + x.got, rej: a.rej + x.rej, out: a.out + x.out }), { req: 0, got: 0, rej: 0, out: 0 });
  const staff = people.filter(p => p.empId !== GENERAL_ID);
  const covered = data.empRows.filter(e => e.key !== GENERAL_ID && staff.some(p => p.empId === e.key)).length;
  const stockNow = [...bal.values()].reduce((s, v) => s + Math.max(0, v), 0);
  const noPpe = staff.filter(p => !data.empRows.some(e => e.key === p.empId));
  const ql = q.toLowerCase();
  const itemRowsShown = data.itemRows.filter(x => !q || `${x.item} ${x.category}`.toLowerCase().includes(ql));
  const empShown = data.empRows.filter(e => !q || `${e.name} ${e.sub} ${[...e.items.values()].map(i => i.item).join(' ')}`.toLowerCase().includes(ql));
  const reqProg = data.pReqs.map(r => { const p = requestProgress(r, items, txns); return { r, req: p.reduce((s, x) => s + x.requested, 0), got: p.reduce((s, x) => s + x.got, 0), rej: p.reduce((s, x) => s + x.rej, 0), bal: p.reduce((s, x) => s + x.bal, 0) }; });
  const indivP = indiv.filter(r => inP(r.createdAt) || inP(r.handedOverAt));
  const basisTxt = basis === 'issued' ? 'issued from the PPE store (actual)' : 'as per monthly requests + hand-overs (planned)';

  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.itemRows.map(x => ({ Category: x.category, 'PPE item': x.item, Unit: x.unit, Requested: x.req, 'Received into stock': x.got, 'Not supplied': x.rej, Issued: x.out, 'In stock now': bal.get(x.itemKey) || 0 }))), 'By item');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.empRows.map(e => ({ Employee: e.name, 'Designation / ID': e.sub, 'PPE given': [...e.items.values()].map(i => `${i.qty} ${i.item}`).join(', '), 'Total pcs': e.total, 'Last given': e.last }))), 'By employee');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.empRows.map(e => ({ Employee: e.name, 'Designation / ID': e.sub, ...Object.fromEntries(data.cols.map(c => [`${c.item} (${c.unit})`, e.items.get(c.key)?.qty || ''])), 'Total pcs': e.total }))), 'Matrix');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(reqProg.map(x => ({ Ref: x.r.requestNo, Type: x.r.type, For: x.r.type === 'Monthly' ? monthLabel(x.r.month) : x.r.project?.name, Status: x.r.status, Requested: x.req, Received: x.got, 'Not supplied': x.rej, Balance: x.bal }))), 'Requests');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(data.given.map(g => ({ Date: g.date, Employee: g.name, 'PPE item': g.item, Size: g.size, Qty: g.qty, Unit: g.unit, Source: g.source, Reference: g.ref }))), 'Details');
    XLSX.writeFile(wb, `PPE_report_${label.replace(/[^\w]+/g, '_')}.xlsx`);
  };
  const exportPdf = () => {
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }), W = doc.internal.pageSize.getWidth();
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14); doc.text(`PPE report — ${label}`, 14, 15);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(100); doc.text(`${COMPANY_NAME} · ${DEPT_NAME} Department · ${COMPANY_LOC}`, 14, 21);
    doc.text(`Printed ${fmtD(today())} · PPE given = ${basisTxt}`, W - 14, 15, { align: 'right' });
    const kp: [string, string][] = [['Requested', `${n0(T.req)} pcs`], ['Received into stock', `${n0(T.got)} pcs`], ['Not supplied', `${n0(T.rej)} pcs`], ['Issued', `${n0(T.out)} pcs`], ['Employees given PPE', `${covered} of ${staff.length}`], ['In stock now', `${n0(stockNow)} pcs`]];
    const bw = (W - 28 - 5 * 4) / 6; kp.forEach(([l, v], i) => { const x = 14 + i * (bw + 4); doc.setDrawColor(226, 232, 240); doc.roundedRect(x, 25, bw, 14, 2, 2); doc.setTextColor(100); doc.setFontSize(7.5); doc.text(l, x + 3, 30); doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(v, x + 3, 36.5); doc.setFont('helvetica', 'normal'); });
    doc.setTextColor(30); doc.setFontSize(11); doc.setFont('helvetica', 'bold'); doc.text('1. PPE by item', 14, 47);
    autoTable(doc, { startY: 49, head: [['Category', 'PPE item', 'Unit', 'Requested', 'Received', 'Not supplied', 'Issued', 'In stock now']],
      body: [...data.itemRows.map(x => [x.category, x.item, x.unit, x.req || '', x.got || '', x.rej || '', x.out || '', bal.get(x.itemKey) || 0]), ['', 'Total', '', T.req, T.got, T.rej, T.out, '']],
      styles: { fontSize: 8, cellPadding: 1.6 }, headStyles: { fillColor: [30, 58, 138] }, columnStyles: { 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } },
      didParseCell: h => { if (h.section === 'body' && h.row.index === data.itemRows.length) { h.cell.styles.fontStyle = 'bold'; h.cell.styles.fillColor = [224, 231, 255]; } } });
    let y = (doc as any).lastAutoTable.finalY + 8; if (y > 175) { doc.addPage(); y = 15; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(`2. PPE given per employee (${basis === 'issued' ? 'issued' : 'requested'})`, 14, y);
    autoTable(doc, { startY: y + 2, head: [['Employee', 'Designation / ID', 'PPE given', 'Total pcs', 'Last']],
      body: [...data.empRows.map(e => [e.name, e.sub, [...e.items.values()].map(i => `${i.qty} ${i.item}`).join(', '), e.total, fmtD(e.last)]), ...noPpe.map(p => [p.empName, `${p.designation} · ${p.empId}`, '— no PPE given in this period', '', ''])],
      styles: { fontSize: 8, cellPadding: 1.6 }, headStyles: { fillColor: [30, 58, 138] }, columnStyles: { 2: { cellWidth: 140 }, 3: { halign: 'right' } },
      didParseCell: h => { if (h.section === 'body' && h.row.index >= data.empRows.length) h.cell.styles.textColor = [148, 163, 184]; } });
    if (reqProg.length) { y = (doc as any).lastAutoTable.finalY + 8; if (y > 175) { doc.addPage(); y = 15; }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text('3. Requests to Safety', 14, y);
      autoTable(doc, { startY: y + 2, head: [['Ref', 'Type', 'For', 'Status', 'Requested', 'Received', 'Not supplied', 'Balance']],
        body: reqProg.map(x => [x.r.requestNo, x.r.type, x.r.type === 'Monthly' ? monthLabel(x.r.month) : x.r.project?.name || '', x.r.status, x.req, x.got || '', x.rej || '', x.bal]),
        styles: { fontSize: 8, cellPadding: 1.6 }, headStyles: { fillColor: [30, 58, 138] } }); }
    const pages = doc.getNumberOfPages(); for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFontSize(7.5); doc.setTextColor(148); doc.text(`Page ${i} of ${pages}`, W - 14, doc.internal.pageSize.getHeight() - 6, { align: 'right' }); }
    doc.save(`PPE_report_${label.replace(/[^\w]+/g, '_')}.pdf`);
  };

  const tile = (icon: React.ReactNode, l: string, v: string, s: string, c: string) => (
    <div key={l} className="glass-card" style={{ padding: '11px 14px', borderLeft: `4px solid ${c}`, display: 'flex', gap: 10, alignItems: 'center' }}>
      <div style={{ width: 34, height: 34, borderRadius: 9, background: c + '18', color: c, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{icon}</div>
      <div style={{ minWidth: 0 }}><div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>{l}</div><div style={{ fontSize: 19, fontWeight: 800, color: '#0F172A', lineHeight: 1.2 }}>{v}</div><div style={{ fontSize: 10.5, color: c, fontWeight: 700 }}>{s}</div></div>
    </div>);
  const bar = (got: number, rej: number, req: number) => req ? <div style={{ height: 6, minWidth: 90, borderRadius: 3, background: '#E2E8F0', overflow: 'hidden', display: 'flex' }}><div style={{ width: `${Math.min(100, got / req * 100)}%`, background: '#16A34A' }}/><div style={{ width: `${Math.min(100, rej / req * 100)}%`, background: '#DC2626' }}/></div> : null;
  const th: React.CSSProperties = { textAlign: 'right' };
  const empty = (t: string) => <div style={{ padding: 34, textAlign: 'center', color: '#94A3B8', fontSize: 13 }}>{t}</div>;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {/* period & basis */}
      <div className="glass-card" style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div style={{ fontWeight: 800, color: '#1E293B', fontSize: 15, marginRight: 4 }}>PPE report</div>
        <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8 }}>
          {([['month', 'Month'], ['year', 'Year'], ['range', 'Date range']] as const).map(([k, t]) => <button key={k} onClick={() => setKind(k)} style={{ padding: '5px 11px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, background: kind === k ? '#fff' : 'transparent', color: kind === k ? '#1E293B' : '#64748B' }}>{t}</button>)}
        </div>
        {kind === 'month' && <input type="month" style={{ ...inp, width: 160 }} value={month} onChange={e => e.target.value && setMonth(e.target.value)}/>}
        {kind === 'year' && <input type="number" style={{ ...inp, width: 100 }} value={year} onChange={e => setYear(e.target.value)}/>}
        {kind === 'range' && <><input type="date" style={inp} value={from} onChange={e => setFrom(e.target.value)}/><span style={{ color: '#94A3B8' }}>to</span><input type="date" style={inp} value={to} min={from} onChange={e => setTo(e.target.value)}/></>}
        <select style={{ ...inp, width: 300 }} value={basis} onChange={e => setBasis(e.target.value as any)} title="How “PPE given” per employee is counted">
          <option value="issued">PPE given = issued from store (actual)</option><option value="requested">PPE given = as per monthly requests (planned)</option></select>
        <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 5 }}><input type="checkbox" checked={drafts} onChange={e => setDrafts(e.target.checked)}/> include draft requests</label>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button onClick={exportPdf} style={btn('#fff', '#E2E8F0', '#334155')}><FileDown size={13}/> PDF</button>
          <button onClick={exportXlsx} style={btn('#fff', '#E2E8F0', '#334155')}><Download size={13}/> Excel</button>
        </div>
      </div>

      {/* KPIs */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 10 }}>
        {tile(<ClipboardList size={17}/>, 'Requested', `${n0(T.req)} pcs`, `${data.pReqs.length} request${data.pReqs.length === 1 ? '' : 's'} to Safety`, '#334155')}
        {tile(<PackagePlus size={17}/>, 'Received into stock', `${n0(T.got)} pcs`, T.req ? `${Math.round(T.got / T.req * 100)}% of requested` : 'in the period', '#15803D')}
        {tile(<XCircle size={17}/>, 'Not supplied', `${n0(T.rej)} pcs`, 'rejected by Safety', T.rej ? '#DC2626' : '#64748B')}
        {tile(<PackageMinus size={17}/>, 'Issued', `${n0(T.out)} pcs`, 'from the PPE store', '#1D4ED8')}
        {tile(<Users size={17}/>, 'Employees given PPE', `${covered} / ${staff.length}`, `${basis === 'issued' ? 'issued' : 'requested'} · ${noPpe.length} without`, '#7C3AED')}
        {tile(<Package size={17}/>, 'In stock now', `${n0(stockNow)} pcs`, 'current balance', '#B45309')}
      </div>

      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 16px', borderBottom: '1px solid #E5E7EB', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8, flexWrap: 'wrap' }}>
            {([['items', `By item (${data.itemRows.length})`], ['employees', `By employee (${data.empRows.length})`], ['matrix', 'Employee × item'], ['requests', `Requests (${data.pReqs.length + indivP.length})`]] as const).map(([k, t]) =>
              <button key={k} onClick={() => setView(k)} style={{ padding: '5px 12px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, background: view === k ? '#fff' : 'transparent', color: view === k ? '#1E293B' : '#64748B', boxShadow: view === k ? '0 1px 2px rgba(0,0,0,.08)' : 'none' }}>{t}</button>)}
          </div>
          <div style={{ position: 'relative' }}><Search size={13} style={{ position: 'absolute', left: 9, top: 9, color: '#94A3B8' }}/><input style={{ ...inp, width: 210, paddingLeft: 28 }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search item or employee…"/></div>
          {view === 'employees' && <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 5 }}><input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)}/> also list employees without PPE ({noPpe.length})</label>}
          <span style={{ marginLeft: 'auto', fontSize: 11, color: '#94A3B8' }}>{label} · PPE given = {basisTxt}</span>
        </div>

        {view === 'items' && (itemRowsShown.length === 0 ? empty(`No PPE requested, received or issued in ${label}.`) :
          <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12.5, width: '100%', minWidth: 900 }}>
            <thead><tr><th>Category</th><th>PPE item</th><th style={th}>Requested</th><th style={th}>Received</th><th style={th}>Not supplied</th><th style={{ width: 120 }}>Delivery</th><th style={th}>Issued</th><th style={th}>In stock now</th></tr></thead>
            <tbody>{itemRowsShown.map(x => { const st = bal.get(x.itemKey) || 0; return (
              <tr key={x.itemKey}>
                <td style={{ color: '#64748B' }}>{x.category}</td>
                <td><b>{x.item}</b> <span style={{ color: '#94A3B8' }}>{x.unit}</span></td>
                <td style={th}>{x.req || <span style={{ color: '#CBD5E1' }}>—</span>}</td>
                <td style={{ ...th, color: '#15803D', fontWeight: 700 }}>{x.got || ''}</td>
                <td style={{ ...th, color: '#B91C1C', fontWeight: 700 }}>{x.rej || ''}</td>
                <td>{bar(x.got, x.rej, x.req)}{x.req ? <div style={{ fontSize: 10, color: '#64748B' }}>{Math.round(x.got / x.req * 100)}% received</div> : null}</td>
                <td style={{ ...th, color: '#1D4ED8', fontWeight: 700 }}>{x.out || ''}</td>
                <td style={{ ...th, fontWeight: 800, color: st < 0 ? '#DC2626' : st === 0 ? '#94A3B8' : '#0F172A' }}>{st}</td>
              </tr>); })}</tbody>
            <tfoot><tr style={{ background: '#EEF2FF', fontWeight: 800 }}><td colSpan={2} style={{ padding: '9px 10px' }}>Total</td><td style={th}>{n0(T.req)}</td><td style={{ ...th, color: '#15803D' }}>{n0(T.got)}</td><td style={{ ...th, color: '#B91C1C' }}>{n0(T.rej)}</td><td>{bar(T.got, T.rej, T.req)}</td><td style={{ ...th, color: '#1D4ED8' }}>{n0(T.out)}</td><td style={th}>{n0(stockNow)}</td></tr></tfoot>
          </table></div>)}

        {view === 'employees' && (empShown.length === 0 && !showAll ? empty(`No PPE ${basis === 'issued' ? 'issued' : 'requested'} to employees in ${label}.${basis === 'issued' && !hasIssues ? ' Nothing has been issued from the PPE store yet — switch to “as per monthly requests”.' : ''}`) :
          <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12.5, width: '100%', minWidth: 820 }}>
            <thead><tr><th style={{ width: 230 }}>Employee</th><th>PPE given</th><th style={th}>Total pcs</th><th style={{ width: 100 }}>Last</th></tr></thead>
            <tbody>
              {empShown.map(e => <tr key={e.key} style={{ background: e.key === GENERAL_ID ? '#F0FDF4' : undefined }}>
                <td><div style={{ fontWeight: 700, color: e.key === GENERAL_ID ? '#15803D' : '#1E293B' }}>{e.name}</div><div style={{ fontSize: 10.5, color: '#94A3B8' }}>{e.sub}</div></td>
                <td><div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>{[...e.items.values()].map(i => <span key={i.item} style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, background: '#F1F5F9', border: '1px solid #E2E8F0', color: '#334155' }}><b>{i.qty}</b> {i.unit.toLowerCase()} · {i.item}</span>)}</div></td>
                <td style={{ ...th, fontWeight: 800, color: '#1E3A8A', fontSize: 14 }}>{e.total}</td>
                <td style={{ fontSize: 11, color: '#64748B' }}>{fmtD(e.last)}</td>
              </tr>)}
              {showAll && noPpe.filter(p => !q || p.empName.toLowerCase().includes(ql)).map(p => <tr key={p.empId} style={{ opacity: 0.6 }}><td><div style={{ fontWeight: 700 }}>{p.empName}</div><div style={{ fontSize: 10.5, color: '#94A3B8' }}>{p.designation} · {p.empId}</div></td><td style={{ color: '#94A3B8', fontStyle: 'italic' }}>no PPE given in this period</td><td/><td/></tr>)}
            </tbody>
            <tfoot><tr style={{ background: '#EEF2FF', fontWeight: 800 }}><td style={{ padding: '9px 10px' }}>Total — {data.empRows.length} {data.empRows.length === 1 ? 'person' : 'people'}</td><td/><td style={th}>{n0(data.empRows.reduce((s, e) => s + e.total, 0))}</td><td/></tr></tfoot>
          </table></div>)}

        {view === 'matrix' && (data.cols.length === 0 ? empty(`No PPE given in ${label}.`) :
          <div style={{ overflow: 'auto', maxHeight: '62vh' }}><table style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 12, width: '100%' }}>
            <thead><tr>
              <th style={{ position: 'sticky', top: 0, left: 0, zIndex: 3, background: '#F1F5F9', padding: '8px 12px', textAlign: 'left', minWidth: 220, borderBottom: '1px solid #E2E8F0' }}>Employee</th>
              {data.cols.map(c => <th key={c.key} style={{ position: 'sticky', top: 0, zIndex: 2, background: '#F1F5F9', padding: '6px 6px', minWidth: 86, fontSize: 10.5, fontWeight: 700, color: '#334155', lineHeight: 1.25, verticalAlign: 'bottom', borderBottom: '1px solid #E2E8F0' }}>{c.item}<div style={{ fontWeight: 500, color: '#94A3B8' }}>{c.unit}</div></th>)}
              <th style={{ position: 'sticky', top: 0, zIndex: 2, background: '#E0E7FF', padding: '6px 10px', minWidth: 70, borderBottom: '1px solid #E2E8F0' }}>Total</th>
            </tr></thead>
            <tbody>{empShown.map((e, n) => { const bg = e.key === GENERAL_ID ? '#F0FDF4' : n % 2 ? '#FAFAFB' : '#fff'; return (
              <tr key={e.key}>
                <td style={{ position: 'sticky', left: 0, background: bg, padding: '6px 12px', borderBottom: '1px solid #F1F5F9' }}><div style={{ fontWeight: 700 }}>{e.name}</div><div style={{ fontSize: 10, color: '#94A3B8' }}>{e.sub}</div></td>
                {data.cols.map(c => { const v = e.items.get(c.key)?.qty; return <td key={c.key} style={{ textAlign: 'center', background: v ? '#EFF6FF' : bg, color: v ? '#1E3A8A' : '#CBD5E1', fontWeight: 700, borderBottom: '1px solid #F1F5F9' }}>{v || '·'}</td>; })}
                <td style={{ textAlign: 'center', background: '#EEF2FF', fontWeight: 800, color: '#1E3A8A', borderBottom: '1px solid #F1F5F9' }}>{e.total}</td>
              </tr>); })}</tbody>
            <tfoot><tr>
              <td style={{ position: 'sticky', left: 0, background: '#E0E7FF', padding: '8px 12px', fontWeight: 800 }}>Total</td>
              {data.cols.map(c => <td key={c.key} style={{ background: '#E0E7FF', textAlign: 'center', fontWeight: 800 }}>{empShown.reduce((s, e) => s + (e.items.get(c.key)?.qty || 0), 0)}</td>)}
              <td style={{ background: '#C7D2FE', textAlign: 'center', fontWeight: 800 }}>{empShown.reduce((s, e) => s + e.total, 0)}</td>
            </tr></tfoot>
          </table></div>)}

        {view === 'requests' && (data.pReqs.length + indivP.length === 0 ? empty(`No requests in ${label}.`) : <div style={{ overflowX: 'auto' }}>
          {data.pReqs.length > 0 && <table className="data-table" style={{ fontSize: 12.5, width: '100%', minWidth: 860 }}>
            <thead><tr><th>Ref</th><th>Request to Safety</th><th>Status</th><th style={th}>Requested</th><th style={th}>Received</th><th style={th}>Not supplied</th><th style={th}>Balance</th><th style={{ width: 130 }}>Progress</th></tr></thead>
            <tbody>{reqProg.map(x => { const [bg, c] = STAT[x.r.status] || STAT.Draft; return (
              <tr key={x.r.id}><td style={{ fontFamily: 'monospace', color: '#D97706', fontWeight: 800 }}>{x.r.requestNo}</td>
                <td><b>{x.r.type === 'Monthly' ? `Monthly — ${monthLabel(x.r.month)}` : `Project — ${x.r.project?.name}`}</b>{x.r.sentAt ? <div style={{ fontSize: 10.5, color: '#94A3B8' }}>sent {fmtD(x.r.sentAt)}</div> : null}</td>
                <td><span style={{ fontSize: 11, fontWeight: 700, padding: '2px 9px', borderRadius: 10, background: bg, color: c }}>{x.r.status}</span></td>
                <td style={th}>{x.req}</td><td style={{ ...th, color: '#15803D', fontWeight: 700 }}>{x.got || ''}</td><td style={{ ...th, color: '#B91C1C', fontWeight: 700 }}>{x.rej || ''}</td>
                <td style={{ ...th, fontWeight: 800, color: x.bal ? '#B45309' : '#15803D' }}>{x.bal || '✓'}</td><td>{bar(x.got, x.rej, x.req)}</td></tr>); })}</tbody>
          </table>}
          {indivP.length > 0 && <>
            <div style={{ fontSize: 12, fontWeight: 800, color: '#1E293B', padding: '12px 16px 4px' }}>Employee PPE requests ({indivP.length})</div>
            <table className="data-table" style={{ fontSize: 12.5, width: '100%', minWidth: 860 }}>
              <thead><tr><th>Ref</th><th>For</th><th>Reason</th><th>Items</th><th>Status</th><th>Handed over</th></tr></thead>
              <tbody>{indivP.map(r => <tr key={r.id}><td style={{ fontFamily: 'monospace', color: '#D97706', fontWeight: 800 }}>{r.reqNo}</td><td><b>{r.empName}</b><div style={{ fontSize: 10.5, color: '#94A3B8' }}>{r.useType} use</div></td>
                <td>{r.reason}{r.details ? <div style={{ fontSize: 10.5, color: '#94A3B8' }}>{r.details}</div> : null}</td><td>{r.items.filter(i => i.qty > 0).map(i => `${i.qty} ${i.name}`).join(', ')}</td>
                <td>{r.status}</td><td style={{ fontSize: 11, color: '#64748B' }}>{r.handedOverAt ? `${fmtD(r.handedOverAt)} to ${r.receivedBy}` : '—'}</td></tr>)}</tbody>
            </table></>}
        </div>)}
      </div>
    </div>
  );
}

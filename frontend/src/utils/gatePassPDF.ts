import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { COMPANY_NAME, COMPANY_LOC, DEPT_NAME } from '../config/dept';

// Gate pass for material sent out for service / repair (A4 portrait).
// One page per copy (Office / Security / Vendor); each with the items, vendor, purpose, expected return
// and four sign boxes: Prepared by and Approved by (each with the e-signature put on that step in MMS, if signed),
// Security (gate out) and Received by vendor (signed by hand).

export interface GatePassItem { description: string; make?: string; serialNo?: string; assetTag?: string; qty: number; unit?: string; fault?: string; estValue?: number }
export interface GatePassData {
  srNo: string; gatePassNo: string; returnable: boolean; purpose: string; priority?: string;
  vendor: string; vendorContact?: string; vendorPhone?: string; vendorAddress?: string;
  section?: string; requestedBy?: string; reason?: string; expectedReturn?: string;
  approvedBy?: string; approvedAt?: string; sentAt?: string; vehicleNo?: string; carrier?: string; securityName?: string;
  items: GatePassItem[];
  preparedSign?: GatePassSign; approvedSign?: GatePassSign; selfApproved?: boolean;
}
export interface GatePassSign { name?: string; byLine?: string; at?: string; image?: string }
export interface GatePassOptions { copies: string[] }

type RGB = [number, number, number];
const HEAD: RGB = [30, 58, 138];
const n0 = (v: number) => Math.round(v || 0).toLocaleString('en-US');
const dt = (s?: string | Date, time = false) => {
  if (!s) return '';
  const d = new Date(s); if (isNaN(d.getTime())) return String(s);
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) + (time ? ' ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');
};
// the built-in PDF font has no ≤ ≥ → etc.
const safe = (t: unknown) => String(t ?? '').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/→/g, '->').replace(/−/g, '-').replace(/[^\u0000-ÿ–—‘’“”•…€]/g, '');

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

export async function exportGatePassPDF(g: GatePassData, o: GatePassOptions) {
  const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
  const pw = pdf.internal.pageSize.getWidth(), ph = pdf.internal.pageSize.getHeight(), M = 12;
  const logo = await logoPng();
  const img = async (s?: GatePassSign) => s?.image ? { src: s.image, ...(await imgSize(s.image)) } : null;
  const sigs = [await img(g.preparedSign), await img(g.approvedSign)];
  const prep = g.preparedSign, appr = g.approvedSign;
  const copies = o.copies.length ? o.copies : ['Office copy'];
  const total = g.items.reduce((s, i) => s + (Number(i.estValue) || 0), 0);

  copies.forEach((copy, ci) => {
    if (ci) pdf.addPage();
    let y = M;
    if (logo) pdf.addImage(logo, 'PNG', M, y, 45, 9, undefined, 'FAST');
    pdf.setFont('helvetica', 'bold').setFontSize(15).setTextColor(15, 23, 42).text(g.returnable ? 'RETURNABLE GATE PASS' : 'NON-RETURNABLE GATE PASS', pw - M, y + 5, { align: 'right' });
    pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(71, 85, 105).text(`${COMPANY_NAME} · ${COMPANY_LOC}`, pw - M, y + 10, { align: 'right' });
    pdf.setFont('helvetica', 'bold').setFontSize(8.5).setTextColor(...HEAD).text(copy.toUpperCase(), pw - M, y + 14.5, { align: 'right' });
    y += 18; pdf.setDrawColor(...HEAD).setLineWidth(0.6).line(M, y, pw - M, y); y += 2;

    // number / date block + vendor block
    autoTable(pdf, {
      startY: y, margin: { left: M, right: M }, theme: 'grid', styles: { fontSize: 8.6, cellPadding: 1.8, textColor: [15, 23, 42] },
      body: [
        [{ content: 'Gate pass no.', styles: { fontStyle: 'bold' } }, { content: g.gatePassNo || '(not approved yet)', styles: { fontStyle: 'bold', textColor: g.gatePassNo ? HEAD : [185, 28, 28] } }, { content: 'Date', styles: { fontStyle: 'bold' } }, dt(g.sentAt || g.approvedAt || new Date())],
        [{ content: 'Service ref.', styles: { fontStyle: 'bold' } }, g.srNo, { content: 'Department', styles: { fontStyle: 'bold' } }, safe(`${DEPT_NAME}${g.section ? ' · ' + g.section : ''}`)],
        [{ content: 'To (vendor)', styles: { fontStyle: 'bold' } }, { content: safe([g.vendor, g.vendorAddress].filter(Boolean).join('\n')), styles: { fontStyle: 'bold' } }, { content: 'Contact', styles: { fontStyle: 'bold' } }, safe([g.vendorContact, g.vendorPhone].filter(Boolean).join(' · '))],
        [{ content: 'Purpose', styles: { fontStyle: 'bold' } }, safe(`${g.purpose}${g.priority === 'Urgent' ? ' — URGENT' : ''}`), { content: g.returnable ? 'Expected return' : 'Return', styles: { fontStyle: 'bold' } }, g.returnable ? (g.expectedReturn ? dt(g.expectedReturn) : '') : 'Not returnable'],
        [{ content: 'Vehicle no.', styles: { fontStyle: 'bold' } }, safe(g.vehicleNo || ''), { content: 'Carried by', styles: { fontStyle: 'bold' } }, safe(g.carrier || '')],
        ...(g.reason ? [[{ content: 'Reason / fault', styles: { fontStyle: 'bold' as const } }, { content: safe(g.reason), colSpan: 3 }]] : []),
      ],
      columnStyles: { 0: { cellWidth: 30, fillColor: [241, 245, 249] }, 1: { cellWidth: 68 }, 2: { cellWidth: 30, fillColor: [241, 245, 249] } },
    });
    y = (pdf as any).lastAutoTable.finalY + 5;

    // items
    autoTable(pdf, {
      startY: y, margin: { left: M, right: M }, theme: 'grid', styles: { fontSize: 8.2, cellPadding: 1.6 }, headStyles: { fillColor: HEAD, textColor: 255, fontStyle: 'bold', fontSize: 8.2 },
      head: [['#', 'Description', 'Make / model', 'Serial no.', 'Asset / tag', 'Qty', 'Unit', 'Fault / work required', 'Approx. value']],
      body: [...g.items.map((i, k) => [k + 1, safe(i.description), safe(i.make), safe(i.serialNo), safe(i.assetTag), n0(i.qty), safe(i.unit || 'No'), safe(i.fault), i.estValue ? n0(i.estValue) : '']),
        ...(total ? [[{ content: 'Total approx. value (AED)', colSpan: 8, styles: { halign: 'right' as const, fontStyle: 'bold' as const } }, { content: n0(total), styles: { fontStyle: 'bold' as const, halign: 'right' as const } }]] : [])],
      columnStyles: { 0: { cellWidth: 7 }, 1: { cellWidth: 42 }, 5: { halign: 'right', cellWidth: 10 }, 6: { cellWidth: 10 }, 8: { halign: 'right', cellWidth: 20 } },
    });
    y = (pdf as any).lastAutoTable.finalY + 5;

    pdf.setFont('helvetica', 'normal').setFontSize(8.2).setTextColor(51, 65, 85);
    const terms = g.returnable
      ? `The above material is the property of ${COMPANY_NAME}, sent for ${g.purpose.toLowerCase()} only. It must be returned to the ${DEPT_NAME} department with this gate pass number quoted on the delivery note. It shall not be sold, pledged or used for any other purpose.`
      : `The above material leaves the premises permanently (non-returnable) for the stated purpose.`;
    const lines = pdf.splitTextToSize(safe(terms), pw - 2 * M); pdf.text(lines, M, y); y += lines.length * 3.8 + 6;

    // sign boxes
    if (y > ph - 52) y = ph - 52;
    const w = (pw - 2 * M - 3 * 4) / 4, boxH = 34;
    const boxes: Array<[string, string, string, string]> = [
      ['Prepared by', prep?.name || g.requestedBy || '', prep?.byLine || (prep?.at ? 'Sent for approval in MMS' : ''), prep?.at ? dt(prep.at) : ''],
      [g.selfApproved ? 'Approved by (self)' : 'Approved by', appr?.name || g.approvedBy || '', appr?.byLine || (g.approvedAt ? 'Approved in MMS' : ''), g.approvedAt ? dt(g.approvedAt) : ''],
      ['Security (gate out)', g.securityName || '', g.sentAt ? 'Time out' : '', g.sentAt ? dt(g.sentAt, true) : ''],
      ['Received by (vendor)', '', 'Name, signature & stamp', ''],
    ];
    boxes.forEach(([title, name, sub, date], k) => {
      const x = M + k * (w + 4);
      pdf.setDrawColor(203, 213, 225).setLineWidth(0.3).rect(x, y, w, boxH);
      pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor(...HEAD).text(title, x + 2, y + 4.5);
      const sig = sigs[k];
      if (sig) { const h = 12, sw = Math.min(w - 4, (sig.w / sig.h) * h); pdf.addImage(sig.src, 'PNG', x + 2, y + 7, sw, h, undefined, 'FAST'); }
      pdf.setDrawColor(148, 163, 184).line(x + 2, y + 21, x + w - 2, y + 21);
      pdf.setFont('helvetica', 'bold').setFontSize(8).setTextColor(15, 23, 42).text(safe(name).slice(0, 34), x + 2, y + 25);
      pdf.setFont('helvetica', 'normal').setFontSize(7.4).setTextColor(71, 85, 105).text(safe(sub).slice(0, 40), x + 2, y + 28.5);
      if (date) pdf.text(`Date: ${date}`, x + 2, y + 32);
    });

    pdf.setFont('helvetica', 'normal').setFontSize(7.2).setTextColor(148, 163, 184)
      .text(`${g.gatePassNo || g.srNo} · ${copy} · generated from MMS ${dt(new Date(), true)}`, M, ph - 6)
      .text(`Page ${ci + 1} of ${copies.length}`, pw - M, ph - 6, { align: 'right' });
  });

  const name = `GatePass_${g.gatePassNo || g.srNo}${sigs.some(Boolean) ? '_signed' : ''}.pdf`;
  (pdf as any).__noSignAsk = true;   // a gate pass carries the signatures of its own approval steps
  pdf.save(name);
  return name;
}

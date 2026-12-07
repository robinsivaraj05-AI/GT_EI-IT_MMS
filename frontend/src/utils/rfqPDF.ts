import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';

// RFQ as a PDF laid out like the RFQ sheet: ONE grid of 7 fixed columns (A–G), so every box lines up —
// yellow title bar, label / value rows, "General Information", "Technical Specifications", item table, notes.
export interface RfqPdfItem { slNo: number; category: string; description: string; make: string; quantity: number; unit: string; criticalRemarks: string }
export interface RfqPdfData {
  rfqNo: string; date: string; subject: string; from: string; contactPerson: string; contactEmail: string; contactPhone: string;
  purposeOfRFQ: string; scopeOfWork: string; submissionDeadline: string; items: RfqPdfItem[];
}

// Column widths in mm (A4 portrait, 10 mm margins = 190 mm) — same proportions as the RFQ sheet
// A Sl.No · B Category · C Item description · D Make · E Quantity · F Units · G Critical remarks
const W = [13, 26, 49, 21, 17, 13, 51];
const BLUE: [number, number, number] = [0, 0, 204], RED: [number, number, number] = [204, 0, 0];
const fmtDate = (iso: string) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'numeric', year: 'numeric' }); };

export function buildRfqPdf(rfq: RfqPdfData, requirements: string[]): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const num = rfq.rfqNo.split('-').pop() || '001';
  const full = (content: string, styles: any = {}, extra: any = {}) => [{ content, colSpan: 7, styles, ...extra }];
  const pair = (label: string, value: string, vStyles: any = {}, extra: any = {}) =>
    [{ content: label, colSpan: 2, styles: { fontStyle: 'bold' } }, { content: value || '', colSpan: 5, styles: { halign: 'right', ...vStyles }, ...extra }];

  const body: any[] = [
    full(`Request for Quotation (RFQ)  - ${num}`, { fillColor: [255, 215, 0], fontStyle: 'bold', fontSize: 15, halign: 'center', cellPadding: 3, lineWidth: 0.45 }),
    pair('Subject:', rfq.subject),
    pair('Date:', fmtDate(rfq.date)),
    pair('From:', rfq.from),
    pair('Contact Person:', rfq.contactPerson),
    pair('Email:', rfq.contactEmail, { textColor: BLUE }, { underline: true }),
    pair('Phone:', rfq.contactPhone),
    full('General Information:', { textColor: BLUE, fontStyle: 'bold', fontSize: 11 }, { underline: true }),
    [{ content: '1 Purpose of the RFQ', colSpan: 2 }, { content: rfq.purposeOfRFQ || '', colSpan: 5, styles: { halign: 'right' } }],
    [{ content: '2 Scope of Work', colSpan: 2 }, { content: rfq.scopeOfWork || '', colSpan: 5, styles: { halign: 'right' } }],
    full('Technical Specifications :', { textColor: RED, fontStyle: 'bold', fontSize: 11 }),
    ['Sl. No', 'Category', 'Item Description', 'Make', 'Quantity', 'Units', 'Critical Remarks / Details'].map(t =>
      ({ content: t, styles: { fillColor: [192, 192, 192], fontStyle: 'bold', fontSize: 9 } })),
    ...(rfq.items || []).map(it => [
      { content: String(it.slNo ?? ''), styles: { halign: 'center' } },
      it.category || '', it.description || '', it.make || '',
      { content: String(it.quantity ?? ''), styles: { halign: 'center' } },
      { content: it.unit || '', styles: { halign: 'center' } },
      it.criticalRemarks || '',
    ]),
    full('Please provide the following information along with your quotation:', { fontStyle: 'bold' }),
    ...requirements.map((r, i) => full(`${i + 1}) ${r}`)),
    full('Submission Deadline', { fontStyle: 'bold' }),
    full(rfq.submissionDeadline || ''),
    full('Note: The purchaser reserves the right to accept or reject any or all quotations without assigning any reason.', { fontStyle: 'italic' }),
    full('Acknowledgment:', { fontStyle: 'bold' }),
    full('Please confirm receipt of this RFQ and your intent to submit a quotation by end of the working date.'),
  ];

  autoTable(doc, {
    startY: 10, margin: { left: 10, right: 10, top: 10, bottom: 12 },
    theme: 'grid', body, rowPageBreak: 'avoid', tableWidth: W.reduce((a, b) => a + b, 0),
    styles: { font: 'helvetica', fontSize: 10, textColor: [0, 0, 0], lineColor: [0, 0, 0], lineWidth: 0.25, cellPadding: { top: 1.8, bottom: 1.8, left: 1.6, right: 1.6 }, valign: 'middle', overflow: 'linebreak' },
    columnStyles: Object.fromEntries(W.map((w, i) => [i, { cellWidth: w }])),
    // underline the blue section title and the e-mail (jsPDF has no underline style)
    didDrawCell: d => {
      const raw: any = d.cell.raw;
      if (d.section !== 'body' || !raw || typeof raw !== 'object' || !raw.underline) return;
      const text = (d.cell.text || []).join(' ');
      if (!text) return;
      doc.setFontSize(d.cell.styles.fontSize); doc.setFont('helvetica', d.cell.styles.fontStyle as string);
      const tw = doc.getTextWidth(text), pad = 1.6;
      const x = d.cell.styles.halign === 'right' ? d.cell.x + d.cell.width - pad - tw : d.cell.x + pad;
      const y = d.cell.y + d.cell.height / 2 + d.cell.styles.fontSize * 0.16;
      doc.setDrawColor(...BLUE); doc.setLineWidth(0.25); doc.line(x, y, x + tw, y); doc.setDrawColor(0, 0, 0);
    },
  });
  const pages = doc.getNumberOfPages();
  if (pages > 1) for (let i = 1; i <= pages; i++) {
    doc.setPage(i); doc.setFontSize(8); doc.setTextColor(120);
    doc.text(`${rfq.rfqNo} · page ${i} of ${pages}`, 200, 292, { align: 'right' });
  }
  return doc;
}
export const downloadRfqPdf = (rfq: RfqPdfData, requirements: string[]) => buildRfqPdf(rfq, requirements).save(`${rfq.rfqNo}.pdf`);

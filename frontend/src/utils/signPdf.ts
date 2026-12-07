import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

// Writes the placed signature / date / text items into the ORIGINAL PDF (its pages stay as they are).
// Positions are in screen pixels of the rendered page (top-left origin); viewBox + scale convert them to PDF points.
export interface PageMeta { scale: number; viewBox: number[] }       // viewBox = pdf.js page.view [x1, y1, x2, y2]
export interface Placed { id: string; page: number; kind: 'sig' | 'date' | 'text'; x: number; y: number; w: number; h: number; text?: string; allPages?: boolean; color?: 'blue' | 'black' }

const COLORS = { blue: rgb(0.05, 0.13, 0.45), black: rgb(0, 0, 0) };
const dataUrlBytes = (d: string) => Uint8Array.from(atob(d.split(',')[1] || ''), c => c.charCodeAt(0));

export async function signPdf(original: ArrayBuffer, items: Placed[], pages: PageMeta[], signature: string): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original);   // throws for password-protected PDFs
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sig = items.some(i => i.kind === 'sig') && signature ? await doc.embedPng(dataUrlBytes(signature)) : null;
  const all = doc.getPages();
  for (const it of items) {
    const src = pages[it.page]; if (!src) continue;
    const targets = it.allPages ? all.map((_, i) => i) : [it.page];
    for (const pi of targets) {
      const meta = pages[pi] || src, page = all[pi]; if (!page) continue;
      // same place on every page, measured from the top-left of the page the item was put on
      const vb = meta.viewBox;
      const w = it.w / src.scale, h = it.h / src.scale;
      const x = vb[0] + it.x / src.scale, yTop = vb[3] - it.y / src.scale;
      if (it.kind === 'sig' && sig) page.drawImage(sig, { x, y: yTop - h, width: w, height: h });
      else if (it.text) {
        const size = Math.max(5, h * 0.74);
        page.drawText(it.text, { x, y: yTop - h * 0.78, size, font, color: COLORS[it.color || 'blue'] });
      }
    }
  }
  return doc.save();
}

import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { type WriteStyle, fontBytes, fontSizeFor, baselineFrac } from './handwriting';

// Writes the placed signature / date / text items into the ORIGINAL PDF (its pages stay as they are).
// Positions are in screen pixels of the rendered page (top-left origin); viewBox + scale convert them to PDF points.
export interface PageMeta { scale: number; viewBox: number[] }       // viewBox = pdf.js page.view [x1, y1, x2, y2]
// color: 'ink' = the signature's own pen colour, or 'blue' / 'black'
export interface Placed { id: string; page: number; kind: 'sig' | 'date' | 'text'; x: number; y: number; w: number; h: number; text?: string; allPages?: boolean; color?: string; style?: WriteStyle }

export const INK = { blue: '#0D2173', black: '#000000' } as Record<string, string>;
export const colorHex = (c: string | undefined, sigInk: string) => c === 'ink' ? sigInk : INK[c || 'blue'] || INK.blue;
const hexRgb = (h: string) => { const n = parseInt(h.replace('#', ''), 16) || 0; return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255); };
const dataUrlBytes = (d: string) => Uint8Array.from(atob(d.split(',')[1] || ''), c => c.charCodeAt(0));

export async function signPdf(original: ArrayBuffer, items: Placed[], pages: PageMeta[], signature: string, sigInk = '#0B1F5C'): Promise<Uint8Array> {
  const doc = await PDFDocument.load(original);   // throws for password-protected PDFs
  doc.registerFontkit(fontkit);
  const fonts = new Map<WriteStyle, PDFFont>();
  for (const st of new Set(items.filter(i => i.kind !== 'sig').map(i => i.style || 'typed'))) {
    const b = fontBytes(st);
    // the font files are already cut down to Latin, so they are embedded whole (pdf-lib's own subsetting drops letters)
    fonts.set(st, b ? await doc.embedFont(await b, { subset: false }) : await doc.embedFont(StandardFonts.Helvetica));
  }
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
        const st = it.style || 'typed';
        page.drawText(it.text, { x, y: yTop - h * baselineFrac(st), size: fontSizeFor(st, h), font: fonts.get(st)!, color: hexRgb(colorHex(it.color, sigInk)) });
      }
    }
  }
  return doc.save();
}

// Writing styles for the text placed next to a signature (date, "By" line, "Verified by"…).
// The same font file is used on screen and inside the PDF, and both place the text on the same baseline,
// so the downloaded PDF looks exactly like the preview.
//   hand    — Caveat (SIL Open Font License), neat pen handwriting
//   cursive — Homemade Apple (Apache 2.0), joined-up cursive like a signature
//   typed   — Helvetica (built into every PDF reader)
// The font files in /public/fonts are cut down to Latin characters, without ligatures (pdf-lib drops them).

export type WriteStyle = 'hand' | 'cursive' | 'typed';
interface StyleDef { label: string; family: string; file?: string; size: number; asc?: number; desc?: number; upm?: number; base?: number }
export const STYLES: Record<WriteStyle, StyleDef> = {
  hand:    { label: 'Handwriting', family: 'SigCaveat', file: '/fonts/Caveat.ttf', size: 1.0, asc: 960, desc: 300, upm: 1000 },
  cursive: { label: 'Cursive',     family: 'SigHomemadeApple', file: '/fonts/HomemadeApple.ttf', size: 0.62, asc: 1327, desc: 866, upm: 1024 },
  typed:   { label: 'Typed',       family: 'Helvetica, Arial, sans-serif', size: 0.74, base: 0.78 },
};
export const STYLE_ORDER: WriteStyle[] = ['hand', 'cursive', 'typed'];

/** font size for a box of height h */
export const fontSizeFor = (style: WriteStyle, h: number) => Math.max(5, h * STYLES[style].size);
/** baseline, measured from the top of the box, as a share of the box height — same rule as the browser's line box */
export function baselineFrac(style: WriteStyle) {
  const s = STYLES[style];
  if (s.base !== undefined) return s.base;
  const k = s.size / s.upm!;
  return (1 - (s.asc! + s.desc!) * k) / 2 + s.asc! * k;
}

// ── load the fonts for the page (FontFace) and for pdf-lib (bytes) ──
const faces = new Map<WriteStyle, Promise<void>>();
export function loadFace(style: WriteStyle): Promise<void> {
  const s = STYLES[style];
  if (!s.file || typeof FontFace === 'undefined') return Promise.resolve();
  if (!faces.has(style)) faces.set(style, new FontFace(s.family, `url(${s.file})`).load().then(f => { (document.fonts as any).add(f); }).catch(() => {}));
  return faces.get(style)!;
}
const bytes = new Map<string, Promise<ArrayBuffer>>();
export function fontBytes(style: WriteStyle): Promise<ArrayBuffer> | null {
  const f = STYLES[style].file; if (!f) return null;
  if (!bytes.has(f)) bytes.set(f, fetch(f).then(r => { if (!r.ok) throw new Error('Could not load the handwriting font'); return r.arrayBuffer(); }));
  return bytes.get(f)!;
}

/** width of the text in screen pixels for a box of height h */
let ctx: CanvasRenderingContext2D | null = null;
export function measure(text: string, style: WriteStyle, h: number) {
  ctx ||= document.createElement('canvas').getContext('2d');
  if (!ctx) return text.length * h * 0.4;
  ctx.font = `${fontSizeFor(style, h)}px ${STYLES[style].family}`;
  return ctx.measureText(text).width;
}

/** ink colour of the saved signature (average of its dark pixels), so the writing can match the pen */
export function inkOf(png: string): Promise<string> {
  return new Promise(res => {
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = Math.min(400, im.width); c.height = Math.round(im.height * c.width / im.width);
      const x = c.getContext('2d'); if (!x) return res('#0B1F5C');
      x.drawImage(im, 0, 0, c.width, c.height);
      const d = x.getImageData(0, 0, c.width, c.height).data; let r = 0, g = 0, b = 0, n = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 160 && d[i] + d[i + 1] + d[i + 2] < 450) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
      if (!n) return res('#0B1F5C');
      const hex = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
      res(`#${hex(r)}${hex(g)}${hex(b)}`);
    };
    im.onerror = () => res('#0B1F5C');
    im.src = png;
  });
}

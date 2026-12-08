import { useEffect, useRef, useState } from 'react';
import { PenTool, Upload, Trash2, Download, CalendarDays, Type, Eraser, Save, FileText, X, Lock, Unlock, Eye, EyeOff, Pencil, UserCheck, KeyRound } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { useAuth } from '../context/AuthContext';
import { signPdf, colorHex, type Placed, type PageMeta } from '../utils/signPdf';
import { type WriteStyle, STYLES, STYLE_ORDER, loadFace, measure, fontSizeFor, baselineFrac, inkOf } from '../utils/handwriting';

// e-Signature: keep your own signature, open a PDF, place the signature + date + "By" line (+ text) and download the signed PDF.
// The PDF never leaves this browser — only "who signed which file, when" is written to the Activity log.
// Safety: each login has its own signature, and it is only fetched after the login password is entered again
// (unlocked for 15 minutes, then locked automatically). In "My signature" it stays hidden unless "Show" is pressed.

const todayStr = (fmt: string) => {
  const d = new Date(), dd = String(d.getDate()).padStart(2, '0'), mm = String(d.getMonth() + 1).padStart(2, '0'), yy = d.getFullYear();
  const mon = d.toLocaleDateString('en-GB', { month: 'short' });
  return fmt === 'dd-MMM-yyyy' ? `${dd}-${mon}-${yy}` : fmt === 'yyyy-mm-dd' ? `${yy}-${mm}-${dd}` : `${dd}/${mm}/${yy}`;
};
const uid = () => Math.random().toString(36).slice(2, 9);
const textW = (t: string, max: number, h = 18, style: WriteStyle = 'typed') => Math.min(max * 0.9, Math.max(30, measure(t, style, h) + 6));
const savedStyle = (): WriteStyle => { try { const v = localStorage.getItem('esig-style'); return v === 'cursive' || v === 'typed' ? v : 'hand'; } catch { return 'hand'; } };
const COLOR_NEXT: Record<string, string> = { ink: 'blue', blue: 'black', black: 'ink' };
const COLOR_LABEL: Record<string, string> = { ink: 'Pen', blue: 'Blue', black: 'Black' };

// Trim transparent / white margins; turn near-white pixels transparent (for uploaded scans / photos)
function cleanSignature(src: HTMLCanvasElement | HTMLImageElement, removeWhite: boolean): string {
  const w0 = (src as any).naturalWidth || src.width, h0 = (src as any).naturalHeight || src.height;
  const k = Math.min(1, 900 / w0);
  const c = document.createElement('canvas'); c.width = Math.round(w0 * k); c.height = Math.round(h0 * k);
  const x = c.getContext('2d')!; x.drawImage(src, 0, 0, c.width, c.height);
  const img = x.getImageData(0, 0, c.width, c.height), d = img.data;
  let minX = c.width, minY = c.height, maxX = -1, maxY = -1;
  for (let y = 0; y < c.height; y++) for (let i = 0; i < c.width; i++) {
    const p = (y * c.width + i) * 4;
    if (removeWhite) { const lum = (d[p] + d[p + 1] + d[p + 2]) / 3; if (lum > 200) d[p + 3] = 0; else if (lum > 150) d[p + 3] = Math.round(d[p + 3] * (200 - lum) / 50); }
    if (d[p + 3] > 20) { if (i < minX) minX = i; if (i > maxX) maxX = i; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  }
  if (maxX < 0) return '';
  x.putImageData(img, 0, 0);
  const pad = 6, out = document.createElement('canvas');
  out.width = maxX - minX + 1 + pad * 2; out.height = maxY - minY + 1 + pad * 2;
  out.getContext('2d')!.drawImage(c, minX - pad, minY - pad, out.width, out.height, 0, 0, out.width, out.height);
  return out.toDataURL('image/png');
}

function SignaturePad({ onDone, onCancel }: { onDone: (png: string) => void; onCancel: () => void }) {
  const ref = useRef<HTMLCanvasElement>(null), drawing = useRef(false), last = useRef<[number, number] | null>(null);
  const [ink, setInk] = useState('#0B1F5C'), [empty, setEmpty] = useState(true);
  useEffect(() => { const c = ref.current!, r = window.devicePixelRatio || 1; c.width = c.clientWidth * r; c.height = c.clientHeight * r; const x = c.getContext('2d')!; x.scale(r, r); x.lineCap = 'round'; x.lineJoin = 'round'; }, []);
  const pt = (e: React.PointerEvent) => { const b = ref.current!.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top] as [number, number]; };
  const down = (e: React.PointerEvent) => { e.preventDefault(); ref.current!.setPointerCapture(e.pointerId); drawing.current = true; last.current = pt(e); };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current || !last.current) return;
    const x = ref.current!.getContext('2d')!, p = pt(e), l = last.current;
    x.strokeStyle = ink; x.lineWidth = e.pressure && e.pointerType === 'pen' ? 1.5 + e.pressure * 2.5 : 2.6;
    x.beginPath(); x.moveTo(l[0], l[1]); x.quadraticCurveTo(l[0], l[1], (l[0] + p[0]) / 2, (l[1] + p[1]) / 2); x.lineTo(p[0], p[1]); x.stroke();
    last.current = p; setEmpty(false);
  };
  const up = () => { drawing.current = false; last.current = null; };
  const clear = () => { const c = ref.current!; c.getContext('2d')!.clearRect(0, 0, c.width, c.height); setEmpty(true); };
  return (
    <div>
      <div style={{ fontSize: 12, color: '#64748B', marginBottom: 6 }}>Sign in the box with the mouse, a finger or a pen.</div>
      <canvas ref={ref} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
        style={{ width: '100%', height: 190, border: '2px dashed #CBD5E1', borderRadius: 10, background: '#fff', touchAction: 'none', cursor: 'crosshair', display: 'block' }}/>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ fontSize: 12, color: '#475569' }}>Ink</span>
        {[['#0B1F5C', 'Blue'], ['#000000', 'Black']].map(([c, t]) => <button key={c} type="button" onClick={() => setInk(c)} title={t} style={{ width: 24, height: 24, borderRadius: 12, background: c, border: ink === c ? '3px solid #93C5FD' : '2px solid #E2E8F0', cursor: 'pointer' }}/>)}
        <button type="button" className="btn-secondary" onClick={clear} style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5, marginLeft: 'auto' }}><Eraser size={13}/> Clear</button>
        <button type="button" className="btn-secondary" onClick={onCancel} style={{ fontSize: 12 }}>Cancel</button>
        <button type="button" className="btn-primary" disabled={empty} onClick={() => { const png = cleanSignature(ref.current!, false); if (png) onDone(png); }} style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 5 }}><Save size={13}/> Use this signature</button>
      </div>
    </div>
  );
}

interface PageView { canvas: string; w: number; h: number; meta: PageMeta }

export default function ESignature() {
  const { user } = useAuth();
  const [sig, setSig] = useState(''), [sigAt, setSigAt] = useState<string | null>(null), [hasSig, setHasSig] = useState(false);
  const [locked, setLocked] = useState(true), [token, setToken] = useState('');
  const [pw, setPw] = useState(''), [pwErr, setPwErr] = useState('');
  const [showSig, setShowSig] = useState(false);
  const [byLine, setByLine] = useState(''), [byDraft, setByDraft] = useState(''), [defaultBy, setDefaultBy] = useState('');
  const [mode, setMode] = useState<'view' | 'draw'>('view');
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState('');
  const [file, setFile] = useState<{ name: string; bytes: ArrayBuffer } | null>(null);
  const [pages, setPages] = useState<PageView[]>([]);
  const [items, setItems] = useState<Placed[]>([]);
  const [dateFmt, setDateFmt] = useState('dd/mm/yyyy');
  const [writeStyle, setWriteStyle] = useState<WriteStyle>(savedStyle);   // letters of date / By line / text: handwriting by default
  const [sigInk, setSigInk] = useState('#0B1F5C');                         // pen colour of the saved signature
  const [fontsReady, setFontsReady] = useState(false);
  const [loadErr, setLoadErr] = useState('');
  const [sel, setSel] = useState('');   // the box whose buttons are shown (stacked boxes would cover each other)
  const boxRef = useRef<HTMLDivElement>(null);
  const lockTimer = useRef<number | undefined>(undefined);
  // keep the signature's proportions from the image
  const sigRatio = useRef(2.5);
  const readOnly = user?.role === 'guest';

  const applyStatus = (r: any) => { setHasSig(!!r.hasSignature); setSigAt(r.updatedAt || null); setByLine(r.byLine || ''); setByDraft(r.byLine || ''); setDefaultBy(r.defaultByLine || ''); };
  useEffect(() => { apiFetch('/api/signature').then(applyStatus).catch(() => {}); return () => window.clearTimeout(lockTimer.current); }, []);

  // lock again: forget the signature, the token and the open PDF
  const lock = (why = '') => {
    window.clearTimeout(lockTimer.current);
    setLocked(true); setToken(''); setSig(''); setShowSig(false); setMode('view');
    setItems([]); setPages([]); setFile(null); setMsg(''); setPwErr(why);
  };
  const unlock = async (e?: React.FormEvent) => {
    e?.preventDefault(); if (!pw) return setPwErr('Enter your login password.');
    setBusy(true); setPwErr('');
    try {
      const r: any = await apiFetch('/api/signature/unlock', { method: 'POST', body: JSON.stringify({ password: pw }) });
      applyStatus(r); setSig(r.signature || ''); setToken(r.token); setLocked(false); setMsg('');
      window.clearTimeout(lockTimer.current);
      lockTimer.current = window.setTimeout(() => lock('Locked automatically after 15 minutes — enter your password again.'), (r.expiresInSec || 900) * 1000);
    } catch (err: any) { setPwErr(err?.message || 'Could not unlock'); }
    setPw(''); setBusy(false);
  };
  const sigFetch = async (path: string, opts: RequestInit) => {
    try { return await apiFetch(path, { ...opts, headers: { 'x-signature-token': token } }); }
    catch (err: any) { if (/locked/i.test(err?.message || '')) lock('e-Signature locked — enter your password again.'); throw err; }
  };

  const saveSig = async (png: string) => {
    setBusy(true); setMsg('');
    try { const r: any = await sigFetch('/api/signature', { method: 'PUT', body: JSON.stringify({ signature: png }) }); applyStatus(r); setSig(r.signature); setMode('view'); setMsg('Signature saved.'); }
    catch (e: any) { setMsg(e?.message || 'Could not save the signature'); }
    setBusy(false);
  };
  const saveByLine = async (v: string) => {
    setBusy(true); setMsg('');
    try { const r: any = await sigFetch('/api/signature', { method: 'PUT', body: JSON.stringify({ byLine: v }) }); applyStatus(r); setMsg('"By" line saved.'); }
    catch (e: any) { setMsg(e?.message || 'Could not save the "By" line'); }
    setBusy(false);
  };
  const uploadSig = (f?: File) => {
    if (!f) return;
    const img = new Image(); img.onload = () => { const png = cleanSignature(img, true); URL.revokeObjectURL(img.src); if (!png) return setMsg('No signature found in the image — use a dark pen on white paper.'); saveSig(png); };
    img.src = URL.createObjectURL(f);
  };
  const removeSig = async () => {
    if (!window.confirm('Remove your saved signature?')) return;
    try { const r: any = await sigFetch('/api/signature', { method: 'DELETE' }); applyStatus(r); setSig(''); setItems(x => x.filter(i => i.kind !== 'sig')); } catch (e: any) { setMsg(e?.message || 'Could not remove'); }
  };

  // ── open a PDF (stays in this browser) ──
  const openPdf = async (f?: File) => {
    if (!f) return; setLoadErr(''); setItems([]); setPages([]);
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') return setLoadErr('Choose a PDF file.');
    if (f.size > 25 * 1024 * 1024) return setLoadErr('PDF larger than 25 MB — compress it first.');
    setBusy(true);
    try {
      const bytes = await f.arrayBuffer();
      const pdfjs: any = await import('pdfjs-dist');
      try { pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href; } catch { /* default */ }
      const pdf = await pdfjs.getDocument({ data: bytes.slice(0) }).promise;
      const width = Math.min(860, (boxRef.current?.clientWidth || 860) - 4);
      const out: PageView[] = [];
      for (let n = 1; n <= Math.min(pdf.numPages, 60); n++) {
        const pg = await pdf.getPage(n), base = pg.getViewport({ scale: 1, rotation: 0 }), scale = width / base.width, vp = pg.getViewport({ scale: scale * 2, rotation: 0 });
        const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
        await pg.render({ canvasContext: c.getContext('2d')!, viewport: vp, canvas: c }).promise;
        out.push({ canvas: c.toDataURL('image/jpeg', 0.85), w: width, h: base.height * scale, meta: { scale, viewBox: pg.view } });
      }
      setFile({ name: f.name, bytes }); setPages(out);
      if (pdf.numPages > 60) setLoadErr(`Only the first 60 of ${pdf.numPages} pages are shown — items can be placed on those pages.`);
    } catch (e: any) { setLoadErr(/password/i.test(e?.message || '') ? 'This PDF is password-protected — open it without the password first.' : 'Could not open this PDF.'); }
    setBusy(false);
  };
  const add = (page: number, kind: Placed['kind'], by = false) => {
    const p = pages[page]; if (!p) return;
    if (kind === 'sig' && !sig) return setMsg('Save your signature first (top of the page).');
    let text = '';
    if (kind === 'date') text = todayStr(dateFmt);
    if (kind === 'text') { text = (by ? byLine || defaultBy : window.prompt('Text to place (e.g. name, designation, "Approved")', user?.name || '') || '').trim(); if (!text) return; }
    const id = uid();
    const h = kind === 'sig' ? 150 / sigRatio.current : 22, w = kind === 'sig' ? 150 : textW(text, p.w, h, writeStyle);
    // each new box on a page goes a little lower, so a date added after the signature doesn't land on top of it
    setItems(x => { const on = x.filter(i => i.page === page); const y = Math.min(p.h - h - 4, on.length ? Math.max(...on.map(i => i.y + i.h)) + 6 : p.h * 0.72);
      return [...x, { id, page, kind, x: p.w * 0.6 - w / 2, y: Math.max(0, y), w, h, text, color: sig ? 'ink' : 'blue', ...(kind === 'sig' ? {} : { style: writeStyle }) }]; });
    setSel(id);
  };
  useEffect(() => { Promise.all(STYLE_ORDER.map(loadFace)).then(() => setFontsReady(true)); }, []);
  useEffect(() => { if (sig) inkOf(sig).then(setSigInk); }, [sig]);
  // widths follow the real letters once the handwriting fonts are loaded
  useEffect(() => { if (fontsReady) setItems(x => x.map(i => i.kind === 'sig' || !i.text ? i : { ...i, w: textW(i.text, pages[i.page]?.w || 600, i.h, i.style) })); }, [fontsReady]);   // eslint-disable-line react-hooks/exhaustive-deps
  const changeStyle = (st: WriteStyle) => {
    setWriteStyle(st); try { localStorage.setItem('esig-style', st); } catch { /* private mode */ }
    setItems(x => x.map(i => i.kind === 'sig' || !i.text ? i : { ...i, style: st, w: textW(i.text, pages[i.page]?.w || 600, i.h, st) }));
  };
  const cycleStyle = (id: string) => setItems(x => x.map(i => { if (i.id !== id || !i.text) return i; const st = STYLE_ORDER[(STYLE_ORDER.indexOf(i.style || 'typed') + 1) % STYLE_ORDER.length]; return { ...i, style: st, w: textW(i.text, pages[i.page]?.w || 600, i.h, st) }; }));
  useEffect(() => { if (!sig) return; const im = new Image(); im.onload = () => { sigRatio.current = im.width / im.height || 2.5; }; im.src = sig; }, [sig]);
  useEffect(() => { setItems(x => x.map(i => i.kind === 'sig' ? { ...i, h: i.w / sigRatio.current } : i)); }, [sig, pages.length]);   // eslint-disable-line react-hooks/exhaustive-deps

  const drag = (id: string, e: React.PointerEvent, resize: boolean) => {
    e.preventDefault(); e.stopPropagation(); setSel(id);
    const it = items.find(i => i.id === id); if (!it) return;
    const p = pages[it.page], sx = e.clientX, sy = e.clientY, o = { ...it };
    const mv = (ev: PointerEvent) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      setItems(x => x.map(i => {
        if (i.id !== id) return i;
        if (!resize) return { ...i, x: Math.min(Math.max(0, o.x + dx), p.w - i.w), y: Math.min(Math.max(0, o.y + dy), p.h - i.h) };
        const w = Math.min(Math.max(30, o.w + dx), p.w - o.x);
        if (i.kind === 'sig') return { ...i, w, h: w / sigRatio.current };
        const h = Math.max(9, o.h * w / o.w); return { ...i, w, h };
      }));
    };
    const end = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', end); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', end);
  };
  // change the words of a placed date / "By" line / text box by hand
  const editText = (id: string) => {
    const it = items.find(i => i.id === id); if (!it) return;
    const t = window.prompt('Edit text', it.text || ''); if (t === null || !t.trim()) return;
    setItems(x => x.map(i => i.id === id ? { ...i, text: t.trim(), w: textW(t.trim(), pages[i.page]?.w || 600, i.h, i.style) } : i));
  };
  const download = async () => {
    if (!file || !items.length) return;
    setBusy(true); setMsg('');
    try {
      const out = await signPdf(file.bytes, items, pages.map(p => p.meta), sig, sigInk);
      const name = file.name.replace(/\.pdf$/i, '') + '_signed.pdf';
      const url = URL.createObjectURL(new Blob([out as BlobPart], { type: 'application/pdf' }));
      const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 4000);
      const pg = [...new Set(items.flatMap(i => i.allPages ? ['all'] : [String(i.page + 1)]))].join(', ');
      sigFetch('/api/signature/used', { method: 'POST', body: JSON.stringify({ fileName: file.name, pages: pg }) }).catch(() => {});
      setMsg(`Downloaded ${name}.`);
    } catch (e: any) { setMsg(/encrypt/i.test(e?.message || '') ? 'This PDF is protected against changes — it cannot be signed here.' : (e?.message || 'Could not create the signed PDF')); }
    setBusy(false);
  };

  const card: React.CSSProperties = { padding: 18 };
  const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '6px 11px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' });
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#EEF2FF', color: '#4338CA', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><PenTool size={22}/></div>
        <div><div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>e-Signature</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Unlock with your password · open a PDF · place signature, date and "By" line · download the signed PDF for submission</div></div>
        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6, fontSize: 11.5, color: '#15803D', background: '#F0FDF4', border: '1px solid #BBF7D0', padding: '5px 10px', borderRadius: 8 }}><Lock size={12}/> PDFs stay on this device — they are not uploaded</div>
      </div>

      {readOnly ? (
        <div className="glass-card" style={{ ...card, fontSize: 13, color: '#64748B' }}>User (guest) logins cannot use e-Signature.</div>
      ) : locked ? (
        /* Locked: the login password is needed before the signature can be seen or used */
        <div className="glass-card" style={{ ...card, display: 'flex', justifyContent: 'center' }}>
          <form onSubmit={unlock} style={{ width: '100%', maxWidth: 380, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '18px 4px', textAlign: 'center' }}>
            <div style={{ width: 52, height: 52, borderRadius: 26, background: '#FEF3C7', color: '#B45309', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Lock size={24}/></div>
            <div style={{ fontSize: 15, fontWeight: 800, color: '#1E293B' }}>e-Signature is locked</div>
            <div style={{ fontSize: 12.5, color: '#64748B' }}>Enter the password of your login <b>{user?.email}</b> to use your signature. It stays unlocked for 15 minutes.</div>
            <div style={{ position: 'relative', width: '100%' }}>
              <KeyRound size={15} style={{ position: 'absolute', left: 11, top: 11, color: '#94A3B8' }}/>
              <input type="password" autoComplete="current-password" value={pw} onChange={e => setPw(e.target.value)} placeholder="Login password" autoFocus
                style={{ width: '100%', padding: '9px 12px 9px 34px', borderRadius: 8, border: `1px solid ${pwErr ? '#FCA5A5' : '#CBD5E1'}`, fontSize: 14, boxSizing: 'border-box' }}/>
            </div>
            {pwErr && <div style={{ fontSize: 12.5, color: /automatically/.test(pwErr) ? '#B45309' : '#B91C1C', fontWeight: 600 }}>{pwErr}</div>}
            <button type="submit" disabled={busy} style={{ ...btn('#4338CA', '#4338CA', '#fff'), padding: '9px 18px', fontSize: 13, width: '100%', justifyContent: 'center' }}><Unlock size={14}/> {busy ? 'Checking…' : 'Unlock e-Signature'}</button>
            <div style={{ fontSize: 11.5, color: '#94A3B8' }}>{hasSig ? `Signature saved${sigAt ? ' ' + new Date(sigAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : ''} · only your login can use it` : 'No signature saved yet — unlock to add one'}</div>
          </form>
        </div>
      ) : (<>
      {/* My signature */}
      <div className="glass-card" style={card}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#1E293B' }}>1. My signature</div>
          <span style={{ fontSize: 11, color: '#15803D', background: '#F0FDF4', border: '1px solid #BBF7D0', padding: '2px 8px', borderRadius: 20, fontWeight: 700 }}>Unlocked · locks in 15 min</span>
          <button onClick={() => lock()} style={{ ...btn('#fff', '#FCD34D', '#B45309'), marginLeft: 'auto' }}><Lock size={13}/> Lock now</button>
        </div>
        {mode === 'draw' ? <SignaturePad onDone={saveSig} onCancel={() => setMode('view')}/> : (
          <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ width: 280, height: 110, border: '1px solid #E2E8F0', borderRadius: 10, background: showSig ? 'repeating-conic-gradient(#F8FAFC 0% 25%, #fff 0% 50%) 50% / 16px 16px' : '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative' }}>
              {!sig ? <span style={{ fontSize: 12, color: '#94A3B8' }}>No signature saved yet</span>
                : showSig ? <img src={sig} alt="My signature" style={{ maxWidth: 260, maxHeight: 96 }}/>
                : <span style={{ fontSize: 12.5, color: '#64748B', display: 'flex', alignItems: 'center', gap: 6 }}><EyeOff size={15}/> Signature hidden</span>}
              {sig && <button onClick={() => setShowSig(v => !v)} title={showSig ? 'Hide' : 'Show'} style={{ ...btn('#fff', '#CBD5E1', '#334155'), position: 'absolute', right: 6, bottom: 6, padding: '2px 7px', fontSize: 10.5 }}>{showSig ? <><EyeOff size={11}/> Hide</> : <><Eye size={11}/> Show</>}</button>}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button disabled={busy} onClick={() => setMode('draw')} style={btn('#4338CA', '#4338CA', '#fff')}><PenTool size={13}/> {sig ? 'Draw again' : 'Draw signature'}</button>
                <label style={{ ...btn('#fff', '#C7D2FE', '#4338CA'), cursor: busy ? 'default' : 'pointer' }}><Upload size={13}/> Upload image<input type="file" accept="image/png,image/jpeg" hidden onChange={e => { uploadSig(e.target.files?.[0]); e.target.value = ''; }}/></label>
                {sig && <button disabled={busy} onClick={removeSig} style={btn('#fff', '#FECACA', '#DC2626')}><Trash2 size={13}/> Remove</button>}
              </div>
              <div style={{ fontSize: 11.5, color: '#64748B' }}>{sigAt ? `Saved ${new Date(sigAt).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })} · only your login can use it` : 'Draw it, or upload a photo / scan of your signature on white paper (the white background is removed).'}</div>
            </div>
          </div>)}
        {/* "By" line under the signature */}
        <div style={{ marginTop: 14, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12.5, fontWeight: 700, color: '#334155', display: 'inline-flex', alignItems: 'center', gap: 5 }}><UserCheck size={14}/> "By" line</span>
          <input value={byDraft} onChange={e => setByDraft(e.target.value)} maxLength={80} placeholder={defaultBy}
            style={{ flex: '1 1 220px', maxWidth: 360, padding: '6px 10px', borderRadius: 8, border: '1px solid #CBD5E1', fontSize: 13 }}/>
          <button disabled={busy || byDraft.trim() === byLine} onClick={() => saveByLine(byDraft)} style={{ ...btn('#fff', '#C7D2FE', '#4338CA'), opacity: byDraft.trim() === byLine ? 0.5 : 1 }}><Save size={13}/> Save</button>
          {defaultBy && byDraft !== defaultBy && <button disabled={busy} onClick={() => { setByDraft(defaultBy); saveByLine(defaultBy); }} style={btn('#fff', '#CBD5E1', '#64748B')}>Reset</button>}
          <span style={{ fontSize: 11.5, color: '#94A3B8', flexBasis: '100%' }}>Placed with <b>+ By line</b>, e.g. "By E&amp;I - Deputy Manager". You can also edit it on the page for one document.</span>
        </div>
        {msg && <div style={{ marginTop: 10, fontSize: 12.5, color: /could not|first|no signature|cannot|protect|locked/i.test(msg) ? '#B91C1C' : '#15803D', fontWeight: 600 }}>{msg}</div>}
      </div>

      {/* Sign a PDF */}
      <div className="glass-card" style={card} ref={boxRef}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <div style={{ fontSize: 14, fontWeight: 800, color: '#1E293B' }}>2. Sign a PDF</div>
          <label style={{ ...btn('#fff', '#CBD5E1', '#334155'), cursor: 'pointer' }}><FileText size={13}/> {file ? 'Open another PDF' : 'Open PDF'}<input type="file" accept="application/pdf,.pdf" hidden onChange={e => { openPdf(e.target.files?.[0]); e.target.value = ''; }}/></label>
          {file && <span style={{ fontSize: 12, color: '#475569' }}><b>{file.name}</b> · {pages.length} page{pages.length === 1 ? '' : 's'}</span>}
          <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 5 }}>Date format
            <select value={dateFmt} onChange={e => setDateFmt(e.target.value)} style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 12 }}><option>dd/mm/yyyy</option><option>dd-MMM-yyyy</option><option>yyyy-mm-dd</option></select></label>
          <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 5 }} title="Letters of the date, By line and text — handwriting matches a hand signature">Writing style
            <select value={writeStyle} onChange={e => changeStyle(e.target.value as WriteStyle)} style={{ padding: '4px 6px', borderRadius: 6, border: '1px solid #CBD5E1', fontSize: 12 }}>{STYLE_ORDER.map(st => <option key={st} value={st}>{STYLES[st].label}</option>)}</select></label>
          <button disabled={busy || !items.length} onClick={download} style={{ ...btn('#15803D', '#15803D', '#fff'), marginLeft: 'auto', opacity: items.length ? 1 : 0.5 }}><Download size={13}/> {busy ? 'Working…' : 'Download signed PDF'}</button>
        </div>
        {loadErr && <div style={{ fontSize: 12.5, color: '#B91C1C', marginBottom: 8 }}>{loadErr}</div>}
        {!file ? (
          <label style={{ display: 'block', border: '2px dashed #CBD5E1', borderRadius: 12, padding: 34, textAlign: 'center', color: '#64748B', cursor: 'pointer' }}
            onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); openPdf(e.dataTransfer.files?.[0]); }}>
            <FileText size={28} style={{ display: 'inline-block' }}/><div style={{ fontWeight: 700, marginTop: 6 }}>Drop a PDF here or click to open</div>
            <div style={{ fontSize: 12 }}>Then use <b>+ Signature</b>, <b>+ Date</b> and <b>+ By line</b> on the page to sign; drag to move, drag the corner to resize.</div>
            <input type="file" accept="application/pdf,.pdf" hidden onChange={e => { openPdf(e.target.files?.[0]); e.target.value = ''; }}/>
          </label>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, background: '#E2E8F0', padding: '14px 0', borderRadius: 10 }}>
            {pages.map((p, n) => (
              <div key={n} style={{ width: p.w }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5, flexWrap: 'wrap' }}>
                  <span style={{ fontSize: 11.5, fontWeight: 800, color: '#334155' }}>Page {n + 1}</span>
                  <button onClick={() => add(n, 'sig')} style={btn('#EEF2FF', '#C7D2FE', '#4338CA')}><PenTool size={12}/> + Signature</button>
                  <button onClick={() => add(n, 'date')} style={btn('#fff', '#CBD5E1', '#334155')}><CalendarDays size={12}/> + Date</button>
                  <button onClick={() => add(n, 'text', true)} title={byLine || defaultBy} style={btn('#fff', '#CBD5E1', '#334155')}><UserCheck size={12}/> + By line</button>
                  <button onClick={() => add(n, 'text')} style={btn('#fff', '#CBD5E1', '#334155')}><Type size={12}/> + Text</button>
                </div>
                <div style={{ position: 'relative', width: p.w, height: p.h, boxShadow: '0 2px 10px rgba(0,0,0,.15)', background: '#fff' }}>
                  <img src={p.canvas} alt={`Page ${n + 1}`} draggable={false} onPointerDown={() => setSel('')} style={{ width: p.w, height: p.h, display: 'block', userSelect: 'none' }}/>
                  {items.filter(i => i.page === n).map(i => (
                    <div key={i.id} onPointerDown={e => drag(i.id, e, false)} title="Drag to move"
                      style={{ position: 'absolute', left: i.x, top: i.y, width: i.w, height: i.h, outline: sel === i.id ? '1.5px dashed #6366F1' : '1px dashed rgba(99,102,241,.45)', background: sel === i.id ? 'rgba(99,102,241,0.08)' : 'transparent', cursor: 'move', touchAction: 'none', zIndex: sel === i.id ? 2 : 1 }}>
                      {i.kind === 'sig' ? <img src={sig} alt="signature" draggable={false} style={{ width: '100%', height: '100%', pointerEvents: 'none' }}/>
                        : <svg width={i.w} height={i.h} style={{ display: 'block', overflow: 'visible', pointerEvents: 'none' }}>
                            <text x={0} y={i.h * baselineFrac(i.style || 'typed')} fontFamily={STYLES[i.style || 'typed'].family} fontSize={fontSizeFor(i.style || 'typed', i.h)} fill={colorHex(i.color, sigInk)} style={{ whiteSpace: 'pre' }}>{i.text}</text></svg>}
                      {sel === i.id && <div style={{ position: 'absolute', top: -22, left: 0, display: 'flex', gap: 3 }} onPointerDown={e => e.stopPropagation()}>
                        <button title="Remove" onClick={() => setItems(x => x.filter(y => y.id !== i.id))} style={{ ...btn('#fff', '#FECACA', '#DC2626'), padding: '1px 5px' }}><X size={11}/></button>
                        {i.kind !== 'sig' && <button title="Edit text" onClick={() => editText(i.id)} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '1px 5px' }}><Pencil size={11}/></button>}
                        {i.kind !== 'sig' && <button title="Letter style: handwriting / cursive / typed" onClick={() => cycleStyle(i.id)} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '1px 6px', fontSize: 10 }}>Aa {STYLES[i.style || 'typed'].label}</button>}
                        {i.kind !== 'sig' && <button title="Ink colour: same pen as the signature / blue / black" onClick={() => setItems(x => x.map(y => y.id === i.id ? { ...y, color: COLOR_NEXT[y.color || 'blue'] || 'blue' } : y))} style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '1px 6px', fontSize: 10 }}><span style={{ width: 8, height: 8, borderRadius: 4, background: colorHex(i.color, sigInk) }}/>{COLOR_LABEL[i.color || 'blue'] || 'Blue'}</button>}
                        {pages.length > 1 && <label style={{ ...btn('#fff', '#CBD5E1', '#334155'), padding: '1px 6px', fontSize: 10 }}><input type="checkbox" checked={!!i.allPages} onChange={e => setItems(x => x.map(y => y.id === i.id ? { ...y, allPages: e.target.checked } : y))} style={{ margin: 0 }}/> all pages</label>}
                      </div>}
                      {sel === i.id && <div onPointerDown={e => drag(i.id, e, true)} title="Drag to resize" style={{ position: 'absolute', right: -6, bottom: -6, width: 12, height: 12, background: '#6366F1', borderRadius: 3, cursor: 'nwse-resize', touchAction: 'none' }}/>}
                    </div>))}
                </div>
              </div>))}
          </div>)}
        {file && <div style={{ fontSize: 11.5, color: '#64748B', marginTop: 8 }}>Tip: click a box to show its buttons (remove, edit, letter style, ink colour, all pages). "Pen" ink uses the colour of your signature. "All pages" puts that item in the same place on every page (e.g. initials). The signed copy keeps the original pages unchanged — only your signature, date and text are added.</div>}
      </div>
      </>)}
    </div>
  );
}

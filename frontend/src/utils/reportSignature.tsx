import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { apiFetch } from './api';

// Report signature: before ANY report PDF is downloaded (every jsPDF .save() in the app) or a printable report
// opens, the user picks "Without signature" or "With my e-signature". The signature is the login's own one from
// e-Signature and is only given after the login password is entered (kept unlocked for 15 minutes, in memory only).

export interface ReportSig { image: string; name: string; byLine: string; ratio: number; date: string }
type Choice = { sign: ReportSig | null } | null;      // null = cancelled

let cached: { sig: Omit<ReportSig, 'date'>; until: number } | null = null;
const UNLOCK_MS = 15 * 60_000;
const today = () => new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

const imgRatio = (src: string) => new Promise<number>(res => {
  const i = new Image(); i.onload = () => res(i.naturalWidth && i.naturalHeight ? i.naturalWidth / i.naturalHeight : 3); i.onerror = () => res(3); i.src = src;
});

function Dialog({ title, done }: { title: string; done: (c: Choice) => void }) {
  const [step, setStep] = useState<'pick' | 'pw' | 'none'>('pick');
  const [pw, setPw] = useState(''); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const [name, setName] = useState('');

  const withSig = async () => {
    if (cached && cached.until > Date.now()) return done({ sign: { ...cached.sig, date: today() } });
    setBusy(true); setMsg('');
    try {
      const st: any = await apiFetch('/api/signature');
      setName(st?.name || '');
      setStep(st?.hasSignature ? 'pw' : 'none');
    } catch (e: any) { setMsg(e?.message || 'Could not check your signature'); }
    setBusy(false);
  };
  const unlock = async (ev?: React.FormEvent) => {
    ev?.preventDefault(); if (!pw) return;
    setBusy(true); setMsg('');
    try {
      const r: any = await apiFetch('/api/signature/unlock', { method: 'POST', body: JSON.stringify({ password: pw }) });
      if (!r?.signature) { setStep('none'); setBusy(false); return; }
      const sig = { image: r.signature, name: r.name || name, byLine: r.byLine || '', ratio: await imgRatio(r.signature) };
      cached = { sig, until: Date.now() + UNLOCK_MS };
      done({ sign: { ...sig, date: today() } });
    } catch (e: any) { setMsg(e?.message || 'Wrong password'); setBusy(false); }
  };

  const btn = (bg: string, bd: string, fg: string): React.CSSProperties => ({ padding: '9px 14px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: fg, fontSize: 13, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' });
  return (
    <div data-sigask style={{ position: 'fixed', inset: 0, zIndex: 100000, background: 'rgba(15,23,42,.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: 'Inter, system-ui, sans-serif' }}
      onMouseDown={e => { if (e.target === e.currentTarget && !busy) done(null); }}>
      <div style={{ background: '#fff', borderRadius: 14, width: 420, maxWidth: '100%', boxShadow: '0 20px 50px rgba(0,0,0,.25)', overflow: 'hidden' }}>
        <div style={{ padding: '16px 18px', borderBottom: '1px solid #E2E8F0' }}>
          <div style={{ fontSize: 15, fontWeight: 800, color: '#0F172A' }}>Download report</div>
          <div style={{ fontSize: 12, color: '#64748B', marginTop: 2, wordBreak: 'break-word' }}>{title}</div>
        </div>
        <div style={{ padding: 18, display: 'grid', gap: 10 }}>
          {step === 'pick' && <>
            <button data-sig="with" disabled={busy} onClick={withSig} style={{ ...btn('#1D4ED8', '#1D4ED8', '#fff'), textAlign: 'left' }}>
              ✍ With my e-signature<div style={{ fontSize: 11.5, fontWeight: 500, opacity: .85, marginTop: 2 }}>Your saved signature, name and today's date are added at the end of the report</div>
            </button>
            <button data-sig="without" disabled={busy} onClick={() => done({ sign: null })} style={{ ...btn('#fff', '#CBD5E1', '#1E293B'), textAlign: 'left' }}>
              Without signature<div style={{ fontSize: 11.5, fontWeight: 500, color: '#64748B', marginTop: 2 }}>Download the report as it is (sign by hand later)</div>
            </button>
          </>}
          {step === 'pw' && <form onSubmit={unlock} style={{ display: 'grid', gap: 10 }}>
            <div style={{ fontSize: 12.5, color: '#475569' }}>Enter your login password to use your signature. It stays unlocked for 15 minutes.</div>
            <input data-sig="pw" type="password" autoFocus value={pw} onChange={e => setPw(e.target.value)} placeholder="Login password" autoComplete="current-password"
              style={{ height: 38, padding: '0 12px', border: '1px solid #CBD5E1', borderRadius: 8, fontSize: 14, outline: 'none' }}/>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="submit" data-sig="unlock" disabled={busy || !pw} style={{ ...btn('#1D4ED8', '#1D4ED8', '#fff'), flex: 1, opacity: busy || !pw ? .6 : 1 }}>{busy ? 'Checking…' : 'Sign & download'}</button>
              <button type="button" onClick={() => { setStep('pick'); setMsg(''); }} style={btn('#fff', '#CBD5E1', '#334155')}>Back</button>
            </div>
          </form>}
          {step === 'none' && <div data-sig="nosig" style={{ display: 'grid', gap: 10 }}>
            <div style={{ fontSize: 12.5, color: '#92400E', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: 8, padding: '9px 11px' }}>
              You have no saved signature yet. Add it once in <a href="/signature" target="_blank" rel="noreferrer" style={{ color: '#1D4ED8', fontWeight: 700 }}>e-Signature</a> (draw it or upload a photo), then download again.</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => done({ sign: null })} style={{ ...btn('#fff', '#CBD5E1', '#1E293B'), flex: 1 }}>Download without signature</button>
              <button onClick={() => setStep('pick')} style={btn('#fff', '#CBD5E1', '#334155')}>Back</button>
            </div>
          </div>}
          {msg && <div style={{ fontSize: 12.5, color: '#B91C1C', fontWeight: 600 }}>{msg}</div>}
          <button data-sig="cancel" disabled={busy} onClick={() => done(null)} style={{ background: 'none', border: 'none', color: '#64748B', fontSize: 12.5, cursor: 'pointer', justifySelf: 'center' }}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** Ask "with / without signature". Resolves null when cancelled. */
export function askReportSignature(title = ''): Promise<Choice> {
  return new Promise(resolve => {
    const host = document.createElement('div'); document.body.appendChild(host);
    const root = createRoot(host);
    const done = (c: Choice) => { root.unmount(); host.remove(); resolve(c); };
    root.render(<Dialog title={title} done={done}/>);
  });
}

// ── jsPDF: put the signature block once — where the report asks (doc.__signAt), else at the end of the last page ──
export function stampPdf(doc: any, s: ReportSig) {
  const k = 72 / 25.4 / (doc.internal.scaleFactor || 72 / 25.4);          // mm → document units
  const mm = (v: number) => v * k;
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const n = doc.getNumberOfPages(); doc.setPage(n);
  const need = mm(36), bottom = H - mm(12);
  const t = doc.lastAutoTable;
  let y: number;
  const tEnd = t ? (t.startPageNumber ? t.startPageNumber + t.pageNumber - 1 : t.pageNumber) : 0;   // page where the last table ends
  const at = doc.__signAt;                                                 // the report chose its own place (page + y, in doc units)
  if (at && at.page >= 1 && at.page <= n && at.y + need <= bottom) { doc.setPage(at.page); y = at.y; }
  else {
    if (t?.finalY && tEnd === n) y = t.finalY + mm(8);                     // just below the last table
    else y = bottom - need;                                                // no table info: bottom of the page
    if (y + need > bottom) { doc.addPage(); y = mm(20); }
  }
  const bw = mm(70), x = W - mm(14) - bw;
  let iw = mm(50), ih = iw / (s.ratio || 3); if (ih > mm(16)) { ih = mm(16); iw = ih * (s.ratio || 3); }
  try { doc.addImage(s.image, 'PNG', x + (bw - iw) / 2, y, iw, ih, undefined, 'FAST'); } catch { /* bad image: still write the name */ }
  const ly = y + mm(17);
  doc.setDrawColor(100, 116, 139); doc.setLineWidth(mm(0.3)); doc.line(x, ly, x + bw, ly);
  doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
  doc.text(String(s.name || ''), x + bw / 2, ly + mm(4.5), { align: 'center', maxWidth: bw });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(71, 85, 105);
  if (s.byLine) doc.text(String(s.byLine), x + bw / 2, ly + mm(8.5), { align: 'center', maxWidth: bw });
  doc.text(`Signed electronically · ${s.date}`, x + bw / 2, ly + mm(s.byLine ? 12.5 : 8.5), { align: 'center', maxWidth: bw });
}

/** Every jsPDF doc.save(name) asks first. A doc can opt out with doc.__noSignAsk = true (e.g. it is already signed). */
export function installReportSignature(jsPDF: any) {
  if (!jsPDF?.API || jsPDF.API.__sigAsk) return;
  jsPDF.API.__sigAsk = true;
  jsPDF.API.save = function (this: any, filename?: string) {
    const doc = this, name = filename || 'report.pdf';
    const download = () => {
      const url = URL.createObjectURL(doc.output('blob'));
      const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };
    if (doc.__noSignAsk) { download(); return Promise.resolve(); }
    return askReportSignature(name).then(c => {
      if (!c) return;
      if (c.sign) stampPdf(doc, c.sign);
      download();
    });
  };
}

// ── Printable HTML reports (opened in a new window) ───────────────────────────
const esc = (v: string) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export const signatureHtml = (s: ReportSig) => `<div style="display:flex;justify-content:flex-end;margin-top:24px;page-break-inside:avoid">
  <div style="width:240px;text-align:center;font-family:Arial,sans-serif"><img src="${s.image}" alt="signature" style="max-width:190px;max-height:62px"/>
  <div style="border-top:1px solid #475569;margin-top:2px;padding-top:3px;font-size:10pt;font-weight:bold;color:#0F172A">${esc(s.name)}</div>
  ${s.byLine ? `<div style="font-size:9pt;color:#475569">${esc(s.byLine)}</div>` : ''}<div style="font-size:8.5pt;color:#475569">Signed electronically · ${esc(s.date)}</div></div></div>`;

/** Ask, then open the printable report in a new window (with the signature block added when chosen). */
export async function printReport(html: string, title = 'Printable report') {
  const c = await askReportSignature(title);
  if (!c) return;
  let out = html;
  if (c.sign) {
    const block = signatureHtml(c.sign);
    const at = out.search(/<div class="sig"/i) >= 0 ? out.search(/<div class="sig"/i) : out.search(/<script[^>]*>[^<]*print\(/i) >= 0 ? out.search(/<script[^>]*>[^<]*print\(/i) : out.search(/<\/body>/i);
    out = at >= 0 ? out.slice(0, at) + block + out.slice(at) : out + block;
  }
  const w = window.open('', '_blank'); if (!w) { alert('Allow pop-ups for this site to print the report.'); return; }
  w.document.write(out); w.document.close();
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import * as XLSX from 'xlsx';
import { ShieldCheck, Package, HardHat, ClipboardCheck, History, Plus, PackagePlus, ClipboardList, FileText, Download, Upload, Wand2, Search, X, Check, Undo2, Printer, Eye, Pencil, Trash2, Camera, ImageOff, AlertTriangle, RotateCcw, ExternalLink } from 'lucide-react';
import { apiFetch } from '../utils/api';
import { shrinkImageDataUrl } from '../utils/image';
import { useAuth } from '../context/AuthContext';
import { useEmployees } from '../context/EmployeeContext';
import { printReport } from '../utils/reportSignature';
import { SPARE_USE_AREAS } from '../config/spares';
import { RFQ_DEFAULT_FROM, RFQ_DEFAULT_EMAIL, RFQ_DEFAULT_PHONE, RFQ_DEFAULT_DEADLINE, toRfqUnit } from '../config/rfq';
import { SAFETY_CATEGORIES, SAFETY_UNITS, SAFETY_PURPOSES, guessSafetyCat, itemStatus, isLow, standardPhoto, type SafetyItem, type SafetyTxn, type SafetySlip } from '../config/safety';
import type { PpeItem, PpeIndividual, PpeStockTxn } from '../config/ppe';

// Safety → Safety Stock: electrical safety components (LOTO devices, testers, earthing kits …) and the PPE store in one place.
// Stock is kept as a record of movements; issue slips need Manager / Deputy approval; items at the re-order level go to an RFQ.

type Tab = 'items' | 'ppe' | 'slips' | 'ledger';
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => iso(new Date());
const fmtD = (s?: string) => { if (!s) return '—'; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };
const fmtDT = (s?: string) => { if (!s) return ''; const d = new Date(s); return isNaN(d.getTime()) ? s : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const nameOnly = (s: string) => (s || '').replace(/\s*\(.*\)$/, '');
const aed = (n: number) => `AED ${(Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);

const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '7px 9px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
const num: React.CSSProperties = { width: 70, padding: '5px 4px', fontSize: 13, textAlign: 'center', border: '1px solid #CBD5E1', borderRadius: 6, background: '#fff' };
const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' });
const B = { blue: btn('#2563EB', '#2563EB', '#fff'), green: btn('#16A34A', '#16A34A', '#fff'), red: btn('#fff', '#FCA5A5', '#B91C1C'), plain: btn('#fff', '#CBD5E1', '#334155'), amber: btn('#FFFBEB', '#FCD34D', '#B45309'), indigo: btn('#4F46E5', '#4F46E5', '#fff') };
const chip = (t: string, bg: string, c: string) => <span style={{ padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: bg, color: c, whiteSpace: 'nowrap' }}>{t}</span>;
const SLIP_ST: Record<string, [string, string]> = { 'Pending approval': ['#FEF3C7', '#B45309'], Pending: ['#FEF3C7', '#B45309'], Issued: ['#DBEAFE', '#1D4ED8'], Approved: ['#DBEAFE', '#1D4ED8'], 'Handed over': ['#DCFCE7', '#15803D'], 'Partly returned': ['#E0E7FF', '#4338CA'], Returned: ['#DCFCE7', '#15803D'], Rejected: ['#FEE2E2', '#B91C1C'], Cancelled: ['#F1F5F9', '#64748B'] };
const KIND: Record<string, [string, string]> = { Opening: ['#F1F5F9', '#475569'], Receipt: ['#DCFCE7', '#15803D'], Issue: ['#DBEAFE', '#1D4ED8'], Return: ['#E0E7FF', '#4338CA'], Adjustment: ['#FEF3C7', '#B45309'] };

// ── item photos: the item's own photo (Manager / Deputy) or the standard photo of its model no. ──
const photoCache = new Map<string, Promise<string>>();
function usePhoto(i: SafetyItem): string {
  const std = standardPhoto(i.modelNo), key = `${i.id}|${i.photoAt || ''}`;
  const [own, setOwn] = useState('');
  useEffect(() => {
    if (!i.hasPhoto) { setOwn(''); return; }
    let live = true;
    if (!photoCache.has(key)) photoCache.set(key, apiFetch(`/api/safety-stock/items/${i.id}/photo`).then((r: any) => r?.photo || '').catch(() => ''));
    photoCache.get(key)!.then(p => { if (live) setOwn(p); });
    return () => { live = false; };
  }, [key, i.hasPhoto]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (i.hasPhoto && own) || std;
}
function Thumb({ item, size = 40 }: { item: SafetyItem; size?: number }) {
  const src = usePhoto(item);
  return <span style={{ width: size, height: size, flex: `0 0 ${size}px`, borderRadius: 7, border: '1px solid #E2E8F0', background: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
    {src ? <img src={src} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'contain' }}/> : <ImageOff size={size * 0.4} color="#CBD5E1"/>}</span>;
}
// Click an item → its photo, to check the right device before issuing / receiving
function PhotoView({ item: i, canEdit, busy, onClose, onRecord, onSave }: { item: SafetyItem; canEdit: boolean; busy: boolean; onClose: () => void; onRecord: () => void; onSave: (photo: string) => void }) {
  const src = usePhoto(i), fileRef = useRef<HTMLInputElement>(null), [st, bg, c] = itemStatus(i);
  const pick = (f?: File) => { if (!f) return; const r = new FileReader();
    r.onload = async () => { const small = await shrinkImageDataUrl(String(r.result || ''), 640, 0.8); if (small.length > 400000) return toast.error('The picture is too large — use a smaller one'); onSave(small); };
    r.readAsDataURL(f); };
  return (
    <Modal title={i.name} sub={`${i.code} · ${[i.brand, i.modelNo].filter(Boolean).join(' · ') || i.category}`} width={560} onClose={onClose}
      footer={<>{canEdit && <><input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} data-photo-file onChange={e => { pick(e.target.files?.[0]); e.target.value = ''; }}/>
        <button style={{ ...B.plain, marginRight: 'auto' }} disabled={busy} onClick={() => fileRef.current?.click()}><Camera size={13}/>{src ? 'Change photo' : 'Add photo'}</button>
        {i.hasPhoto && <button style={B.red} disabled={busy} onClick={() => confirm('Remove the photo added for this item?') && onSave('')}><Trash2 size={13}/>Remove photo</button>}</>}
        <button style={B.plain} onClick={onRecord}><Eye size={13}/>Full record</button><button style={B.blue} onClick={onClose}>Close</button></>}>
      <div data-photo-view style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', minHeight: 220, padding: 10 }}>
        {src ? <img src={src} alt={i.name} data-photo-img style={{ maxWidth: '100%', maxHeight: '55vh', objectFit: 'contain' }}/>
          : <div style={{ textAlign: 'center', color: '#94A3B8', fontSize: 13 }}><ImageOff size={34}/><div style={{ marginTop: 6 }}>No photo yet{canEdit ? ' — use “Add photo” (a phone opens the camera)' : ''}</div></div>}
      </div>
      <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', marginTop: 10, fontSize: 12, color: '#475569' }}>
        <span>In stock: <b style={{ color: c }}>{i.stock} {i.unit}</b> {chip(st, bg, c)}</span>{i.location && <span>Location: <b>{i.location}</b></span>}
        <span style={{ color: '#94A3B8' }}>{i.hasPhoto ? 'Photo added by the store' : src ? 'Photo from the supplier quotation' : ''}</span>
      </div>
    </Modal>
  );
}

function Modal({ title, sub, width = 640, onClose, children, footer }: { title: string; sub?: string; width?: number; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="glass-card" data-modal onClick={e => e.stopPropagation()} style={{ width: `min(${width}px, 95vw)`, padding: 20, maxHeight: '92vh', overflowY: 'auto', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', marginBottom: 12, gap: 8 }}>
          <div><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>{title}</div>{sub && <div style={{ fontSize: 12, color: '#64748B', marginTop: 2 }}>{sub}</div>}</div>
          <button onClick={onClose} aria-label="Close" style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button></div>
        {children}
        {footer && <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>{footer}</div>}
      </div>
    </div>
  );
}
const Field = ({ label, span, children }: { label: string; span?: boolean; children: React.ReactNode }) => <label style={span ? { gridColumn: '1 / -1' } : undefined}><span style={lbl}>{label}</span>{children}</label>;
const grid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 10 };

// one combined row for the approvals tracker (safety issue slip or employee PPE request)
type TrackRow = { key: string; src: 'Safety' | 'PPE'; no: string; date: string; who: string; forWhom: string; what: string; why: string; status: string; group: 'waiting' | 'approved' | 'closed' | 'rejected'; slip?: SafetySlip; ppe?: PpeIndividual };

export default function SafetyStock() {
  const { user } = useAuth();
  const { employees } = useEmployees();
  const navigate = useNavigate();
  const isManager = user?.role === 'manager' || user?.role === 'deputy_manager';
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => (['items', 'ppe', 'slips', 'ledger'].includes(params.get('tab') || '') ? params.get('tab') as Tab : 'items'));
  const [items, setItems] = useState<SafetyItem[]>([]);
  const [txns, setTxns] = useState<SafetyTxn[]>([]);
  const [slips, setSlips] = useState<SafetySlip[]>([]);
  const [ppeItems, setPpeItems] = useState<PpeItem[]>([]);
  const [ppeTxns, setPpeTxns] = useState<PpeStockTxn[]>([]);
  const [ppeReqs, setPpeReqs] = useState<PpeIndividual[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [q, setQ] = useState(params.get('q') || '');
  const [cat, setCat] = useState('');
  const [lowOnly, setLowOnly] = useState(params.get('low') === '1');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [ppeSel, setPpeSel] = useState<Set<string>>(new Set());
  const [trackF, setTrackF] = useState<'waiting' | 'approved' | 'closed' | 'rejected' | 'all'>(params.get('q') ? 'all' : 'waiting');
  const [srcF, setSrcF] = useState<'' | 'Safety' | 'PPE'>('');
  const [ledF, setLedF] = useState<'' | 'Safety' | 'PPE'>('');
  const [busy, setBusy] = useState(false);
  // dialogs
  const [edit, setEdit] = useState<Partial<SafetyItem> & { openingStock?: number } | null>(null);
  const [view, setView] = useState<SafetyItem | null>(null);
  const [photoOf, setPhotoOf] = useState<SafetyItem | null>(null);
  // deleting an item: the Manager / Deputy Manager themselves (not a module access level)
  const realManager = ['manager', 'deputy_manager'].includes(user?.baseRole || user?.role || '');
  const [rcv, setRcv] = useState<string[] | null>(null);
  const [adj, setAdj] = useState(false);
  const [slipNew, setSlipNew] = useState<string[] | null>(null);
  const [approve, setApprove] = useState<SafetySlip | null>(null);
  const [ret, setRet] = useState<SafetySlip | null>(null);
  const [rfq, setRfq] = useState<{ kind: 'safety' | 'ppe'; ids: string[] } | null>(null);
  const [open, setOpen] = useState<string>('');
  const fileRef = useRef<HTMLInputElement>(null);
  const priceFileRef = useRef<HTMLInputElement>(null);
  // price list upload: preview first (rows matched to items), then save
  const [prices, setPrices] = useState<{ ref: string; rows: { code: string; modelNo: string; name: string; unitPrice: string; item?: SafetyItem }[] } | null>(null);

  const load = async () => {
    setError('');
    try {
      const [a, b, c] = await Promise.all([apiFetch('/api/safety-stock/items'), apiFetch('/api/safety-stock/txns'), apiFetch('/api/safety-stock/slips')]);
      setItems(a); setTxns(b); setSlips(c);
      const [d, e, f] = await Promise.all([apiFetch('/api/ppe/items').catch(() => []), apiFetch('/api/ppe/stock').catch(() => []), apiFetch('/api/ppe/individual').catch(() => [])]);
      setPpeItems(d); setPpeTxns(e); setPpeReqs(f);
    } catch (e: any) { setError(e.message || 'Could not load the safety stock'); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);
  useEffect(() => {   // deep links from notifications: ?tab=slips&q=SS-2026-001 · ?tab=items&low=1
    const t = params.get('tab'); if (!t && !params.get('q') && !params.get('low')) return;
    if (t && ['items', 'ppe', 'slips', 'ledger'].includes(t)) setTab(t as Tab);
    if (params.get('q')) { setQ(params.get('q') || ''); setTrackF('all'); }
    if (params.get('low') === '1') setLowOnly(true);
    setParams({}, { replace: true });
  }, [params]);   // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<any>, ok: string) => { setBusy(true); try { await fn(); toast.success(ok); await load(); return true; } catch (e: any) { toast.error(e.message); return false; } finally { setBusy(false); } };
  const post = (url: string, body: any) => apiFetch(url, { method: 'POST', body: JSON.stringify(body) });

  // ── PPE balances (by item) ──
  const ppeStock = useMemo(() => {
    const bal = new Map<string, number>(); ppeTxns.forEach(t => { if (t.itemId) bal.set(t.itemId, (bal.get(t.itemId) || 0) + t.qty); });
    return ppeItems.filter(i => i.active !== false).map(i => ({ ...i, stock: bal.get(i.id) || 0, minStock: Number(i.minStock) || 0, rfqNo: (i as any).rfqNo || '' }));
  }, [ppeItems, ppeTxns]);

  // ── KPIs ──
  const active = items.filter(i => i.active !== false);
  const lowSafety = active.filter(isLow), lowPpe = ppeStock.filter(isLow);
  const waitingSlips = slips.filter(s => s.status === 'Pending approval'), waitingPpe = ppeReqs.filter(r => r.status === 'Pending');
  const outWithPeople = active.reduce((s, i) => s + (i.withPeople || 0), 0);
  const month = todayIso().slice(0, 7);
  const issuedValue = txns.filter(t => t.kind === 'Issue' && (t.date || '').startsWith(month)).reduce((s, t) => s - t.qty * (t.unitPrice || 0), 0)
    + txns.filter(t => t.kind === 'Return' && (t.date || '').startsWith(month)).reduce((s, t) => s - t.qty * (t.unitPrice || 0), 0);
  const tile = (label: string, value: string, sub: string, color: string, onClick?: () => void) => (
    <div className="glass-card" onClick={onClick} style={{ padding: '12px 14px', cursor: onClick ? 'pointer' : 'default', minWidth: 0 }}>
      <div style={{ fontSize: 11, color: '#64748B', fontWeight: 700 }}>{label}</div>
      <div style={{ fontSize: 22, fontWeight: 800, color, lineHeight: 1.2 }}>{value}</div>
      <div style={{ fontSize: 11, color: '#94A3B8' }}>{sub}</div>
    </div>
  );

  // ── filtered safety items ──
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter(i => (!cat || i.category === cat) && (!lowOnly || isLow(i) || i.stock <= 0)
      && (!s || [i.code, i.name, i.brand, i.modelNo, i.category, i.location, i.rfqNo].some(x => String(x || '').toLowerCase().includes(s))));
  }, [items, q, cat, lowOnly]);

  // ── combined approvals tracker ──
  const track: TrackRow[] = useMemo(() => {
    const a: TrackRow[] = slips.map(s => ({ key: `s:${s.id}`, src: 'Safety', no: s.slipNo, date: s.createdAt, who: nameOnly(s.requestedBy), forWhom: s.issuedToName,
      what: s.lines.map(l => `${l.qty} ${l.unit} ${l.name}`).join(', '), why: [s.purpose, s.equipment, s.area, s.permitNo && `permit ${s.permitNo}`].filter(Boolean).join(' · '), status: s.status,
      group: s.status === 'Pending approval' ? 'waiting' : s.status === 'Rejected' ? 'rejected' : s.status === 'Issued' || s.status === 'Partly returned' ? 'approved' : 'closed', slip: s }));
    const b: TrackRow[] = ppeReqs.map(r => ({ key: `p:${r.id}`, src: 'PPE', no: r.reqNo, date: r.createdAt, who: nameOnly(r.raisedBy), forWhom: r.empName,
      what: r.items.map(i => `${i.qty} ${i.unit} ${i.name}${i.size ? ` (${i.size})` : ''}`).join(', '), why: [r.reason, r.details, r.neededBy && `needed by ${fmtD(r.neededBy)}`].filter(Boolean).join(' · '), status: r.status,
      group: r.status === 'Pending' ? 'waiting' : r.status === 'Rejected' ? 'rejected' : r.status === 'Approved' ? 'approved' : 'closed', ppe: r }));
    return [...a, ...b].sort((x, y) => String(y.date).localeCompare(String(x.date)));
  }, [slips, ppeReqs]);
  const trackShown = track.filter(r => (trackF === 'all' || r.group === trackF) && (!srcF || r.src === srcF)
    && (!q.trim() || [r.no, r.who, r.forWhom, r.what, r.why].some(x => String(x || '').toLowerCase().includes(q.trim().toLowerCase()))));
  const count = (g: string) => track.filter(r => (g === 'all' || r.group === g) && (!srcF || r.src === srcF)).length;

  // ── stock record (both stores) ──
  const ledger = useMemo(() => [
    ...txns.map(t => ({ src: 'Safety' as const, id: t.id, groupId: t.groupId, no: t.txnNo, date: t.date, kind: t.kind, code: t.code, name: t.name, unit: t.unit, qty: t.qty, price: t.unitPrice, ref: [t.refNo, t.rfqNo && `RFQ ${t.rfqNo}`].filter(Boolean).join(' · '), party: t.party || t.supplier, remarks: t.remarks, by: nameOnly(t.by), after: t.stockAfter, at: t.createdAt, slip: t.refType === 'slip' })),
    ...ppeTxns.map(t => ({ src: 'PPE' as const, id: t.id, groupId: t.groupId, no: t.txnNo, date: t.date, kind: t.kind, code: '', name: `${t.name}${t.size ? ` (${t.size})` : ''}`, unit: t.unit, qty: t.qty, price: 0, ref: t.refNo, party: t.party, remarks: [t.source, t.remarks].filter(Boolean).join(' · '), by: nameOnly(t.by), after: null as number | null, at: t.createdAt, slip: true })),
  ].filter(r => (!ledF || r.src === ledF) && (!q.trim() || [r.no, r.code, r.name, r.ref, r.party, r.remarks].some(x => String(x || '').toLowerCase().includes(q.trim().toLowerCase()))))
    .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.at).localeCompare(String(a.at))), [txns, ppeTxns, ledF, q]);

  // ── actions ──
  const saveItem = async () => {
    if (!edit) return;
    if (!String(edit.name || '').trim()) return toast.error('Enter the item description');
    const body = { name: edit.name, category: edit.category, brand: edit.brand, modelNo: edit.modelNo, hsCode: edit.hsCode, unit: edit.unit, unitPrice: Number(edit.unitPrice) || 0, minStock: Number(edit.minStock) || 0,
      returnable: !!edit.returnable, location: edit.location, supplier: edit.supplier, remarks: edit.remarks, active: edit.active !== false, ...(edit.id ? {} : { openingStock: Number(edit.openingStock) || 0 }) };
    if (await run(() => edit.id ? apiFetch(`/api/safety-stock/items/${edit.id}`, { method: 'PUT', body: JSON.stringify(body) }) : post('/api/safety-stock/items', body), edit.id ? 'Item updated' : 'Item added')) setEdit(null);
  };
  const delItem = async (i: SafetyItem) => {
    const moved = !!i.lastMove;
    const reason = prompt(`Delete ${i.code} — ${i.name}?${moved ? '\nIts stock record stays in Stock entries as history.' : ''}\n\nReason for deleting:`);
    if (reason === null) return; if (moved && !reason.trim()) return toast.error('Give the reason for deleting');
    if (await run(() => apiFetch(`/api/safety-stock/items/${i.id}`, { method: 'DELETE', body: JSON.stringify({ reason: reason.trim() }) }), 'Item deleted')) { setView(null); setPhotoOf(null); }
  };
  const savePhoto = async (i: SafetyItem, photo: string) => {
    if (await run(() => apiFetch(`/api/safety-stock/items/${i.id}/photo`, { method: 'PUT', body: JSON.stringify({ photo }) }), photo ? 'Photo saved' : 'Photo removed'))
      setPhotoOf(p => p && { ...p, hasPhoto: !!photo, photoAt: new Date().toISOString() });
  };
  const loadStandard = async () => {
    if (!confirm('Load the standard electrical safety list (LOTO padlocks, tags, breaker lockouts, hasps, cable lockouts, testers, earthing kit …)? Items already in the list are skipped.')) return;
    setBusy(true);
    try { const r = await post('/api/safety-stock/items/import', { standard: true }); toast.success(`${r.added} item(s) added${r.skipped ? `, ${r.skipped} already in the list` : ''}`); await load(); } catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const exportItems = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(shown.map(i => ({ Code: i.code, Description: i.name, Category: i.category, Brand: i.brand, 'Model no.': i.modelNo, 'HS code': i.hsCode, Unit: i.unit,
      'In stock': i.stock, 'Waiting approval': i.reserved, 'With people (returnable)': i.withPeople, 'Re-order level': i.minStock, Status: itemStatus(i)[0], 'Unit price': i.unitPrice, Value: i.value,
      Returnable: i.returnable ? 'Yes' : 'No', Location: i.location, Supplier: i.supplier, RFQ: i.rfqNo, 'Last movement': i.lastMove, Remarks: i.remarks }))), 'Safety stock');
    XLSX.writeFile(wb, `Electrical-safety-stock-${todayIso()}.xlsx`);
  };
  // Price list (Excel): the same layout is used to download the current prices and to upload new ones
  const exportPriceList = () => {
    const list = [...items].filter(i => i.active !== false).sort((a, b) => a.code.localeCompare(b.code));
    const rows: any[] = list.map((i, n) => ({ 'Sl. No.': n + 1, Code: i.code, Description: i.name, Brand: i.brand, 'Model no.': i.modelNo, Unit: i.unit, 'Unit price (AED)': i.unitPrice || '', 'In stock': i.stock, 'Value (AED)': i.value || '', 'Price ref': i.priceRef || '' }));
    const sub = list.reduce((t, i) => t + (Number(i.value) || 0), 0), r2 = (n: number) => Math.round(n * 100) / 100;
    rows.push({}, { Description: 'Stock value — sub total', 'Value (AED)': r2(sub) }, { Description: 'VAT 5%', 'Value (AED)': r2(sub * 0.05) }, { Description: 'Total', 'Value (AED)': r2(sub * 1.05) });
    const wb = XLSX.utils.book_new(), ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [6, 18, 60, 12, 18, 7, 14, 9, 12, 14].map(w => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, 'Price list'); XLSX.writeFile(wb, `Electrical-safety-price-list-${todayIso()}.xlsx`);
  };
  const readPriceList = async (f: File) => {
    try {
      const wb = XLSX.read(await f.arrayBuffer()); const raw: any[] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      const pick = (r: any, ...keys: string[]) => { const k = Object.keys(r).find(x => keys.includes(x.trim().toLowerCase())); return k ? String(r[k]).trim() : ''; };
      const norm = (x: string) => String(x || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const rows = raw.map(r => ({ code: pick(r, 'code', 'item code'), modelNo: pick(r, 'model no.', 'model no', 'model', 'model number'), name: pick(r, 'description', 'item', 'item description', 'name'),
        unitPrice: pick(r, 'unit price (aed)', 'unit price (aed).', 'unit price', 'price', 'rate') }))
        .filter(r => r.unitPrice !== '' && (r.code || r.modelNo || r.name))
        .map(r => ({ ...r, item: (r.code && items.find(i => norm(i.code) === norm(r.code))) || (r.modelNo && items.find(i => i.modelNo && norm(i.modelNo) === norm(r.modelNo))) || (r.name ? items.find(i => norm(i.name) === norm(r.name)) : undefined) || undefined }));
      if (!rows.length) toast.error('No prices found — the sheet needs a "Unit price" column and a Code, Model no. or Description column');
      else setPrices({ ref: raw.map(r => pick(r, 'price ref', 'quotation ref', 'quotation', 'ref')).find(Boolean) || '', rows });
    } catch (e: any) { toast.error(e?.message || 'Could not read the file'); }
    if (priceFileRef.current) priceFileRef.current.value = '';
  };
  const savePrices = async () => {
    if (!prices) return;
    setBusy(true);
    try { const r = await post('/api/safety-stock/prices', { ref: prices.ref.trim(), rows: prices.rows.filter(x => x.item).map(({ item, ...x }) => ({ ...x, code: item!.code })) });
      toast.success(`Prices updated for ${r.updated} item(s)${r.notFound?.length ? ` · ${r.notFound.length} not found` : ''}`); setPrices(null); await load(); }
    catch (e: any) { toast.error(e.message); }
    setBusy(false);
  };
  const importExcel = async (f: File) => {
    try {
      const wb = XLSX.read(await f.arrayBuffer()); const raw: any[] = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      const pick = (r: any, ...keys: string[]) => { const k = Object.keys(r).find(x => keys.some(y => x.trim().toLowerCase() === y)); return k ? r[k] : ''; };
      const rows = raw.map(r => { const name = String(pick(r, 'description', 'item', 'item description', 'name')).trim();
        return { name, category: guessSafetyCat(String(pick(r, 'category')), name), brand: pick(r, 'brand', 'make'), modelNo: String(pick(r, 'model no.', 'model no', 'model', 'part no')), hsCode: String(pick(r, 'hs code', 'hs')),
          unit: pick(r, 'unit') || 'Nos', unitPrice: Number(pick(r, 'unit price', 'unit price (aed)', 'price')) || 0, minStock: Number(pick(r, 're-order level', 'min stock', 'minimum')) || 0,
          openingStock: Number(pick(r, 'opening stock', 'in stock', 'qty', 'stock')) || 0, returnable: /^y/i.test(String(pick(r, 'returnable'))), location: pick(r, 'location'), supplier: pick(r, 'supplier'), remarks: pick(r, 'remarks') }; })
        .filter(r => r.name);
      if (!rows.length) return toast.error('No rows found — the sheet needs a "Description" column');
      if (!confirm(`Import ${rows.length} item(s)? Items already in the list (same description + model no.) are skipped.`)) return;
      setBusy(true); const r = await post('/api/safety-stock/items/import', { rows }); toast.success(`${r.added} added, ${r.skipped} skipped`); await load();
    } catch (e: any) { toast.error(e.message || 'Could not read the file'); }
    setBusy(false); if (fileRef.current) fileRef.current.value = '';
  };
  const reject = async (s: SafetySlip) => { const reason = prompt(`Reject ${s.slipNo} — reason:`); if (!reason?.trim()) return; await run(() => post(`/api/safety-stock/slips/${s.id}/reject`, { reason }), `${s.slipNo} rejected`); };
  const withdraw = async (s: SafetySlip) => { if (!confirm(`Withdraw ${s.slipNo}?`)) return; await run(() => post(`/api/safety-stock/slips/${s.id}/withdraw`, {}), `${s.slipNo} withdrawn`); };
  const cancel = async (s: SafetySlip) => { const reason = prompt(`Cancel ${s.slipNo} — what is still out goes back to stock. Reason:`); if (!reason?.trim()) return; await run(() => post(`/api/safety-stock/slips/${s.id}/cancel`, { reason }), `${s.slipNo} cancelled`); };
  const ppeDecide = async (r: PpeIndividual, decision: 'Approved' | 'Rejected') => {
    const comment = decision === 'Rejected' ? prompt(`Reject ${r.reqNo} — reason:`) : '';
    if (decision === 'Rejected' && !comment?.trim()) return;
    await run(() => post(`/api/ppe/individual/${r.id}/decision`, { decision, comment }), `${r.reqNo} ${decision.toLowerCase()}`);
  };
  const ppeHandover = async (r: PpeIndividual) => { if (!confirm(`Hand over ${r.reqNo} to ${r.empName}? The PPE leaves the store now.`)) return; await run(() => post(`/api/ppe/individual/${r.id}/handover`, { date: todayIso() }), `${r.reqNo} handed over`); };
  const undo = async (groupId: string, no: string) => { if (!confirm(`Remove stock entry ${no} (all its lines)?`)) return; await run(() => apiFetch(`/api/safety-stock/txns/${groupId}`, { method: 'DELETE' }), `${no} removed`); };
  const setPpeMin = async (id: string, v: string) => { const n = Math.max(0, Math.floor(Number(v) || 0)); await run(() => apiFetch(`/api/ppe/items/${id}`, { method: 'PUT', body: JSON.stringify({ minStock: n }) }), 'Re-order level saved'); };

  const printSlip = (s: SafetySlip) => {
    const rows = s.lines.map((l, n) => `<tr><td>${n + 1}</td><td>${esc(l.code)}</td><td>${esc(l.name)}</td><td style="text-align:center">${l.qty} ${esc(l.unit)}</td><td style="text-align:center">${l.returnable ? 'Yes' : 'No'}</td><td style="text-align:center">${l.returnedQty || 0}</td></tr>`).join('');
    const kv = (k: string, v: any) => `<tr><th>${k}</th><td>${esc(v) || '&nbsp;'}</td></tr>`;
    const html = `<html><head><title>${esc(s.slipNo)}</title><style>body{font-family:Arial,sans-serif;font-size:11pt;margin:24px;color:#111} h2{margin:6px 0 2px} .sub{color:#555;font-size:10pt;margin-bottom:12px}
      table{width:100%;border-collapse:collapse;margin-bottom:12px} th,td{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top} th{background:#f1f5f9} .kv th{width:28%}
      .sig{display:flex;gap:20px;margin-top:40px} .sig div{flex:1;border-top:1px solid #333;padding-top:4px;font-size:10pt;text-align:center}</style></head><body>
      <img src="${window.location.origin}/logo.svg" style="height:40px" onerror="this.style.display='none'"/>
      <h2>Electrical Safety Issue Slip — ${esc(s.slipNo)}</h2><div class="sub">E&amp;I Department · ${fmtD(s.date)} · Status: ${esc(s.status)}</div>
      <table><thead><tr><th>#</th><th>Code</th><th>Item</th><th>Qty</th><th>Returnable</th><th>Returned</th></tr></thead><tbody>${rows}</tbody></table>
      <table class="kv">${kv('Issued to', `${s.issuedToName}${s.issuedToEmpId ? ` (${s.issuedToEmpId})` : ''}`)}${kv('Area / equipment', [s.area, s.equipment].filter(Boolean).join(' · '))}${kv('Purpose', s.purpose)}
      ${kv('Work permit / LOTO no.', s.permitNo)}${kv('Return by', s.returnBy ? fmtD(s.returnBy) : '')}${kv('Remarks', s.remarks)}${kv('Requested by', nameOnly(s.requestedBy))}${kv('Approved by', s.decidedBy ? `${nameOnly(s.decidedBy)} · ${fmtDT(s.decidedAt)}` : '')}</table>
      <div class="sig"><div>Issued by (store)</div><div>Received by</div><div>Approved by</div></div>
      <script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
    printReport(html, `Safety issue slip ${s.slipNo}`);
  };
  const exportTracker = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(trackShown.map(r => ({ Type: r.src === 'Safety' ? 'Electrical safety slip' : 'PPE request', 'No.': r.no, Date: fmtD(r.date), 'Raised by': r.who, For: r.forWhom, Items: r.what, 'Purpose / reason': r.why, Status: r.status,
      'Decided by': nameOnly(r.slip?.decidedBy || r.ppe?.decidedBy || ''), Comment: r.slip?.decisionComment || r.ppe?.decisionComment || '' }))), 'Requests');
    XLSX.writeFile(wb, `Safety-requests-${todayIso()}.xlsx`);
  };
  const exportLedger = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ledger.map(r => ({ Store: r.src === 'Safety' ? 'Electrical safety' : 'PPE', Date: r.date, 'Entry no.': r.no, Type: r.kind, Code: r.code, Item: r.name, Qty: r.qty, Unit: r.unit, 'Unit price': r.price || '', Reference: r.ref, 'Party / supplier': r.party, Remarks: r.remarks, By: r.by, 'Stock after': r.after ?? '' }))), 'Stock record');
    XLSX.writeFile(wb, `Safety-stock-record-${todayIso()}.xlsx`);
  };

  const tabs: [Tab, string, React.ReactNode][] = [
    ['items', 'Electrical safety stock', <ShieldCheck size={14}/>], ['ppe', 'PPE stock', <HardHat size={14}/>],
    ['slips', `Issue slips & approvals${waitingSlips.length + waitingPpe.length ? ` (${waitingSlips.length + waitingPpe.length})` : ''}`, <ClipboardCheck size={14}/>], ['ledger', 'Stock record', <History size={14}/>]];
  const th: React.CSSProperties = { whiteSpace: 'nowrap' };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}>
      <div className="glass-card" style={{ padding: '16px 20px', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ width: 42, height: 42, borderRadius: 12, background: '#FEE2E2', color: '#DC2626', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><ShieldCheck size={22}/></div>
        <div style={{ minWidth: 0, flex: 1 }}>
          <div style={{ fontSize: 17, fontWeight: 800, color: '#1E293B' }}>Safety Stock</div>
          <div style={{ fontSize: 12, color: '#64748B' }}>Electrical safety components (LOTO, testers, earthing …) &amp; PPE store · issue slips with approval · returns · re-order RFQ · full stock record</div>
        </div>
        <button style={B.blue} onClick={() => setSlipNew([])} data-new-slip><ClipboardList size={14}/>New issue slip</button>
      </div>

      <div className="kpi-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
        {tile('Safety items', String(active.length), `stock value ${aed(active.reduce((s, i) => s + i.value, 0))}`, '#1E293B', () => { setTab('items'); setLowOnly(false); })}
        {tile('Below re-order level', String(lowSafety.length + lowPpe.length), `${lowSafety.length} safety · ${lowPpe.length} PPE`, lowSafety.length + lowPpe.length ? '#DC2626' : '#15803D', () => { if (lowSafety.length || !lowPpe.length) { setTab('items'); setLowOnly(true); } else setTab('ppe'); })}
        {tile('Waiting for approval', String(waitingSlips.length + waitingPpe.length), `${waitingSlips.length} slips · ${waitingPpe.length} PPE`, waitingSlips.length + waitingPpe.length ? '#B45309' : '#15803D', () => { setTab('slips'); setTrackF('waiting'); })}
        {tile('Devices out with people', String(outWithPeople), 'returnable (locks, testers …)', '#4338CA', () => { setTab('slips'); setTrackF('approved'); setSrcF('Safety'); })}
        {tile('Issued this month', aed(issuedValue), 'electrical safety (net of returns)', '#1D4ED8')}
      </div>

      <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 9, flexWrap: 'wrap', alignSelf: 'flex-start', maxWidth: '100%' }}>
        {tabs.map(([k, label, icon]) => (
          <button key={k} data-tab={k} onClick={() => setTab(k)} style={{ padding: '7px 12px', borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6,
            background: tab === k ? '#fff' : 'transparent', color: tab === k ? '#1E293B' : '#64748B', boxShadow: tab === k ? '0 1px 3px rgba(0,0,0,0.1)' : 'none' }}>{icon}{label}</button>
        ))}
      </div>

      {loading ? <div className="glass-card" style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>Loading…</div>
      : error ? <div className="glass-card" style={{ padding: 32, textAlign: 'center', color: '#B91C1C' }}>{error}<div style={{ marginTop: 10 }}><button className="btn-secondary" onClick={load}>Retry</button></div></div>
      : tab === 'items' ? (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid #E2E8F0' }}>
            <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}><Search size={14} style={{ position: 'absolute', left: 9, top: 9, color: '#94A3B8' }}/>
              <input style={{ ...inp, paddingLeft: 28 }} placeholder="Search code, item, brand, model…" value={q} onChange={e => setQ(e.target.value)}/></div>
            <select style={{ ...inp, width: 'auto', flex: '0 1 220px' }} value={cat} onChange={e => setCat(e.target.value)}><option value="">All categories</option>{SAFETY_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select>
            <label style={{ fontSize: 12, fontWeight: 700, color: lowOnly ? '#B91C1C' : '#475569', display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' }}><input type="checkbox" checked={lowOnly} onChange={e => setLowOnly(e.target.checked)}/>Low / out of stock</label>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginLeft: 'auto' }}>
              {isManager && <button style={B.green} onClick={() => setRcv([...sel])}><PackagePlus size={14}/>Receive stock</button>}
              {isManager && <button style={B.plain} onClick={() => setAdj(true)}><ClipboardCheck size={14}/>Stock count</button>}
              {isManager && <button style={B.indigo} disabled={busy} data-raise-rfq onClick={() => { const ids = [...sel].filter(id => !items.find(i => i.id === id)?.rfqNo); const pickIds = ids.length ? ids : lowSafety.filter(i => !i.rfqNo).map(i => i.id); if (!pickIds.length) return toast('Select items (or nothing is at the re-order level)'); setRfq({ kind: 'safety', ids: pickIds }); }}><FileText size={14}/>Raise RFQ{sel.size ? ` (${sel.size})` : ''}</button>}
              {isManager && <button style={B.plain} onClick={() => setEdit({ category: 'LOCKOUT PADLOCK', unit: 'Nos', active: true })}><Plus size={14}/>Add item</button>}
              {isManager && <button style={B.plain} disabled={busy} onClick={loadStandard} data-load-standard><Wand2 size={14}/>Standard list</button>}
              {isManager && <button style={B.plain} onClick={() => fileRef.current?.click()}><Upload size={14}/>Import Excel</button>}
              <button style={B.plain} data-price-list onClick={exportPriceList}><Download size={14}/>Price list</button>
              {isManager && <button style={B.plain} data-update-prices onClick={() => priceFileRef.current?.click()}><Upload size={14}/>Update prices</button>}
              <input ref={priceFileRef} type="file" accept=".xlsx,.xls,.csv" data-price-file style={{ display: 'none' }} onChange={e => e.target.files?.[0] && readPriceList(e.target.files[0])}/>
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" style={{ display: 'none' }} onChange={e => e.target.files?.[0] && importExcel(e.target.files[0])}/>
              <button style={B.plain} onClick={exportItems}><Download size={14}/>Excel</button>
            </div>
          </div>
          {items.length === 0 ? (
            <div style={{ padding: 32, textAlign: 'center', color: '#475569' }}>
              <ShieldCheck size={32} color="#CBD5E1"/><div style={{ fontWeight: 700, marginTop: 8 }}>No electrical safety items yet</div>
              <div style={{ fontSize: 12, color: '#64748B', margin: '4px 0 12px' }}>Load the standard LOTO / electrical safety list, import your Excel, or add items one by one.</div>
              {isManager && <button style={{ ...B.blue, margin: '0 auto' }} onClick={loadStandard}><Wand2 size={14}/>Load standard list</button>}
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1050 }}>
              <thead><tr>{isManager && <th style={{ width: 28 }}><input type="checkbox" aria-label="Select all" checked={shown.length > 0 && shown.every(i => sel.has(i.id))} onChange={e => setSel(e.target.checked ? new Set(shown.map(i => i.id)) : new Set())}/></th>}
                <th style={th}>Code</th><th>Item</th><th style={th}>Brand / model</th><th style={{ textAlign: 'right' }}>In stock</th><th style={{ textAlign: 'right', ...th }}>Re-order</th><th>Status</th><th style={{ textAlign: 'right', ...th }}>Unit price</th><th style={{ textAlign: 'right' }}>Value</th><th style={th}>Last movement</th><th style={{ width: 150 }}/></tr></thead>
              <tbody>{shown.map(i => { const [st, bg, c] = itemStatus(i); return (
                <tr key={i.id} data-item={i.code} style={{ opacity: i.active === false ? 0.55 : 1 }}>
                  {isManager && <td><input type="checkbox" checked={sel.has(i.id)} onChange={e => setSel(s => { const n = new Set(s); e.target.checked ? n.add(i.id) : n.delete(i.id); return n; })}/></td>}
                  <td style={{ fontFamily: 'monospace', fontWeight: 700, color: '#2563EB', whiteSpace: 'nowrap' }}>{i.code}</td>
                  <td style={{ minWidth: 260 }}><div role="button" tabIndex={0} data-photo-open={i.code} title="Show the photo" onClick={() => setPhotoOf(i)} onKeyDown={e => e.key === 'Enter' && setPhotoOf(i)} style={{ display: 'flex', gap: 9, alignItems: 'center', cursor: 'pointer' }}>
                    <Thumb item={i}/><div><div style={{ fontWeight: 600, color: '#1E293B' }}>{i.name}</div><div style={{ fontSize: 11, color: '#64748B' }}>{i.category}{i.returnable ? ' · returnable' : ''}{i.location ? ` · ${i.location}` : ''}</div></div></div></td>
                  <td style={{ fontSize: 11, color: '#475569' }}>{[i.brand, i.modelNo].filter(Boolean).join(' · ') || '—'}</td>
                  <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}><b style={{ fontSize: 14, color: c }}>{i.stock}</b> <span style={{ color: '#94A3B8' }}>{i.unit}</span>
                    {i.reserved > 0 && <div style={{ fontSize: 10, color: '#B45309' }}>{i.reserved} waiting</div>}{i.withPeople > 0 && <div style={{ fontSize: 10, color: '#4338CA' }}>{i.withPeople} out</div>}</td>
                  <td style={{ textAlign: 'right', color: '#64748B' }}>{i.minStock || '—'}</td>
                  <td>{chip(st, bg, c)}{i.rfqNo && <div style={{ fontSize: 10, color: '#4F46E5', fontWeight: 700, marginTop: 2 }}>RFQ {i.rfqNo}</div>}</td>
                  <td style={{ textAlign: 'right' }}>{i.unitPrice ? i.unitPrice.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'}</td>
                  <td style={{ textAlign: 'right' }}>{i.value ? i.value.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'}</td>
                  <td style={{ color: '#64748B', whiteSpace: 'nowrap' }}>{fmtD(i.lastMove)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button title="View record" style={{ ...B.plain, padding: '4px 7px' }} onClick={() => setView(i)}><Eye size={13}/></button>{' '}
                    <button title="Issue" style={{ ...B.plain, padding: '4px 7px' }} disabled={i.free <= 0} onClick={() => setSlipNew([i.id])}><ClipboardList size={13}/></button>{' '}
                    {isManager && <><button title="Receive" style={{ ...B.plain, padding: '4px 7px' }} onClick={() => setRcv([i.id])}><PackagePlus size={13}/></button>{' '}
                      <button title="Edit" style={{ ...B.plain, padding: '4px 7px' }} onClick={() => setEdit({ ...i })}><Pencil size={13}/></button></>}
                    {realManager && <>{' '}<button title="Delete item" data-del-item={i.code} style={{ ...B.red, padding: '4px 7px' }} onClick={() => delItem(i)}><Trash2 size={13}/></button></>}
                  </td>
                </tr>); })}
                {!shown.length && <tr><td colSpan={11} style={{ textAlign: 'center', padding: 24, color: '#64748B' }}>No item matches the filter</td></tr>}
              </tbody></table></div>
          )}
        </div>
      ) : tab === 'ppe' ? (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: 12, color: '#475569', flex: '1 1 260px' }}>PPE store balance against the re-order level. Receipts, issues and employee PPE requests are handled in <b>PPE Requests → PPE stock</b>; approvals also show in the <b>Issue slips &amp; approvals</b> tab here.</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {isManager && <button style={B.indigo} data-ppe-rfq onClick={() => { const ids = [...ppeSel].filter(id => !ppeStock.find(i => i.id === id)?.rfqNo); const pickIds = ids.length ? ids : lowPpe.filter(i => !i.rfqNo).map(i => i.id); if (!pickIds.length) return toast('Select PPE items (or nothing is at the re-order level)'); setRfq({ kind: 'ppe', ids: pickIds }); }}><FileText size={14}/>Raise PPE RFQ{ppeSel.size ? ` (${ppeSel.size})` : ''}</button>}
              <button style={B.plain} onClick={() => navigate('/safety/ppe?tab=store')}><ExternalLink size={14}/>Open PPE store</button>
              <button style={B.plain} onClick={() => navigate('/safety/ppe?tab=individual')}><HardHat size={14}/>Raise PPE request</button>
            </div>
          </div>
          {!ppeStock.length ? <div style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>No PPE items yet — add them in PPE Requests → PPE master list.</div> : (
            <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 760 }}>
              <thead><tr>{isManager && <th style={{ width: 28 }}/>}<th>Category</th><th>PPE item</th><th style={{ textAlign: 'right' }}>In stock</th><th style={{ textAlign: 'right' }}>Re-order level</th><th>Status</th><th>RFQ</th></tr></thead>
              <tbody>{[...ppeStock].sort((a, b) => Number(isLow(b)) - Number(isLow(a)) || a.category.localeCompare(b.category)).map(i => { const [st, bg, c] = itemStatus(i); return (
                <tr key={i.id} data-ppe={i.name}>
                  {isManager && <td><input type="checkbox" checked={ppeSel.has(i.id)} onChange={e => setPpeSel(s => { const n = new Set(s); e.target.checked ? n.add(i.id) : n.delete(i.id); return n; })}/></td>}
                  <td style={{ color: '#64748B' }}>{i.category}</td><td style={{ fontWeight: 600 }}>{i.name}<div style={{ fontSize: 11, color: '#94A3B8', fontWeight: 400 }}>{i.spec}</div></td>
                  <td style={{ textAlign: 'right' }}><b style={{ color: c, fontSize: 14 }}>{i.stock}</b> <span style={{ color: '#94A3B8' }}>{i.unit}</span></td>
                  <td style={{ textAlign: 'right' }}>{isManager ? <input style={num} type="number" min={0} defaultValue={i.minStock || ''} placeholder="—" onBlur={e => { if ((Number(e.target.value) || 0) !== i.minStock) setPpeMin(i.id, e.target.value); }}/> : (i.minStock || '—')}</td>
                  <td>{chip(st, bg, c)}</td><td style={{ color: '#4F46E5', fontWeight: 700 }}>{i.rfqNo || '—'}</td>
                </tr>); })}</tbody></table></div>
          )}
        </div>
      ) : tab === 'slips' ? (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid #E2E8F0' }}>
            <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8, flexWrap: 'wrap' }}>
              {([['waiting', 'Waiting approval'], ['approved', 'Approved / with people'], ['closed', 'Closed'], ['rejected', 'Rejected'], ['all', 'All']] as const).map(([k, l]) => (
                <button key={k} data-track={k} onClick={() => setTrackF(k)} style={{ padding: '5px 10px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 11, fontWeight: 700, background: trackF === k ? '#fff' : 'transparent', color: trackF === k ? '#1E293B' : '#64748B' }}>{l} ({count(k)})</button>))}
            </div>
            <select style={{ ...inp, width: 'auto' }} value={srcF} onChange={e => setSrcF(e.target.value as any)}><option value="">Safety + PPE</option><option value="Safety">Electrical safety slips</option><option value="PPE">PPE requests</option></select>
            <div style={{ position: 'relative', flex: '1 1 180px', minWidth: 0 }}><Search size={14} style={{ position: 'absolute', left: 9, top: 9, color: '#94A3B8' }}/><input style={{ ...inp, paddingLeft: 28 }} placeholder="Search no., name, item…" value={q} onChange={e => setQ(e.target.value)}/></div>
            <button style={B.plain} onClick={exportTracker}><Download size={14}/>Excel</button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {trackShown.map(r => { const [bg, c] = SLIP_ST[r.status] || ['#F1F5F9', '#475569']; const s = r.slip, p = r.ppe, isOpen = open === r.key; return (
              <div key={r.key} data-row={r.no} style={{ padding: '12px 14px', borderBottom: '1px solid #F1F5F9', background: q && r.no === q ? '#FFFBEB' : undefined }}>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-start' }}>
                  <div style={{ flex: '1 1 300px', minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                      {chip(r.src === 'Safety' ? 'Electrical safety' : 'PPE', r.src === 'Safety' ? '#FEE2E2' : '#FEF3C7', r.src === 'Safety' ? '#B91C1C' : '#B45309')}
                      <b style={{ fontFamily: 'monospace', color: '#1E293B' }}>{r.no}</b>{chip(r.status, bg, c)}<span style={{ fontSize: 11, color: '#94A3B8' }}>{fmtDT(r.date)}</span></div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: '#1E293B', marginTop: 4, overflowWrap: 'anywhere' }}>{r.what}</div>
                    <div style={{ fontSize: 12, color: '#64748B', overflowWrap: 'anywhere' }}>For <b>{r.forWhom}</b>{r.who && r.who !== r.forWhom ? ` · raised by ${r.who}` : ''}{r.why ? ` · ${r.why}` : ''}</div>
                    {(s?.decisionComment || p?.decisionComment) && <div style={{ fontSize: 12, color: r.group === 'rejected' ? '#B91C1C' : '#475569', marginTop: 2 }}>“{s?.decisionComment || p?.decisionComment}” — {nameOnly(s?.decidedBy || p?.decidedBy || '')}</div>}
                    {s && s.lines.some(l => l.returnable) && ['Issued', 'Partly returned'].includes(s.status) && <div style={{ fontSize: 11, color: '#4338CA', marginTop: 2 }}>Returnable out: {s.lines.filter(l => l.returnable && l.qty > l.returnedQty).map(l => `${l.qty - l.returnedQty} ${l.name.split(',')[0]}`).join(', ')}{s.returnBy ? ` · return by ${fmtD(s.returnBy)}` : ''}</div>}
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    {s && s.status === 'Pending approval' && isManager && <><button style={B.green} disabled={busy} data-approve onClick={() => setApprove(s)}><Check size={13}/>Approve</button><button style={B.red} disabled={busy} onClick={() => reject(s)}><X size={13}/>Reject</button></>}
                    {s && s.status === 'Pending approval' && (s.mine || isManager) && <button style={B.plain} disabled={busy} onClick={() => withdraw(s)}><Undo2 size={13}/>Withdraw</button>}
                    {s && ['Issued', 'Partly returned'].includes(s.status) && <button style={B.plain} disabled={busy} data-return onClick={() => setRet(s)}><RotateCcw size={13}/>Return</button>}
                    {s && ['Issued', 'Partly returned'].includes(s.status) && isManager && <button style={B.red} disabled={busy} onClick={() => cancel(s)}><Trash2 size={13}/>Cancel</button>}
                    {s && <button style={B.plain} onClick={() => printSlip(s)}><Printer size={13}/>Print</button>}
                    {p && p.status === 'Pending' && isManager && <><button style={B.green} disabled={busy} onClick={() => ppeDecide(p, 'Approved')}><Check size={13}/>Approve</button><button style={B.red} disabled={busy} onClick={() => ppeDecide(p, 'Rejected')}><X size={13}/>Reject</button></>}
                    {p && p.status === 'Approved' && isManager && <button style={B.green} disabled={busy} onClick={() => ppeHandover(p)}><Package size={13}/>Hand over</button>}
                    {p && <button style={B.plain} onClick={() => navigate(`/safety/ppe?tab=individual&q=${encodeURIComponent(p.reqNo)}`)}><ExternalLink size={13}/>Open</button>}
                    <button style={B.plain} onClick={() => setOpen(isOpen ? '' : r.key)}><History size={13}/>{isOpen ? 'Hide' : 'Record'}</button>
                  </div>
                </div>
                {isOpen && <div style={{ marginTop: 8, paddingLeft: 10, borderLeft: '3px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {[...(s?.history || p?.history || [])].map((h, n) => <div key={n} style={{ fontSize: 12, color: '#475569' }}><b>{h.action}</b> · {nameOnly(h.by)} · {fmtDT(h.at)}{h.comment ? ` — ${h.comment}` : ''}</div>)}
                </div>}
              </div>); })}
            {!trackShown.length && <div style={{ padding: 32, textAlign: 'center', color: '#64748B' }}>Nothing here{trackF === 'waiting' ? ' — no request is waiting for approval' : ''}.</div>}
          </div>
        </div>
      ) : (
        <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', borderBottom: '1px solid #E2E8F0' }}>
            <select style={{ ...inp, width: 'auto' }} value={ledF} onChange={e => setLedF(e.target.value as any)}><option value="">Safety + PPE</option><option value="Safety">Electrical safety</option><option value="PPE">PPE</option></select>
            <div style={{ position: 'relative', flex: '1 1 200px', minWidth: 0 }}><Search size={14} style={{ position: 'absolute', left: 9, top: 9, color: '#94A3B8' }}/><input style={{ ...inp, paddingLeft: 28 }} placeholder="Search entry, item, PO, person…" value={q} onChange={e => setQ(e.target.value)}/></div>
            <button style={B.plain} onClick={exportLedger}><Download size={14}/>Excel</button>
          </div>
          <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1000 }}>
            <thead><tr><th>Date</th><th style={th}>Entry</th><th>Store</th><th>Type</th><th>Item</th><th style={{ textAlign: 'right' }}>Qty</th><th style={{ textAlign: 'right', ...th }}>Stock after</th><th>Reference</th><th style={th}>Party / supplier</th><th>Remarks</th><th>By</th>{isManager && <th/>}</tr></thead>
            <tbody>{ledger.slice(0, 500).map(r => { const [bg, c] = KIND[r.kind] || ['#F1F5F9', '#475569']; return (
              <tr key={`${r.src}${r.id}`}>
                <td style={{ whiteSpace: 'nowrap' }}>{fmtD(r.date)}</td><td style={{ fontFamily: 'monospace', whiteSpace: 'nowrap' }}>{r.no}</td><td style={{ color: '#64748B' }}>{r.src === 'Safety' ? 'Electrical' : 'PPE'}</td>
                <td>{chip(r.kind === 'Adjustment' ? 'Correction' : r.kind, bg, c)}</td>
                <td style={{ minWidth: 200 }}>{r.code && <span style={{ fontFamily: 'monospace', color: '#2563EB', fontSize: 11 }}>{r.code} </span>}{r.name}</td>
                <td style={{ textAlign: 'right', fontWeight: 800, color: r.qty < 0 ? '#B91C1C' : '#15803D' }}>{r.qty > 0 ? '+' : ''}{r.qty} <span style={{ color: '#94A3B8', fontWeight: 400 }}>{r.unit}</span></td>
                <td style={{ textAlign: 'right', color: '#475569' }}>{r.after ?? '—'}</td>
                <td>{r.ref || '—'}</td><td>{r.party || '—'}</td><td style={{ color: '#64748B', maxWidth: 220 }}>{r.remarks}</td><td style={{ whiteSpace: 'nowrap' }}>{r.by}</td>
                {isManager && <td>{r.src === 'Safety' && !r.slip && <button title="Remove this entry" style={{ ...B.plain, padding: '3px 6px' }} onClick={() => undo(r.groupId, r.no)}><Trash2 size={12}/></button>}</td>}
              </tr>); })}
              {!ledger.length && <tr><td colSpan={12} style={{ textAlign: 'center', padding: 24, color: '#64748B' }}>No stock movements yet</td></tr>}
            </tbody></table></div>
          {ledger.length > 500 && <div style={{ padding: 8, fontSize: 11, color: '#64748B' }}>Showing the latest 500 of {ledger.length} — use Excel for all.</div>}
        </div>
      )}

      {/* ── dialogs ── */}
      {edit && <Modal title={edit.id ? `Edit ${edit.code}` : 'Add electrical safety item'} sub={edit.id ? 'Changing the category gives a new code; stock and history stay with the item.' : 'The code (GT-SAF-…) is given from the category.'} onClose={() => setEdit(null)}
        footer={<>{edit.id && realManager && <button style={{ ...B.red, marginRight: 'auto' }} onClick={() => { const it = items.find(i => i.id === edit.id); if (it) { setEdit(null); delItem(it); } }}><Trash2 size={13}/>Delete</button>}
          <button style={B.plain} onClick={() => setEdit(null)}>Close</button><button style={B.blue} disabled={busy} onClick={saveItem} data-save-item>Save</button></>}>
        <div style={grid}>
          <Field label="Item description *" span><input style={inp} value={edit.name || ''} onChange={e => setEdit({ ...edit, name: e.target.value })} data-f="name"/></Field>
          <Field label="Category"><select style={inp} value={edit.category || 'OTHERS'} onChange={e => setEdit({ ...edit, category: e.target.value })}>{SAFETY_CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></Field>
          <Field label="Unit"><select style={inp} value={edit.unit || 'Nos'} onChange={e => setEdit({ ...edit, unit: e.target.value })}>{[...new Set([...SAFETY_UNITS, edit.unit || 'Nos'])].map(u => <option key={u}>{u}</option>)}</select></Field>
          <Field label="Brand"><input style={inp} value={edit.brand || ''} onChange={e => setEdit({ ...edit, brand: e.target.value })}/></Field>
          <Field label="Model / part no."><input style={inp} value={edit.modelNo || ''} onChange={e => setEdit({ ...edit, modelNo: e.target.value })}/></Field>
          <Field label="HS code"><input style={inp} value={edit.hsCode || ''} onChange={e => setEdit({ ...edit, hsCode: e.target.value })}/></Field>
          <Field label="Unit price (AED)"><input style={inp} type="number" min={0} step="0.01" value={edit.unitPrice ?? ''} onChange={e => setEdit({ ...edit, unitPrice: e.target.value as any })}/></Field>
          <Field label="Re-order level"><input style={inp} type="number" min={0} value={edit.minStock ?? ''} onChange={e => setEdit({ ...edit, minStock: e.target.value as any })} data-f="min"/></Field>
          {!edit.id && <Field label="Opening stock"><input style={inp} type="number" min={0} value={edit.openingStock ?? ''} onChange={e => setEdit({ ...edit, openingStock: e.target.value as any })} data-f="opening"/></Field>}
          <Field label="Location"><input style={inp} value={edit.location || ''} placeholder="e.g. LOTO cabinet – Switchgear" onChange={e => setEdit({ ...edit, location: e.target.value })}/></Field>
          <Field label="Supplier"><input style={inp} value={edit.supplier || ''} onChange={e => setEdit({ ...edit, supplier: e.target.value })}/></Field>
          <Field label="Remarks" span><input style={inp} value={edit.remarks || ''} onChange={e => setEdit({ ...edit, remarks: e.target.value })}/></Field>
          <label style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center', fontWeight: 600 }}><input type="checkbox" checked={!!edit.returnable} onChange={e => setEdit({ ...edit, returnable: e.target.checked })}/>Returnable (comes back after the job)</label>
          {edit.id && <label style={{ fontSize: 12, display: 'flex', gap: 6, alignItems: 'center', fontWeight: 600 }}><input type="checkbox" checked={edit.active !== false} onChange={e => setEdit({ ...edit, active: e.target.checked })}/>Active</label>}
        </div>
      </Modal>}

      {prices && (() => { const ok = prices.rows.filter(r => r.item), miss = prices.rows.filter(r => !r.item); return (
        <Modal title="Update unit prices from the price list" sub={`${ok.length} item(s) matched${miss.length ? ` · ${miss.length} not found in the stock list` : ''}`} width={820} onClose={() => setPrices(null)}
          footer={<><button style={B.plain} onClick={() => setPrices(null)}>Cancel</button><button style={B.green} data-save-prices disabled={busy || !ok.length} onClick={savePrices}><Check size={13}/>Save {ok.length} price(s)</button></>}>
          <label style={{ display: 'block', marginBottom: 10 }}><span style={lbl}>Price list / quotation ref. (receipt lines with this ref. and no price get the price too)</span>
            <input style={{ ...inp, maxWidth: 260 }} data-price-ref value={prices.ref} onChange={e => setPrices(p => p && { ...p, ref: e.target.value })} placeholder="e.g. QTAA250079"/></label>
          <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 8 }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 640 }}>
            <thead><tr><th>Item</th><th>Model no.</th><th style={{ textAlign: 'right' }}>Now</th><th style={{ textAlign: 'right' }}>New price</th><th style={{ textAlign: 'right' }}>In stock</th><th style={{ textAlign: 'right' }}>Value</th></tr></thead>
            <tbody>{prices.rows.map((r, n) => { const i = r.item, np = Number(String(r.unitPrice).replace(/[, ]/g, '')); return (
              <tr key={n} data-price-row={i?.code || 'missing'} style={{ background: i ? undefined : '#FEF2F2' }}>
                <td>{i ? <><b style={{ fontFamily: 'monospace', color: '#2563EB' }}>{i.code}</b> {i.name}</> : <span style={{ color: '#B91C1C' }}>Not found: {r.name || r.code}</span>}</td>
                <td style={{ fontSize: 11, color: '#475569' }}>{r.modelNo || i?.modelNo || '—'}</td>
                <td style={{ textAlign: 'right', color: '#64748B' }}>{i?.unitPrice ? i.unitPrice.toFixed(2) : '—'}</td>
                <td style={{ textAlign: 'right', fontWeight: 800, color: i && np !== i.unitPrice ? '#15803D' : '#334155' }}>{Number.isFinite(np) ? np.toFixed(2) : r.unitPrice}</td>
                <td style={{ textAlign: 'right' }}>{i ? `${i.stock} ${i.unit}` : '—'}</td>
                <td style={{ textAlign: 'right' }}>{i && Number.isFinite(np) ? (Math.max(0, i.stock) * np).toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'}</td></tr>); })}</tbody>
          </table></div>
          <div style={{ fontSize: 11, color: '#64748B', marginTop: 8 }}>The unit price is set on each matched item. Prices are kept in the database only.</div>
        </Modal>); })()}
      {photoOf && <PhotoView item={photoOf} canEdit={isManager} busy={busy} onClose={() => setPhotoOf(null)} onRecord={() => { const it = photoOf; setPhotoOf(null); setView(it); }} onSave={p => savePhoto(photoOf, p)}/>}
      {view && <ItemView item={view} txns={txns.filter(t => t.itemId === view.id)} slips={slips.filter(s => s.lines.some(l => l.itemId === view.id))} isManager={isManager} onClose={() => setView(null)}
        onEdit={() => { setEdit({ ...view }); setView(null); }} onIssue={() => { setSlipNew([view.id]); setView(null); }} onReceive={() => { setRcv([view.id]); setView(null); }}/>}

      {rcv && <ReceiveModal items={active} preset={rcv} busy={busy} onClose={() => setRcv(null)}
        onSave={async body => { if (await run(() => post('/api/safety-stock/receive', body), 'Stock received')) { setRcv(null); setSel(new Set()); } }}/>}

      {adj && <AdjustModal items={active} busy={busy} onClose={() => setAdj(false)} onSave={async body => { if (await run(() => post('/api/safety-stock/adjust', body), 'Correction saved')) setAdj(false); }}/>}

      {slipNew && <SlipModal items={active} preset={slipNew} isManager={isManager} employees={employees} me={user?.name || ''} busy={busy} onClose={() => setSlipNew(null)}
        onSave={async body => { setBusy(true); try { const s = await post('/api/safety-stock/slips', body); toast.success(s.status === 'Issued' ? `${s.slipNo} issued` : `${s.slipNo} sent for approval`); setSlipNew(null); await load(); setTab('slips'); setTrackF(s.status === 'Issued' ? 'approved' : 'waiting'); } catch (e: any) { toast.error(e.message); } setBusy(false); }}/>}

      {approve && <ApproveModal slip={approve} items={items} busy={busy} onClose={() => setApprove(null)}
        onSave={async body => { if (await run(() => post(`/api/safety-stock/slips/${approve.id}/approve`, body), `${approve.slipNo} approved — stock issued`)) setApprove(null); }}/>}

      {ret && <ReturnModal slip={ret} busy={busy} onClose={() => setRet(null)} onSave={async body => { if (await run(() => post(`/api/safety-stock/slips/${ret.id}/return`, body), 'Return saved — back in stock')) setRet(null); }}/>}

      {rfq && <RfqModal kind={rfq.kind} lines={rfq.kind === 'safety'
          ? items.filter(i => rfq.ids.includes(i.id)).map(i => ({ id: i.id, code: i.code, category: i.category, description: i.name, make: [i.brand, i.modelNo].filter(Boolean).join(' '), stock: i.stock, min: i.minStock, unit: i.unit }))
          : ppeStock.filter(i => rfq.ids.includes(i.id)).map(i => ({ id: i.id, code: '', category: i.category, description: `${i.name}${i.spec ? ` — ${i.spec}` : ''}`, make: '', stock: i.stock, min: i.minStock, unit: i.unit }))}
        user={user} busy={busy} onClose={() => setRfq(null)}
        onSave={async body => { setBusy(true); try { const r = await post(rfq.kind === 'safety' ? '/api/safety-stock/rfq' : '/api/ppe/rfq', body); toast.success(`${r.rfq?.rfqNo} saved as Draft in Purchase → RFQ`); setRfq(null); setSel(new Set()); setPpeSel(new Set()); await load(); } catch (e: any) { toast.error(e.message); } setBusy(false); }}/>}
    </div>
  );
}

// ── item record: details, issue slips and every movement ──
function ItemView({ item: i, txns, slips, isManager, onClose, onEdit, onIssue, onReceive }: { item: SafetyItem; txns: SafetyTxn[]; slips: SafetySlip[]; isManager: boolean; onClose: () => void; onEdit: () => void; onIssue: () => void; onReceive: () => void }) {
  const [st, bg, c] = itemStatus(i);
  const kv = (k: string, v: React.ReactNode) => <div><div style={{ fontSize: 10, color: '#94A3B8', fontWeight: 700, textTransform: 'uppercase' }}>{k}</div><div style={{ fontSize: 13, color: '#1E293B', fontWeight: 600, overflowWrap: 'anywhere' }}>{v || '—'}</div></div>;
  return (
    <Modal title={i.name} sub={`${i.code} · ${i.category}`} width={860} onClose={onClose}
      footer={<><button style={B.plain} onClick={onClose}>Close</button>{isManager && <button style={B.plain} onClick={onEdit}><Pencil size={13}/>Edit</button>}{isManager && <button style={B.green} onClick={onReceive}><PackagePlus size={13}/>Receive</button>}<button style={B.blue} disabled={i.free <= 0} onClick={onIssue}><ClipboardList size={13}/>Issue</button></>}>
      <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', marginBottom: 14, flexWrap: 'wrap' }}><Thumb item={i} size={110}/>
      <div style={{ flex: '1 1 300px', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10 }}>
        {kv('In stock', <span style={{ color: c }}>{i.stock} {i.unit} {chip(st, bg, c)}</span>)}{kv('Re-order level', i.minStock || '')}{kv('Waiting approval', i.reserved || '')}{kv('Out with people', i.withPeople || '')}
        {kv('Unit price', i.unitPrice ? <>{aed(i.unitPrice)}{i.priceRef && <div style={{ fontSize: 10, color: '#94A3B8', fontWeight: 500 }}>from {i.priceRef}</div>}</> : '')}{kv('Stock value', i.value ? aed(i.value) : '')}{kv('Brand', i.brand)}{kv('Model no.', i.modelNo)}{kv('HS code', i.hsCode)}{kv('Returnable', i.returnable ? 'Yes' : 'No')}
        {kv('Location', i.location)}{kv('Supplier', i.supplier)}{kv('RFQ', i.rfqNo)}{kv('Remarks', i.remarks)}
      </div></div>
      <div style={{ fontSize: 12, fontWeight: 800, color: '#1E293B', margin: '4px 0 6px' }}>Stock record ({txns.length})</div>
      <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: 8 }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 620 }}>
        <thead><tr><th>Date</th><th>Entry</th><th>Type</th><th style={{ textAlign: 'right' }}>Qty</th><th style={{ textAlign: 'right' }}>After</th><th>Ref / party</th><th>By</th></tr></thead>
        <tbody>{txns.map(t => { const [kb, kc] = KIND[t.kind] || ['#F1F5F9', '#475569']; return <tr key={t.id}><td>{fmtD(t.date)}</td><td style={{ fontFamily: 'monospace' }}>{t.txnNo}</td><td>{chip(t.kind === 'Adjustment' ? 'Correction' : t.kind, kb, kc)}</td>
          <td style={{ textAlign: 'right', fontWeight: 800, color: t.qty < 0 ? '#B91C1C' : '#15803D' }}>{t.qty > 0 ? '+' : ''}{t.qty}</td><td style={{ textAlign: 'right' }}>{t.stockAfter}</td>
          <td>{[t.refNo, t.rfqNo && `RFQ ${t.rfqNo}`, t.party, t.remarks].filter(Boolean).join(' · ')}</td><td>{nameOnly(t.by)}</td></tr>; })}
          {!txns.length && <tr><td colSpan={7} style={{ textAlign: 'center', color: '#64748B' }}>No movements yet</td></tr>}</tbody></table></div>
      {slips.length > 0 && <div style={{ fontSize: 12, color: '#475569', marginTop: 10 }}>On issue slips: {slips.map(s => `${s.slipNo} (${s.status})`).join(', ')}</div>}
    </Modal>
  );
}

// ── pick items for a multi-line entry ──
function ItemPicker({ items, onPick, exclude, label = 'Add item' }: { items: SafetyItem[]; onPick: (id: string) => void; exclude: string[]; label?: string }) {
  const [s, setS] = useState('');
  const hits = s.trim() ? items.filter(i => !exclude.includes(i.id) && [i.code, i.name, i.modelNo, i.brand].some(x => String(x || '').toLowerCase().includes(s.trim().toLowerCase()))).slice(0, 8) : [];
  return (
    <div style={{ position: 'relative' }}>
      <div style={{ position: 'relative' }}><Search size={14} style={{ position: 'absolute', left: 9, top: 9, color: '#94A3B8' }}/><input style={{ ...inp, paddingLeft: 28 }} placeholder={`${label} — type code, name or model…`} value={s} onChange={e => setS(e.target.value)} data-picker/></div>
      {hits.length > 0 && <div style={{ position: 'absolute', zIndex: 5, left: 0, right: 0, top: '100%', background: '#fff', border: '1px solid #CBD5E1', borderRadius: 8, boxShadow: '0 8px 20px rgba(0,0,0,0.12)', maxHeight: 240, overflowY: 'auto' }}>
        {hits.map(i => <div key={i.id} data-pick={i.code} onClick={() => { onPick(i.id); setS(''); }} style={{ padding: '7px 10px', cursor: 'pointer', fontSize: 12, borderBottom: '1px solid #F1F5F9' }}>
          <b style={{ fontFamily: 'monospace', color: '#2563EB' }}>{i.code}</b> {i.name} <span style={{ color: '#64748B' }}>· {i.free} {i.unit} free</span></div>)}
      </div>}
    </div>
  );
}

function ReceiveModal({ items, preset, busy, onClose, onSave }: { items: SafetyItem[]; preset: string[]; busy: boolean; onClose: () => void; onSave: (b: any) => void }) {
  const init = preset.length ? preset : items.filter(i => i.rfqNo).map(i => i.id);
  const [lines, setLines] = useState(() => init.map(id => { const i = items.find(x => x.id === id); return { itemId: id, qty: '', unitPrice: i?.unitPrice ? String(i.unitPrice) : '' }; }).filter(l => items.some(i => i.id === l.itemId)));
  const [h, setH] = useState({ date: todayIso(), poNumber: '', supplier: items.find(i => i.id === init[0])?.supplier || '', remarks: '' });
  const rfqs = [...new Set(lines.map(l => items.find(i => i.id === l.itemId)?.rfqNo).filter(Boolean))];
  return (
    <Modal title="Receive stock" sub="Purchase / RFQ delivery or direct receipt — adds to the stock; the unit price becomes the weighted average." width={820} onClose={onClose}
      footer={<><button style={B.plain} onClick={onClose}>Close</button><button style={B.green} disabled={busy} data-save-receive onClick={() => {
        const ls = lines.filter(l => Number(l.qty) > 0); if (!ls.length) return toast.error('Enter the received quantity');
        onSave({ ...h, lines: ls.map(l => ({ itemId: l.itemId, qty: Number(l.qty), unitPrice: l.unitPrice === '' ? undefined : Number(l.unitPrice) })) }); }}><PackagePlus size={14}/>Receive</button></>}>
      <div style={grid}>
        <Field label="Date"><input style={inp} type="date" max={todayIso()} value={h.date} onChange={e => setH({ ...h, date: e.target.value })}/></Field>
        <Field label="PO / DN no."><input style={inp} value={h.poNumber} onChange={e => setH({ ...h, poNumber: e.target.value })} data-f="po"/></Field>
        <Field label="Supplier"><input style={inp} value={h.supplier} onChange={e => setH({ ...h, supplier: e.target.value })}/></Field>
        <Field label="Remarks"><input style={inp} value={h.remarks} onChange={e => setH({ ...h, remarks: e.target.value })}/></Field>
      </div>
      {rfqs.length > 0 && <div style={{ fontSize: 12, color: '#4F46E5', marginTop: 8, fontWeight: 600 }}>Against RFQ {rfqs.join(', ')} — the RFQ mark is cleared once the stock is above the re-order level.</div>}
      <div style={{ margin: '12px 0 8px' }}><ItemPicker items={items} exclude={lines.map(l => l.itemId)} onPick={id => setLines(x => [...x, { itemId: id, qty: '', unitPrice: String(items.find(i => i.id === id)?.unitPrice || '') }])}/></div>
      <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 560 }}>
        <thead><tr><th>Item</th><th style={{ textAlign: 'right' }}>In stock</th><th>Qty received</th><th>Unit price (AED)</th><th/></tr></thead>
        <tbody>{lines.map((l, n) => { const i = items.find(x => x.id === l.itemId)!; return <tr key={l.itemId}>
          <td><b style={{ fontFamily: 'monospace', color: '#2563EB', fontSize: 11 }}>{i.code}</b> {i.name}</td><td style={{ textAlign: 'right' }}>{i.stock} {i.unit}</td>
          <td><input style={num} type="number" min={0} value={l.qty} data-qty onChange={e => setLines(x => x.map((y, k) => k === n ? { ...y, qty: e.target.value } : y))}/></td>
          <td><input style={{ ...num, width: 90 }} type="number" min={0} step="0.01" value={l.unitPrice} onChange={e => setLines(x => x.map((y, k) => k === n ? { ...y, unitPrice: e.target.value } : y))}/></td>
          <td><button style={{ ...B.plain, padding: '3px 6px' }} onClick={() => setLines(x => x.filter((_, k) => k !== n))}><X size={12}/></button></td></tr>; })}
          {!lines.length && <tr><td colSpan={5} style={{ textAlign: 'center', color: '#64748B' }}>Add the items received</td></tr>}</tbody></table></div>
    </Modal>
  );
}

function AdjustModal({ items, busy, onClose, onSave }: { items: SafetyItem[]; busy: boolean; onClose: () => void; onSave: (b: any) => void }) {
  const [lines, setLines] = useState<{ itemId: string; counted: string }[]>([]);
  const [remarks, setRemarks] = useState('Physical stock count'); const [date, setDate] = useState(todayIso());
  return (
    <Modal title="Stock count / correction" sub="Enter the counted quantity; the difference is saved as a correction with the reason." width={760} onClose={onClose}
      footer={<><button style={B.plain} onClick={onClose}>Close</button><button style={B.blue} disabled={busy} onClick={() => {
        const ls = lines.map(l => { const i = items.find(x => x.id === l.itemId)!; return { itemId: l.itemId, qty: l.counted === '' ? 0 : Number(l.counted) - i.stock }; }).filter(l => l.qty);
        if (!ls.length) return toast.error('No difference to save'); onSave({ date, remarks, lines: ls }); }}>Save correction</button></>}>
      <div style={grid}><Field label="Date"><input style={inp} type="date" max={todayIso()} value={date} onChange={e => setDate(e.target.value)}/></Field>
        <Field label="Reason *"><input style={inp} value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="stock count, damaged, expired, lost…"/></Field></div>
      <div style={{ margin: '12px 0 8px' }}><ItemPicker items={items} exclude={lines.map(l => l.itemId)} onPick={id => setLines(x => [...x, { itemId: id, counted: '' }])} label="Item counted"/></div>
      <table className="data-table" style={{ fontSize: 12, width: '100%' }}><thead><tr><th>Item</th><th style={{ textAlign: 'right' }}>System</th><th>Counted</th><th style={{ textAlign: 'right' }}>Difference</th></tr></thead>
        <tbody>{lines.map((l, n) => { const i = items.find(x => x.id === l.itemId)!; const d = l.counted === '' ? 0 : Number(l.counted) - i.stock; return <tr key={l.itemId}><td>{i.code} {i.name}</td><td style={{ textAlign: 'right' }}>{i.stock}</td>
          <td><input style={num} type="number" min={0} value={l.counted} onChange={e => setLines(x => x.map((y, k) => k === n ? { ...y, counted: e.target.value } : y))}/></td><td style={{ textAlign: 'right', fontWeight: 800, color: d < 0 ? '#B91C1C' : d > 0 ? '#15803D' : '#64748B' }}>{d > 0 ? '+' : ''}{d}</td></tr>; })}</tbody></table>
    </Modal>
  );
}

function SlipModal({ items, preset, isManager, employees, me, busy, onClose, onSave }: { items: SafetyItem[]; preset: string[]; isManager: boolean; employees: any[]; me: string; busy: boolean; onClose: () => void; onSave: (b: any) => void }) {
  const people = useMemo(() => employees.filter((e: any) => e.status !== 'resigned' && e.status !== 'not_joined').sort((a: any, b: any) => a.name.localeCompare(b.name)), [employees]);
  const [lines, setLines] = useState(() => preset.map(id => ({ itemId: id, qty: '1' })));
  const [h, setH] = useState({ issuedToName: isManager ? '' : me, area: '', equipment: '', purpose: 'LOTO / isolation', permitNo: '', returnBy: '', remarks: '', date: todayIso() });
  const anyReturnable = lines.some(l => items.find(i => i.id === l.itemId)?.returnable);
  return (
    <Modal title="New electrical safety issue slip" sub={isManager ? 'Your slip is issued at once (Manager / Deputy).' : 'The slip goes to the Manager / Deputy for approval; the stock leaves the store once it is approved.'} width={820} onClose={onClose}
      footer={<><button style={B.plain} onClick={onClose}>Close</button><button style={B.blue} disabled={busy} data-save-slip onClick={() => {
        const ls = lines.filter(l => Number(l.qty) > 0); if (!ls.length) return toast.error('Add at least one item with quantity');
        const emp = people.find((e: any) => e.name === h.issuedToName);
        onSave({ ...h, issuedToEmpId: emp?.empId || '', lines: ls.map(l => ({ itemId: l.itemId, qty: Number(l.qty) })) }); }}>{isManager ? 'Issue' : 'Send for approval'}</button></>}>
      <div style={grid}>
        <Field label="Issued to *"><input style={inp} list="safety-people" value={h.issuedToName} onChange={e => setH({ ...h, issuedToName: e.target.value })} data-f="to"/>
          <datalist id="safety-people">{people.map((e: any) => <option key={e.id} value={e.name}>{e.designation}</option>)}</datalist></Field>
        <Field label="Area"><select style={inp} value={h.area} onChange={e => setH({ ...h, area: e.target.value })}><option value="">—</option>{SPARE_USE_AREAS.map(a => <option key={a}>{a}</option>)}</select></Field>
        <Field label="Equipment / panel"><input style={inp} value={h.equipment} onChange={e => setH({ ...h, equipment: e.target.value })} placeholder="e.g. MCC-3 feeder 7" data-f="equipment"/></Field>
        <Field label="Purpose"><select style={inp} value={h.purpose} onChange={e => setH({ ...h, purpose: e.target.value })}>{SAFETY_PURPOSES.map(p => <option key={p}>{p}</option>)}</select></Field>
        <Field label="Work permit / LOTO no."><input style={inp} value={h.permitNo} onChange={e => setH({ ...h, permitNo: e.target.value })} placeholder="PTW / LOTO register no." data-f="permit"/></Field>
        {anyReturnable && <Field label="Return by (returnable items)"><input style={inp} type="date" min={todayIso()} value={h.returnBy} onChange={e => setH({ ...h, returnBy: e.target.value })}/></Field>}
        <Field label="Remarks" span><input style={inp} value={h.remarks} onChange={e => setH({ ...h, remarks: e.target.value })}/></Field>
      </div>
      <div style={{ margin: '12px 0 8px' }}><ItemPicker items={items.filter(i => i.free > 0)} exclude={lines.map(l => l.itemId)} onPick={id => setLines(x => [...x, { itemId: id, qty: '1' }])}/></div>
      <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 520 }}>
        <thead><tr><th>Item</th><th style={{ textAlign: 'right' }}>Free</th><th>Qty</th><th>Returnable</th><th/></tr></thead>
        <tbody>{lines.map((l, n) => { const i = items.find(x => x.id === l.itemId); if (!i) return null; const over = Number(l.qty) > i.free; return <tr key={l.itemId}>
          <td><b style={{ fontFamily: 'monospace', color: '#2563EB', fontSize: 11 }}>{i.code}</b> {i.name}</td><td style={{ textAlign: 'right' }}>{i.free} {i.unit}</td>
          <td><input style={{ ...num, borderColor: over ? '#F87171' : '#CBD5E1' }} type="number" min={1} max={i.free} value={l.qty} data-qty onChange={e => setLines(x => x.map((y, k) => k === n ? { ...y, qty: e.target.value } : y))}/>{over && <div style={{ fontSize: 10, color: '#B91C1C' }}>only {i.free} free</div>}</td>
          <td>{i.returnable ? chip('Return after job', '#E0E7FF', '#4338CA') : '—'}</td>
          <td><button style={{ ...B.plain, padding: '3px 6px' }} onClick={() => setLines(x => x.filter((_, k) => k !== n))}><X size={12}/></button></td></tr>; })}
          {!lines.length && <tr><td colSpan={5} style={{ textAlign: 'center', color: '#64748B' }}>Search above and add the items</td></tr>}</tbody></table></div>
    </Modal>
  );
}

function ApproveModal({ slip, items, busy, onClose, onSave }: { slip: SafetySlip; items: SafetyItem[]; busy: boolean; onClose: () => void; onSave: (b: any) => void }) {
  const [qty, setQty] = useState(slip.lines.map(l => String(l.qty))); const [comment, setComment] = useState('');
  return (
    <Modal title={`Approve ${slip.slipNo}`} sub={`For ${slip.issuedToName} · ${[slip.purpose, slip.equipment, slip.area, slip.permitNo && `permit ${slip.permitNo}`].filter(Boolean).join(' · ')} · raised by ${nameOnly(slip.requestedBy)}`} width={700} onClose={onClose}
      footer={<><button style={B.plain} onClick={onClose}>Close</button><button style={B.green} disabled={busy} data-confirm-approve onClick={() => onSave({ qty: qty.map(Number), comment })}><Check size={14}/>Approve &amp; issue</button></>}>
      <table className="data-table" style={{ fontSize: 12, width: '100%' }}><thead><tr><th>Item</th><th style={{ textAlign: 'right' }}>Asked</th><th style={{ textAlign: 'right' }}>In stock</th><th>Approve</th></tr></thead>
        <tbody>{slip.lines.map((l, n) => { const i = items.find(x => x.id === l.itemId); return <tr key={n}><td>{l.code} {l.name}</td><td style={{ textAlign: 'right' }}>{l.qty} {l.unit}</td><td style={{ textAlign: 'right', color: (i?.stock || 0) < l.qty ? '#B91C1C' : undefined }}>{i?.stock ?? '—'}</td>
          <td><input style={num} type="number" min={0} max={l.qty} value={qty[n]} onChange={e => setQty(x => x.map((y, k) => k === n ? e.target.value : y))}/></td></tr>; })}</tbody></table>
      <div style={{ marginTop: 10 }}><Field label="Comment (optional)"><input style={inp} value={comment} onChange={e => setComment(e.target.value)}/></Field></div>
    </Modal>
  );
}

function ReturnModal({ slip, busy, onClose, onSave }: { slip: SafetySlip; busy: boolean; onClose: () => void; onSave: (b: any) => void }) {
  const [qty, setQty] = useState(slip.lines.map(l => l.returnable ? String(l.qty - (l.returnedQty || 0)) : '0'));
  const [date, setDate] = useState(todayIso()); const [remarks, setRemarks] = useState('Good condition');
  return (
    <Modal title={`Return to store — ${slip.slipNo}`} sub={`Issued to ${slip.issuedToName}. Returnable devices are filled in; enter unused consumables if any.`} width={680} onClose={onClose}
      footer={<><button style={B.plain} onClick={onClose}>Close</button><button style={B.green} disabled={busy} data-save-return onClick={() => onSave({ qty: qty.map(Number), date, remarks })}><RotateCcw size={14}/>Save return</button></>}>
      <table className="data-table" style={{ fontSize: 12, width: '100%' }}><thead><tr><th>Item</th><th style={{ textAlign: 'right' }}>Still out</th><th>Returned now</th></tr></thead>
        <tbody>{slip.lines.map((l, n) => <tr key={n}><td>{l.name}{l.returnable ? ' · returnable' : ''}</td><td style={{ textAlign: 'right' }}>{l.qty - (l.returnedQty || 0)} {l.unit}</td>
          <td><input style={num} type="number" min={0} max={l.qty - (l.returnedQty || 0)} value={qty[n]} onChange={e => setQty(x => x.map((y, k) => k === n ? e.target.value : y))}/></td></tr>)}</tbody></table>
      <div style={{ ...grid, marginTop: 10 }}><Field label="Date"><input style={inp} type="date" max={todayIso()} value={date} onChange={e => setDate(e.target.value)}/></Field>
        <Field label="Condition / remarks"><input style={inp} value={remarks} onChange={e => setRemarks(e.target.value)}/></Field></div>
      {slip.lines.some(l => l.returnable) && <div style={{ fontSize: 11, color: '#B45309', marginTop: 8, display: 'flex', gap: 5, alignItems: 'center' }}><AlertTriangle size={12}/>A damaged / lost device: return what came back, then record the loss with Stock count (reason).</div>}
    </Modal>
  );
}

type RfqLine = { id: string; code: string; category: string; description: string; make: string; stock: number; min: number; unit: string };
function RfqModal({ kind, lines: src, user, busy, onClose, onSave }: { kind: 'safety' | 'ppe'; lines: RfqLine[]; user: any; busy: boolean; onClose: () => void; onSave: (b: any) => void }) {
  const reorder = (l: RfqLine) => Math.max(1, 2 * (l.min || 0) - Math.max(0, l.stock));   // back to twice the re-order level
  const [g, setG] = useState(() => ({
    subject: kind === 'safety' ? `Supply of electrical safety devices (LOTO) — re-order (${src.length} item${src.length > 1 ? 's' : ''})` : `Supply of PPE — re-order (${src.length} item${src.length > 1 ? 's' : ''})`,
    requiredBy: '', estimatedBudget: '', purposeOfRFQ: kind === 'safety' ? 'Electrical safety stock re-order (re-order level reached)' : 'PPE store re-order (re-order level reached)',
    scopeOfWork: kind === 'safety' ? 'Supply of electrical safety / LOTO devices to E&I safety store' : 'Supply of PPE to E&I PPE store',
    contactPerson: user?.name || '', contactEmail: RFQ_DEFAULT_EMAIL, contactPhone: RFQ_DEFAULT_PHONE, vendors: '',
  }));
  const [lines, setLines] = useState(() => src.map(l => ({ ...l, quantity: String(reorder(l)), unit: toRfqUnit(l.unit || 'Nos'), remarks: l.code ? `Code ${l.code}` : '' })));
  const f = (k: keyof typeof g, label: string, type = 'text') => <Field label={label}><input style={inp} type={type} value={g[k]} onChange={e => setG({ ...g, [k]: e.target.value })}/></Field>;
  return (
    <Modal title={kind === 'safety' ? 'Raise RFQ — electrical safety re-order' : 'Raise RFQ — PPE re-order'} sub={`${lines.length} item(s) in one RFQ · saved as Draft in Purchase → RFQ with the next RFQ number`} width={960} onClose={onClose}
      footer={<><button style={B.plain} onClick={onClose}>Close</button><button style={B.indigo} disabled={busy} data-save-rfq onClick={() => {
        if (!g.subject.trim()) return toast.error('Enter the RFQ subject');
        if (lines.some(l => !l.description.trim() || !(Number(l.quantity) > 0))) return toast.error('Every line needs a description and quantity');
        const { estimatedBudget, ...head } = g;
        onSave({ ids: lines.map(l => l.id), rfq: { ...head, estimatedBudget: Number(estimatedBudget) || 0, from: RFQ_DEFAULT_FROM, submissionDeadline: RFQ_DEFAULT_DEADLINE,
          items: lines.map(l => ({ category: l.category, description: l.description, make: l.make, quantity: Number(l.quantity), unit: l.unit, criticalRemarks: l.remarks })) } }); }}><FileText size={14}/>Save RFQ</button></>}>
      <div style={grid}>
        <Field label="Subject *" span><input style={inp} value={g.subject} onChange={e => setG({ ...g, subject: e.target.value })}/></Field>
        {f('requiredBy', 'Required by', 'date')}{f('estimatedBudget', 'Est. budget (AED)', 'number')}{f('vendors', 'Vendor(s)')}{f('contactPerson', 'Contact person')}{f('contactEmail', 'Email')}{f('contactPhone', 'Phone')}
      </div>
      <div style={{ overflowX: 'auto', marginTop: 12 }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 760 }}>
        <thead><tr><th>#</th><th>Description</th><th>Make / model</th><th style={{ textAlign: 'right' }}>Stock / min</th><th>Qty</th><th>Unit</th><th>Remarks</th></tr></thead>
        <tbody>{lines.map((l, n) => { const set = (k: string, v: string) => setLines(x => x.map((y, j) => j === n ? { ...y, [k]: v } : y)); return <tr key={l.id}>
          <td>{n + 1}</td><td><input style={inp} value={l.description} onChange={e => set('description', e.target.value)}/></td><td style={{ width: 150 }}><input style={inp} value={l.make} onChange={e => set('make', e.target.value)}/></td>
          <td style={{ textAlign: 'right', color: '#B91C1C', fontWeight: 700, whiteSpace: 'nowrap' }}>{l.stock} / {l.min}</td>
          <td style={{ width: 80 }}><input style={inp} type="number" min={1} value={l.quantity} onChange={e => set('quantity', e.target.value)} data-rfq-qty/></td>
          <td style={{ width: 80 }}><input style={inp} value={l.unit} onChange={e => set('unit', e.target.value)}/></td><td style={{ width: 150 }}><input style={inp} value={l.remarks} onChange={e => set('remarks', e.target.value)}/></td></tr>; })}</tbody></table></div>
      <div style={{ fontSize: 11, color: '#64748B', marginTop: 6 }}>Quantity suggested to bring the stock back to twice the re-order level. The items are marked "on RFQ" until stock is received above the re-order level.</div>
    </Modal>
  );
}

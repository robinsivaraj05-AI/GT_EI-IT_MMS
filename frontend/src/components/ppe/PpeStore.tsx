import { useMemo, useState } from 'react';
import { PackagePlus, PackageMinus, ClipboardCheck, Download, Trash2, Plus, X, Search, AlertTriangle } from 'lucide-react';
import * as XLSX from 'xlsx';
import { apiFetch } from '../../utils/api';
import { GENERAL_ID, monthLabel, stockKey, type PpeItem, type PpeRequest, type PpeStockTxn } from '../../config/ppe';

// Safety → PPE Requests → PPE store: department stock of safety materials.
// Receipts (against a monthly / project request — partly or fully — or direct), issues to employees, stock-count corrections.

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => iso(new Date());
const fmtD = (s?: string) => { if (!s) return '—'; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' }); };
const nameOnly = (s: string) => (s || '').replace(/\s*\(.*\)$/, '');
const n0 = (v: number) => v.toLocaleString('en-US');
const SIZE_KEY: Record<string, 'shoeSize' | 'coverallSize' | 'gloveSize'> = { shoe: 'shoeSize', coverall: 'coverallSize', glove: 'gloveSize' };

const inp: React.CSSProperties = { width: '100%', boxSizing: 'border-box', padding: '7px 9px', fontSize: 13, border: '1px solid #CBD5E1', borderRadius: 8, background: '#fff', color: '#1E293B' };
const lbl: React.CSSProperties = { fontSize: 11, fontWeight: 700, color: '#475569', marginBottom: 4, display: 'block' };
const num: React.CSSProperties = { width: 64, padding: '5px 4px', fontSize: 13, textAlign: 'center', border: '1px solid #CBD5E1', borderRadius: 6, background: '#fff' };
const btn = (bg: string, bd: string, c: string): React.CSSProperties => ({ padding: '6px 12px', borderRadius: 8, border: `1px solid ${bd}`, background: bg, color: c, fontWeight: 700, fontSize: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap' });
const KIND: Record<string, [string, string, string]> = { Receipt: ['#DCFCE7', '#15803D', 'Received'], Issue: ['#DBEAFE', '#1D4ED8', 'Issued'], Adjustment: ['#FEF3C7', '#B45309', 'Correction'] };

function Modal({ title, width, onClose, children, footer }: { title: string; width: number; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="glass-card" onClick={e => e.stopPropagation()} style={{ width: `min(${width}px, 95vw)`, padding: 22, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', marginBottom: 12 }}><div style={{ fontSize: 16, fontWeight: 800, color: '#1E293B' }}>{title}</div>
          <button onClick={onClose} style={{ marginLeft: 'auto', border: 'none', background: 'none', cursor: 'pointer', color: '#64748B' }}><X size={18}/></button></div>
        {children}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>{footer}</div>
      </div>
    </div>
  );
}

// ── helpers ──
export function balancesOf(txns: PpeStockTxn[]) {
  const m = new Map<string, number>(); txns.forEach(t => m.set(stockKey(t), (m.get(stockKey(t)) || 0) + t.qty)); return m;
}
/** requested quantity of a monthly / project request per item (+ size for sized items, from each employee's size) */
export function requestRows(r: PpeRequest, items: PpeItem[]) {
  const rows = new Map<string, { itemId: string; name: string; unit: string; size: string; requested: number }>();
  const add = (itemId: string, name: string, unit: string, size: string, q: number) => { if (!q) return; const k = `${itemId}|${size}`; const x = rows.get(k); if (x) x.requested += q; else rows.set(k, { itemId, name, unit, size, requested: q }); };
  if (r.type === 'Monthly') r.items.forEach(i => { const sk = SIZE_KEY[items.find(m => m.id === i.itemId)?.sizeType || '']; r.lines.forEach(l => add(i.itemId, i.name, i.unit, sk ? (l[sk] || '') : '', Number(l.qty?.[i.itemId]) || 0)); });
  else r.projLines.filter(l => l.include && l.qty > 0).forEach(l => add(l.itemId, l.name, l.unit, '', l.qty));
  return [...rows.values()];
}
export const receiptsOf = (txns: PpeStockTxn[], requestId: string) => txns.filter(t => t.kind === 'Receipt' && t.refType === 'request' && t.refId === requestId);
/** received so far against a request: total and per item */
export function receivedSummary(r: PpeRequest, items: PpeItem[], txns: PpeStockTxn[]) {
  const req = requestRows(r, items).reduce((s, x) => s + x.requested, 0), got = receiptsOf(txns, r.id).reduce((s, t) => s + t.qty, 0);
  return { requested: req, received: got };
}
export const canReceive = (r: PpeRequest, txns: PpeStockTxn[]) => r.status === 'Draft' || r.status === 'Sent' || r.status === 'Partly received' || (r.status === 'Received' && !receiptsOf(txns, r.id).length);
/** per request line: requested, received into stock, not supplied (rejected by Safety), balance still open */
export function requestProgress(r: PpeRequest, items: PpeItem[], txns: PpeStockTxn[]) {
  const got = receiptsOf(txns, r.id), rej = r.rejected || [];
  return requestRows(r, items).map(x => {
    const g = got.filter(t => t.itemId === x.itemId && (t.size || '') === x.size).reduce((s, t) => s + t.qty, 0);
    const j = rej.filter(t => t.itemId === x.itemId && (t.size || '') === x.size).reduce((s, t) => s + (Number(t.qty) || 0), 0);
    return { ...x, got: g, rej: j, bal: Math.max(0, x.requested - g - j) };
  });
}

type Row = { itemId: string; name: string; unit: string; size: string; qty: number; rejNow?: number; requested?: number; got?: number; rej?: number; extra?: boolean; special?: boolean };
type Who = { empId: string; empName: string; designation: string };

// ── Receive into stock (fully / partly) and close what Safety will not supply ──
export function ReceiveModal({ request, mode = 'full', reqs, items, txns, saving, onClose, onSave }: {
  request?: PpeRequest; mode?: 'full' | 'part'; reqs: PpeRequest[]; items: PpeItem[]; txns: PpeStockTxn[]; saving: boolean; onClose: () => void;
  onSave: (body: any) => void;
}) {
  const open = reqs.filter(r => canReceive(r, txns));
  const rowsFor = (r?: PpeRequest, m = mode): Row[] => {
    if (!r) return [{ itemId: '', name: '', unit: 'Nos', size: '', qty: 0, extra: true }];
    return requestProgress(r, items, txns).map(x => ({ ...x, qty: m === 'full' ? x.bal : 0, rejNow: 0 }));
  };
  const [reqId, setReqId] = useState(request?.id || '');
  const [date, setDate] = useState(todayIso());
  const [party, setParty] = useState('Safety department');
  const [refNo, setRefNo] = useState('');
  const [remarks, setRemarks] = useState('');
  const [rejReason, setRejReason] = useState('');
  const [rows, setRows] = useState<Row[]>(rowsFor(request));
  const r = reqs.find(x => x.id === reqId);
  const pick = (id: string) => { setReqId(id); setRows(rowsFor(reqs.find(x => x.id === id))); };
  const setRow = (n: number, p: Partial<Row>) => setRows(x => x.map((y, k) => k === n ? { ...y, ...p } : y));
  const balOf = (x: Row) => Math.max(0, (x.requested || 0) - (x.got || 0) - (x.rej || 0));
  const active = items.filter(i => i.active);
  const total = rows.reduce((s, x) => s + (x.qty || 0), 0), totalRej = rows.reduce((s, x) => s + (x.rejNow || 0), 0);
  const over = rows.filter(x => !x.extra && (x.qty || 0) + (x.rejNow || 0) > balOf(x) && (x.rejNow || 0) > 0);
  const save = () => {
    const lines = rows.filter(x => x.qty > 0 && (x.itemId || x.name.trim())).map(x => ({ itemId: x.itemId, name: x.name, unit: x.unit, size: x.size, qty: x.qty }));
    const rejects = rows.filter(x => !x.extra && (x.rejNow || 0) > 0).map(x => ({ itemId: x.itemId, name: x.name, unit: x.unit, size: x.size, qty: x.rejNow }));
    if (!lines.length && !rejects.length) return alert('Enter the received quantity for at least one item.');
    if (over.length) return alert(`Received + not supplied is more than the balance for: ${over.map(x => x.name).join(', ')}.`);
    if (rejects.length && !rejReason.trim()) return alert('Give the reason why Safety will not supply the balance.');
    onSave({ requestId: reqId || undefined, date, party, refNo, remarks, lines, rejects, rejectReason: rejReason.trim() });
  };
  const head = r ? `${r.requestNo} — ${r.type === 'Monthly' ? `Monthly ${monthLabel(r.month)}` : `Project ${r.project?.name}`}` : '';
  return (
    <Modal title={r ? `Receive into stock — ${head}` : 'Receive PPE into the department store'} width={940} onClose={() => !saving && onClose()} footer={<>
      <button className="btn-secondary" onClick={onClose} style={{ fontSize: 13 }}>Cancel</button>
      <button className="btn-primary" disabled={saving || (!total && !totalRej)} onClick={save} style={{ fontSize: 13 }}>{saving ? 'Saving…' : [total ? `Add ${total} to stock` : '', totalRej ? `${totalRej} not supplied` : ''].filter(Boolean).join(' · ')}</button></>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
        <label style={{ gridColumn: 'span 2' }}><span style={lbl}>Received against</span>
          <select style={inp} value={reqId} onChange={e => pick(e.target.value)}>
            <option value="">Direct receipt (no PPE request)</option>
            {[...open, ...(r && !open.includes(r) ? [r] : [])].map(x => <option key={x.id} value={x.id}>{x.requestNo} — {x.type === 'Monthly' ? `Monthly ${monthLabel(x.month)}` : `Project ${x.project?.name}`} ({x.status})</option>)}
          </select></label>
        <label><span style={lbl}>Date received</span><input type="date" style={inp} max={todayIso()} value={date} onChange={e => setDate(e.target.value)}/></label>
        <label><span style={lbl}>Received from</span><input style={inp} value={party} onChange={e => setParty(e.target.value)} placeholder="Safety department / supplier"/></label>
        {!reqId && <label><span style={lbl}>Delivery note / ref.</span><input style={inp} value={refNo} onChange={e => setRefNo(e.target.value)} placeholder="optional"/></label>}
        <label style={{ gridColumn: reqId ? 'span 2' : 'span 1' }}><span style={lbl}>Remarks</span><input style={inp} value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="optional"/></label>
      </div>
      {reqId && <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', margin: '12px 0 6px' }}>
        <span style={{ fontSize: 12, color: '#475569', marginRight: 4 }}>Quick fill:</span>
        <button type="button" onClick={() => setRows(x => x.map(y => y.extra ? y : { ...y, qty: balOf(y), rejNow: 0 }))} style={{ ...btn('#F0FDF4', '#86EFAC', '#15803D'), padding: '4px 10px', fontSize: 11 }}>Fully received (all balance)</button>
        <button type="button" onClick={() => setRows(x => x.map(y => y.extra ? y : { ...y, qty: 0, rejNow: 0 }))} style={{ ...btn('#FFFBEB', '#FCD34D', '#B45309'), padding: '4px 10px', fontSize: 11 }}>Partly received (enter quantities)</button>
        <button type="button" onClick={() => setRows(x => x.map(y => y.extra ? y : { ...y, rejNow: Math.max(0, balOf(y) - (y.qty || 0)) }))} style={{ ...btn('#FEF2F2', '#FECACA', '#B91C1C'), padding: '4px 10px', fontSize: 11 }}>Rest not supplied (reject balance)</button>
      </div>}
      {reqId && <div style={{ fontSize: 11, color: '#64748B', marginBottom: 6 }}>Enter what actually arrived. The balance stays open — receive it later against the same request, or mark it <b>not supplied</b> if Safety will not give it (the request is then closed).</div>}
      <table className="data-table" style={{ fontSize: 12, width: '100%', marginTop: reqId ? 0 : 12 }}>
        <thead><tr><th>PPE item</th><th style={{ width: 80 }}>Size</th>{reqId && <><th style={{ textAlign: 'center', width: 76 }}>Requested</th><th style={{ textAlign: 'center', width: 76 }}>Received</th><th style={{ textAlign: 'center', width: 82 }}>Not supplied</th><th style={{ textAlign: 'center', width: 70 }}>Balance</th></>}
          <th style={{ textAlign: 'center', width: 96, background: '#F0FDF4' }}>Receive now</th>{reqId && <th style={{ textAlign: 'center', width: 96, background: '#FEF2F2' }}>Not supplied</th>}<th style={{ width: 30 }}/></tr></thead>
        <tbody>{rows.map((x, n) => { const bal = balOf(x), left = bal - (x.qty || 0) - (x.rejNow || 0); return (
          <tr key={n} style={{ background: !x.extra && bal <= 0 ? '#F0FDF4' : undefined }}>
            <td>{x.extra ? <div style={{ display: 'flex', gap: 6 }}>
              <select style={{ ...inp, flex: 1 }} value={x.special ? '__special' : x.itemId} onChange={e => { const v = e.target.value, m = active.find(a => a.id === v); setRow(n, { itemId: v === '__special' ? '' : v, name: v === '__special' ? '' : m?.name || '', unit: m?.unit || 'Nos', special: v === '__special' }); }}>
                <option value="">Select PPE item</option>{active.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}<option value="__special">★ Other item (not in master list)…</option></select>
              {x.special && <input style={{ ...inp, flex: 1 }} value={x.name} onChange={e => setRow(n, { name: e.target.value })} placeholder="item name"/>}
            </div> : <><b>{x.name}</b> <span style={{ color: '#94A3B8' }}>{x.unit}</span></>}</td>
            <td>{x.extra ? <input style={inp} value={x.size} onChange={e => setRow(n, { size: e.target.value })} placeholder="—"/> : x.size || <span style={{ color: '#CBD5E1' }}>—</span>}</td>
            {reqId && <><td style={{ textAlign: 'center' }}>{x.extra ? '—' : x.requested}</td>
              <td style={{ textAlign: 'center', color: '#15803D', fontWeight: 700 }}>{x.extra ? '—' : x.got || ''}</td>
              <td style={{ textAlign: 'center', color: '#B91C1C', fontWeight: 700 }}>{x.extra ? '—' : x.rej || ''}</td>
              <td style={{ textAlign: 'center', fontWeight: 800, color: bal > 0 ? '#B45309' : '#15803D' }}>{x.extra ? '—' : bal > 0 ? bal : '✓'}</td></>}
            <td style={{ textAlign: 'center', background: '#F7FEF9' }}><input type="number" min={0} disabled={!x.extra && bal <= 0} style={num} value={x.qty || ''} onChange={e => setRow(n, { qty: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}/>
              {!x.extra && (x.qty || x.rejNow) ? <div style={{ fontSize: 10, color: left > 0 ? '#B45309' : left < 0 ? '#DC2626' : '#15803D', marginTop: 2 }}>{left > 0 ? `${left} stays open` : left < 0 ? `${-left} more than balance` : 'line complete'}</div> : null}</td>
            {reqId && <td style={{ textAlign: 'center', background: '#FFF8F8' }}>{x.extra ? '—' : <input type="number" min={0} max={bal} disabled={bal <= 0} style={num} value={x.rejNow || ''} onChange={e => setRow(n, { rejNow: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}/>}</td>}
            <td>{x.extra && <button type="button" onClick={() => setRows(y => y.filter((_, k) => k !== n))} style={{ border: 'none', background: 'none', color: '#DC2626', cursor: 'pointer' }}><Trash2 size={13}/></button>}</td>
          </tr>); })}</tbody>
      </table>
      {totalRej > 0 && <label style={{ display: 'block', marginTop: 10 }}><span style={{ ...lbl, color: '#B91C1C' }}>Reason — why Safety will not supply ({totalRej} pcs) *</span>
        <input style={{ ...inp, borderColor: '#FCA5A5' }} value={rejReason} onChange={e => setRejReason(e.target.value)} placeholder="e.g. out of stock at Safety, item discontinued, not approved"/></label>}
      <button type="button" onClick={() => setRows(x => [...x, { itemId: '', name: '', unit: 'Nos', size: '', qty: 0, extra: true }])} style={{ ...btn('#fff', '#E2E8F0', '#334155'), marginTop: 8 }}><Plus size={12}/> {reqId ? 'Extra item (not in the request)' : 'Add item'}</button>
    </Modal>
  );
}

// ── Delivery record of one request: requested / received / not supplied / balance, deliveries, issues ──
export function RequestRecordModal({ request: r, items, txns, isManager, saving, onClose, onReceive, onUndoReject }: {
  request: PpeRequest; items: PpeItem[]; txns: PpeStockTxn[]; isManager: boolean; saving: boolean; onClose: () => void;
  onReceive: (mode: 'full' | 'part') => void; onUndoReject: (rid: string) => void;
}) {
  const prog = requestProgress(r, items, txns);
  const sum = prog.reduce((a, x) => ({ req: a.req + x.requested, got: a.got + x.got, rej: a.rej + x.rej, bal: a.bal + x.bal }), { req: 0, got: 0, rej: 0, bal: 0 });
  const groups = new Map<string, PpeStockTxn[]>(); receiptsOf(txns, r.id).forEach(t => groups.set(t.groupId, [...(groups.get(t.groupId) || []), t]));
  const issues = txns.filter(t => t.kind === 'Issue' && t.refType === 'request' && t.refId === r.id);
  const issuedTo = new Map<string, PpeStockTxn[]>(); issues.forEach(t => issuedTo.set(t.party, [...(issuedTo.get(t.party) || []), t]));
  const open = sum.bal > 0 && canReceive(r, txns);
  const pct = sum.req ? Math.round(sum.got / sum.req * 100) : 0;
  const sec = (t: string) => <div style={{ fontSize: 12, fontWeight: 800, color: '#1E293B', margin: '14px 0 6px' }}>{t}</div>;
  return (
    <Modal title={`Delivery record — ${r.requestNo} (${r.type === 'Monthly' ? monthLabel(r.month) : r.project?.name})`} width={900} onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose} style={{ fontSize: 13 }}>Close</button>
      {isManager && open && <><button disabled={saving} onClick={() => onReceive('part')} style={btn('#FFFBEB', '#FCD34D', '#B45309')}><PackagePlus size={13}/> Partly received</button>
        <button disabled={saving} onClick={() => onReceive('full')} style={btn('#15803D', '#15803D', '#fff')}><PackagePlus size={13}/> Fully received</button></>}</>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
        {([['Requested', sum.req, '#334155'], ['Received into stock', sum.got, '#15803D'], ['Not supplied', sum.rej, '#B91C1C'], ['Balance open', sum.bal, sum.bal ? '#B45309' : '#15803D']] as const).map(([l, v, c]) =>
          <div key={l} style={{ border: '1px solid #E2E8F0', borderRadius: 8, padding: '8px 10px' }}><div style={{ fontSize: 11, color: '#64748B' }}>{l}</div><div style={{ fontSize: 18, fontWeight: 800, color: c }}>{v} <span style={{ fontSize: 11, fontWeight: 600 }}>pcs</span></div></div>)}
      </div>
      <div style={{ height: 6, borderRadius: 3, background: '#E2E8F0', overflow: 'hidden', display: 'flex', marginTop: 8 }}>
        <div style={{ width: `${sum.req ? sum.got / sum.req * 100 : 0}%`, background: '#16A34A' }}/><div style={{ width: `${sum.req ? sum.rej / sum.req * 100 : 0}%`, background: '#DC2626' }}/></div>
      <div style={{ fontSize: 11, color: '#64748B', marginTop: 3 }}>Status: <b>{r.status}</b> · {pct}% received{sum.rej ? ` · ${sum.rej} pcs not supplied` : ''}</div>
      {sec('Item-wise')}
      <table className="data-table" style={{ fontSize: 12, width: '100%' }}>
        <thead><tr><th>PPE item</th><th>Size</th><th style={{ textAlign: 'center' }}>Requested</th><th style={{ textAlign: 'center' }}>Received</th><th style={{ textAlign: 'center' }}>Not supplied</th><th style={{ textAlign: 'center' }}>Balance</th></tr></thead>
        <tbody>{prog.map(x => <tr key={x.itemId + x.size}><td><b>{x.name}</b> <span style={{ color: '#94A3B8' }}>{x.unit}</span></td><td>{x.size || '—'}</td><td style={{ textAlign: 'center' }}>{x.requested}</td>
          <td style={{ textAlign: 'center', color: '#15803D', fontWeight: 700 }}>{x.got || ''}</td><td style={{ textAlign: 'center', color: '#B91C1C', fontWeight: 700 }}>{x.rej || ''}</td>
          <td style={{ textAlign: 'center', fontWeight: 800, color: x.bal ? '#B45309' : '#15803D' }}>{x.bal || '✓'}</td></tr>)}</tbody>
      </table>
      {sec(`Deliveries received (${groups.size})`)}
      {groups.size === 0 ? <div style={{ fontSize: 12, color: '#94A3B8' }}>Nothing received yet.</div> :
        <table className="data-table" style={{ fontSize: 12, width: '100%' }}><thead><tr><th>Date</th><th>Entry</th><th>From</th><th>Items</th><th>By</th></tr></thead>
          <tbody>{[...groups.values()].sort((a, b) => a[0].date.localeCompare(b[0].date)).map(g => <tr key={g[0].groupId}><td style={{ whiteSpace: 'nowrap' }}>{fmtD(g[0].date)}</td><td style={{ fontFamily: 'monospace', color: '#64748B', whiteSpace: 'nowrap' }}>{g[0].txnNo}</td><td>{g[0].party}</td>
            <td>{g.map(t => `${t.qty} ${t.name}${t.size ? ` (${t.size})` : ''}`).join(' · ')}</td><td style={{ fontSize: 11, color: '#64748B' }}>{nameOnly(g[0].by)}</td></tr>)}</tbody></table>}
      {(r.rejected || []).length > 0 && <>{sec('Not supplied by Safety (closed)')}
        <table className="data-table" style={{ fontSize: 12, width: '100%' }}><thead><tr><th>Date</th><th>Item</th><th style={{ textAlign: 'center' }}>Qty</th><th>Reason</th><th>By</th>{isManager && <th/>}</tr></thead>
          <tbody>{(r.rejected || []).map(x => <tr key={x.rid}><td style={{ whiteSpace: 'nowrap' }}>{fmtD(x.date)}</td><td><b>{x.name}</b>{x.size ? ` (${x.size})` : ''}</td><td style={{ textAlign: 'center', color: '#B91C1C', fontWeight: 700 }}>{x.qty}</td><td>{x.reason}</td><td style={{ fontSize: 11, color: '#64748B' }}>{x.by}</td>
            {isManager && <td><button disabled={saving} title="Undo — the balance is open again" onClick={() => onUndoReject(x.rid)} style={{ border: 'none', background: 'none', color: '#DC2626', cursor: 'pointer' }}><Trash2 size={13}/></button></td>}</tr>)}</tbody></table></>}
      {r.type === 'Monthly' && <>{sec(`Issued to employees (${issuedTo.size})`)}
        {issuedTo.size === 0 ? <div style={{ fontSize: 12, color: '#94A3B8' }}>Not issued yet{sum.got ? ' — use “Issue to employees” in the monthly view.' : '.'}</div> :
          <table className="data-table" style={{ fontSize: 12, width: '100%' }}><thead><tr><th>Employee</th><th>Date</th><th>Items</th></tr></thead>
            <tbody>{[...issuedTo.entries()].map(([who, ts]) => <tr key={who}><td><b>{who}</b></td><td style={{ whiteSpace: 'nowrap' }}>{fmtD(ts[0].date)}</td><td>{ts.map(t => `${-t.qty} ${t.name}${t.size ? ` (${t.size})` : ''}`).join(' · ')}</td></tr>)}</tbody></table>}</>}
    </Modal>
  );
}

// ── Issue from stock ──
// "Other": PPE given to another department / an outside person (e.g. for an emergency job) — name + department typed in
export const OTHER_ID = 'OTHER';
export interface IssuePreset { itemId: string; name: string; unit: string }
export function IssueModal({ request, preset, items, txns, people, saving, onClose, onSave }: {
  request?: PpeRequest; preset?: IssuePreset; items: PpeItem[]; txns: PpeStockTxn[]; people: Who[]; saving: boolean; onClose: () => void; onSave: (body: any) => void;
}) {
  const bal = useMemo(() => balancesOf(txns), [txns]);
  const [date, setDate] = useState(todayIso());
  const [remarks, setRemarks] = useState('');
  // single issue
  const [who, setWho] = useState('');
  const [other, setOther] = useState({ name: '', dept: '', job: '' });
  const [rows, setRows] = useState<Row[]>([preset ? { ...preset, size: '', qty: 1 } : { itemId: '', name: '', unit: 'Nos', size: '', qty: 1 }]);
  // monthly issue as per the request list (employees only; the General stock line stays in the store)
  const issued = useMemo(() => new Set(request ? txns.filter(t => t.kind === 'Issue' && t.refType === 'request' && t.refId === request.id).map(t => t.empId) : []), [txns, request]);
  const monthly = useMemo(() => !request ? [] : request.lines.filter(l => l.empId !== GENERAL_ID).map(l => ({ l, lines: request.items.map(i => {
    const sk = SIZE_KEY[items.find(m => m.id === i.itemId)?.sizeType || '']; return { itemId: i.itemId, name: i.name, unit: i.unit, size: sk ? l[sk] || '' : '', qty: Number(l.qty?.[i.itemId]) || 0 }; }).filter(x => x.qty > 0) })).filter(x => x.lines.length), [request, items]);
  const [sel, setSel] = useState<Set<string>>(() => new Set(monthly.filter(m => !issued.has(m.l.empId)).map(m => m.l.empId)));
  const active = items.filter(i => i.active);
  const stockItems = useMemo(() => { const seen = new Map<string, { itemId: string; name: string; unit: string }>(); txns.forEach(t => { if (!t.itemId && !seen.has(stockKey(t))) seen.set(stockKey(t), { itemId: '', name: t.name, unit: t.unit }); }); return [...seen.values()]; }, [txns]);
  const setRow = (n: number, p: Partial<Row>) => setRows(x => x.map((y, k) => k === n ? { ...y, ...p } : y));
  const need = new Map<string, { name: string; qty: number }>();
  (request ? monthly.filter(m => sel.has(m.l.empId)).flatMap(m => m.lines) : rows.filter(x => x.qty > 0 && (x.itemId || x.name))).forEach(x => { const k = stockKey(x); need.set(k, { name: x.name, qty: (need.get(k)?.qty || 0) + x.qty }); });
  const short = [...need.entries()].filter(([k, v]) => (bal.get(k) || 0) < v.qty);
  const save = () => {
    if (request) {
      const issues = monthly.filter(m => sel.has(m.l.empId)).map(m => ({ empId: m.l.empId, empName: m.l.empName, lines: m.lines }));
      if (!issues.length) return alert('Tick at least one employee.');
      return onSave({ requestId: request.id, date, remarks, issues });
    }
    const p = people.find(x => x.empId === who);
    if (!p && who !== OTHER_ID) return alert('Select who receives the PPE.');
    if (who === OTHER_ID && (!other.name.trim() || !other.dept.trim())) return alert('Enter the name and the department of the person receiving the PPE.');
    const lines = rows.filter(x => x.qty > 0 && (x.itemId || x.name)).map(x => ({ itemId: x.itemId, name: x.name, unit: x.unit, size: x.size, qty: x.qty }));
    if (!lines.length) return alert('Enter at least one item and quantity.');
    if (who === OTHER_ID) return onSave({ empId: OTHER_ID, empName: `${other.name.trim()} (${other.dept.trim()})`, date, lines,
      remarks: ['Other department', other.job.trim() && `Job: ${other.job.trim()}`, remarks.trim()].filter(Boolean).join(' · ') });
    onSave({ empId: p!.empId, empName: p!.empId === GENERAL_ID ? 'General use' : p!.empName, date, remarks, lines });
  };
  return (
    <Modal title={request ? `Issue ${request.requestNo} (${monthLabel(request.month)}) to employees` : 'Issue PPE from the store'} width={request ? 860 : 700} onClose={() => !saving && onClose()} footer={<>
      <button className="btn-secondary" onClick={onClose} style={{ fontSize: 13 }}>Cancel</button>
      <button className="btn-primary" disabled={saving || !need.size || short.length > 0} onClick={save} style={{ fontSize: 13 }}>{saving ? 'Saving…' : 'Issue from stock'}</button></>}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12, marginBottom: 12 }}>
        {!request && <label style={{ gridColumn: 'span 2' }}><span style={lbl}>Issued to *</span><select style={inp} value={who} onChange={e => setWho(e.target.value)}>
          <option value="">Select employee</option>{people.map(p => <option key={p.empId} value={p.empId}>{p.empId === GENERAL_ID ? 'General use (team / visitors)' : `${p.empName} — ${p.designation} (${p.empId})`}</option>)}
          <option value={OTHER_ID}>Other — another department / person (emergency job)</option></select></label>}
        {!request && who === OTHER_ID && <>
          <label><span style={lbl}>Name *</span><input style={inp} value={other.name} onChange={e => setOther(o => ({ ...o, name: e.target.value }))} placeholder="Person receiving it"/></label>
          <label><span style={lbl}>Department *</span><input style={inp} list="ppe-other-depts" value={other.dept} onChange={e => setOther(o => ({ ...o, dept: e.target.value }))} placeholder="e.g. Production, Mechanical"/>
            <datalist id="ppe-other-depts">{['Production', 'Mechanical', 'Quality', 'Utilities', 'Stores', 'Civil', 'HSE', 'Contractor'].map(d => <option key={d} value={d}/>)}</datalist></label>
          <label style={{ gridColumn: 'span 2' }}><span style={lbl}>Job / reason</span><input style={inp} value={other.job} onChange={e => setOther(o => ({ ...o, job: e.target.value }))} placeholder="e.g. Emergency breakdown at furnace — no stock in their store"/></label></>}
        <label><span style={lbl}>Date</span><input type="date" style={inp} max={todayIso()} value={date} onChange={e => setDate(e.target.value)}/></label>
        <label style={{ gridColumn: request ? 'span 2' : 'span 1' }}><span style={lbl}>Remarks</span><input style={inp} value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="optional"/></label>
      </div>
      {request ? <>
        <div style={{ fontSize: 12, color: '#475569', marginBottom: 6 }}>Tick the employees who receive their PPE now. Employees already issued are unticked. The “General stock” line of the request stays in the store.</div>
        <table className="data-table" style={{ fontSize: 12, width: '100%' }}>
          <thead><tr><th style={{ width: 34 }}><input type="checkbox" checked={sel.size === monthly.length && monthly.length > 0} onChange={e => setSel(new Set(e.target.checked ? monthly.map(m => m.l.empId) : []))}/></th><th>Employee</th><th>PPE as per the request</th><th style={{ width: 120 }}>Status</th></tr></thead>
          <tbody>{monthly.map(m => <tr key={m.l.empId} style={{ opacity: sel.has(m.l.empId) ? 1 : 0.6 }}>
            <td><input type="checkbox" checked={sel.has(m.l.empId)} onChange={e => setSel(s => { const x = new Set(s); if (e.target.checked) x.add(m.l.empId); else x.delete(m.l.empId); return x; })}/></td>
            <td><b>{m.l.empName}</b><div style={{ fontSize: 10, color: '#94A3B8' }}>{m.l.designation} · {m.l.empId}</div></td>
            <td>{m.lines.map(x => `${x.qty} ${x.name}${x.size ? ` (${x.size})` : ''}`).join(' · ')}</td>
            <td>{issued.has(m.l.empId) ? <span style={{ color: '#15803D', fontWeight: 700 }}>already issued</span> : <span style={{ color: '#B45309', fontWeight: 700 }}>not issued</span>}</td>
          </tr>)}
          {monthly.length === 0 && <tr><td colSpan={4} style={{ padding: 20, textAlign: 'center', color: '#94A3B8' }}>No employee lines in this request.</td></tr>}</tbody>
        </table></> : <>
        <table className="data-table" style={{ fontSize: 12, width: '100%' }}>
          <thead><tr><th>PPE item</th><th style={{ width: 90 }}>Size</th><th style={{ textAlign: 'center', width: 80 }}>In stock</th><th style={{ textAlign: 'center', width: 90 }}>Issue</th><th style={{ width: 30 }}/></tr></thead>
          <tbody>{rows.map((x, n) => { const st = x.itemId || x.name ? bal.get(stockKey(x)) || 0 : undefined; return (
            <tr key={n}>
              <td><select style={inp} value={x.itemId || (x.name ? 'name:' + x.name : '')} onChange={e => { const v = e.target.value; if (v.startsWith('name:')) { const s2 = stockItems.find(s3 => 'name:' + s3.name === v); setRow(n, { itemId: '', name: s2?.name || '', unit: s2?.unit || 'Nos' }); } else { const m = active.find(a => a.id === v); setRow(n, { itemId: v, name: m?.name || '', unit: m?.unit || 'Nos' }); } }}>
                <option value="">Select PPE item</option>{active.map(a => <option key={a.id} value={a.id}>{a.name} — {bal.get(stockKey({ itemId: a.id, name: a.name })) || 0} in stock</option>)}
                {stockItems.map(s2 => <option key={s2.name} value={'name:' + s2.name}>★ {s2.name} — {bal.get(stockKey(s2)) || 0} in stock</option>)}</select></td>
              <td><input style={inp} value={x.size} onChange={e => setRow(n, { size: e.target.value })} placeholder="—"/></td>
              <td style={{ textAlign: 'center', fontWeight: 700, color: st !== undefined && st < x.qty ? '#DC2626' : '#15803D' }}>{st ?? '—'}</td>
              <td style={{ textAlign: 'center' }}><input type="number" min={0} style={num} value={x.qty || ''} onChange={e => setRow(n, { qty: Math.max(0, Math.floor(Number(e.target.value) || 0)) })}/></td>
              <td><button type="button" onClick={() => setRows(y => y.length > 1 ? y.filter((_, k) => k !== n) : y)} style={{ border: 'none', background: 'none', color: '#DC2626', cursor: 'pointer' }}><Trash2 size={13}/></button></td>
            </tr>); })}</tbody>
        </table>
        <button type="button" onClick={() => setRows(x => [...x, { itemId: '', name: '', unit: 'Nos', size: '', qty: 1 }])} style={{ ...btn('#fff', '#E2E8F0', '#334155'), marginTop: 8 }}><Plus size={12}/> Add item</button></>}
      {short.length > 0 && <div style={{ marginTop: 10, fontSize: 12, padding: '8px 10px', borderRadius: 8, background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C' }}>
        <AlertTriangle size={13} style={{ verticalAlign: -2 }}/> Not enough in stock: {short.map(([k, v]) => `${v.name} — need ${v.qty}, in stock ${bal.get(k) || 0}`).join('; ')}. Receive it first or reduce the quantity.</div>}
    </Modal>
  );
}

// ── Stock count / correction ──
export function AdjustModal({ items, txns, saving, onClose, onSave }: { items: PpeItem[]; txns: PpeStockTxn[]; saving: boolean; onClose: () => void; onSave: (body: any) => void }) {
  const bal = useMemo(() => balancesOf(txns), [txns]);
  const list = useMemo(() => { const m = new Map<string, { itemId: string; name: string; unit: string }>(); items.filter(i => i.active).forEach(i => m.set(stockKey({ itemId: i.id, name: i.name }), { itemId: i.id, name: i.name, unit: i.unit }));
    txns.forEach(t => { if (!m.has(stockKey(t))) m.set(stockKey(t), { itemId: t.itemId, name: t.name, unit: t.unit }); }); return [...m.entries()]; }, [items, txns]);
  const [count, setCount] = useState<Record<string, string>>({});
  const [date, setDate] = useState(todayIso());
  const [remarks, setRemarks] = useState('Physical stock count');
  const diffs = list.map(([k, it]) => ({ k, it, sys: bal.get(k) || 0, c: count[k] })).filter(x => x.c !== undefined && x.c !== '' && Number(x.c) !== x.sys);
  const save = () => { if (!diffs.length) return alert('Enter the counted quantity for the items that differ.'); onSave({ date, remarks, lines: diffs.map(d => ({ itemId: d.it.itemId, name: d.it.name, unit: d.it.unit, qty: Math.trunc(Number(d.c)) - d.sys })) }); };
  return (
    <Modal title="Stock count — correct the balance" width={720} onClose={() => !saving && onClose()} footer={<>
      <button className="btn-secondary" onClick={onClose} style={{ fontSize: 13 }}>Cancel</button>
      <button className="btn-primary" disabled={saving || !diffs.length} onClick={save} style={{ fontSize: 13 }}>{saving ? 'Saving…' : `Save ${diffs.length} correction${diffs.length === 1 ? '' : 's'}`}</button></>}>
      <div style={{ display: 'grid', gridTemplateColumns: '160px 1fr', gap: 12, marginBottom: 10 }}>
        <label><span style={lbl}>Date</span><input type="date" style={inp} max={todayIso()} value={date} onChange={e => setDate(e.target.value)}/></label>
        <label><span style={lbl}>Reason *</span><input style={inp} value={remarks} onChange={e => setRemarks(e.target.value)} placeholder="e.g. stock count, damaged, expired"/></label>
      </div>
      <div style={{ fontSize: 12, color: '#475569', marginBottom: 6 }}>Enter the quantity physically counted in the store. Only items where it differs from the system balance are corrected.</div>
      <table className="data-table" style={{ fontSize: 12, width: '100%' }}>
        <thead><tr><th>PPE item</th><th style={{ textAlign: 'center', width: 90 }}>System</th><th style={{ textAlign: 'center', width: 100 }}>Counted</th><th style={{ textAlign: 'center', width: 90 }}>Difference</th></tr></thead>
        <tbody>{list.map(([k, it]) => { const sys = bal.get(k) || 0, c = count[k], d = c === undefined || c === '' ? null : Math.trunc(Number(c)) - sys; return (
          <tr key={k}><td><b>{it.name}</b> <span style={{ color: '#94A3B8' }}>{it.unit}</span></td><td style={{ textAlign: 'center' }}>{sys}</td>
            <td style={{ textAlign: 'center' }}><input type="number" min={0} style={num} value={c ?? ''} onChange={e => setCount(x => ({ ...x, [k]: e.target.value }))}/></td>
            <td style={{ textAlign: 'center', fontWeight: 800, color: !d ? '#94A3B8' : d > 0 ? '#15803D' : '#DC2626' }}>{d === null ? '' : d > 0 ? `+${d}` : d || '0'}</td></tr>); })}</tbody>
      </table>
    </Modal>
  );
}

// ── PPE store tab ──
export function PpeStoreTab({ items, txns, reqs, isManager, onReceive, onIssue, onAdjust, onUndo, onOpenRequest }: {
  items: PpeItem[]; txns: PpeStockTxn[]; reqs: PpeRequest[]; isManager: boolean;
  onReceive: (r?: PpeRequest) => void; onIssue: (r?: PpeRequest, preset?: IssuePreset) => void; onAdjust: () => void; onUndo: (t: PpeStockTxn) => void; onOpenRequest: (r: PpeRequest) => void;
}) {
  const [q, setQ] = useState('');
  const [view, setView] = useState<'stock' | 'moves'>('stock');
  const [kind, setKind] = useState('');
  const [month, setMonth] = useState('');
  const [onlyStock, setOnlyStock] = useState(false);
  const thisMonth = todayIso().slice(0, 7);
  const stock = useMemo(() => {
    const m = new Map<string, { key: string; itemId: string; name: string; unit: string; category: string; minStock: number; inQ: number; outQ: number; adj: number; bal: number; sizes: Map<string, number>; last: string }>();
    const get = (key: string, it: { itemId: string; name: string; unit: string }) => { let x = m.get(key); if (!x) { const mi = items.find(i => i.id === it.itemId); x = { key, itemId: it.itemId, name: mi?.name || it.name, unit: mi?.unit || it.unit, category: mi?.category || 'Other', minStock: Number(mi?.minStock) || 0, inQ: 0, outQ: 0, adj: 0, bal: 0, sizes: new Map(), last: '' }; m.set(key, x); } return x; };
    items.filter(i => i.active).forEach(i => get(stockKey({ itemId: i.id, name: i.name }), { itemId: i.id, name: i.name, unit: i.unit }));
    txns.forEach(t => { const x = get(stockKey(t), t); if (t.kind === 'Receipt') x.inQ += t.qty; else if (t.kind === 'Issue') x.outQ -= t.qty; else x.adj += t.qty; x.bal += t.qty; if (t.size) x.sizes.set(t.size, (x.sizes.get(t.size) || 0) + t.qty); if (t.date > x.last) x.last = t.date; });
    // every active PPE item in master-list order (zero stock included), then items not in the master list
    return [...m.values()].sort((a, b) => (items.findIndex(i => i.id === a.itemId) + 1 || 999) - (items.findIndex(i => i.id === b.itemId) + 1 || 999));
  }, [items, txns]);
  const status = (x: typeof stock[number]) => x.bal < 0 ? ['Check (negative)', '#FEE2E2', '#B91C1C'] : x.bal === 0 ? ['Out of stock', '#FEE2E2', '#B91C1C'] : x.minStock && x.bal <= x.minStock ? ['Low — re-order', '#FEF3C7', '#B45309'] : ['OK', '#DCFCE7', '#15803D'];
  const shown = stock.filter(x => (!onlyStock || x.bal > 0) && (!q || `${x.name} ${x.category}`.toLowerCase().includes(q.toLowerCase())));
  const moves = txns.filter(t => (!kind || t.kind === kind) && (!month || t.date.slice(0, 7) === month) && (!q || `${t.name} ${t.party} ${t.refNo} ${t.txnNo} ${t.remarks}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  const pending = reqs.filter(r => r.status === 'Sent' || r.status === 'Partly received');
  const pcs = stock.reduce((s, x) => s + Math.max(0, x.bal), 0), low = stock.filter(x => x.bal < 0 || ((x.inQ || x.outQ) && x.bal === 0) || (x.minStock && x.bal <= x.minStock && x.bal > 0)).length;
  const inM = txns.filter(t => t.kind === 'Receipt' && t.date.slice(0, 7) === thisMonth).reduce((s, t) => s + t.qty, 0), outM = -txns.filter(t => t.kind === 'Issue' && t.date.slice(0, 7) === thisMonth).reduce((s, t) => s + t.qty, 0);
  const exportXlsx = () => {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stock.map(x => ({ Category: x.category, 'PPE item': x.name, Unit: x.unit, Received: x.inQ, Issued: x.outQ, Corrections: x.adj, 'In stock': x.bal, 'By size': [...x.sizes].filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([k, v]) => `${k}: ${v}`).join(', '), 'Re-order level': x.minStock || '', Status: status(x)[0], 'Last movement': x.last }))), 'Stock');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(moves.map(t => ({ Date: t.date, 'Entry no.': t.txnNo, Type: KIND[t.kind]?.[2], 'PPE item': t.name, Size: t.size, Qty: t.qty, Unit: t.unit, 'From / to': t.party, Source: t.source, Reference: t.refNo, Remarks: t.remarks, By: nameOnly(t.by) }))), 'Movements');
    XLSX.writeFile(wb, `PPE_store_${todayIso()}.xlsx`);
  };
  const tile = (l: string, v: string, s: string, c: string) => <div key={l} className="glass-card" style={{ padding: '10px 14px', borderLeft: `4px solid ${c}` }}><div style={{ fontSize: 11, color: '#64748B', fontWeight: 600 }}>{l}</div><div style={{ fontSize: 20, fontWeight: 800, color: '#0F172A' }}>{v}</div><div style={{ fontSize: 11, color: c, fontWeight: 700 }}>{s}</div></div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
        {tile('In stock', `${n0(pcs)} pcs`, `${stock.filter(x => x.bal > 0).length} PPE items`, '#2563EB')}
        {tile('Low / out of stock', String(low), 're-order or check', low ? '#DC2626' : '#15803D')}
        {tile('Received this month', `${n0(inM)} pcs`, monthLabel(thisMonth), '#15803D')}
        {tile('Issued this month', `${n0(outM)} pcs`, 'to employees / general / others', '#7C3AED')}
        {tile('Awaiting delivery', String(pending.length), 'requests sent / partly received', pending.length ? '#B45309' : '#64748B')}
      </div>
      {pending.length > 0 && <div className="glass-card" style={{ padding: '10px 14px', background: '#FFFBEB', border: '1px solid #FDE68A' }}>
        <div style={{ fontSize: 12, fontWeight: 800, color: '#92400E', marginBottom: 6 }}>PPE requests awaiting delivery from Safety</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{pending.map(r => { const s2 = receivedSummary(r, items, txns); return (
          <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 8, background: '#fff', border: '1px solid #FDE68A', borderRadius: 8, padding: '5px 8px', fontSize: 12 }}>
            <span role="button" onClick={() => onOpenRequest(r)} style={{ cursor: 'pointer' }}><b style={{ fontFamily: 'monospace', color: '#D97706' }}>{r.requestNo}</b> {r.type === 'Monthly' ? monthLabel(r.month) : r.project?.name}</span>
            <span style={{ color: '#64748B' }}>{s2.received} / {s2.requested} received</span>
            {isManager && <button onClick={() => onReceive(r)} style={{ ...btn('#F0FDF4', '#86EFAC', '#15803D'), padding: '3px 8px', fontSize: 11 }}><PackagePlus size={12}/> Receive</button>}
          </div>); })}</div>
      </div>}
      <div className="glass-card" style={{ padding: 0, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '12px 16px', borderBottom: '1px solid #E5E7EB', flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 3, background: '#F1F5F9', padding: 3, borderRadius: 8 }}>
            {([['stock', 'Stock'], ['moves', `Movements (${txns.length})`]] as const).map(([k, t]) => <button key={k} onClick={() => setView(k)} style={{ padding: '5px 12px', borderRadius: 6, border: 'none', cursor: 'pointer', fontSize: 12, fontWeight: 700, background: view === k ? '#fff' : 'transparent', color: view === k ? '#1E293B' : '#64748B' }}>{t}</button>)}
          </div>
          <div style={{ position: 'relative' }}><Search size={13} style={{ position: 'absolute', left: 9, top: 9, color: '#94A3B8' }}/><input style={{ ...inp, width: 200, paddingLeft: 28 }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search item, person, ref…"/></div>
          {view === 'stock' && <span style={{ fontSize: 12, color: '#475569' }}><b style={{ color: '#15803D' }}>{stock.filter(x => x.bal > 0).length}</b> in stock · <b style={{ color: '#DC2626' }}>{stock.filter(x => x.bal <= 0).length}</b> at zero · {stock.length} items</span>}
          {view === 'stock' && <label style={{ fontSize: 12, color: '#475569', display: 'flex', alignItems: 'center', gap: 5 }}><input type="checkbox" checked={onlyStock} onChange={e => setOnlyStock(e.target.checked)}/> only items in stock</label>}
          {view === 'moves' && <><select style={{ ...inp, width: 130 }} value={kind} onChange={e => setKind(e.target.value)}><option value="">All types</option><option value="Receipt">Received</option><option value="Issue">Issued</option><option value="Adjustment">Corrections</option></select>
            <input type="month" style={{ ...inp, width: 150 }} value={month} onChange={e => setMonth(e.target.value)}/></>}
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button onClick={exportXlsx} style={btn('#fff', '#E2E8F0', '#334155')}><Download size={13}/> Excel</button>
            {isManager && <><button onClick={onAdjust} style={btn('#fff', '#E2E8F0', '#334155')}><ClipboardCheck size={13}/> Stock count</button>
              <button onClick={() => onIssue()} style={btn('#EFF6FF', '#93C5FD', '#1D4ED8')}><PackageMinus size={13}/> Issue PPE</button>
              <button onClick={() => onReceive()} style={btn('#2563EB', '#2563EB', '#fff')}><PackagePlus size={13}/> Receive into stock</button></>}
          </div>
        </div>
        {view === 'stock' ? (
          <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 900 }}>
            <thead><tr><th>Category</th><th>PPE item</th><th style={{ textAlign: 'right' }}>Received</th><th style={{ textAlign: 'right' }}>Issued</th><th style={{ textAlign: 'right' }}>Corrections</th><th style={{ textAlign: 'right' }}>In stock</th>{isManager && <th style={{ width: 70 }}/>}<th>By size</th><th style={{ textAlign: 'right' }}>Re-order level</th><th>Status</th><th>Last movement</th></tr></thead>
            <tbody>{shown.map(x => { const [st, bg, c] = status(x); return (
              <tr key={x.key} style={{ background: x.bal <= 0 ? '#FFFBFB' : undefined }}>
                <td style={{ color: '#64748B' }}>{x.category}</td>
                <td><b>{x.name}</b> <span style={{ color: '#94A3B8' }}>{x.unit}</span>{!x.itemId && <span style={{ fontSize: 10, color: '#7C3AED', marginLeft: 6 }}>not in master list</span>}</td>
                <td style={{ textAlign: 'right', color: x.inQ ? '#15803D' : '#CBD5E1' }}>{x.inQ}</td>
                <td style={{ textAlign: 'right', color: x.outQ ? '#1D4ED8' : '#CBD5E1' }}>{x.outQ}</td>
                <td style={{ textAlign: 'right', color: x.adj ? '#B45309' : '#CBD5E1' }}>{x.adj > 0 ? `+${x.adj}` : x.adj}</td>
                <td style={{ textAlign: 'right' }}><span style={{ display: 'inline-block', minWidth: 44, textAlign: 'center', padding: '3px 8px', borderRadius: 8, fontSize: 15, fontWeight: 800, fontVariantNumeric: 'tabular-nums',
                  ...(x.bal <= 0 ? { background: '#FEF2F2', border: '1.5px solid #FECACA', color: '#DC2626' } : x.minStock && x.bal <= x.minStock ? { background: '#FFFBEB', border: '1.5px solid #FCD34D', color: '#B45309' } : { background: '#F0FDF4', border: '1.5px solid #86EFAC', color: '#15803D' }) }}>{x.bal}</span></td>
                {isManager && <td>{x.bal > 0 && <button title={`Issue ${x.name}`} data-issue={x.name} onClick={() => onIssue(undefined, { itemId: x.itemId || '', name: x.name, unit: x.unit })}
                  style={{ ...btn('#EFF6FF', '#93C5FD', '#1D4ED8'), padding: '3px 8px', fontSize: 11 }}><PackageMinus size={12}/> Issue</button>}</td>}
                <td style={{ fontSize: 11, color: '#475569' }}>{[...x.sizes].filter(([, v]) => v).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true })).map(([k, v]) => `${k}: ${v}`).join(' · ') || ''}</td>
                <td style={{ textAlign: 'right', color: '#64748B' }}>{x.minStock || '—'}</td>
                <td><span style={{ display: 'inline-block', padding: '2px 9px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: bg, color: c }}>{st}</span></td>
                <td style={{ fontSize: 11, color: '#64748B' }}>{fmtD(x.last)}</td>
              </tr>); })}
              {shown.length === 0 && <tr><td colSpan={isManager ? 11 : 10} style={{ padding: 28, textAlign: 'center', color: '#94A3B8' }}>No PPE items. Set up the PPE master list first.</td></tr>}</tbody>
          </table></div>
        ) : (
          <div style={{ overflowX: 'auto' }}><table className="data-table" style={{ fontSize: 12, width: '100%', minWidth: 1000 }}>
            <thead><tr><th>Date</th><th>Entry</th><th>Type</th><th>PPE item</th><th style={{ textAlign: 'right' }}>Qty</th><th>From / to</th><th>Reference</th><th>Remarks</th><th>By</th>{isManager && <th/>}</tr></thead>
            <tbody>{moves.map((t, n) => { const [bg, c, label] = KIND[t.kind] || KIND.Adjustment, first = n === 0 || moves[n - 1].groupId !== t.groupId; return (
              <tr key={t.id} style={{ borderTop: first ? undefined : 'none' }}>
                <td style={{ whiteSpace: 'nowrap' }}>{first ? fmtD(t.date) : ''}</td>
                <td style={{ fontFamily: 'monospace', color: '#64748B', whiteSpace: 'nowrap' }}>{first ? t.txnNo : ''}</td>
                <td><span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 10, fontSize: 11, fontWeight: 700, background: bg, color: c }}>{label}</span></td>
                <td><b>{t.name}</b>{t.size ? <span style={{ color: '#64748B' }}> · size {t.size}</span> : ''}</td>
                <td style={{ textAlign: 'right', fontWeight: 800, color: t.qty > 0 ? '#15803D' : '#DC2626' }}>{t.qty > 0 ? `+${t.qty}` : t.qty} <span style={{ fontWeight: 400, color: '#94A3B8' }}>{t.unit.toLowerCase()}</span></td>
                <td>{t.party || '—'}</td>
                <td style={{ fontSize: 11 }}>{t.source}{t.refNo ? <div style={{ fontFamily: 'monospace', color: '#D97706' }}>{t.refNo}</div> : null}</td>
                <td style={{ fontSize: 11, color: '#475569' }}>{t.remarks}</td>
                <td style={{ fontSize: 11, color: '#64748B' }}>{nameOnly(t.by)}</td>
                {isManager && <td>{first && <button title="Undo this entry (all its lines)" onClick={() => onUndo(t)} style={{ border: 'none', background: 'none', color: '#DC2626', cursor: 'pointer' }}><Trash2 size={13}/></button>}</td>}
              </tr>); })}
              {moves.length === 0 && <tr><td colSpan={10} style={{ padding: 28, textAlign: 'center', color: '#94A3B8' }}>No stock movements yet.{isManager ? ' Click “Receive into stock” when PPE arrives.' : ''}</td></tr>}</tbody>
          </table></div>
        )}
      </div>
      <div style={{ fontSize: 11, color: '#94A3B8' }}>Stock = received − issued ± stock-count corrections. Receipts against a monthly / project request update the request (partly received / received). Employee PPE requests handed over are issued from the stock automatically.</div>
    </div>
  );
}

import ServiceOrder from '../models/ServiceOrder';
import MaterialRequest from '../models/MaterialRequest';
import ToolLoan from '../models/ToolLoan';
import { ToolDamage, ToolSelfAudit } from '../models/ToolCustody';
import { PpeIndividual, PpeItem, PpeStockTxn } from '../models/Ppe';
import { SafetyItem, SafetyTxn, SafetySlip } from '../models/SafetyStock';
import Budget from '../models/Budget';
import SparePart from '../models/SparePart';
import SpareIssue from '../models/SpareIssue';
import { SPARE_CATEGORIES } from '../config/spareCategories';

// Requests raised by the team that are waiting for the Manager / Deputy, read live from each module,
// so the list is always current: an item disappears as soon as it is approved / rejected on its own page.
// Each item links to the page (and record) where the work continues.
export interface TeamRequest {
  type: 'gatepass' | 'material' | 'tool' | 'damage' | 'selfaudit' | 'ppe' | 'budget' | 'spareissue' | 'sparecat' | 'lowstock' | 'safetyslip' | 'safetylow' | 'ppelow';
  refId: string; no: string; title: string; detail: string; who: string; at: string; urgent: boolean; link: string;
}
const rows = async (M: any, q: { status: string }) => { try { const r: any = M.find(q); return ((typeof r?.lean === 'function' ? await r.lean() : await r) as any[]).filter(d => d?.status === q.status); } catch (e: any) { console.error('team requests:', e?.message); return []; } };
const nm = (s: unknown) => String(s ?? '').replace(/\s*\([^)]*@[^)]*\)\s*$/, '').trim();   // "Name (email)" → "Name"
const enc = encodeURIComponent;
const at = (d: any) => new Date(d?.createdAt || d?.updatedAt || Date.now()).toISOString();

export async function teamRequests(role: string): Promise<TeamRequest[]> {
  if (!['manager', 'deputy_manager'].includes(role)) return [];
  const out: TeamRequest[] = [];
  for (const d of await rows(ServiceOrder, { status: 'pending_approval' }))
    out.push({ type: 'gatepass', refId: String(d._id), no: d.srNo, title: `Gate pass — ${d.vendor}`, detail: `${d.purpose || ''} · ${(d.items || []).map((i: any) => `${i.qty ?? ''} ${i.unit ?? ''} ${i.description}`.trim()).join('; ')}`,
      who: nm(d.preparedSign?.name || d.requestedBy || d.createdBy), at: at(d), urgent: d.priority === 'Urgent', link: `/purchase/service?open=${enc(d.srNo)}` });
  for (const d of await rows(MaterialRequest, { status: 'Pending' }))
    out.push({ type: 'material', refId: String(d._id), no: d.mrNo, title: `Material — ${d.itemDescription}`, detail: `${d.quantity ?? ''} ${d.unit || ''}${d.area ? ` · ${d.area}` : ''}${d.requiredBy ? ` · needed by ${d.requiredBy}` : ''}${d.purpose ? ` · ${d.purpose}` : ''}`,
      who: nm(d.employeeName || d.requestedBy), at: at(d), urgent: ['Urgent', 'High'].includes(d.priority), link: `/material-requests?q=${enc(d.mrNo || d.itemDescription)}` });
  for (const d of await rows(ToolLoan, { status: 'Pending' }))
    out.push({ type: 'tool', refId: String(d._id), no: d.loanNo, title: `Tool issue — ${d.toolName}${d.quantity > 1 ? ` × ${d.quantity}` : ''}`, detail: `${d.handover || ''}${d.purpose ? ` · ${d.purpose}` : ''}${d.workLocation ? ` · ${d.workLocation}` : ''}`,
      who: nm(d.issuedToName || d.recordedBy), at: at(d), urgent: false, link: `/tools-log?tab=pending&q=${enc(d.loanNo || d.toolName)}` });
  for (const d of await rows(ToolDamage, { status: 'Pending' }))
    out.push({ type: 'damage', refId: String(d._id), no: d.reportNo, title: `Tool damage / replacement — ${d.toolName}`, detail: [d.damageType, d.description, d.cause].filter(Boolean).join(' · '),
      who: nm(d.employeeName || d.raisedBy), at: at(d), urgent: false, link: `/tool-custody?tab=damage&q=${enc(d.reportNo || d.toolName)}` });
  for (const d of await rows(ToolSelfAudit, { status: 'Pending' })) {
    const bad = (d.items || []).filter((i: any) => i.status && i.status !== 'OK').length;
    out.push({ type: 'selfaudit', refId: String(d._id), no: d.auditNo, title: `Tool self-audit — ${d.month || d.auditDate || ''}`, detail: `${(d.items || []).length} tool(s)${bad ? ` · ${bad} damaged / missing` : ' · all OK'}`,
      who: nm(d.employeeName || d.submittedBy), at: at(d), urgent: bad > 0, link: `/tool-custody?tab=audit&q=${enc(d.employeeName || d.auditNo)}` });
  }
  for (const d of await rows(PpeIndividual, { status: 'Pending' }))
    out.push({ type: 'ppe', refId: String(d._id), no: d.reqNo, title: `PPE — ${(d.items || []).map((i: any) => `${i.qty ?? ''} ${i.name}`.trim()).join(', ') || 'request'}`, detail: [d.reason, d.details, d.neededBy && `needed by ${d.neededBy}`].filter(Boolean).join(' · '),
      who: nm(d.empName || d.raisedBy), at: at(d), urgent: false, link: `/safety/ppe?tab=individual&q=${enc(d.reqNo || d.empName)}` });
  for (const d of await rows(SpareIssue, { status: 'Pending approval' }))
    out.push({ type: 'spareissue', refId: String(d._id), no: d.slipNo, title: `Spare issue — ${d.quantity} ${d.unit || ''} ${d.itemName}`.replace(/\s+/g, ' '),
      detail: [d.spareCode, d.area, d.equipment, d.purpose, d.jobRef && `job ${d.jobRef}`, `for ${d.issuedToName}`].filter(Boolean).join(' · '),
      who: nm(d.issuedBy), at: at(d), urgent: /breakdown/i.test(String(d.purpose || '')), link: `/spare-requests?q=${enc(d.slipNo)}` });
  for (const d of await rows(SafetySlip, { status: 'Pending approval' }))
    out.push({ type: 'safetyslip', refId: String(d._id), no: d.slipNo, title: `Safety issue — ${(d.lines || []).map((l: any) => `${l.qty} ${l.unit || ''} ${l.name}`.replace(/\s+/g, ' ')).join(', ')}`,
      detail: [d.area, d.equipment, d.purpose, d.permitNo && `permit ${d.permitNo}`, `for ${d.issuedToName}`].filter(Boolean).join(' · '),
      who: nm(d.requestedBy), at: at(d), urgent: /breakdown/i.test(String(d.purpose || '')), link: `/safety/stock?tab=slips&q=${enc(d.slipNo)}` });
  // Safety stock and PPE store at the re-order level (one line each)
  const all = async (M: any) => { try { const r: any = M.find({}); return ((typeof r?.lean === 'function' ? await r.lean() : await r) || []) as any[]; } catch (e: any) { console.error('team requests stock:', e?.message); return []; } };
  const lowLine = (type: 'safetylow' | 'ppelow', items: { name: string; stock: number; min: number; unit: string; rfqNo: string; updatedAt: any }[], what: string, link: string) => {
    const lowAll = items.filter(i => i.min > 0 && i.stock <= i.min), low = lowAll.filter(i => !i.rfqNo), onRfq = lowAll.length - low.length;
    if (low.length) out.push({ type, refId: `${type}-min-stock`, no: `${low.length} items`, title: `${what} at minimum stock — ${low.length} item${low.length > 1 ? 's' : ''} to re-order`,
      detail: low.slice(0, 4).map(i => `${i.name}: ${i.stock}/${i.min} ${i.unit}`.trim()).join('; ') + (low.length > 4 ? ' …' : '') + (onRfq ? ` · ${onRfq} more already on RFQ` : ''),
      who: what, at: new Date(Math.max(...low.map(i => new Date(i.updatedAt || Date.now()).getTime()))).toISOString(), urgent: low.some(i => i.stock <= 0), link });
  };
  const sBal = new Map<string, number>(); (await all(SafetyTxn)).forEach(t => sBal.set(t.itemId, (sBal.get(t.itemId) || 0) + (Number(t.qty) || 0)));
  lowLine('safetylow', (await all(SafetyItem)).filter(i => i.active !== false).map(i => ({ name: i.name, stock: sBal.get(String(i._id)) || 0, min: Number(i.minStock) || 0, unit: i.unit || '', rfqNo: i.rfqNo || '', updatedAt: i.updatedAt })),
    'Electrical safety stock', '/safety/stock?tab=items&low=1');
  const pBal = new Map<string, number>(); (await all(PpeStockTxn)).forEach(t => { if (t.itemId) pBal.set(t.itemId, (pBal.get(t.itemId) || 0) + (Number(t.qty) || 0)); });
  lowLine('ppelow', (await all(PpeItem)).filter(i => i.active !== false).map(i => ({ name: i.name, stock: pBal.get(String(i._id)) || 0, min: Number(i.minStock) || 0, unit: i.unit || '', rfqNo: i.rfqNo || '', updatedAt: i.updatedAt })),
    'PPE store', '/safety/stock?tab=ppe&low=1');
  // Spare inventory housekeeping: one line each (not one per spare)
  let spares: any[] = [];
  try { const r: any = SparePart.find({}); spares = (typeof r?.lean === 'function' ? await r.lean() : await r) || []; } catch (e: any) { console.error('team requests spares:', e?.message); }
  const odd = spares.filter(s => !SPARE_CATEGORIES.includes(String(s.category || '')));
  if (odd.length) out.push({ type: 'sparecat', refId: 'spare-category-review', no: `${odd.length} spares`, title: `Spare category review — ${odd.length} spare${odd.length > 1 ? 's' : ''} not in the standard list`,
    detail: `e.g. ${odd.slice(0, 3).map(s => `${s.spareCode || ''} ${s.itemName || ''} (${s.category || 'no category'})`.trim()).join('; ')}`,
    who: 'Spare inventory', at: new Date(Math.min(...odd.map(s => new Date(s.createdAt || Date.now()).getTime()))).toISOString(), urgent: false, link: '/spare-parts?review=1' });
  const lowAll = spares.filter(s => Number(s.minStock) > 0 && (Number(s.currentStock) || 0) <= Number(s.minStock));
  const low = lowAll.filter(s => !s.rfqNo);   // RFQ already raised → waiting for the purchase, nothing to do here
  const onRfq = lowAll.length - low.length;
  if (low.length) out.push({ type: 'lowstock', refId: 'spare-min-stock', no: `${low.length} spares`, title: `Minimum stock reached — ${low.length} spare${low.length > 1 ? 's' : ''} to re-order`,
    detail: low.slice(0, 4).map(s => `${s.itemName || s.spareCode}: ${Number(s.currentStock) || 0}/${s.minStock} ${s.unit || ''}`.trim()).join('; ') + (low.length > 4 ? ' …' : '') + (onRfq ? ` · ${onRfq} more already on RFQ` : ''),
    who: 'Spare inventory', at: new Date(Math.max(...low.map(s => new Date(s.updatedAt || Date.now()).getTime()))).toISOString(), urgent: low.some(s => (Number(s.currentStock) || 0) <= 0), link: '/spare-parts?low=1' });
  if (role === 'manager')   // only the Manager approves the yearly budget
    for (const d of await rows(Budget, { status: 'submitted' }))
      out.push({ type: 'budget', refId: String(d._id), no: `Budget ${d.year}`, title: `Budget ${d.year} submitted for approval`, detail: `${(d.lines || []).length} line(s)`,
        who: nm((d.history || []).slice(-1)[0]?.by || d.createdBy), at: new Date(d.updatedAt || d.createdAt || Date.now()).toISOString(), urgent: false, link: `/budget?year=${d.year}&tab=plan` });
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.at.localeCompare(b.at));   // urgent first, then oldest first
}

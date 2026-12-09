import ServiceOrder from '../models/ServiceOrder';
import MaterialRequest from '../models/MaterialRequest';
import ToolLoan from '../models/ToolLoan';
import { ToolDamage, ToolSelfAudit } from '../models/ToolCustody';
import { PpeIndividual } from '../models/Ppe';
import Budget from '../models/Budget';

// Requests raised by the team that are waiting for the Manager / Deputy, read live from each module,
// so the list is always current: an item disappears as soon as it is approved / rejected on its own page.
// Each item links to the page (and record) where the work continues.
export interface TeamRequest {
  type: 'gatepass' | 'material' | 'tool' | 'damage' | 'selfaudit' | 'ppe' | 'budget';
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
  if (role === 'manager')   // only the Manager approves the yearly budget
    for (const d of await rows(Budget, { status: 'submitted' }))
      out.push({ type: 'budget', refId: String(d._id), no: `Budget ${d.year}`, title: `Budget ${d.year} submitted for approval`, detail: `${(d.lines || []).length} line(s)`,
        who: nm((d.history || []).slice(-1)[0]?.by || d.createdBy), at: new Date(d.updatedAt || d.createdAt || Date.now()).toISOString(), urgent: false, link: `/budget?year=${d.year}&tab=plan` });
  return out.sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.at.localeCompare(b.at));   // urgent first, then oldest first
}

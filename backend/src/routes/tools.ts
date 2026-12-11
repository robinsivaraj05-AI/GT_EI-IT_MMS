import { Router, Request } from 'express';
import Tool from '../models/Tool';
import ToolLoan from '../models/ToolLoan';
import ToolAudit, { ToolAuditSession } from '../models/ToolAudit';
import { ToolDamage, ToolClearance, ToolSelfAudit, ToolReceipt } from '../models/ToolCustody';
import User from '../models/User';

// ── /api/tools — tool register, /api/tool-loans — issue / return log ──
export const toolRouter = Router();
export const loanRouter = Router();
export const damageRouter = Router();      // /api/tool-damage — damage / replacement slips
export const clearanceRouter = Router();   // /api/tool-clearance — resignation / transfer handover
export const selfAuditRouter = Router();   // /api/tool-self-audits — employee self-audit of tools held
export const receiptRouter = Router();     // /api/tool-loans/received — tools received / borrowed from others

const out = (d: any) => { const o = d?.toObject ? d.toObject() : d; return { ...o, id: String(o._id) }; };
const isManager = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
// Tools Master (add / edit / upload / audit) is maintained by the Manager and Deputy Manager only
const managerOnly = (req: Request, res: any, next: any) => isManager(req) ? next() : res.status(403).json({ message: 'Only the Manager or Deputy Manager can change the Tools Master' });
async function who(req: Request): Promise<string> {
  const u = (req as any).user || {};
  if (u.name) return `${u.name} (${u.email})`;
  try { const x: any = await User.findById(u.id); return x ? `${x.name} (${x.email})` : 'Unknown'; } catch { return 'Unknown'; }
}
// Team member / older "User" login (role guest, not on the Guest "view all" level): sees and asks only for its own tools.
// Returns who they are, or null for everyone else (Engineer, Assistant Manager, Deputy, Manager, Guest view-all).
const baseRoleOf = (req: Request) => (req as any).user?.baseRole || (req as any).user?.role;
const isGuestLogin = (req: Request) => baseRoleOf(req) === 'guest';
async function ownOnly(req: Request): Promise<{ id: string; empId: string; name: string } | null> {
  if (!isGuestLogin(req)) return null;
  const u = (req as any).user || {};
  let x: any = null; try { x = await User.findById(u.id); } catch { /* token only */ }
  if (x?.accessLevel === 'guest') return null;
  return { id: String(u.id || ''), empId: String(x?.employeeId || ''), name: String(x?.name || u.name || '') };
}
const ownKey = (s: string) => String(s || '').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/, '').replace(/[^a-z]/g, '');
const isOwn = (me: { empId: string; name: string }, empId?: string, name?: string) =>
  (!!me.empId && !!empId && me.empId === empId) || (!!me.name && !!name && ownKey(me.name) === ownKey(name));
const pick = (b: any, keys: string[]) => Object.fromEntries(keys.filter(k => b?.[k] !== undefined).map(k => [k, b[k]]));
const today = () => new Date().toISOString().slice(0, 10);
// quantity of a register tool that is out right now
async function outQty(toolId: string, exceptLoan?: string): Promise<number> {
  const open: any[] = await ToolLoan.find({ toolId, status: 'Issued' }).lean();
  return open.filter(l => String(l._id) !== exceptLoan).reduce((t, l) => t + (Number(l.quantity) || 0), 0);
}

// ─── Register ───
const TOOL_FIELDS = ['toolCode', 'name', 'category', 'make', 'modelNo', 'serialNo', 'purchaseDate', 'cost', 'lifeYears', 'quantity', 'unit', 'homeLocation', 'condition', 'calibrationDue', 'remarks'];

toolRouter.get('/', async (_req, res) => {
  const tools: any[] = await Tool.find().sort({ toolCode: 1 }).lean();
  const open: any[] = await ToolLoan.find({ status: 'Issued' }).lean();
  const audits: any[] = await ToolAudit.find().sort({ month: -1 }).lean();
  // latest issue / return / use of each tool (for follow-up from the Tools Master)
  const moves: any[] = await ToolLoan.find({ status: { $in: ['Issued', 'Returned', 'Lost', 'Consumed'] } }).lean();
  const moveDate = (l: any) => l.status === 'Returned' || l.status === 'Lost' ? (l.returnDate || l.issueDate || '') : l.status === 'Consumed' ? (l.consumedDate || l.issueDate || '') : (l.issueDate || '');
  const lastMove = new Map<string, any>();
  moves.filter(l => l.toolId).forEach(l => { const p = lastMove.get(l.toolId); if (!p || moveDate(l) > moveDate(p) || (moveDate(l) === moveDate(p) && String(l.updatedAt) > String(p.updatedAt))) lastMove.set(l.toolId, l); });
  const lastAudit = new Map<string, any>();
  audits.forEach(a => { const p = lastAudit.get(a.toolId); if (!p || a.month > p.month) lastAudit.set(a.toolId, a); });
  res.json(tools.map(t => {
    const loans = open.filter(l => l.toolId === String(t._id));
    const issued = loans.reduce((s, l) => s + (Number(l.quantity) || 0), 0);
    const la = lastAudit.get(String(t._id));
    return { ...out(t), issuedQty: issued, available: Math.max(0, (Number(t.quantity) || 0) - issued), holders: loans.map(l => l.issuedToName),
      lastAudit: la ? { month: la.month, status: la.status, checkedBy: la.checkedBy, checkedAt: la.checkedAt, auditDate: la.auditDate || '', auditor: la.auditor || '' } : null,
      lastMove: (() => { const l = lastMove.get(String(t._id)); return l ? { loanNo: l.loanNo, status: l.status, date: moveDate(l), issuedToName: l.issuedToName, issueDate: l.issueDate,
        receivedByName: l.receivedByName, inspectedByName: l.inspectedByName, conditionIn: l.conditionIn, storageLocation: l.storageLocation, remarks: l.status === 'Consumed' ? l.consumedRemarks : l.inspectionRemarks,
        totalIssues: moves.filter(m => m.toolId === String(t._id)).length } : null; })() };
  }));
});

// Next free TL-nnn codes
async function nextCodes(n: number): Promise<string[]> {
  const all: any[] = await Tool.find({}, { toolCode: 1 }).lean();
  let max = Math.max(0, ...all.map(t => parseInt(String(t.toolCode || '').replace(/^TL-/, ''))).filter(x => !isNaN(x)));
  return Array.from({ length: n }, () => `TL-${String(++max).padStart(3, '0')}`);
}

// ─── Monthly audit ───
toolRouter.get('/audits', async (req, res) => {
  const month = String(req.query.month || '');
  if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ message: 'month=YYYY-MM is required' });
  res.json((await ToolAudit.find({ month }).lean()).map(out));
});
// Record (or change) one tool's check for a month; status '' clears it
// Monthly audit marks: Manager, Deputy and Engineers (guests are blocked by readOnlyForGuests)
toolRouter.post('/audits', async (req, res) => {
  const month = String(req.body?.month || ''), toolId = String(req.body?.toolId || ''), status = String(req.body?.status || '');
  if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ message: 'Select the audit month' });
  if (month > new Date().toISOString().slice(0, 7)) return res.status(400).json({ message: 'Cannot audit a future month' });
  const tool: any = await Tool.findById(toolId).lean();
  if (!tool) return res.status(404).json({ message: 'Tool not found' });
  const sess: any = await ToolAuditSession.findOne({ month }).lean();
  if (sess && sess.status !== 'Partial') return res.status(400).json({ message: 'The audit for this month is saved — reopen it to make changes' });
  const existing: any = await ToolAudit.findOne({ month, toolId }).lean();
  // a partial save keeps already-checked tools as they were; only unchecked ones can still be marked
  if (sess && existing && !isManager(req)) return res.status(400).json({ message: 'This tool was saved in the partial audit — ask the Manager / Deputy to change it' });
  if (!status) {
    if (existing) await ToolAudit.findByIdAndDelete(existing._id);
    return res.json({ message: 'Cleared', toolId, month });
  }
  if (!['Verified', 'With user', 'Damaged', 'Missing'].includes(status)) return res.status(400).json({ message: 'Invalid audit status' });
  const remarks = String(req.body?.remarks || '').trim();
  if (['Damaged', 'Missing'].includes(status) && !remarks) return res.status(400).json({ message: 'Add a remark for a damaged or missing tool' });
  const auditDate = String(req.body?.auditDate || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(auditDate) || auditDate.slice(0, 7) !== month) return res.status(400).json({ message: 'Select the audit date (within the audit month)' });
  const auditor = String(req.body?.auditor || '').trim();
  if (!auditor) return res.status(400).json({ message: 'Select who is doing the audit' });
  const set: any = { month, toolId, toolCode: tool.toolCode, status, remarks, auditDate, auditor, auditorEmpId: String(req.body?.auditorEmpId || ''), checkedBy: await who(req), checkedAt: new Date() };
  const doc = existing ? await ToolAudit.findByIdAndUpdate(existing._id, { $set: set }, { new: true }) : await ToolAudit.create(set);
  if (status === 'Damaged' && tool.condition === 'Good') await Tool.findByIdAndUpdate(toolId, { $set: { condition: 'Under repair' } });
  res.json(out(doc));
});

// ── Saved (completed) monthly audits ──
toolRouter.get('/audit-sessions', async (_req, res) => {
  res.json((await ToolAuditSession.find().sort({ month: -1 }).lean()).map(out));
});
// Save the month's audit. All tools checked → Complete (closed). Some unchecked → Partial (only with partial: true):
// the checked ones are kept, the unchecked ones stay open as "not verified yet" and can be finished and saved again later.
toolRouter.post('/audit-sessions', async (req, res) => {
  const month = String(req.body?.month || '');
  if (!/^\d{4}-\d{2}$/.test(month)) return res.status(400).json({ message: 'Select the audit month' });
  const prev: any = await ToolAuditSession.findOne({ month }).lean();
  if (prev && prev.status !== 'Partial') return res.status(400).json({ message: 'The audit for this month is already saved' });
  const auditDate = String(req.body?.auditDate || ''), auditor = String(req.body?.auditor || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(auditDate) || auditDate.slice(0, 7) !== month) return res.status(400).json({ message: 'Select the audit date (within the audit month)' });
  if (!auditor) return res.status(400).json({ message: 'Select who did the audit' });
  // Same rule as the Tools Master list: a tool is audited while the store still owns a unit of it or a returnable
  // unit is out. Units given as PERMANENT custody (shift kit) have left the store for good — a tool whose every unit
  // is in permanent custody (or with no stock left) sits in "Zero stock / history" and is not audited.
  const open: any[] = await ToolLoan.find({ status: 'Issued' }).lean();
  const tools: any[] = (await Tool.find().lean() as any[]).filter(t => {
    const id = String(t._id), q = Number(t.quantity) || 0;
    const mine = open.filter(l => l.toolId === id);
    const issued = mine.reduce((n, l) => n + (Number(l.quantity) || 0), 0);
    const perm = Math.min(q, mine.filter(l => l.handover === 'Permanent').reduce((n, l) => n + (Number(l.quantity) || 0), 0));
    return q - perm > 0 || issued - perm > 0;
  });
  const live = new Set(tools.map(t => String(t._id)));
  const marks: any[] = (await ToolAudit.find({ month }).lean() as any[]).filter(m => live.has(m.toolId));
  const done = new Set(marks.map(m => m.toolId));
  const left = tools.filter(t => !done.has(String(t._id)));
  if (!marks.length) return res.status(400).json({ message: 'No tool is checked yet' });
  if (left.length && !req.body?.partial) return res.status(400).json({ code: 'PARTIAL', message: `${left.length} tool${left.length > 1 ? 's are' : ' is'} not checked yet: ${left.slice(0, 5).map(t => t.toolCode).join(', ')}${left.length > 5 ? '…' : ''}` });
  const n = (st: string) => marks.filter(m => m.status === st).length;
  const by = await who(req);
  const status: 'Partial' | 'Complete' = left.length ? 'Partial' : 'Complete';
  const set = { auditDate, auditor, auditorEmpId: String(req.body?.auditorEmpId || ''), remarks: String(req.body?.remarks || '').trim(),
    total: tools.length, verified: n('Verified'), withUser: n('With user'), damaged: n('Damaged'), missing: n('Missing'),
    status, pending: left.length, pendingCodes: left.map(t => t.toolCode), savedBy: by, savedAt: new Date() };
  const hist = { at: new Date(), by, status, checked: marks.length, pending: left.length };
  const doc = prev ? await ToolAuditSession.findByIdAndUpdate(prev._id, { $set: set, $push: { history: hist } }, { new: true })
    : await ToolAuditSession.create({ month, ...set, history: [hist] });
  res.status(prev ? 200 : 201).json(out(doc));
});
// Reopen a saved audit to correct it (Manager / Deputy)
toolRouter.delete('/audit-sessions/:month', managerOnly, async (req, res) => {
  const ex: any = await ToolAuditSession.findOne({ month: String(req.params.month) }).lean();
  if (!ex) return res.status(404).json({ message: 'No saved audit for this month' });
  await ToolAuditSession.findByIdAndDelete(ex._id);
  res.json({ message: 'Reopened' });
});

// Same tool? Description must match; make, model, unit, cost, purchase date and remarks must match when the row has them.
const k0 = (v: any) => String(v ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
function sameTool(b: any, t: any): boolean {
  if (!b.name || k0(b.name) !== k0(t.name)) return false;
  return ['make', 'modelNo', 'unit', 'purchaseDate', 'remarks'].every(f => b[f] === undefined || k0(b[f]) === k0(t[f]))
    && (b.cost === undefined || Number(b.cost) === Number(t.cost || 0));
}

// ─── Duplicates (e.g. the same Excel uploaded more than once) ───
// Group tools with the same description, make, model, unit, cost and remarks. In each group the tool with
// the most data (loans, audits, serial no., calibration; then lowest code) is kept; the others can be removed
// only if they have no serial no., no calibration, no issue history and no audit.
async function duplicateGroups() {
  const tools: any[] = await Tool.find().lean();
  const loans: any[] = await ToolLoan.find().lean();
  const audits: any[] = await ToolAudit.find().lean();
  const used = new Set([...loans.map(l => l.toolId), ...audits.map(a => a.toolId)]);
  const score = (t: any) => (used.has(String(t._id)) ? 8 : 0) + (k0(t.serialNo) ? 4 : 0) + (t.calibrationDue ? 2 : 0) + (t.purchaseDate ? 1 : 0);
  const groups = new Map<string, any[]>();
  tools.forEach(t => { const g = ['name', 'make', 'modelNo', 'unit', 'remarks'].map(f => k0(t[f])).join('|') + '|' + Number(t.cost || 0); groups.set(g, [...(groups.get(g) || []), t]); });
  return [...groups.values()].filter(g => g.length > 1).map(g => {
    g.sort((a, b) => score(b) - score(a) || String(a.toolCode).localeCompare(String(b.toolCode), undefined, { numeric: true }));
    const [keep, ...rest] = g;
    const brief = (t: any) => ({ id: String(t._id), toolCode: t.toolCode, name: t.name, make: t.make, modelNo: t.modelNo, serialNo: t.serialNo, quantity: t.quantity });
    return { keep: brief(keep), remove: rest.filter(t => score(t) <= 1).map(brief), kept: rest.filter(t => score(t) > 1).map(brief) };
  }).filter(g => g.remove.length).sort((a, b) => String(a.keep.toolCode).localeCompare(String(b.keep.toolCode), undefined, { numeric: true }));
}
toolRouter.get('/duplicates', async (_req, res) => { res.json(await duplicateGroups()); });
toolRouter.post('/remove-duplicates', managerOnly, async (req, res) => {
  const want = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String));
  const allowed = (await duplicateGroups()).flatMap(g => g.remove).filter(t => want.has(t.id));
  for (const t of allowed) await Tool.findByIdAndDelete(t.id);
  res.json({ removed: allowed.length, codes: allowed.map(t => t.toolCode) });
});

// Bulk import / update from Excel (rows already mapped to tool fields).
// A row whose Tool code (or, without a code, Serial no.) matches an existing tool updates it —
// blank cells keep the current value; other rows are added as new tools.
toolRouter.post('/import', managerOnly, async (req, res) => {
  const rows: any[] = Array.isArray(req.body?.rows) ? req.body.rows : [];
  if (!rows.length) return res.status(400).json({ message: 'No rows to import' });
  if (rows.length > 2000) return res.status(400).json({ message: 'Import at most 2000 rows at a time' });
  const existing: any[] = await Tool.find().lean();
  const open: any[] = await ToolLoan.find({ status: 'Issued' }).lean();
  const key = (v: any) => String(v ?? '').trim().toLowerCase();
  const byCode = new Map(existing.filter(t => key(t.toolCode)).map(t => [key(t.toolCode), t]));
  const bySerial = new Map(existing.filter(t => key(t.serialNo)).map(t => [key(t.serialNo), t]));
  const seen = new Set<string>(); const newSerials = new Set<string>();
  const forceNew = req.body?.forceNew === true;
  existing.sort((a, b) => String(a.toolCode).localeCompare(String(b.toolCode), undefined, { numeric: true }));
  const skipped: string[] = []; const toCreate: any[] = []; const toUpdate: [string, any][] = [];
  let unchanged = 0;
  rows.forEach((r, i) => {
    const row = `Row ${i + 2}`;
    const b: any = pick(r, TOOL_FIELDS);
    Object.keys(b).forEach(k => { if (typeof b[k] === 'string') b[k] = b[k].trim(); if (b[k] === '' || b[k] === null) delete b[k]; });
    if (b.quantity !== undefined) { b.quantity = Number(b.quantity); if (!(b.quantity >= 0)) { skipped.push(`${row}: quantity “${r.quantity}” is not a number`); return; } }
    if (b.cost !== undefined) { b.cost = Number(String(b.cost).replace(/[^\d.]/g, '')) || 0; }
    if (b.lifeYears !== undefined) { b.lifeYears = Number(String(b.lifeYears).replace(/[^\d.]/g, '')) || 0; }
    for (const d of ['purchaseDate', 'calibrationDue']) if (b[d] !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(b[d])) { skipped.push(`${row}: date “${b[d]}” not understood (use DD/MM/YYYY)`); return; }
    if (b.condition !== undefined) {
      const c = ['Good', 'Under repair', 'Out of service'].find(x => x.toLowerCase() === key(b.condition));
      if (!c) { skipped.push(`${row}: condition “${b.condition}” must be Good / Under repair / Out of service`); return; }
      b.condition = c;
    }
    let match = (b.toolCode && byCode.get(key(b.toolCode))) || (!b.toolCode && b.serialNo && bySerial.get(key(b.serialNo))) || null;
    // No code: the same row uploaded again (same description, make, model, … as an existing tool) updates
    // that tool instead of adding it twice. Each existing tool is matched once, lowest code first.
    if (!match && !b.toolCode && !forceNew) match = existing.find(t => !seen.has(String(t._id)) && (!b.serialNo || !key(t.serialNo)) && sameTool(b, t)) || null;
    if (match) {
      const id = String(match._id);
      if (seen.has(id)) { skipped.push(`${row}: ${match.toolCode} appears twice in the file`); return; }
      seen.add(id);
      if (b.serialNo && key(b.serialNo) !== key(match.serialNo) && bySerial.has(key(b.serialNo))) { skipped.push(`${row}: serial no. ${b.serialNo} belongs to ${bySerial.get(key(b.serialNo)).toolCode}`); return; }
      const out = open.filter(l => l.toolId === id).reduce((s, l) => s + (Number(l.quantity) || 0), 0);
      if (b.quantity !== undefined && b.quantity < out) { skipped.push(`${row}: ${match.toolCode} has ${out} issued now — quantity can't be ${b.quantity}`); return; }
      delete b.toolCode;
      const changes = Object.fromEntries(Object.entries(b).filter(([k, v]) => String(v) !== String(match[k] ?? '')));
      if (!Object.keys(changes).length) { unchanged++; return; }
      toUpdate.push([id, changes]);
    } else {
      if (!b.name) { skipped.push(`${row}: ${b.toolCode ? `code ${b.toolCode} not found and ` : ''}no description`); return; }
      if (b.serialNo && (bySerial.has(key(b.serialNo)) || newSerials.has(key(b.serialNo)))) { skipped.push(`${row}: serial no. ${b.serialNo} already exists${bySerial.has(key(b.serialNo)) ? ` (${bySerial.get(key(b.serialNo)).toolCode})` : ''}`); return; }
      if (b.toolCode && toCreate.some(x => key(x.toolCode) === key(b.toolCode))) { skipped.push(`${row}: code ${b.toolCode} appears twice in the file`); return; }
      if (b.serialNo) newSerials.add(key(b.serialNo));
      b.quantity = b.quantity > 0 ? b.quantity : 1;
      toCreate.push(b);
    }
  });
  const fresh = await nextCodes(toCreate.filter(b => !b.toolCode).length);
  for (const b of toCreate) { if (!b.toolCode) b.toolCode = fresh.shift(); await Tool.create(b); }
  for (const [id, changes] of toUpdate) await Tool.findByIdAndUpdate(id, { $set: changes }, { runValidators: true });
  res.json({ created: toCreate.length, updated: toUpdate.length, unchanged, skipped });
});

toolRouter.post('/', managerOnly, async (req, res) => {
  const body: any = pick(req.body, TOOL_FIELDS);
  if (!String(body.name || '').trim()) return res.status(400).json({ message: 'Tool name is required' });
  if (!String(body.toolCode || '').trim()) body.toolCode = (await nextCodes(1))[0];
  else if (await Tool.findOne({ toolCode: String(body.toolCode).trim() }).lean()) {
    return res.status(400).json({ message: `Tool code ${body.toolCode} already exists` });
  }
  res.status(201).json(out(await Tool.create(body)));
});

toolRouter.put('/:id', managerOnly, async (req, res) => {
  const body: any = pick(req.body, TOOL_FIELDS);
  if (body.quantity !== undefined) {
    const o = await outQty(String(req.params.id));
    if (Number(body.quantity) < o) return res.status(400).json({ message: `${o} of this tool are issued now — quantity can't be less than that` });
  }
  const doc = await Tool.findByIdAndUpdate(req.params.id, { $set: body }, { new: true, runValidators: true });
  if (!doc) return res.status(404).json({ message: 'Tool not found' });
  res.json(out(doc));
});

toolRouter.delete('/:id', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can delete a tool' });
  if (await outQty(req.params.id) > 0) return res.status(400).json({ message: 'This tool is issued now — record the return first' });
  const doc = await Tool.findByIdAndDelete(req.params.id);
  if (!doc) return res.status(404).json({ message: 'Tool not found' });
  res.json({ message: 'Deleted' });
});

// ─── Issue / return log ───
const ISSUE_FIELDS = ['toolId', 'toolName', 'toolCode', 'quantity', 'accessories', 'conditionOut', 'issuedByName', 'issuedByEmpId', 'issuedToType', 'issuedToName',
  'issuedToEmpId', 'issuedToCompany', 'issuedToPhone', 'purpose', 'workLocation', 'issueDate', 'expectedReturn', 'handover', 'shift'];
// next running number like TI-2026-007
async function nextNo(model: any, field: string, prefix: string): Promise<string> {
  const year = new Date().getFullYear();
  const rows: any[] = await model.find({ [field]: new RegExp(`^${prefix}-${year}-`) }, { [field]: 1 }).lean();
  const n = Math.max(0, ...rows.map(r => parseInt(String(r[field]).split('-')[2]) || 0)) + 1;
  return `${prefix}-${year}-${String(n).padStart(3, '0')}`;
}

loanRouter.get('/', async (req, res) => {
  const me = await ownOnly(req);
  const rows: any[] = await ToolLoan.find().sort({ createdAt: -1 }).lean();
  res.json((me ? rows.filter(l => l.recordedById === me.id || (l.issuedToType === 'Employee' || !l.issuedToType) && isOwn(me, l.issuedToEmpId, l.issuedToName)) : rows).map(out));
});

// Issue a tool
loanRouter.post('/', async (req, res) => {
  const body: any = pick(req.body, ISSUE_FIELDS);
  // a Team member asks for a tool for themselves only: temporary, from today, the giver is filled in at approval
  if (isGuestLogin(req)) {
    const me = await ownOnly(req);
    if (!me) return res.status(403).json({ message: 'Guest accounts are read-only.' });
    Object.assign(body, { issuedToType: 'Employee', issuedToName: me.name, issuedToEmpId: me.empId, issuedToCompany: '', issuedToPhone: '',
      handover: 'Temporary', shift: '', issueDate: today(), issuedByName: '', issuedByEmpId: '' });
  }
  body.quantity = Number(body.quantity) || 1;
  if (body.toolId) {
    const tool: any = await Tool.findById(body.toolId).lean();
    if (!tool) return res.status(400).json({ message: 'Tool not found in the register' });
    if (tool.condition !== 'Good') return res.status(400).json({ message: `${tool.name} is ${tool.condition.toLowerCase()} — it can't be issued` });
    const avail = (Number(tool.quantity) || 0) - await outQty(body.toolId);
    if (body.quantity > avail) return res.status(400).json({ message: `Only ${Math.max(0, avail)} ${tool.unit || ''} of ${tool.name} available now` });
    body.toolName = tool.name; body.toolCode = tool.toolCode;
  }
  if (!String(body.toolName || '').trim()) return res.status(400).json({ message: 'Select the tool' });
  if (!String(body.issuedToName || '').trim()) return res.status(400).json({ message: 'Enter who the tool is given to' });
  if (isManager(req) && !String(body.issuedByName || '').trim()) return res.status(400).json({ message: 'Select who is giving the tool' });
  body.handover = body.handover === 'Permanent' ? 'Permanent' : 'Temporary';
  if (body.handover === 'Permanent') {
    if (body.issuedToType !== 'Employee' && body.issuedToType !== undefined) return res.status(400).json({ message: 'Permanent custody is only for employees' });
    body.expectedReturn = '';
  } else {
    body.shift = '';
    if (!body.expectedReturn) return res.status(400).json({ message: 'Enter the expected return date' });
  }
  body.issueDate = body.issueDate || today();
  if (body.expectedReturn && body.expectedReturn < body.issueDate) return res.status(400).json({ message: 'Expected return is before the issue date' });
  const by = await who(req);
  // Manager / Deputy issue directly; anyone else's entry waits for their approval
  const direct = isManager(req);
  const doc = await ToolLoan.create({
    ...body, loanNo: await nextNo(ToolLoan, 'loanNo', 'TI'), status: direct ? 'Issued' : 'Pending', recordedBy: by, recordedById: (req as any).user?.id || '',
    ...(direct ? { approvedBy: by, approvedAt: new Date() } : {}),
    history: [{ action: direct ? 'Issued' : 'Requested', by, at: new Date(), comment: `${body.handover === 'Permanent' ? 'permanent custody ' : ''}to ${body.issuedToName}${body.shift ? ` (shift ${body.shift})` : ''}${body.purpose ? ` — ${body.purpose}` : ''}` }],
  });
  res.status(201).json(out(doc));
});

// Edit issue details while the tool is out — the person who recorded it, or a manager
loanRouter.put('/:id', async (req, res) => {
  const loan: any = await ToolLoan.findById(req.params.id).lean();
  if (!loan) return res.status(404).json({ message: 'Record not found' });
  if (!['Issued', 'Pending'].includes(loan.status)) return res.status(400).json({ message: `${loan.status} records can't be edited` });
  if (!isManager(req) && loan.recordedById !== (req as any).user?.id) return res.status(403).json({ message: 'Only the person who recorded it or a manager can edit' });
  const body: any = pick(req.body, ISSUE_FIELDS.filter(k => !['toolId', 'toolName', 'toolCode'].includes(k)));
  if (body.quantity !== undefined && loan.toolId) {
    const tool: any = await Tool.findById(loan.toolId).lean();
    const avail = (Number(tool?.quantity) || 0) - await outQty(loan.toolId, String(loan._id));
    if (Number(body.quantity) > avail) return res.status(400).json({ message: `Only ${Math.max(0, avail)} available` });
  }
  const handover = body.handover !== undefined ? (body.handover === 'Permanent' ? 'Permanent' : 'Temporary') : (loan.handover || 'Temporary');
  body.handover = handover;
  if (handover === 'Permanent') body.expectedReturn = '';
  else { body.shift = ''; const er = body.expectedReturn ?? loan.expectedReturn; if (!er) return res.status(400).json({ message: 'Enter the expected return date' }); }
  const doc = await ToolLoan.findByIdAndUpdate(req.params.id, { $set: body, $push: { history: { action: 'Edited', by: await who(req), at: new Date(), comment: '' } } }, { new: true, runValidators: true });
  res.json(out(doc));
});

// Approve / reject an issue request — Manager & Deputy Manager only; reject needs a comment
loanRouter.post('/:id/decision', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can approve tool issues' });
  const loan: any = await ToolLoan.findById(req.params.id).lean();
  if (!loan) return res.status(404).json({ message: 'Record not found' });
  if (loan.status !== 'Pending') return res.status(400).json({ message: `Already ${loan.status.toLowerCase()}` });
  const decision = String(req.body?.decision || ''), comment = String(req.body?.comment || '').trim();
  if (!['Approved', 'Rejected'].includes(decision)) return res.status(400).json({ message: 'Decision must be Approved or Rejected' });
  if (decision === 'Rejected' && !comment) return res.status(400).json({ message: 'Give a reason for rejecting' });
  if (decision === 'Approved' && loan.toolId) {
    const tool: any = await Tool.findById(loan.toolId).lean();
    if (!tool) return res.status(400).json({ message: 'Tool no longer in the Tools Master' });
    if (tool.condition !== 'Good') return res.status(400).json({ message: `${tool.name} is ${tool.condition.toLowerCase()} — it can't be issued` });
    const avail = (Number(tool.quantity) || 0) - await outQty(loan.toolId);
    if (loan.quantity > avail) return res.status(400).json({ message: `Only ${Math.max(0, avail)} of ${tool.name} available now` });
  }
  const by = await who(req);
  const doc = await ToolLoan.findByIdAndUpdate(req.params.id, {
    $set: { status: decision === 'Approved' ? 'Issued' : 'Rejected', approvedBy: by, approvedAt: new Date(), decisionComment: comment,
      ...(decision === 'Approved' && !String(loan.issuedByName || '').trim() ? { issuedByName: nameOf(by) } : {}) },   // a request: the approver gives the tool
    $push: { history: { action: decision === 'Approved' ? 'Approved & issued' : 'Rejected', by, at: new Date(), comment } },
  }, { new: true });
  res.json(out(doc));
});

// Extend the expected return date (comment required)
loanRouter.post('/:id/extend', async (req, res) => {
  const loan: any = await ToolLoan.findById(req.params.id).lean();
  if (!loan) return res.status(404).json({ message: 'Record not found' });
  if (loan.status !== 'Issued') return res.status(400).json({ message: 'Tool is already returned' });
  if (loan.handover === 'Permanent') return res.status(400).json({ message: 'Permanent custody has no return date' });
  const date = String(req.body?.expectedReturn || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < loan.issueDate) return res.status(400).json({ message: 'Enter a valid new return date' });
  const comment = String(req.body?.comment || '').trim();
  if (!comment) return res.status(400).json({ message: 'Give a reason for the extension' });
  const doc = await ToolLoan.findByIdAndUpdate(req.params.id, {
    $set: { expectedReturn: date }, $push: { history: { action: 'Due date extended', by: await who(req), at: new Date(), comment: `${loan.expectedReturn} → ${date}: ${comment}` } },
  }, { new: true });
  res.json(out(doc));
});

// Used up — one-time use item that will not come back (remarks required). The quantity leaves the Tools Master stock.
loanRouter.post('/:id/consume', async (req, res) => {
  const loan: any = await ToolLoan.findById(req.params.id).lean();
  if (!loan) return res.status(404).json({ message: 'Record not found' });
  if (loan.status !== 'Issued') return res.status(400).json({ message: `Only an issued tool can be marked as used (this one is ${loan.status.toLowerCase()})` });
  const remarks = String(req.body?.remarks || '').trim();
  if (!remarks) return res.status(400).json({ message: 'Enter where / how it was used' });
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.date || '')) ? String(req.body.date) : today();
  const by = await who(req);
  const doc = await ToolLoan.findByIdAndUpdate(req.params.id, {
    $set: { status: 'Consumed', consumedDate: date, consumedRemarks: remarks, consumedBy: by, quantityReturned: 0 },
    $push: { history: { action: 'Used up (consumed)', by, at: new Date(), comment: remarks } },
  }, { new: true });
  if (loan.toolId) {
    const tool: any = await Tool.findById(loan.toolId).lean();
    if (tool) await Tool.findByIdAndUpdate(loan.toolId, { $set: { quantity: Math.max(0, (Number(tool.quantity) || 0) - (Number(loan.quantity) || 0)) } });
  }
  res.json(out(doc));
});

// Return + inspection. Shared by the Return button, damage slips and clearances.
// Returns { error } or { doc }. opts.keepTool = the caller updates the Tools Master itself.
async function applyReturn(loan: any, b: any, by: string, opts: { extra?: any; action?: string; keepTool?: boolean } = {}): Promise<{ error?: string; doc?: any }> {
  if (loan.status !== 'Issued') return { error: `${loan.loanNo} is already ${String(loan.status).toLowerCase()}` };
  const conditionIn = String(b.conditionIn || '');
  const lost = conditionIn === 'Lost';
  const qtyBack = lost ? 0 : Number(b.quantityReturned ?? loan.quantity);
  if (!['Good', 'Needs repair', 'Damaged', 'Missing parts', 'Lost'].includes(conditionIn)) return { error: 'Select the condition found at inspection' };
  if (!String(b.receivedByName || '').trim()) return { error: 'Select who received the tool' };
  if (!String(b.inspectedByName || '').trim()) return { error: 'Select who inspected the tool' };
  if (!lost && !String(b.storageLocation || '').trim()) return { error: 'Enter where the tool is kept now' };
  if (!(qtyBack >= 0 && qtyBack <= loan.quantity)) return { error: `Returned quantity must be 0 – ${loan.quantity}` };
  if (!lost && qtyBack === 0) return { error: 'Returned quantity is 0 — choose condition "Lost" instead' };
  if (conditionIn !== 'Good' && !String(b.inspectionRemarks || '').trim()) return { error: `Describe the problem found on ${loan.toolName}` };
  const returnDate = String(b.returnDate || today());
  const missing = loan.quantity - qtyBack;
  const doc = await ToolLoan.findByIdAndUpdate(String(loan._id), {
    $set: {
      status: lost ? 'Lost' : 'Returned', returnDate, conditionIn, quantityReturned: qtyBack,
      returnedByName: String(b.returnedByName || loan.issuedToName), receivedByName: String(b.receivedByName), inspectedByName: String(b.inspectedByName),
      inspectionRemarks: String(b.inspectionRemarks || ''), storageLocation: lost ? '' : String(b.storageLocation), ...(opts.extra || {}),
    },
    $push: { history: { action: opts.action || (lost ? 'Lost' : 'Returned'), by, at: new Date(),
      comment: [`Condition: ${conditionIn}`, missing > 0 ? `${missing} not returned` : '', b.inspectionRemarks || '', !lost ? `kept at ${b.storageLocation}` : ''].filter(Boolean).join(' · ') } },
  }, { new: true });
  // Keep the register in line: tools not returned leave the stock, damaged ones go for repair, new storage place
  if (loan.toolId && !opts.keepTool) {
    const tool: any = await Tool.findById(loan.toolId).lean();
    if (tool) {
      const set: any = {};
      if (missing > 0) set.quantity = Math.max(0, (Number(tool.quantity) || 0) - missing);
      if (['Needs repair', 'Damaged'].includes(conditionIn)) set.condition = 'Under repair';
      if (!lost && b.storageLocation) set.homeLocation = String(b.storageLocation);
      if (Object.keys(set).length) await Tool.findByIdAndUpdate(loan.toolId, { $set: set });
    }
  }
  return { doc };
}

loanRouter.post('/:id/return', async (req, res) => {
  const loan: any = await ToolLoan.findById(req.params.id).lean();
  if (!loan) return res.status(404).json({ message: 'Record not found' });
  const r = await applyReturn(loan, req.body || {}, await who(req));
  if (r.error) return res.status(400).json({ message: r.error });
  res.json(out(r.doc));
});

loanRouter.delete('/:id', async (req, res) => {
  if (!isManager(req)) {
    const l: any = await ToolLoan.findById(req.params.id).lean();
    if (!l || l.status !== 'Pending' || l.recordedById !== (req as any).user?.id) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can delete a record (you can cancel your own pending request)' });
  }
  const doc = await ToolLoan.findByIdAndDelete(req.params.id);
  if (!doc) return res.status(404).json({ message: 'Record not found' });
  res.json({ message: 'Deleted' });
});

// ─── Damage / replacement slips ───
const DAMAGE_CAUSES = ['Normal wear & tear', 'Accidental damage', 'Electrical fault / burnt', 'Misuse', 'Lost / stolen', 'Other'];
const DISPOSITIONS = ['Send for repair', 'Scrap', 'Written off (lost)'];
const nameOf = (by: string) => by.replace(/\s*\(.*\)$/, '');

// Issue a register tool to an employee as the replacement of a damaged one
async function issueReplacement(rep: any, oldLoan: any, toolId: string, by: string): Promise<{ error?: string; loan?: any }> {
  const tool: any = await Tool.findById(toolId).lean();
  if (!tool) return { error: 'Replacement tool not found in the Tools Master' };
  if (tool.condition !== 'Good') return { error: `${tool.name} is ${String(tool.condition).toLowerCase()} — choose a good tool` };
  const qty = Number(rep.quantity) || 1;
  const avail = (Number(tool.quantity) || 0) - await outQty(toolId);
  if (qty > avail) return { error: `Only ${Math.max(0, avail)} of ${tool.name} available — add the new tool to the Tools Master first` };
  const loan = await ToolLoan.create({
    loanNo: await nextNo(ToolLoan, 'loanNo', 'TI'), toolId, toolCode: tool.toolCode, toolName: tool.name, quantity: qty,
    accessories: oldLoan?.accessories || '', conditionOut: 'Good',
    issuedByName: nameOf(by), issuedToType: 'Employee', issuedToName: rep.employeeName, issuedToEmpId: rep.employeeEmpId,
    issuedToCompany: oldLoan?.issuedToCompany || '', issuedToPhone: oldLoan?.issuedToPhone || '',
    purpose: `Replacement for ${rep.toolCode || rep.toolName} (damage slip ${rep.reportNo})`, workLocation: oldLoan?.workLocation || '',
    issueDate: today(), expectedReturn: oldLoan?.handover === 'Permanent' || !oldLoan ? '' : (oldLoan.expectedReturn > today() ? oldLoan.expectedReturn : today()),
    handover: oldLoan?.handover || 'Permanent', shift: oldLoan?.shift || '', replacesLoanNo: rep.loanNo,
    status: 'Issued', approvedBy: by, approvedAt: new Date(), recordedBy: by,
    history: [{ action: 'Issued (replacement)', by, at: new Date(), comment: `replaces ${rep.toolName} — damage slip ${rep.reportNo}` }],
  });
  return { loan };
}

damageRouter.get('/', async (req, res) => {
  const me = await ownOnly(req);
  const rows: any[] = await ToolDamage.find().sort({ createdAt: -1 }).lean();
  res.json((me ? rows.filter(d => d.raisedById === me.id || isOwn(me, d.employeeEmpId, d.employeeName)) : rows).map(out));
});

// Raise a damage slip — anyone who can write (the holder, an engineer, the store). Goes to Manager / Deputy for approval.
damageRouter.post('/', async (req, res) => {
  const b = req.body || {};
  const loan: any = await ToolLoan.findById(String(b.loanId || '')).lean();
  if (!loan) return res.status(400).json({ message: 'Select the tool that is damaged' });
  if (loan.status !== 'Issued') return res.status(400).json({ message: `${loan.toolName} is not with anyone now (${String(loan.status).toLowerCase()})` });
  if (isGuestLogin(req)) {   // a Team member reports only a tool issued to them
    const me = await ownOnly(req);
    if (!me || !isOwn(me, loan.issuedToEmpId, loan.issuedToName)) return res.status(403).json({ message: 'You can only report a tool issued to you' });
  }
  const open: any = await ToolDamage.findOne({ loanId: String(loan._id), status: 'Pending' }).lean();
  if (open) return res.status(400).json({ message: `Damage slip ${open.reportNo} is already waiting for approval for this tool` });
  const cause = String(b.cause || '');
  if (!DAMAGE_CAUSES.includes(cause)) return res.status(400).json({ message: 'Select the cause of damage' });
  if (!String(b.description || '').trim()) return res.status(400).json({ message: 'Describe the damage' });
  const damageDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.damageDate || '')) ? String(b.damageDate) : today();
  const by = await who(req);
  const doc = await ToolDamage.create({
    reportNo: await nextNo(ToolDamage, 'reportNo', 'TD'), loanId: String(loan._id), loanNo: loan.loanNo, toolId: loan.toolId, toolCode: loan.toolCode, toolName: loan.toolName,
    quantity: loan.quantity, employeeName: loan.issuedToName, employeeEmpId: loan.issuedToEmpId, damageDate, cause, description: String(b.description).trim(),
    workLocation: String(b.workLocation || ''), replacementNeeded: b.replacementNeeded !== false, status: 'Pending', raisedBy: by, raisedById: (req as any).user?.id || '',
    history: [{ action: 'Damage reported', by, at: new Date(), comment: `${cause} — ${String(b.description).trim()}` }],
  });
  await ToolLoan.findByIdAndUpdate(String(loan._id), { $push: { history: { action: 'Damage reported', by, at: new Date(), comment: `slip ${doc.reportNo}: ${cause}` } } });
  res.status(201).json(out(doc));
});

// Approve / reject — Manager & Deputy only. Approve closes the old issue, decides repair / scrap and (optionally) issues the new tool.
damageRouter.post('/:id/decision', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can approve damage slips' });
  const rep: any = await ToolDamage.findById(req.params.id).lean();
  if (!rep) return res.status(404).json({ message: 'Damage slip not found' });
  if (rep.status !== 'Pending') return res.status(400).json({ message: `Already ${String(rep.status).toLowerCase()}` });
  const b = req.body || {};
  const decision = String(b.decision || ''), comment = String(b.comment || '').trim();
  if (!['Approved', 'Rejected'].includes(decision)) return res.status(400).json({ message: 'Decision must be Approved or Rejected' });
  const by = await who(req);
  if (decision === 'Rejected') {
    if (!comment) return res.status(400).json({ message: 'Give a reason for rejecting' });
    const doc = await ToolDamage.findByIdAndUpdate(req.params.id, { $set: { status: 'Rejected', decidedBy: by, decidedAt: new Date(), decisionComment: comment },
      $push: { history: { action: 'Rejected', by, at: new Date(), comment } } }, { new: true });
    await ToolLoan.findByIdAndUpdate(rep.loanId, { $push: { history: { action: 'Damage slip rejected', by, at: new Date(), comment: `${rep.reportNo}: ${comment}` } } });
    return res.json(out(doc));
  }
  const lost = rep.cause === 'Lost / stolen';
  const disposition = lost ? 'Written off (lost)' : String(b.disposition || '');
  if (!DISPOSITIONS.includes(disposition)) return res.status(400).json({ message: 'Choose what happens to the damaged tool (repair or scrap)' });
  const loan: any = await ToolLoan.findById(rep.loanId).lean();
  if (!loan) return res.status(400).json({ message: 'The issue record of this tool was deleted' });
  const toolId = String(b.replacementToolId || '');
  if (toolId && toolId === loan.toolId && disposition !== 'Send for repair') return res.status(400).json({ message: 'The damaged tool itself can\'t be the replacement' });
  // 1. close the old issue
  const scrap = disposition === 'Scrap';
  const r = await applyReturn(loan, {
    conditionIn: lost ? 'Lost' : 'Damaged', quantityReturned: lost ? 0 : loan.quantity, returnDate: today(), returnedByName: loan.issuedToName,
    receivedByName: nameOf(by), inspectedByName: nameOf(by), inspectionRemarks: `${rep.cause}: ${rep.description}${comment ? ` · ${comment}` : ''}`,
    storageLocation: scrap ? 'Scrapped' : 'Under repair',
  }, by, { extra: { damageReportNo: rep.reportNo }, action: `Closed by damage slip ${rep.reportNo}`, keepTool: true });
  if (r.error) return res.status(400).json({ message: r.error });
  // 2. Tools Master: repair → under repair (single unit), scrap / lost → leaves the stock
  if (loan.toolId) {
    const tool: any = await Tool.findById(loan.toolId).lean();
    if (tool) {
      const q = Number(tool.quantity) || 0, lq = Number(loan.quantity) || 1;
      const set: any = {};
      if (disposition === 'Send for repair') { if (q <= lq) set.condition = 'Under repair'; set.remarks = [tool.remarks, `${today()}: ${lq} sent for repair (${rep.reportNo})`].filter(Boolean).join(' | '); }
      else if (q > lq) set.quantity = q - lq;
      else { set.condition = 'Out of service'; set.remarks = [tool.remarks, `${today()}: ${scrap ? 'scrapped' : 'lost'} (${rep.reportNo})`].filter(Boolean).join(' | '); }
      await Tool.findByIdAndUpdate(loan.toolId, { $set: set });
    }
  }
  // 3. replacement now (optional)
  let newLoan: any = null;
  if (toolId) {
    const x = await issueReplacement(rep, loan, toolId, by);
    if (x.error) {
      const doc = await ToolDamage.findByIdAndUpdate(req.params.id, { $set: { status: 'Approved', decidedBy: by, decidedAt: new Date(), decisionComment: comment, disposition },
        $push: { history: { action: `Approved — ${disposition}`, by, at: new Date(), comment: `${comment}${comment ? ' · ' : ''}replacement not issued: ${x.error}` } } }, { new: true });
      return res.json({ ...out(doc), warning: `Approved, but the replacement was not issued: ${x.error}` });
    }
    newLoan = x.loan;
  }
  const status = newLoan ? 'Replaced' : rep.replacementNeeded ? 'Approved' : 'Closed';
  const doc = await ToolDamage.findByIdAndUpdate(req.params.id, {
    $set: { status, decidedBy: by, decidedAt: new Date(), decisionComment: comment, disposition,
      ...(newLoan ? { replacementToolId: newLoan.toolId, replacementToolCode: newLoan.toolCode, replacementToolName: newLoan.toolName, replacementLoanNo: newLoan.loanNo, replacedAt: today() } : {}) },
    $push: { history: { $each: [{ action: `Approved — ${disposition}`, by, at: new Date(), comment }, ...(newLoan ? [{ action: 'Replacement issued', by, at: new Date(), comment: `${newLoan.toolCode} ${newLoan.toolName} (${newLoan.loanNo})` }] : [])] } },
  }, { new: true });
  res.json(out(doc));
});

// Issue the replacement later (approved slip waiting for a new tool)
damageRouter.post('/:id/replace', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can issue the replacement' });
  const rep: any = await ToolDamage.findById(req.params.id).lean();
  if (!rep) return res.status(404).json({ message: 'Damage slip not found' });
  if (rep.status !== 'Approved') return res.status(400).json({ message: rep.status === 'Pending' ? 'Approve the slip first' : `Slip is ${String(rep.status).toLowerCase()}` });
  const toolId = String(req.body?.toolId || '');
  if (!toolId) return res.status(400).json({ message: 'Select the new tool' });
  const by = await who(req);
  const oldLoan: any = await ToolLoan.findById(rep.loanId).lean();
  const x = await issueReplacement(rep, oldLoan, toolId, by);
  if (x.error) return res.status(400).json({ message: x.error });
  const doc = await ToolDamage.findByIdAndUpdate(req.params.id, {
    $set: { status: 'Replaced', replacementToolId: x.loan.toolId, replacementToolCode: x.loan.toolCode, replacementToolName: x.loan.toolName, replacementLoanNo: x.loan.loanNo, replacedAt: today() },
    $push: { history: { action: 'Replacement issued', by, at: new Date(), comment: `${x.loan.toolCode} ${x.loan.toolName} (${x.loan.loanNo})` } },
  }, { new: true });
  res.json(out(doc));
});

// Close an approved slip without a replacement
damageRouter.post('/:id/close', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can close a damage slip' });
  const rep: any = await ToolDamage.findById(req.params.id).lean();
  if (!rep || rep.status !== 'Approved') return res.status(400).json({ message: 'Only an approved slip waiting for replacement can be closed' });
  const comment = String(req.body?.comment || '').trim();
  if (!comment) return res.status(400).json({ message: 'Give a reason (e.g. replacement not required)' });
  const doc = await ToolDamage.findByIdAndUpdate(req.params.id, { $set: { status: 'Closed' }, $push: { history: { action: 'Closed without replacement', by: await who(req), at: new Date(), comment } } }, { new: true });
  res.json(out(doc));
});

damageRouter.delete('/:id', async (req, res) => {
  const rep: any = await ToolDamage.findById(req.params.id).lean();
  if (!rep) return res.status(404).json({ message: 'Damage slip not found' });
  const own = rep.status === 'Pending' && rep.raisedById && rep.raisedById === (req as any).user?.id;
  if (!own && !(isManager(req) && ['Pending', 'Rejected'].includes(rep.status))) return res.status(403).json({ message: 'Only a pending or rejected slip can be deleted (by the Manager / Deputy, or the person who raised it)' });
  await ToolDamage.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

// ─── Clearance (resignation / transfer): every tool the employee holds is handed back in one go ───
const CLEAR_REASONS = ['Resignation', 'Termination', 'Transfer', 'End of contract', 'Long leave / vacation', 'Other'];
const holderMatch = (l: any, empId: string, name: string) => l.issuedToType === 'Employee' || !l.issuedToType
  ? (empId ? l.issuedToEmpId === empId : false) || (!l.issuedToEmpId && String(l.issuedToName).trim().toLowerCase() === name.trim().toLowerCase())
  : false;

clearanceRouter.get('/', async (req, res) => {
  const me = await ownOnly(req);
  const rows: any[] = await ToolClearance.find().sort({ createdAt: -1 }).lean();
  res.json((me ? rows.filter(c => isOwn(me, c.employeeEmpId, c.employeeName)) : rows).map(out));
});

clearanceRouter.post('/', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can record a tool clearance' });
  const b = req.body || {};
  const empId = String(b.employeeEmpId || ''), name = String(b.employeeName || '').trim();
  if (!name) return res.status(400).json({ message: 'Select the employee' });
  if (!CLEAR_REASONS.includes(String(b.reason))) return res.status(400).json({ message: 'Select the reason' });
  if (!String(b.receivedByName || '').trim() || !String(b.inspectedByName || '').trim()) return res.status(400).json({ message: 'Select who received and who inspected the tools' });
  const open = (await ToolLoan.find({ status: 'Issued' }).lean() as any[]).filter(l => holderMatch(l, empId, name));
  if (!open.length) return res.status(400).json({ message: `${name} has no tools to hand over` });
  const items: any[] = Array.isArray(b.items) ? b.items : [];
  const missing = open.filter(l => !items.some(i => i.loanId === String(l._id)));
  if (missing.length) return res.status(400).json({ message: `Record the condition of every tool — missing: ${missing.map(l => l.toolName).join(', ')}` });
  const pendingSlip: any = await ToolDamage.findOne({ loanId: { $in: open.map(l => String(l._id)) }, status: 'Pending' }).lean();
  if (pendingSlip) return res.status(400).json({ message: `Decide damage slip ${pendingSlip.reportNo} first` });
  // validate everything before changing anything
  for (const l of open) {
    const i = items.find(x => x.loanId === String(l._id));
    const c = String(i.conditionIn || '');
    if (!['Good', 'Needs repair', 'Damaged', 'Missing parts', 'Lost'].includes(c)) return res.status(400).json({ message: `Select the condition of ${l.toolName}` });
    if (c !== 'Good' && !String(i.remarks || '').trim()) return res.status(400).json({ message: `Describe the problem with ${l.toolName}` });
    if (c !== 'Lost' && !String(b.storageLocation || '').trim()) return res.status(400).json({ message: 'Enter where the returned tools are kept' });
  }
  const by = await who(req);
  const clearanceNo = await nextNo(ToolClearance, 'clearanceNo', 'TC');
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(b.clearanceDate || '')) ? String(b.clearanceDate) : today();
  const done: any[] = [];
  for (const l of open) {
    const i = items.find(x => x.loanId === String(l._id));
    const r = await applyReturn(l, { conditionIn: i.conditionIn, quantityReturned: i.conditionIn === 'Lost' ? 0 : (i.quantityReturned ?? l.quantity), returnDate: date,
      returnedByName: name, receivedByName: b.receivedByName, inspectedByName: b.inspectedByName, inspectionRemarks: i.remarks || `${b.reason} clearance`, storageLocation: b.storageLocation },
      by, { extra: { clearanceNo }, action: `Handed back — ${b.reason} clearance ${clearanceNo}` });
    if (r.error) return res.status(400).json({ message: `${l.toolName}: ${r.error}`, partial: done.map(d => d.loanNo) });
    done.push({ loanId: String(l._id), loanNo: l.loanNo, toolCode: l.toolCode, toolName: l.toolName, quantity: l.quantity, handover: l.handover || 'Temporary',
      conditionIn: r.doc.conditionIn, quantityReturned: r.doc.quantityReturned, remarks: r.doc.inspectionRemarks });
  }
  const clean = done.every(d => d.conditionIn === 'Good' && d.quantityReturned === d.quantity);
  const doc = await ToolClearance.create({
    clearanceNo, employeeName: name, employeeEmpId: empId, reason: b.reason, lastWorkingDay: String(b.lastWorkingDay || ''), clearanceDate: date,
    receivedByName: b.receivedByName, inspectedByName: b.inspectedByName, storageLocation: String(b.storageLocation || ''), items: done,
    result: clean ? 'Cleared' : 'Cleared with remarks', remarks: String(b.remarks || ''), recordedBy: by,
  });
  res.status(201).json(out(doc));
});

clearanceRouter.delete('/:id', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can delete a clearance record' });
  const doc = await ToolClearance.findByIdAndDelete(req.params.id);
  if (!doc) return res.status(404).json({ message: 'Not found' });
  res.json({ message: 'Deleted (the tool returns stay recorded in the Tools Log)' });
});

// ─── Self-audit: the employee checks every tool they hold; Manager / Deputy approve ───
const nkey = (s: string) => String(s || '').toLowerCase().replace(/^\s*(mr|mrs|ms|miss|dr)\b\.?/, '').replace(/[^a-z]/g, '');
async function isSelf(req: Request, empId: string, name: string): Promise<boolean> {
  const u = (req as any).user || {};
  let x: any = null; try { x = await User.findById(u.id); } catch { /* token only */ }
  const myEmp = String(x?.employeeId || ''), myName = String(x?.name || u.name || '');
  return (!!empId && !!myEmp && myEmp === empId) || (!!myName && nkey(myName) === nkey(name));
}

selfAuditRouter.get('/', async (req, res) => {
  const me = await ownOnly(req);
  const rows: any[] = await ToolSelfAudit.find().sort({ createdAt: -1 }).lean();
  res.json((me ? rows.filter(a => a.submittedById === me.id || isOwn(me, a.employeeEmpId, a.employeeName)) : rows).map(out));
});

selfAuditRouter.post('/', async (req, res) => {
  const b = req.body || {};
  const empId = String(b.employeeEmpId || ''), name = String(b.employeeName || '').trim();
  if (!name) return res.status(400).json({ message: 'Select the employee' });
  if (isGuestLogin(req) && !(await ownOnly(req))) return res.status(403).json({ message: 'Guest accounts are read-only.' });
  const self = await isSelf(req, empId, name);
  if (!self && !isManager(req)) return res.status(403).json({ message: 'You can only audit the tools issued to you' });
  const auditDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.auditDate || '')) ? String(b.auditDate) : today();
  const month = auditDate.slice(0, 7);
  const dup: any = (await ToolSelfAudit.find({ month, status: { $in: ['Pending', 'Approved'] } }).lean() as any[]).find(a => holderMatch({ issuedToType: 'Employee', issuedToEmpId: a.employeeEmpId, issuedToName: a.employeeName }, empId, name));
  if (dup) return res.status(400).json({ message: `Self-audit for ${month} is already ${dup.status === 'Pending' ? 'waiting for approval' : 'approved'} (${dup.auditNo})` });
  const open = (await ToolLoan.find({ status: 'Issued' }).lean() as any[]).filter(l => holderMatch(l, empId, name));
  if (!open.length) return res.status(400).json({ message: `${name} has no tools to audit` });
  const items: any[] = Array.isArray(b.items) ? b.items : [];
  const items2: any[] = [];
  for (const l of open) {
    const i = items.find(x => x?.loanId === String(l._id));
    if (!i || !['OK', 'Damaged', 'Missing'].includes(i.status)) return res.status(400).json({ message: `Mark ${l.toolName}: with me / damaged / missing` });
    if (i.status !== 'OK' && !String(i.remarks || '').trim()) return res.status(400).json({ message: `Explain what happened to ${l.toolName}` });
    items2.push({ loanId: String(l._id), loanNo: l.loanNo, toolCode: l.toolCode, toolName: l.toolName, quantity: l.quantity, handover: l.handover || 'Temporary', status: i.status, remarks: String(i.remarks || '').trim() });
  }
  if (!b.confirm) return res.status(400).json({ message: 'Tick the declaration to confirm the audit' });
  const by = await who(req);
  const doc = await ToolSelfAudit.create({ auditNo: await nextNo(ToolSelfAudit, 'auditNo', 'SA'), employeeName: name, employeeEmpId: empId, month, auditDate, items: items2,
    selfDone: self, submittedBy: by, submittedById: (req as any).user?.id || '', status: 'Pending' });
  res.status(201).json(out(doc));
});

// Approve / reject — Manager & Deputy only. Approving raises damage slips for lines marked damaged / missing.
selfAuditRouter.post('/:id/decision', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can approve self-audits' });
  const a: any = await ToolSelfAudit.findById(req.params.id).lean();
  if (!a) return res.status(404).json({ message: 'Self-audit not found' });
  if (a.status !== 'Pending') return res.status(400).json({ message: `Already ${String(a.status).toLowerCase()}` });
  const decision = String(req.body?.decision || ''), comment = String(req.body?.comment || '').trim();
  if (!['Approved', 'Rejected'].includes(decision)) return res.status(400).json({ message: 'Decision must be Approved or Rejected' });
  if (decision === 'Rejected' && !comment) return res.status(400).json({ message: 'Give a reason for rejecting (the employee will redo the audit)' });
  const by = await who(req);
  const items = a.items.map((i: any) => ({ ...i }));
  if (decision === 'Approved') {
    for (const i of items) {
      if (i.status === 'OK') continue;
      const loan: any = await ToolLoan.findById(i.loanId).lean();
      if (!loan || loan.status !== 'Issued') continue;
      const open: any = await ToolDamage.findOne({ loanId: i.loanId, status: 'Pending' }).lean();
      if (open) { i.damageReportNo = open.reportNo; continue; }
      const cause = i.status === 'Missing' ? 'Lost / stolen' : 'Other';
      const slip: any = await ToolDamage.create({
        reportNo: await nextNo(ToolDamage, 'reportNo', 'TD'), loanId: i.loanId, loanNo: loan.loanNo, toolId: loan.toolId, toolCode: loan.toolCode, toolName: loan.toolName,
        quantity: loan.quantity, employeeName: loan.issuedToName, employeeEmpId: loan.issuedToEmpId, damageDate: a.auditDate, cause,
        description: `${i.status} at self-audit ${a.auditNo}: ${i.remarks}`, replacementNeeded: i.status !== 'Missing', status: 'Pending', raisedBy: by, raisedById: (req as any).user?.id || '',
        history: [{ action: 'Damage reported', by, at: new Date(), comment: `from self-audit ${a.auditNo}` }],
      });
      i.damageReportNo = slip.reportNo;
      await ToolLoan.findByIdAndUpdate(i.loanId, { $push: { history: { action: 'Damage reported', by, at: new Date(), comment: `slip ${slip.reportNo} from self-audit ${a.auditNo}` } } });
    }
  }
  const doc = await ToolSelfAudit.findByIdAndUpdate(req.params.id, { $set: { status: decision, decidedBy: by, decidedAt: new Date(), decisionComment: comment, items } }, { new: true });
  res.json(out(doc));
});

selfAuditRouter.delete('/:id', async (req, res) => {
  const a: any = await ToolSelfAudit.findById(req.params.id).lean();
  if (!a) return res.status(404).json({ message: 'Not found' });
  const own = a.status === 'Pending' && a.submittedById && a.submittedById === (req as any).user?.id;
  if (!own && !isManager(req)) return res.status(403).json({ message: 'Only the Manager / Deputy, or the person who submitted a pending audit, can delete it' });
  await ToolSelfAudit.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

// ─── Tools received / borrowed from others ───
const canWrite = (req: Request) => isManager(req) || (req as any).user?.role === 'shift_engineer';
const RCV_FIELDS = ['receivedDate', 'fromType', 'fromName', 'fromContact', 'toolName', 'makeModel', 'serialNo', 'quantity', 'unit', 'conditionIn', 'accessories', 'purpose', 'expectedReturn', 'receivedBy', 'keptAt', 'remarks'];
const pickRcv = (b: any) => Object.fromEntries(RCV_FIELDS.filter(k => b[k] !== undefined).map(k => [k, k === 'quantity' ? Math.max(1, Number(b[k]) || 1) : String(b[k]).trim()]));
receiptRouter.get('/', async (_req, res) => {
  res.json((await ToolReceipt.find().sort({ createdAt: -1 }).lean()).map(out));
});
receiptRouter.post('/', async (req, res) => {
  if (!canWrite(req)) return res.status(403).json({ message: 'Only the Manager, Deputy or Engineers can record a received tool' });
  const b: any = pickRcv(req.body || {});
  if (!b.toolName) return res.status(400).json({ message: 'Enter the tool received' });
  if (!b.fromName) return res.status(400).json({ message: 'Enter who the tool was received from' });
  b.receivedDate = b.receivedDate || today();
  if (b.expectedReturn && b.expectedReturn < b.receivedDate) return res.status(400).json({ message: 'Return date is before the received date' });
  const by = await who(req);
  const doc = await ToolReceipt.create({ ...b, receiptNo: await nextNo(ToolReceipt, 'receiptNo', 'TR'), status: 'Held', receivedBy: b.receivedBy || by.replace(/\s*\(.*\)$/, ''),
    recordedBy: by, recordedById: (req as any).user?.id || '', history: [{ action: 'Received', by, at: new Date(), comment: `${b.quantity || 1} × ${b.toolName} from ${b.fromName}` }] });
  res.status(201).json(out(doc));
});
receiptRouter.put('/:id', async (req, res) => {
  if (!canWrite(req)) return res.status(403).json({ message: 'Only the Manager, Deputy or Engineers can edit a received tool' });
  const r: any = await ToolReceipt.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Record not found' });
  if (r.status === 'Returned' && !isManager(req)) return res.status(400).json({ message: 'Already returned — only the Manager / Deputy can change it' });
  const b: any = pickRcv(req.body || {}), by = await who(req);
  const doc = await ToolReceipt.findByIdAndUpdate(req.params.id, { $set: b, $push: { history: { action: 'Edited', by, at: new Date(), comment: '' } } }, { new: true });
  res.json(out(doc));
});
receiptRouter.post('/:id/return', async (req, res) => {
  if (!canWrite(req)) return res.status(403).json({ message: 'Only the Manager, Deputy or Engineers can return a received tool' });
  const r: any = await ToolReceipt.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Record not found' });
  if (r.status === 'Returned') return res.status(400).json({ message: 'Already returned' });
  const b = req.body || {}, by = await who(req), date = String(b.returnDate || today());
  if (date < r.receivedDate) return res.status(400).json({ message: 'Return date is before the received date' });
  const doc = await ToolReceipt.findByIdAndUpdate(req.params.id, { $set: { status: 'Returned', returnDate: date, returnedBy: String(b.returnedBy || by.replace(/\s*\(.*\)$/, '')),
    returnedTo: String(b.returnedTo || r.fromName), conditionOut: String(b.conditionOut || 'Good'), returnRemarks: String(b.returnRemarks || '') },
    $push: { history: { action: 'Returned', by, at: new Date(), comment: `to ${b.returnedTo || r.fromName}${b.conditionOut && b.conditionOut !== 'Good' ? ` (${b.conditionOut})` : ''}` } } }, { new: true });
  res.json(out(doc));
});
receiptRouter.delete('/:id', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can delete a record' });
  await ToolReceipt.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

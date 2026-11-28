import { Router, Request } from 'express';
import { HvConfig, HvReading } from '../models/Hv';
import User from '../models/User';

// /api/hv — 11 kV switching station load card
const router = Router();
const out = (d: any) => { const o = d?.toObject ? d.toObject() : d; return { ...o, id: String(o._id) }; };
const isManager = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
const canRead = (req: Request) => isManager(req) || (req as any).user?.role === 'shift_engineer';
async function who(req: Request): Promise<string> {
  const u = (req as any).user || {};
  if (u.name) return `${u.name} (${u.email})`;
  try { const x: any = await User.findById(u.id); return x ? `${x.name} (${x.email})` : 'Unknown'; } catch { return 'Unknown'; }
}

// Default layout from drawing GT-MV SLD-E-2024-DWG-001 (11 kV switching station, as built)
const F = (code: string, name: string, bus: string, tr: string, kva: number, lv: string, tcl: number, mdl: number, loadType = 'Mixed LV distribution', priority = 'Essential', spare = false) =>
  ({ code, name, bus, transformer: tr, kva, ratio: tr ? '11 / 0.433 kV' : '', lvPanel: lv, tclKw: tcl, df: tcl ? 0.7 : 0, mdlKw: mdl, loadType, priority, area: '', spare, ctRatio: '600-300/1A', substation: ({ 'TR-1': 'SS-1', 'TR-2': 'SS-1', 'TR-3': 'SS-1', 'TR-7': 'SS-1' } as any)[tr] || (tr ? 'SS-2' : ''), dg: tr === 'TR-1' || tr === 'TR-2' });
export const DEFAULT_HV = {
  voltageKv: 11, pf: 0.95, drawing: 'GT-MV SLD-E-2024-DWG-001 (As built)',
  totalTclKw: 19251.30, totalMdlKw: 13475.91,
  buses: [
    { id: 'B1', name: 'Bus-1', ratingA: 1600, faultKa: 31.5 },
    { id: 'B2', name: 'Bus-2', ratingA: 1600, faultKa: 31.5 },
    { id: 'B3', name: 'Bus-3', ratingA: 1600, faultKa: 31.5 },
  ],
  incomers: [
    { id: 'I1', code: 'K02', name: 'EWE Incomer-1', bus: 'B1', rmu: 'RMU Panel-01 (3F)', cable: '2 runs 3C×300 sq.mm XLPE', ctRatio: '600-300/1A', capacityA: 600, tclKw: 5244.37, mdlKw: 3671.059 },
    { id: 'I2', code: 'K10', name: 'EWE Incomer-2', bus: 'B2', rmu: 'RMU Panel-02 (3F)', cable: '2 runs 3C×300 sq.mm XLPE', ctRatio: '600-300/1A', capacityA: 600, tclKw: 8420.79, mdlKw: 5894.553 },
    { id: 'I3', code: 'K18', name: 'EWE Incomer-3', bus: 'B3', rmu: 'RMU Panel-03 (3F)', cable: '2 runs 3C×300 sq.mm XLPE', ctRatio: '600-300/1A', capacityA: 600, tclKw: 5586.14, mdlKw: 3910.298 },
  ],
  couplers: [
    { id: 'K06', name: 'Bus Section-1', between: ['B1', 'B2'], ctRatio: '1600-800/1A', normally: 'Open' },
    { id: 'K14', name: 'Bus Section-2', between: ['B2', 'B3'], ctRatio: '1600-800/1A', normally: 'Open' },
  ],
  feeders: [
    F('K01', 'Outgoing Feeder-1', 'B1', 'TR-1', 2000, 'LV Panel-1', 2004.14, 1402.898),
    F('K03', 'Outgoing Feeder-2', 'B1', 'TR-7', 2000, 'LV Panel-7', 1509.14, 1056.398),
    F('K04', 'Outgoing Feeder-3', 'B1', 'TR-3', 2000, 'LV Panel-3', 1731.09, 1211.763),
    F('K08', 'Outgoing Feeder-4', 'B2', 'TR-2', 2000, 'LV Panel-2', 1968.99, 1378.293),
    F('K09', 'Outgoing Feeder-5', 'B2', 'TR-4', 2000, 'LV Panel-4', 1965.00, 1375.50),
    F('K11', 'Outgoing Feeder-6', 'B2', 'TR-5', 2000, 'LV Panel-5', 2267.80, 1587.46),
    F('K12', 'Outgoing Feeder-7', 'B2', 'TR-6', 2000, 'LV Panel-6', 2219.00, 1553.30),
    F('K13', 'Outgoing Feeder-8 (Spare)', 'B2', '', 0, '', 0, 0, 'Spare', 'Non-essential', true),
    F('K16', 'Outgoing Feeder-9', 'B3', 'TR-8', 2000, 'LV Panel-8', 1678.40, 1174.88),
    F('K17', 'Outgoing Feeder-10', 'B3', 'TR-9', 2000, 'LV Panel-9', 1649.01, 1154.307),
    F('K19', 'Outgoing Feeder-11', 'B3', 'TR-10', 2000, 'LV Panel-10', 2022.00, 1415.40),
    F('K20', 'Outgoing Feeder-12', 'B3', 'TR-11', 500, 'Station / auxiliary load (433 V)', 236.73, 165.711, 'Auxiliary / station supply', 'Critical'),
  ],
};

router.get('/config', async (_req, res) => {
  const c: any = await HvConfig.findOne({ key: 'main' }).lean();
  res.json(c?.data ? { ...c.data, updatedBy: c.updatedBy, updatedAt: c.updatedAt } : DEFAULT_HV);
});
router.put('/config', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can change the HV layout' });
  const d = req.body || {};
  if (!Array.isArray(d.incomers) || !Array.isArray(d.feeders) || !Array.isArray(d.buses) || !Array.isArray(d.couplers)) return res.status(400).json({ message: 'Incomplete layout' });
  const codes = d.feeders.map((f: any) => String(f.code || '').trim());
  if (codes.some((c: string) => !c) || new Set(codes).size !== codes.length) return res.status(400).json({ message: 'Every feeder needs a unique panel no. (e.g. K01)' });
  const { updatedBy, updatedAt, ...data } = d;
  const by = await who(req);
  const cur: any = await HvConfig.findOne({ key: 'main' }).lean();
  if (cur) await HvConfig.findByIdAndUpdate(String(cur._id), { $set: { data, updatedBy: by } });
  else await HvConfig.create({ key: 'main', data, updatedBy: by });
  res.json({ ...data, updatedBy: by, updatedAt: new Date() });
});
router.post('/config/reset', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can reset the HV layout' });
  const cur: any = await HvConfig.findOne({ key: 'main' }).lean();
  if (cur) await HvConfig.findByIdAndDelete(String(cur._id));
  res.json(DEFAULT_HV);
});

router.get('/readings', async (req, res) => {
  const from = req.query.from ? new Date(String(req.query.from)) : null, to = req.query.to ? new Date(String(req.query.to)) : null;
  const rows: any[] = (await HvReading.find().sort({ at: -1 }).lean() as any[]).filter(r => (!from || new Date(r.at) >= from) && (!to || new Date(r.at) <= to));
  res.json(rows.map(out));
});
const num = (v: any) => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? undefined : Number(v);
const cleanSet = (o: any) => Object.fromEntries(Object.entries(o || {}).map(([k, v]: any) => [k, Object.fromEntries(['a', 'kw', 'pf', 'kwh'].map(f => [f, num(v?.[f])]).filter(([, x]) => x !== undefined))]).filter(([, v]: any) => Object.keys(v).length));
router.post('/readings', async (req, res) => {
  if (!canRead(req)) return res.status(403).json({ message: 'Only the Manager, Deputy or Engineers can enter HV readings' });
  const b = req.body || {};
  const at = new Date(String(b.at || ''));
  if (isNaN(at.getTime())) return res.status(400).json({ message: 'Select the reading date & time' });
  if (at.getTime() > Date.now() + 10 * 60000) return res.status(400).json({ message: 'Reading time is in the future' });
  const incomers = cleanSet(b.incomers), feeders = cleanSet(b.feeders);
  if (!Object.keys(incomers).length && !Object.keys(feeders).length) return res.status(400).json({ message: 'Enter at least one reading' });
  for (const [k, v] of Object.entries({ ...incomers, ...feeders }) as any) {
    if (v.pf !== undefined && (v.pf <= 0 || v.pf > 1)) return res.status(400).json({ message: `${k}: power factor must be between 0 and 1` });
    if ((v.a ?? 0) < 0 || (v.kw ?? 0) < 0 || (v.kwh ?? 0) < 0) return res.status(400).json({ message: `${k}: values cannot be negative` });
  }
  const by = await who(req);
  const doc = await HvReading.create({ at, shift: String(b.shift || ''), takenBy: String(b.takenBy || by.replace(/\s*\(.*\)$/, '')), busKv: Object.fromEntries(Object.entries(b.busKv || {}).map(([k, v]) => [k, num(v)]).filter(([, v]) => v !== undefined)),
    incomers, feeders, couplers: Object.fromEntries(Object.entries(b.couplers || {}).filter(([, v]) => v === 'Open' || v === 'Closed')), remarks: String(b.remarks || ''), recordedBy: by, recordedById: (req as any).user?.id || '' });
  res.status(201).json(out(doc));
});
router.delete('/readings/:id', async (req, res) => {
  const r: any = await HvReading.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Reading not found' });
  if (!isManager(req) && r.recordedById !== (req as any).user?.id) return res.status(403).json({ message: 'Only the Manager / Deputy or the person who entered it can delete a reading' });
  await HvReading.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

export default router;

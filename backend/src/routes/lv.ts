import { Router, Request } from 'express';
import { HvConfig, LvReading } from '../models/Hv';
import User from '../models/User';

// /api/lv — 415 V LV panel load cards (one per transformer)
const router = Router();
const out = (d: any) => { const o = d?.toObject ? d.toObject() : d; return { ...o, id: String(o._id) }; };
const isManager = (req: Request) => ['manager', 'deputy_manager'].includes((req as any).user?.role);
const canRead = (req: Request) => isManager(req) || (req as any).user?.role === 'shift_engineer';
async function who(req: Request): Promise<string> {
  const u = (req as any).user || {};
  if (u.name) return `${u.name} (${u.email})`;
  try { const x: any = await User.findById(u.id); return x ? `${x.name} (${x.email})` : 'Unknown'; } catch { return 'Unknown'; }
}

const Fd = (code: string, name: string, section: string, breaker: string, ratingA: number, cable: string, lengthM: number, vdPct: number, kw: number, loadType: string, priority = 'Essential', extra: any = {}) =>
  ({ code, name, section, breaker, ratingA, cable, lengthM, vdPct, connectedKw: kw, loadType, priority, area: '', spare: false, ...extra });
// LV Panel-1 from the TR-1 LV SLD extract; the other panels are placeholders until their SLDs are added
const LV1 = {
  id: 'LV1', name: 'LV Panel-1', transformer: 'TR-1', kva: 2000, substation: 'SS-1', dg: true, dgKva: 1650, volts: 415, pf: 0.9, configured: true,
  busbar: '415 V, 3200 A TPN+E, 55 kA, tinned copper 3 nos. 10×80 mm, Form 4',
  sections: [{ id: 'A', name: 'Section-A' }, { id: 'B', name: 'Section-B' }],
  incomers: [
    { id: 'IN1', name: 'Incomer-1 (TR-1)', source: 'Transformer', section: 'A', breaker: '3200 A 4P ACB, 65 kA (UV trip, EF + OL)', ratingA: 3200 },
    { id: 'IN2', name: 'Incomer-2 (DG 1650 kVA)', source: 'DG', section: 'B', breaker: '3200 A 4P ACB, 65 kA (UV trip, EF + OL)', ratingA: 3200 },
  ],
  couplers: [{ id: 'BC-1', name: 'Bus coupler', between: ['A', 'B'], breaker: '3200 A 4P ACB', ratingA: 3200, normally: 'Closed' }],
  feeders: [
    Fd('RYB-01', 'Capacitor bank 900 kVAr (detuned, harmonic filter)', 'A', '2000 A TP ACB 55 kA', 2000, '11×1C×630 + 3×1C×300 ECC', 0, 0, 0, 'Capacitor bank', 'Non-essential', { kvar: 900 }),
    Fd('RYB-02', 'SMDB Mechanical Workshop', 'A', '100 A TP MCCB 55 kA', 100, '4C×35 + 1C×25 ECC', 140, 3.35, 47.35, 'Workshop / small power', 'Non-essential'),
    Fd('RYB-03', 'MCC-6 (Annealing Lehr 2 RHS)', 'A', '1000 A TP ACB 55 kA', 1000, '7×1C×630 + 2×1C×300 ECC', 70, 0.53, 537.0, 'Process / production line', 'Critical'),
    Fd('RYB-04', 'Compressor-01 (630 A 4P isolator WP)', 'B', '630 A TP MCCB 55 kA, ELR + shunt trip', 630, '2×4C×185 + 2×1C×95 ECC', 115, 2.19, 325.0, 'Air compressors', 'Essential'),
    Fd('RYB-05', 'Dryer-01 (40 A 4P isolator WP)', 'B', '40 A TP MCCB 55 kA, ELCB 40 A / 100 mA', 40, '4C×16 + 1C×16 ECC', 30, 0.54, 12.2, 'Air compressors', 'Essential'),
    Fd('RYB-06', 'Power cabinet P1 – furnace equipment', 'B', '630 A TP MCCB 55 kA', 630, '2×4C×240 + 2×1C×120 ECC', 185, 2.76, 320.0, 'Furnace / melting', 'Critical'),
    Fd('RYB-07', 'SMDB-Crane', 'B', '40 A TP MCCB 55 kA', 40, '4C×25 + 1C×16 ECC', 120, 1.84, 20.25, 'Cranes / hoists', 'Non-essential'),
    Fd('RYB-08', 'ESMDB-Plant-1', 'B', '100 A TP MCCB 55 kA', 100, '4C×35 + 1C×25 ECC', 50, 1.20, 43.28, 'Emergency / essential DB', 'Critical'),
    Fd('RYB-09', 'ESMDB-Plant-2', 'B', '100 A TP MCCB 55 kA', 100, '4C×50 + 1C×25 ECC', 125, 2.21, 45.09, 'Emergency / essential DB', 'Critical'),
    Fd('RYB-10', 'SMDB-SEF-1 (smoke extract fans)', 'B', '630 A TP MCCB 55 kA', 630, '2×4C×185 + 2×1C×95 ECC', 50, 1.05, 328.0, 'Fire / life safety', 'Critical'),
    Fd('RYB-11', 'Feeder RYB-11 (name to be confirmed)', 'B', '225 A TP MCCB 55 kA', 225, '4C×120 + 1C×70 ECC', 170, 3.25, 0, 'Other'),
    Fd('RYB-12', 'Feeder RYB-12 (name to be confirmed)', 'B', '225 A TP MCCB 55 kA', 225, '4C×120 + 1C×70 ECC', 170, 3.25, 0, 'Other'),
    Fd('RYB-13', 'Power cabinet for cutting line 1', 'B', '400 A TP MCCB 55 kA', 400, '4C×240 + 1C×120 ECC', 125, 2.43, 207.0, 'Glass processing machines', 'Essential'),
  ],
};
const stub = (n: number, tr: string, kva: number, ss: string, dg: boolean, name = `LV Panel-${n}`) => ({
  id: `LV${n}`, name, transformer: tr, kva, substation: ss, dg, dgKva: dg ? 1650 : 0, volts: 415, pf: 0.9, configured: false, busbar: '',
  sections: [{ id: 'A', name: 'Section-A' }],
  incomers: [{ id: 'IN1', name: `Incomer-1 (${tr})`, source: 'Transformer', section: 'A', breaker: '', ratingA: Math.round(kva * 1000 / (Math.sqrt(3) * 415)) }, ...(dg ? [{ id: 'IN2', name: 'Incomer-2 (DG 1650 kVA)', source: 'DG', section: 'A', breaker: '', ratingA: Math.round(kva * 1000 / (Math.sqrt(3) * 415)) }] : [])],
  couplers: [], feeders: [],
});
export const DEFAULT_LV = { panels: [
  LV1, stub(2, 'TR-2', 2000, 'SS-1', true), stub(3, 'TR-3', 2000, 'SS-1', false), stub(7, 'TR-7', 2000, 'SS-1', false),
  stub(4, 'TR-4', 2000, 'SS-2', false), stub(5, 'TR-5', 2000, 'SS-2', false), stub(6, 'TR-6', 2000, 'SS-2', false), stub(8, 'TR-8', 2000, 'SS-2', false),
  stub(9, 'TR-9', 2000, 'SS-2', false), stub(10, 'TR-10', 2000, 'SS-2', false), stub(11, 'TR-11', 500, 'SS-2', false, 'Station / auxiliary panel'),
] };

async function getPanels(): Promise<any[]> {
  const c: any = await HvConfig.findOne({ key: 'lv' }).lean();
  return JSON.parse(JSON.stringify(c?.data?.panels || DEFAULT_LV.panels));
}
async function savePanels(panels: any[], by: string) {
  const cur: any = await HvConfig.findOne({ key: 'lv' }).lean();
  if (cur) await HvConfig.findByIdAndUpdate(String(cur._id), { $set: { data: { panels }, updatedBy: by } });
  else await HvConfig.create({ key: 'lv', data: { panels }, updatedBy: by });
}

router.get('/config', async (_req, res) => res.json({ panels: await getPanels() }));
router.put('/config/:panel', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can change an LV panel layout' });
  const p = req.body || {};
  if (!Array.isArray(p.sections) || !p.sections.length || !Array.isArray(p.incomers) || !Array.isArray(p.feeders) || !Array.isArray(p.couplers)) return res.status(400).json({ message: 'Incomplete panel layout' });
  const codes = p.feeders.map((f: any) => String(f.code || '').trim());
  if (codes.some((c: string) => !c) || new Set(codes).size !== codes.length) return res.status(400).json({ message: 'Every feeder needs a unique feeder no. (e.g. RYB-01)' });
  const panels = await getPanels();
  const i = panels.findIndex(x => x.id === req.params.panel);
  if (i < 0) return res.status(404).json({ message: 'LV panel not found' });
  panels[i] = { ...p, id: req.params.panel, configured: true };
  await savePanels(panels, await who(req));
  res.json({ panels });
});
router.post('/config/:panel/reset', async (req, res) => {
  if (!isManager(req)) return res.status(403).json({ message: 'Only the Manager or Deputy Manager can reset an LV panel layout' });
  const panels = await getPanels(), def = DEFAULT_LV.panels.find(x => x.id === req.params.panel), i = panels.findIndex(x => x.id === req.params.panel);
  if (!def || i < 0) return res.status(404).json({ message: 'LV panel not found' });
  panels[i] = JSON.parse(JSON.stringify(def)); await savePanels(panels, await who(req));
  res.json({ panels });
});

router.get('/readings', async (req, res) => {
  const q: any = req.query.panel ? { panel: String(req.query.panel) } : {};
  res.json((await LvReading.find(q).sort({ at: -1 }).lean() as any[]).map(out));
});
const num = (v: any) => (v === '' || v === null || v === undefined || isNaN(Number(v))) ? undefined : Number(v);
const cleanSet = (o: any) => Object.fromEntries(Object.entries(o || {}).map(([k, v]: any) => [k, Object.fromEntries(['a', 'kw', 'pf', 'kwh'].map(f => [f, num(v?.[f])]).filter(([, x]) => x !== undefined))]).filter(([, v]: any) => Object.keys(v).length));
router.post('/readings', async (req, res) => {
  if (!canRead(req)) return res.status(403).json({ message: 'Only the Manager, Deputy or Engineers can enter LV readings' });
  const b = req.body || {};
  if (!(await getPanels()).some(p => p.id === b.panel)) return res.status(400).json({ message: 'Select the LV panel' });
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
  const doc = await LvReading.create({ panel: b.panel, at, shift: String(b.shift || ''), takenBy: String(b.takenBy || by.replace(/\s*\(.*\)$/, '')), volts: num(b.volts),
    incomers, feeders, couplers: Object.fromEntries(Object.entries(b.couplers || {}).filter(([, v]) => v === 'Open' || v === 'Closed')), remarks: String(b.remarks || ''), recordedBy: by, recordedById: (req as any).user?.id || '' });
  res.status(201).json(out(doc));
});
router.delete('/readings/:id', async (req, res) => {
  const r: any = await LvReading.findById(req.params.id).lean();
  if (!r) return res.status(404).json({ message: 'Reading not found' });
  if (!isManager(req) && r.recordedById !== (req as any).user?.id) return res.status(403).json({ message: 'Only the Manager / Deputy or the person who entered it can delete a reading' });
  await LvReading.findByIdAndDelete(req.params.id);
  res.json({ message: 'Deleted' });
});

export default router;

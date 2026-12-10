import { printReport } from '../utils/reportSignature';
// Shared by Spare Inventory (issue slip) and Spare Consumption
export const SPARE_USE_AREAS = ['Batch Plant', 'Furnace', 'Rolling Machine', 'Lehr', 'Cutting Line', 'Solar Processing Line', 'Switchgear', 'Substation-1', 'Substation-2', 'Green House', 'Utility', 'General'];
export const SPARE_PURPOSES = ['Breakdown repair', 'Preventive maintenance', 'Replacement / upgrade', 'Project / modification', 'Shutdown job', 'Other'];

const esc = (s: any) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);
const fmtD = (s?: string) => { if (!s) return ''; const d = new Date(s.length === 10 ? s + 'T00:00:00' : s); return isNaN(d.getTime()) ? s : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
const nameOnly = (s: string) => (s || '').replace(/\s*\(.*\)$/, '');

// Printable spare issue slip with signature lines
export function printIssueSlip(s: any) {
  const row = (k: string, v: any) => `<tr><th>${k}</th><td>${esc(v) || '&nbsp;'}</td></tr>`;
  const html = `<html><head><title>${esc(s.slipNo)}</title><style>
    body{font-family:Arial,sans-serif;font-size:11pt;margin:24px;color:#111} h2{margin:6px 0 2px} .sub{color:#555;font-size:10pt;margin-bottom:12px}
    table{width:100%;border-collapse:collapse;margin-bottom:12px} th,td{border:1px solid #999;padding:6px 8px;text-align:left;vertical-align:top} th{width:30%;background:#f1f5f9}
    .sig{display:flex;gap:20px;margin-top:40px} .sig div{flex:1;border-top:1px solid #333;padding-top:4px;font-size:10pt;text-align:center}
  </style></head><body>
    <img src="${window.location.origin}/logo.svg" style="height:40px" onerror="this.style.display='none'"/>
    <h2>Spare Issue Slip — ${esc(s.slipNo)}</h2><div class="sub">E&amp;I Department · ${fmtD(s.issueDate)}</div>
    <table>${row('Spare code', s.spareCode)}${row('Description', s.itemName)}${row('Store', s.storeName)}${row('Quantity issued', `${s.quantity} ${s.unit || ''}`)}
      ${row('Unit price / value', s.unitPrice ? `AED ${Number(s.unitPrice).toLocaleString('en-US')} / AED ${(s.unitPrice * s.quantity).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : '')}
      ${row('Stock before → after', `${s.stockBefore} → ${s.stockAfter}`)}</table>
    <table>${row('Issued to', `${s.issuedToName}${s.issuedToEmpId ? ` (${s.issuedToEmpId})` : ''}`)}${row('Area', s.area)}${row('Equipment / machine', s.equipment)}
      ${row('Purpose', s.purpose)}${row('Job / WO ref.', s.jobRef)}${row('Remarks', s.remarks)}${row('Slip made by', nameOnly(s.issuedBy))}</table>
    ${(s.returns || []).length ? `<table>${(s.returns || []).map((r: any) => row(`Returned ${fmtD(r.date)}`, `${r.qty} ${s.unit || ''} — ${r.remarks || ''} (${nameOnly(r.by)})`)).join('')}</table>` : ''}
    <div class="sig"><div>Issued by (store)</div><div>Received by</div><div>Approved by</div></div>
    <script>window.onload=()=>setTimeout(()=>window.print(),300)</script></body></html>`;
  printReport(html, `Issue slip ${s.slipNo || ''}`);
}

// Spare categories (E&I store). Anything else goes to OTHERS.
export const SPARE_OTHERS = 'OTHERS';
export const SPARE_CATEGORIES = [
  'CABLE', 'CONTACTOR', 'CONTROLLER', 'DRIVE & STARTER', 'FUSE', 'HEATER', 'INDICATOR & LAMP', 'ISOLATOR & OLR', 'IT', 'MOTOR',
  'PANEL COMPONENT', 'PLC', 'PNEUMATICS & VALVE', 'POWER SUPPLY', 'PUSH BUTTON & SWITCH', 'PYROMETER', 'RELAY', 'SAFETY & SENSOR', 'THERMOCOUPLE',
  'GENERAL ELECTRICAL', 'GENERAL INSTRUMENTATION', 'PROJECT', SPARE_OTHERS,
];
// Words that point to a category — checked against the old category first, then the item name.
// Order matters: more specific first (e.g. THERMOCOUPLE before SENSOR, OLR before RELAY).
const CAT_WORDS: [string, RegExp][] = [
  ['THERMOCOUPLE',         /\b(thermo ?couple|t\/c|tc type|rtd|pt ?100)\b/i],
  ['PYROMETER',            /\bpyro/i],
  ['ISOLATOR & OLR',       /\b(isolator|olr|overload|o\/l relay|thermal overload|disconnector|load break|changeover switch)\b/i],
  ['DRIVE & STARTER',      /\b(drive|vfd|inverter|starter|soft ?start|servo ?amp|frequency converter)\b/i],
  ['PLC',                  /\b(plc|cpu|i\/o card|io card|input card|output card|analog card|digital card|profibus|profinet|hmi|simatic|s7-?\d|et ?200|modicon|allen ?bradley|compactlogix|controllogix)\b/i],
  ['POWER SUPPLY',         /\b(power supply|smps|psu|ups|battery|charger|transformer 24|24 ?v ?dc supply)\b/i],
  ['CONTACTOR',            /\bcontactor/i],
  ['RELAY',                /\b(relay|timer|interposing|protection relay|ssr)\b/i],
  ['FUSE',                 /\bfuse/i],
  ['HEATER',               /\b(heater|heating element|element)\b/i],
  ['IT',                   /\b(computer|laptop|desktop|pc|monitor|keyboard|mouse|printer|network|ethernet|router|lan|rj ?45|hard disk|ssd|server|wifi|access point)\b/i],
  ['INDICATOR & LAMP',     /\b(indicator|lamp|pilot light|led light|bulb|tube light|flood ?light|beacon|signal tower)\b/i],
  ['SAFETY & SENSOR',      /\b(sensor|proximity|prox\b|photo ?cell|photoelectric|limit switch|encoder|transmitter|light curtain|safety|gas detector|level|flow ?meter|pressure gauge|scanner)\b/i],
  ['PUSH BUTTON & SWITCH', /\b(push ?button|pb\b|selector|switch|e-?stop|emergency stop|key switch|toggle)\b/i],
  ['PNEUMATICS & VALVE',   /\b(pneumatic|pnuematic|valve|solenoid|cylinder|actuator|air filter|frl|regulator|fitting)\b/i],
  ['CONTROLLER',           /\b(controller|temp(erature)? control|pid|indicator controller|regulator controller)\b/i],
  ['MOTOR',                /\b(motor|fan|blower|gear ?box|pump)\b/i],
  ['CABLE',                /\b(cable|wire|lug|gland|conduit|ferrule)\b/i],
  ['PANEL COMPONENT',      /\b(panel|mcb|mccb|acb|breaker|terminal|din rail|busbar|enclosure|socket|plug|meter|ct\b|current transformer|surge|spd|duct|cooling fan)\b/i],
];
const norm = (s: string) => String(s || '').toUpperCase().replace(/\s*(&|AND)\s*/g, ' & ').replace(/[^A-Z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Category a spare belongs to: its current category if it is in the list, otherwise guessed from the old category / item name, else OTHERS. */
export function classifySpare(category: string, itemName: string): string {
  const c = norm(category);
  const exact = SPARE_CATEGORIES.find(x => norm(x) === c);
  if (exact) return exact;
  if (c === 'PNUEMATICS & VALVE' || c === 'PNEUMATIC & VALVE' || c === 'PNEUMATICS') return 'PNEUMATICS & VALVE';
  for (const text of [category, itemName]) {
    if (!String(text || '').trim()) continue;
    const hit = CAT_WORDS.find(([, re]) => re.test(String(text)));
    if (hit) return hit[0];
  }
  return SPARE_OTHERS;
}

// Spare code format: GT-<discipline>-<category>-<5-digit number>, e.g. GT-ELE-CAB-00001.
// The number runs per discipline + category and continues from the highest one already used.
export const SPARE_DISCIPLINES: { key: string; label: string }[] = [{ key: 'ELE', label: 'Electrical' }, { key: 'INST', label: 'Instrumentation' }];
export const SPARE_CAT_CODES: Record<string, string> = {
  'CABLE': 'CAB', 'CONTACTOR': 'CON', 'CONTROLLER': 'CTL', 'DRIVE & STARTER': 'DRV', 'FUSE': 'FUS', 'HEATER': 'HTR', 'INDICATOR & LAMP': 'IND',
  'ISOLATOR & OLR': 'ISO', 'IT': 'IT', 'MOTOR': 'MOT', 'PANEL COMPONENT': 'PNL', 'PLC': 'PLC', 'PNEUMATICS & VALVE': 'PNV', 'POWER SUPPLY': 'PSU',
  'PUSH BUTTON & SWITCH': 'PBS', 'PYROMETER': 'PYR', 'RELAY': 'REL', 'SAFETY & SENSOR': 'SNS', 'THERMOCOUPLE': 'TC',
  'GENERAL ELECTRICAL': 'GEL', 'GENERAL INSTRUMENTATION': 'GIN', 'PROJECT': 'PRJ', [SPARE_OTHERS]: 'OTH',
};
export function nextSpareCode(spares: any[], discipline: string, category: string): string {
  const cat = SPARE_CAT_CODES[category];
  if (!discipline || !cat) return '';
  const prefix = `GT-${discipline}-${cat}-`;
  const re = new RegExp(`^${prefix.replace(/[-]/g, '\\-')}(\\d+)$`, 'i');
  const max = Math.max(0, ...(spares || []).map(s => { const m = String(s?.spareCode || '').trim().match(re); return m ? parseInt(m[1], 10) : 0; }));
  return prefix + String(max + 1).padStart(5, '0');
}

// ── Converting old codes (e.g. SP-411) to the standard GT code ──
export const STANDARD_SPARE_CODE = /^GT-(ELE|INST)-([A-Z]{2,4})-(\d{5})$/;
const INST_CATS = ['THERMOCOUPLE', 'PYROMETER', 'CONTROLLER', 'SAFETY & SENSOR', 'GENERAL INSTRUMENTATION', 'PNEUMATICS & VALVE'];
// First guess of the discipline for an old spare (the Manager can change it before converting)
export function guessDiscipline(s: any): 'ELE' | 'INST' {
  if (s?.discipline === 'ELE' || s?.discipline === 'INST') return s.discipline;
  if (INST_CATS.includes(String(s?.category || ''))) return 'INST';
  return /\b(transmitter|sensor|gauge|instrument|transducer|flow ?meter|level|pressure switch|rtd|positioner|analy[sz]er)\b/i.test(String(s?.itemName || '')) ? 'INST' : 'ELE';
}
// Preview of the new codes, numbered the same way as the server: next free number per prefix, in the given order
export function previewCodes(all: any[], rows: { id: string; discipline: string; category: string }[]): Record<string, string> {
  const max = new Map<string, number>();
  for (const s of all) { const m = String(s?.spareCode || '').match(STANDARD_SPARE_CODE); if (m) { const p = `GT-${m[1]}-${m[2]}-`; max.set(p, Math.max(max.get(p) || 0, parseInt(m[3], 10))); } }
  const out: Record<string, string> = {};
  for (const r of rows) {
    const cat = SPARE_CAT_CODES[r.category]; if (!cat || !r.discipline) continue;
    const p = `GT-${r.discipline}-${cat}-`; const n = (max.get(p) || 0) + 1; max.set(p, n); out[r.id] = p + String(n).padStart(5, '0');
  }
  return out;
}

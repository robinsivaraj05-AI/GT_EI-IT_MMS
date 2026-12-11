// Safety → Safety Stock: electrical safety components (keep the categories in line with backend/src/config/safetyCategories.ts)
export const SAFETY_CAT_CODES: Record<string, string> = {
  'LOCKOUT PADLOCK': 'LPL', 'LOCKOUT TAG & KEY TAG': 'TAG', 'BREAKER LOCKOUT (MCB / MCCB)': 'BRK', 'PLUG / SWITCH / E-STOP LOCKOUT': 'PSL',
  'CABLE LOCKOUT': 'CBL', 'LOCKOUT HASP': 'HSP', 'LOCKOUT STATION & BOX': 'STN', 'INSULATED GLOVES': 'GLV', 'INSULATING MAT': 'MAT',
  'VOLTAGE DETECTOR & TESTER': 'VDT', 'EARTHING / GROUNDING KIT': 'EAR', 'ARC FLASH PROTECTION': 'ARC', 'INSULATED TOOLS': 'INT',
  'HOT STICK & OPERATING ROD': 'HST', 'SAFETY SIGNAGE & BARRICADE': 'SGN', 'CABLE TIE & INSULATION TAPE': 'CTT', 'TOOL BOX & STORAGE': 'BOX', 'OTHERS': 'OTH',
};
export const SAFETY_CATEGORIES = Object.keys(SAFETY_CAT_CODES);
export const SAFETY_UNITS = ['Nos', 'Set', 'Pair', 'Pack', 'Roll', 'Mtr', 'Box'];
export const SAFETY_PURPOSES = ['LOTO / isolation', 'Preventive maintenance', 'Breakdown repair', 'Shutdown job', 'Project / modification', 'Replacement (damaged / lost)', 'Other'];

// Words that point to a category (used for the Excel import when the category is missing)
const WORDS: [string, RegExp][] = [
  ['CABLE LOCKOUT', /cable lock ?out/i], ['LOCKOUT HASP', /hasp/i], ['LOCKOUT STATION & BOX', /lock ?out (station|box)|group lock/i],
  ['LOCKOUT PADLOCK', /pad ?lock/i], ['LOCKOUT TAG & KEY TAG', /\btags?\b/i],
  ['BREAKER LOCKOUT (MCB / MCCB)', /\b(mcb|mccb|breaker)\b/i], ['PLUG / SWITCH / E-STOP LOCKOUT', /(plug|switch|e-?stop|emergency stop|valve).*lock ?out|lock ?out.*(plug|switch)/i],
  ['INSULATED GLOVES', /glove/i], ['INSULATING MAT', /\bmat\b|matting/i], ['VOLTAGE DETECTOR & TESTER', /detector|tester|voltage indicator/i],
  ['EARTHING / GROUNDING KIT', /earth|ground/i], ['ARC FLASH PROTECTION', /arc ?flash/i], ['INSULATED TOOLS', /insulated (tool|screw|plier|spanner)|vde/i],
  ['HOT STICK & OPERATING ROD', /hot ?stick|operating (rod|pole)|discharge rod/i], ['SAFETY SIGNAGE & BARRICADE', /sign|barricade|barrier|chain/i],
  ['CABLE TIE & INSULATION TAPE', /cable tie|tape/i], ['TOOL BOX & STORAGE', /tool ?box|cabinet/i],
];
export const guessSafetyCat = (cat: string, name: string) => {
  const c = String(cat || '').trim().toUpperCase();
  if (SAFETY_CATEGORIES.includes(c)) return c;
  return (WORDS.find(([, re]) => re.test(cat || '')) || WORDS.find(([, re]) => re.test(name || '')))?.[0] || 'OTHERS';
};

export interface SafetyItem {
  id: string; code: string; name: string; category: string; brand: string; modelNo: string; hsCode: string; unit: string; unitPrice: number; minStock: number;
  returnable: boolean; location: string; supplier: string; remarks: string; active: boolean; rfqId: string; rfqNo: string; rfqAt?: string;
  stock: number; reserved: number; free: number; value: number; issuedQty: number; withPeople: number; lastMove: string; createdAt: string;
  hasPhoto?: boolean; photoAt?: string; priceRef?: string; priceAt?: string;
}
export interface SafetyTxn {
  id: string; txnNo: string; groupId: string; date: string; kind: 'Opening' | 'Receipt' | 'Issue' | 'Return' | 'Adjustment'; itemId: string; code: string; name: string; unit: string;
  qty: number; unitPrice: number; refType: string; refId: string; refNo: string; poNumber: string; supplier: string; rfqNo: string; party: string; remarks: string; stockAfter: number; by: string; createdAt: string;
}
export interface SafetySlipLine { itemId: string; code: string; name: string; unit: string; category: string; qty: number; unitPrice: number; returnedQty: number; returnable: boolean }
export interface SafetySlip {
  id: string; slipNo: string; date: string; lines: SafetySlipLine[]; issuedToName: string; issuedToEmpId: string; area: string; equipment: string; purpose: string; permitNo: string; returnBy: string; remarks: string;
  status: 'Pending approval' | 'Issued' | 'Partly returned' | 'Returned' | 'Rejected' | 'Cancelled'; requestedBy: string; requestedById: string; decidedBy: string; decidedAt?: string; decisionComment: string;
  history: { action: string; by: string; at: string; comment: string }[]; createdAt: string; mine?: boolean;
}
export const itemStatus = (i: { stock: number; minStock: number }): [string, string, string] =>
  i.stock < 0 ? ['Check (negative)', '#FEE2E2', '#B91C1C'] : i.stock === 0 ? ['Out of stock', '#FEE2E2', '#B91C1C'] : i.minStock && i.stock <= i.minStock ? ['Low — re-order', '#FEF3C7', '#B45309'] : ['OK', '#DCFCE7', '#15803D'];
export const isLow = (i: { stock: number; minStock: number }) => i.minStock > 0 && i.stock <= i.minStock;

// Standard photos (from the supplier quotation) in public/safety-photos/<model no.>.jpg — shown when the item has no own photo
const STANDARD_PHOTO_MODELS = ['PD2-LQRDKDS76', 'S1-TAGD-01', 'CB-UB-CTBL', 'CB-UNI-HT', 'CB-KT-M', 'PLG-LRPL', 'CB-BBK-5', 'PL-CB-22E53', 'WSL-443', 'CL-ADJ4-1MRKDMK',
  'HSP-RNH-65', 'HSP-AL-38', 'CL-FT-2MR', 'CB-PI-CTBL', 'CB-PO-CTBL', 'CB-UMPBL', 'CB-KT-L', 'CB-KT-S', 'LS-MST10-EB', 'KT-50'];
const normModel = (m: string) => String(m || '').toUpperCase().replace(/[\u2010-\u2015]/g, '-').replace(/\s+/g, '');
export const standardPhoto = (modelNo: string) => { const m = normModel(modelNo); return STANDARD_PHOTO_MODELS.includes(m) ? `/safety-photos/${m.toLowerCase()}.jpg` : ''; };

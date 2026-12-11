// Electrical safety components — categories and their 3-letter code (item code GT-SAF-<CODE>-00001)
export const SAFETY_CAT_CODES: Record<string, string> = {
  'LOCKOUT PADLOCK': 'LPL',
  'LOCKOUT TAG & KEY TAG': 'TAG',
  'BREAKER LOCKOUT (MCB / MCCB)': 'BRK',
  'PLUG / SWITCH / E-STOP LOCKOUT': 'PSL',
  'CABLE LOCKOUT': 'CBL',
  'LOCKOUT HASP': 'HSP',
  'LOCKOUT STATION & BOX': 'STN',
  'INSULATED GLOVES': 'GLV',
  'INSULATING MAT': 'MAT',
  'VOLTAGE DETECTOR & TESTER': 'VDT',
  'EARTHING / GROUNDING KIT': 'EAR',
  'ARC FLASH PROTECTION': 'ARC',
  'INSULATED TOOLS': 'INT',
  'HOT STICK & OPERATING ROD': 'HST',
  'SAFETY SIGNAGE & BARRICADE': 'SGN',
  'CABLE TIE & INSULATION TAPE': 'CTT',
  'TOOL BOX & STORAGE': 'BOX',
  'OTHERS': 'OTH',
};
export const SAFETY_CATEGORIES = Object.keys(SAFETY_CAT_CODES);
export const SAFETY_CODE = /^GT-SAF-([A-Z]{3})-(\d{5})$/;

// Standard list (typical E&I LOTO / electrical safety kit). [category, description, brand, model no., HS code, unit, re-order level, returnable]
// Prices are not kept here — they come in with the stock receipt (or the Excel import).
export const STANDARD_SAFETY: [string, string, string, string, string, string, number, boolean][] = [
  ['LOCKOUT PADLOCK', 'Safety lockout padlock, red, chrome-plated steel long shackle 76 mm, nylon PA6 body, keyed different (2 keys)', 'LOQ-IT', 'PD2-LQRDKDS76', '83011000', 'Nos', 6, true],
  ['LOCKOUT TAG & KEY TAG', 'Danger tag "DO NOT OPERATE — EQUIPMENT LOCKED OUT BY", PVC, double-sided', 'LOTO-LOK', 'S1-TAGD-01', '39269099', 'Nos', 10, false],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'Miniature circuit breaker lockout (single pole), red, tool required', 'LOTO-LOK', 'CB-UB-CTBL', '39269099', 'Nos', 6, true],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'Universal circuit breaker lockout (single / multi pole), no tool required', 'LOQ-IT', 'CB-UNI-HT', '39269099', 'Nos', 2, true],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'Clamp-on breaker lockout, medium, red, handle ≤ 41 mm', 'LOQ-IT', 'CB-KT-M', '39269099', 'Nos', 2, true],
  ['PLUG / SWITCH / E-STOP LOCKOUT', 'Plug lockout for large 440 V plugs, red, polypropylene', 'LOTO-LOK', 'PLG-LRPL', '39269099', 'Nos', 2, true],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'Circuit breaker blocking bar lockout, 5-piece set', '', 'CB-BBK-5', '39269099', 'Set', 2, true],
  ['PLUG / SWITCH / E-STOP LOCKOUT', 'Emergency stop lockout (push button panel lockout), transparent', '', 'PL-CB-22E53', '39269099', 'Nos', 10, true],
  ['PLUG / SWITCH / E-STOP LOCKOUT', 'Wall switch lockout, polycarbonate, transparent cover', 'LOTO-LOK', 'WSL-443', '39269099', 'Nos', 10, true],
  ['CABLE LOCKOUT', 'Adjustable plastic cable lockout padlock, red, 1000 mm cable', 'LOTO-LOK', 'CL-ADJ4-1MRKDMK', '83011000', 'Nos', 4, true],
  ['LOCKOUT HASP', 'Nylon lockout hasp, red, 6-lock capacity', 'LOTO-LOK', 'HSP-RNH-65', '39269099', 'Nos', 6, true],
  ['LOCKOUT HASP', 'Aluminium lockout hasp, red, 6-lock capacity, non-conductive coating', 'LOTO-LOK', 'HSP-AL-38', '39269099', 'Nos', 4, true],
  ['CABLE LOCKOUT', 'Cable lockout, 2 m cable, red, 6 lock holes', 'LOQ-IT', 'CL-FT-2MR', '39269099', 'Nos', 6, true],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'MCB lockout, PIN-IN type, green', '', 'CB-PI-CTBL', '', 'Nos', 10, true],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'MCB lockout, PIN-OUT type, yellow / red', 'LOTO-LOK', 'CB-PO-CTBL', '39269099', 'Nos', 10, true],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'Universal multi-pole breaker lockout, red', 'LOTO-LOK', 'CB-UMPBL', '39269099', 'Nos', 1, true],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'Clamp-on breaker lockout, large, red, handle ≤ 63 mm', 'LOQ-IT', 'CB-KT-L', '39269099', 'Nos', 1, true],
  ['BREAKER LOCKOUT (MCB / MCCB)', 'MCCB lockout (Schneider), small, red, handle ≤ 16 mm', 'LOQ-IT', 'CB-KT-S', '39269099', 'Nos', 1, true],
  ['LOCKOUT STATION & BOX', 'Lockout station, 10-lock capacity, yellow, empty', '', 'LS-MST10-EB', '39269099', 'Nos', 1, false],
  ['LOCKOUT TAG & KEY TAG', 'Key tags, multi-colour, 50 pcs / pack', 'LOK-FORCE', 'KT-50', '39269099', 'Pack', 1, false],
  ['CABLE TIE & INSULATION TAPE', 'Cable tie 150 x 2.5 mm, black', 'GIFFEX', '', '', 'Nos', 60, false],
  ['CABLE TIE & INSULATION TAPE', 'Cable tie 200 x 2.5 mm, black', 'GIFFEX', '', '', 'Nos', 60, false],
  ['CABLE TIE & INSULATION TAPE', 'Cable tie 300 x 3.6 mm, black', 'GIFFEX', '', '', 'Nos', 60, false],
  ['CABLE TIE & INSULATION TAPE', 'Cable tie 500 x 7.6 mm, black', 'GIFFEX', '', '', 'Nos', 40, false],
  ['CABLE TIE & INSULATION TAPE', 'Insulation tape (red, yellow, blue, black, green)', '', '', '', 'Nos', 20, false],
  ['TOOL BOX & STORAGE', 'Empty tool box 18", heavy duty', '', '', '', 'Nos', 1, false],
  ['CABLE TIE & INSULATION TAPE', 'Self-bonding (amalgamating) tape 3/4"', 'Scotch 23', '', '', 'Nos', 2, false],
  ['VOLTAGE DETECTOR & TESTER', 'Two-pole voltage tester (LV), IEC 61243-3', '', '', '', 'Nos', 1, true],
  ['VOLTAGE DETECTOR & TESTER', 'HV voltage detector 11 kV with operating stick, IEC 61243-1', '', '', '', 'Nos', 1, true],
  ['EARTHING / GROUNDING KIT', 'Portable earthing set 11 kV (3-phase clamps, cable, earth clamp)', '', '', '', 'Set', 1, true],
  ['INSULATING MAT', 'Electrical insulating rubber mat, Class 2 (17 kV), IEC 61111', '', '', '', 'Mtr', 2, false],
  ['SAFETY SIGNAGE & BARRICADE', 'Barricade tape "DANGER — HIGH VOLTAGE", red / white', '', '', '', 'Roll', 2, false],
  ['SAFETY SIGNAGE & BARRICADE', 'Sign "DANGER — MEN AT WORK, DO NOT SWITCH ON", hanging', '', '', '', 'Nos', 4, false],
];

// Stock received on 01 Jan 2026 against the Belfast quotation QTAA250079 — the first 27 lines of STANDARD_SAFETY, same order.
// Added to the stock once (the first time Safety Stock is opened); quantities only — unit prices are entered in the app.
export const RECEIPT_2026_01_01 = {
  key: 'receipt-2026-01-01-QTAA250079', date: '2026-01-01', refNo: 'QTAA250079',
  supplier: 'Belfast Instrumentation & Control Equipments LLC',
  qty: [30, 50, 30, 10, 10, 10, 10, 50, 50, 20, 30, 20, 30, 50, 50, 5, 5, 5, 5, 2, 300, 300, 300, 200, 100, 4, 5],
};

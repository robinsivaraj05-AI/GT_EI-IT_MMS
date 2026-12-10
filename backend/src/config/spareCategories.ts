// Standard spare categories — keep in line with frontend/src/config/spares.ts (SPARE_CATEGORIES).
// Used to count spares whose category still needs review (shown in the Manager's Team requests).
export const SPARE_CATEGORIES = [
  'CABLE', 'CONTACTOR', 'CONTROLLER', 'DRIVE & STARTER', 'FUSE', 'HEATER', 'INDICATOR & LAMP', 'ISOLATOR & OLR', 'IT', 'MOTOR',
  'PANEL COMPONENT', 'PLC', 'PNEUMATICS & VALVE', 'POWER SUPPLY', 'PUSH BUTTON & SWITCH', 'PYROMETER', 'RELAY', 'SAFETY & SENSOR', 'THERMOCOUPLE', 'GENERAL ELECTRICAL', 'GENERAL INSTRUMENTATION', 'PROJECT', 'OTHERS',
];

// Spare code = GT-<ELE|INST>-<category code>-<5-digit no.>, e.g. GT-ELE-CAB-00001 (same table as frontend SPARE_CAT_CODES)
export const SPARE_CAT_CODES: Record<string, string> = {
  'CABLE': 'CAB', 'CONTACTOR': 'CON', 'CONTROLLER': 'CTL', 'DRIVE & STARTER': 'DRV', 'FUSE': 'FUS', 'HEATER': 'HTR', 'INDICATOR & LAMP': 'IND',
  'ISOLATOR & OLR': 'ISO', 'IT': 'IT', 'MOTOR': 'MOT', 'PANEL COMPONENT': 'PNL', 'PLC': 'PLC', 'PNEUMATICS & VALVE': 'PNV', 'POWER SUPPLY': 'PSU',
  'PUSH BUTTON & SWITCH': 'PBS', 'PYROMETER': 'PYR', 'RELAY': 'REL', 'SAFETY & SENSOR': 'SNS', 'THERMOCOUPLE': 'TC',
  'GENERAL ELECTRICAL': 'GEL', 'GENERAL INSTRUMENTATION': 'GIN', 'PROJECT': 'PRJ', 'OTHERS': 'OTH',
};
export const STANDARD_CODE = /^GT-(ELE|INST)-([A-Z]{2,4})-(\d{5})$/;

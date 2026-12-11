// Module access control — the modules a Super Admin can open / restrict per login.
// Keep in step with frontend/src/config/modules.ts (same keys, pages and levels).
//
// Levels (each includes the ones below it):
//   0 No access      — the module's pages are hidden (data used by other pages stays readable)
//   1 Read           — view only
//   2 Read & Write   — view + add new entries
//   3 Edit           — + change, update and approve (works like the Deputy Manager inside this module)
//   4 Delete         — full access, including delete
export const LEVELS = ['No access', 'Read', 'Read & Write', 'Edit', 'Delete'] as const;
export type Level = 0 | 1 | 2 | 3 | 4;

export interface ModuleDef { key: string; label: string; group: string; api: string[]; pages: string[] }
export const MODULES: ModuleDef[] = [
  { key: 'tasks',      label: 'Task List',                              group: 'Work',        api: ['/tasks'],                                   pages: ['/tasks'] },
  { key: 'jobs',       label: 'Job Tracker',                            group: 'Maintenance', api: ['/pending-jobs', '/followup-jobs', '/reminders'], pages: ['/job-tracker', '/logbook'] },
  { key: 'material',   label: 'Material Request',                       group: 'Maintenance', api: ['/material-requests'],                       pages: ['/material-requests'] },
  { key: 'tools',      label: 'Tools (log, master, custody)',           group: 'Maintenance', api: ['/tools', '/tool-loans', '/tool-damage', '/tool-clearance', '/tool-self-audits'], pages: ['/tools-log', '/tools-master', '/tool-custody'] },
  { key: 'assets',     label: 'Assets (assets, master data, calibration, AMC, breakdowns)', group: 'Assets', api: ['/assets', '/machines', '/calibration', '/amc', '/breakdowns'], pages: ['/assets', '/machines', '/calibration', '/amc', '/breakdowns', '/pm', '/work-orders', '/predictive'] },
  { key: 'spares',     label: 'Spare Parts',                            group: 'Assets',      api: ['/spare-parts', '/spare-issues'],            pages: ['/spare-parts', '/spare-consumption', '/spare-requests'] },
  { key: 'loadcard',   label: 'E&I Load Card (HV, LV, BOM, energy)',    group: 'Engineering', api: ['/hv', '/lv'],                               pages: ['/energy', '/utility'] },
  { key: 'projects',   label: 'Projects',                               group: 'Engineering', api: ['/projects'],                                pages: ['/projects'] },
  { key: 'safety',     label: 'Safety & PPE',                           group: 'Safety',      api: ['/ppe', '/safety-stock'],                    pages: ['/safety', '/shutdown'] },
  { key: 'employees',  label: 'Employee profiles, skills & training',   group: 'Employees',   api: ['/employees'],                               pages: ['/employees', '/manpower', '/training'] },
  { key: 'attendance', label: 'Attendance, overtime & org chart',       group: 'Employees',   api: ['/attendance', '/overtime', '/org-positions'], pages: ['/attendance', '/org-chart'] },
  { key: 'outsource',  label: 'Outsource (contracts, work entry, report)', group: 'Contractors', api: ['/outsource', '/contracts'],               pages: ['/contractor'] },
  { key: 'rental',     label: 'Rental equipment & accessories',         group: 'Contractors', api: ['/equipment', '/equipment-entries', '/accessories', '/accessory-invoices'], pages: ['/rental'] },
  { key: 'purchase',   label: 'Purchase (RFQ, PO, service, costing)',   group: 'Purchase',    api: ['/purchase-rfq', '/purchase-po', '/purchase-followup', '/service-orders'], pages: ['/purchase'] },
  { key: 'finance',    label: 'Finance (budget, vendors, costing)',     group: 'Purchase',    api: ['/budget'],                                           pages: ['/budget', '/vendors', '/finance'] },
  { key: 'iso',        label: 'ISO & Quality',                          group: 'Quality',     api: ['/iso', '/quality'],                         pages: ['/iso', '/quality'] },
  { key: 'reports',    label: 'Reports & monthly report e-mail',        group: 'Quality',     api: ['/report-email'],                            pages: ['/reports'] },
];
const under = (path: string, p: string) => path === p || path.startsWith(p + '/');
export const moduleOfApi = (path: string) => MODULES.find(m => m.api.some(p => under(path, p)));

// What each role has today (only shown as "role default"; the existing role rules keep applying when no
// per-login access is set). Engineers: the modules they work in = Read & Write, view-only pages = Read.
const ENGINEER_DEFAULT: Record<string, Level> = { tasks: 2, jobs: 2, material: 2, tools: 2, spares: 2, loadcard: 2, safety: 2, outsource: 2, rental: 2, purchase: 2, attendance: 1 };
export function roleDefault(role: string, key: string): Level {
  if (role === 'manager' || role === 'deputy_manager') return 4;
  if (role === 'shift_engineer') return ENGINEER_DEFAULT[key] ?? 0;
  if (role === 'guest') return 1;
  return 0;
}

// Level a request needs: read = GET, add = POST, change / approve = PUT, PATCH or POST on an existing record, delete = DELETE
const OBJECT_ID = /\/[0-9a-f]{24}(\/|$)/i;
export function levelFor(method: string, path: string): Level {
  const m = method.toUpperCase();
  if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS') return 1;
  if (m === 'DELETE') return 4;
  if (m === 'PUT' || m === 'PATCH') return 3;
  return OBJECT_ID.test(path) ? 3 : 2;
}

export interface Grant { module: string; level: number; until?: Date | string | null; note?: string; by?: string; at?: Date | string }
export const activeGrants = (access: Grant[] | undefined, now = Date.now()) =>
  (access || []).filter(g => MODULES.some(m => m.key === g.module) && (!g.until || new Date(g.until).getTime() >= now));

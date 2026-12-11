// Module access control — keep in step with backend/src/config/modules.ts (same keys, pages and levels).
// The Super Admin can give a login its own level per module (optional end date); without it the role default applies.
import type { UserRole } from '../types';

export const LEVELS = ['No access', 'Read', 'Read & Write', 'Edit', 'Delete'] as const;
export const LEVEL_HELP = [
  'Pages hidden',
  'View only',
  'View and add new entries',
  'Add, change, update and approve — like the Deputy Manager in this module',
  'Full access, including delete',
];
export type Level = 0 | 1 | 2 | 3 | 4;
interface ModuleDef { key: string; label: string; group: string; api: string[]; pages: string[] }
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
export const moduleOfPage = (path: string) => MODULES.find(m => m.pages.some(p => under(path, p)));

const ENGINEER_DEFAULT: Record<string, Level> = { tasks: 2, jobs: 2, material: 2, tools: 2, spares: 2, loadcard: 2, safety: 2, outsource: 2, rental: 2, purchase: 2, attendance: 1 };
export function roleDefault(role: UserRole | string | undefined, key: string): Level {
  if (role === 'manager' || role === 'deputy_manager') return 4;
  if (role === 'shift_engineer') return ENGINEER_DEFAULT[key] ?? 0;
  if (role === 'guest') return 1;
  return 0;
}

export interface Grant { module: string; level: number; until?: string | null }
// The signed-in login's own access (set by AuthContext on login / refresh)
let current: Grant[] = [];
export const setAccessGrants = (g: Grant[] | undefined) => { current = (g || []).filter(x => !x.until || new Date(x.until).getTime() >= Date.now()); };
export const grantFor = (key: string | undefined) => key ? current.find(g => g.module === key) : undefined;
/** effective level of the signed-in login for a module */
export const levelOf = (role: UserRole | undefined, key: string): Level => { const g = grantFor(key); return (g ? Number(g.level) : roleDefault(role, key)) as Level; };

/** role the pages of a module work with: a login given Read & Write or more gets the editing screens, one limited to Read gets the view-only screens.
 *  The server still checks the exact level on every change. */
export function roleForPage(role: UserRole | undefined, path: string): UserRole | undefined {
  const m = moduleOfPage(path), g = grantFor(m?.key);
  if (!g || !role) return role;
  const L = Number(g.level);
  // same as the server: from "Edit" up the login works with Deputy Manager rights in the module;
  // "Read & Write" lets a guest login (Team member) add like an Engineer — not approve
  if (L >= 3 && (role === 'shift_engineer' || role === 'guest')) return 'deputy_manager';
  if (L === 2 && role === 'guest') return 'shift_engineer';
  if (L === 1 && role !== 'guest') return 'guest';
  return role;
}

// ── Access levels (User Logins → Access level) — keep in step with backend/src/config/accessLevels.ts ──
export const LEVEL_ORDER = ['deputy', 'asst_mgr', 'engineer', 'team', 'guest', 'user'] as const;
export type LevelKey = typeof LEVEL_ORDER[number];
// Pages of each module (sub-modules), as in the sidebar — a level can hide single pages
export const MODULE_PAGES: Record<string, [string, string][]> = {
  tasks:      [['/tasks/engineer', 'Engineer Tasks']],
  jobs:       [['/job-tracker', 'Job Tracker'], ['/logbook', 'Daily Logbook']],
  material:   [['/material-requests', 'Material Request']],
  tools:      [['/tools-log', 'Tools Log'], ['/tools-master', 'Tools Master'], ['/tool-custody', 'Tool Custody']],
  assets:     [['/assets', 'Asset Management'], ['/machines', 'Master Data'], ['/calibration', 'Calibration'], ['/amc', 'AMC Management']],
  spares:     [['/spare-parts', 'Spare Inventory'], ['/spare-requests', 'Spare Requests'], ['/spare-consumption', 'Spare Consumption']],
  loadcard:   [['/energy', 'Area Load Card'], ['/energy/consumption', 'Consumption & Costing'], ['/energy/hv-load', 'HV Load Card'], ['/energy/lv-load', 'LV Load Card'], ['/energy/bom', 'Electrical BOM'], ['/utility', 'Utility Monitoring']],
  projects:   [['/projects', 'Projects']],
  safety:     [['/safety', 'Safety Module'], ['/safety/ppe', 'PPE Requests'], ['/safety/stock', 'Safety Stock'], ['/shutdown', 'Shutdown Plan']],
  employees:  [['/employees', 'Employee Profile'], ['/manpower', 'Shift & Skills'], ['/training', 'Training']],
  attendance: [['/attendance', 'Attendance'], ['/org-chart', 'Org Chart'], ['/org-chart/summary', 'Team Summary']],
  outsource:  [['/contractor/contracts', 'Contract Master'], ['/contractor/entry', 'Work Entry'], ['/contractor/report', 'Cost Report']],
  rental:     [['/rental/equipment', 'Equipment Master'], ['/rental/entry', 'Work Entry'], ['/rental/accessories', 'Accessories'], ['/rental/report', 'Cost Report']],
  purchase:   [['/purchase/rfq', 'RFQ Management'], ['/purchase/po', 'PO Follow-up'], ['/purchase/followup', 'Purchase Status'], ['/purchase/costing', 'Purchase Costing'], ['/purchase/service', 'Service & Gate Pass']],
  finance:    [['/budget', 'Budget'], ['/vendors', 'Vendors'], ['/finance/costing', 'Costing'], ['/finance/ei-pur-report', 'PUR Report']],
  iso:        [['/iso', 'ISO Dashboard'], ['/iso/9001', 'ISO 9001'], ['/iso/14001', 'ISO 14001'], ['/iso/45001', 'ISO 45001'], ['/quality', 'Audits & NCR / CAPA']],
  reports:    [['/reports', 'Reports']],
};
const ALL_PAGES = Object.values(MODULE_PAGES).flat().map(([p]) => p);
/** is `path` hidden by these hidden pages? The most specific page wins (hiding /safety does not hide /safety/ppe). */
export function pageHiddenByLevel(path: string, hidden: string[] | undefined): boolean {
  if (!hidden?.length) return false;
  const best = ALL_PAGES.filter(p => under(path, p)).sort((a, b) => b.length - a.length)[0];
  return !!best && hidden.includes(best);
}
let hiddenNow: string[] = [];
export const setHiddenPages = (h: string[] | undefined) => { hiddenNow = Array.isArray(h) ? h : []; };
export const myHiddenPages = () => hiddenNow;

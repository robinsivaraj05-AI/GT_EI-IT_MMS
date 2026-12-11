// Which pages each role may open, and where it may only look.
// Manager and Deputy Manager: everything. User (guest): everything, read-only (server enforced).
// Engineer: only the pages below. Change these lists to fine-tune access.
import type { UserRole } from '../types';
import { moduleOfPage, grantFor, pageHiddenByLevel, myHiddenPages } from './modules';

const ENGINEER_PAGES = [
  '/dashboard',
  '/tasks/engineer',                                              // Task list: own / engineer tasks — complete, add
  '/contractor/entry', '/contractor/report',                      // Outsource: work entry & cost report
  '/rental/entry', '/rental/accessories', '/rental/report',       // Rental equipment: work entry, accessories, cost report
  '/purchase/rfq',                                                // Purchase: RFQ creation
  '/purchase/service',                                            // Service & Gate Pass: raise and sign requests, send, follow up, receive; approval is Manager / Deputy only
  '/purchase/followup',                                           // E&I Purchase Status — view only
  '/job-tracker',                                                 // Job Tracker: add / update jobs from site work
  '/handover',                                                    // Shift Handover: hand over open jobs / accept the incoming handover
  '/material-requests',                                           // Material Request: raise; approval is Manager / Deputy only
  '/tools-log',                                                   // Tools log: issue / return / inspect tools
  '/tools-master',                                                // Tools master list + monthly audit
  '/tool-custody',                                                // Tool custody: holders, damage slips (approval / clearance manager-only)
  '/spare-parts', '/spare-consumption', '/spare-requests',                           // Spare inventory (add / edit / issue) + consumption
  '/energy', '/energy/hv-load', '/energy/lv-load', '/energy/bom',                                          // HV load card: enter readings, failure study; layout is Manager / Deputy only
  '/safety/stock',                                                // Safety stock: view, raise issue slips (approval / stock changes are Manager / Deputy only)
  '/safety/ppe',                                                  // PPE: raise own PPE request; monthly / project / approval are Manager / Deputy only
  '/attendance',                                                  // Employee attendance — view only
  '/org-chart',                                                   // Org Chart + team summary — view only
  '/notifications', '/settings', '/signature',                                  // own notifications, change password
];
const ENGINEER_VIEW_ONLY = ['/purchase/followup', '/attendance', '/org-chart'];

// Only Manager and Deputy Manager
const MANAGEMENT_PAGES = ['/activity-log', '/user-logins', '/tasks/manager', '/tasks/master'];

const matches = (list: string[], path: string) => list.some(p => path === p || path.startsWith(p + '/'));

/** May this role open the page at `path`? */
export function canSeePage(role: UserRole | undefined, path: string): boolean {
  if (matches(MANAGEMENT_PAGES, path)) return role === 'manager' || role === 'deputy_manager';
  if (pageHiddenByLevel(path, myHiddenPages())) return false;   // hidden by the access level (User Logins → Access level)
  const g = grantFor(moduleOfPage(path)?.key);              // Super Admin's per-login access for this module
  if (g) return Number(g.level) >= 1;
  if (role === 'shift_engineer') return matches(ENGINEER_PAGES, path);
  return true;
}

/** Is this page view-only for this role? */
export function isViewOnly(role: UserRole | undefined, path: string): boolean {
  const g = grantFor(moduleOfPage(path)?.key);
  if (g) return Number(g.level) < 2;
  if (role === 'guest') return true;
  if (role === 'shift_engineer') return matches(ENGINEER_VIEW_ONLY, path);
  return false;
}

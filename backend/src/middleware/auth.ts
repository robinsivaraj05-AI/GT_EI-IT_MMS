import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { moduleOfApi, levelFor, activeGrants, LEVELS, roleDefault, type Grant } from '../config/modules';

interface JwtPayload { id: string; role: string; iat?: number; v?: number; }

// Tokens must be signed with a private secret. Set JWT_SECRET on the server
// (Render → Environment). Without it a random secret is used, which is safe
// but logs everyone out whenever the server restarts.
let secret = process.env.JWT_SECRET;
if (!secret || secret === 'mms-secret-key') {
  secret = crypto.randomBytes(48).toString('hex');
  console.warn('⚠️  JWT_SECRET is not set — using a random secret. Users will be logged out on every restart. Set JWT_SECRET in the server environment.');
}
export const jwtSecret = (): string => secret as string;

function tokenFrom(req: Request): string | undefined {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) return header.slice(7);
  // File downloads opened in a new tab / iframe can't send headers, so they
  // may pass ?token= — accepted only for GET .../file routes.
  if (req.method === 'GET' && /\/file\/?$/.test(req.path) && typeof req.query.token === 'string') return req.query.token;
  return undefined;
}

// Login status cache (30 s) so a login put on hold / deleted / password-reset stops working without a DB hit per request
const statusCache = new Map<string, { ok: boolean; version: number; at: number }>();
export const forgetUserStatus = (id: string) => statusCache.delete(String(id));
async function loginStatus(id: string): Promise<{ ok: boolean; version: number }> {
  const c = statusCache.get(id);
  if (c && Date.now() - c.at < 30000) return c;
  let v = { ok: true, version: -1 };   // -1 = unknown (database hiccup): don't check the version
  try {
    const { default: User } = await import('../models/User');
    const u: any = await User.findById(id);
    v = u ? { ok: u.isActive !== false, version: Number(u.tokenVersion) || 0 } : { ok: false, version: 0 };
  } catch { /* database hiccup — don't lock everyone out */ }
  statusCache.set(id, { ...v, at: Date.now() });
  return v;
}

export async function authenticate(req: Request, res: Response, next: NextFunction) {
  const token = tokenFrom(req);
  if (!token) return res.status(401).json({ message: 'Authentication required' });
  let payload: JwtPayload;
  try { payload = jwt.verify(token, jwtSecret()) as JwtPayload; }
  catch { return res.status(401).json({ message: 'Invalid or expired token' }); }
  if ((payload as any).purpose) return res.status(401).json({ message: 'Invalid token' });   // e.g. an e-Signature unlock token is not a login
  const st = await loginStatus(String((payload as any).id || ''));
  if (!st.ok) return res.status(401).json({ message: 'This login is on hold or was removed — contact the Manager' });
  if (st.version >= 0 && (Number(payload.v) || 0) !== st.version) return res.status(401).json({ message: 'Your session ended (password reset) — please log in again' });
  (req as any).user = payload;
  next();
}

export function authorize(...roles: string[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = (req as any).user;
    if (!roles.includes(user?.role)) {
      return res.status(403).json({ message: 'Access denied. Insufficient permissions.' });
    }
    next();
  };
}

// Requests a login makes for itself: ask for a tool, report damage to a tool it holds, its monthly tool self-audit,
// cancel its own pending tool request, cancel its own pending material request. These only get past the access gates —
// every route checks that it really is the user's own (a Team member can't issue tools to someone else).
export function isOwnRequest(req: Request): boolean {
  const p = req.path, m = req.method;
  if (m === 'POST') return ['/tool-loans', '/tool-self-audits', '/tool-damage'].includes(p) || /^\/material-requests\/[0-9a-f]{24}\/cancel$/.test(p);
  if (m === 'DELETE') return /^\/tool-loans\/[0-9a-f]{24}$/.test(p);
  return false;
}

// Guests can look but not change anything.
export function readOnlyForGuests(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;
  // exception: any login may submit the self-audit of the tools issued to them (the route checks it is their own)
  const ownToolAudit = isOwnRequest(req) || (req.method === 'POST' && (req.path === '/ppe/individual'
    || /^\/notifications\/([0-9a-f]{24}\/(read|ack)|read-all)$/.test(req.path)));   // own notifications (the route checks they are theirs)
  if ((req as any).accessGranted) return next();   // allowed by the Super Admin's per-login access
  if (user?.role === 'guest' && !ownToolAudit && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return res.status(403).json({ message: 'Guest accounts are read-only.' });
  }
  next();
}

// Engineers may read, but only change the modules they work in.
// Paths are relative to /api. Keep in line with frontend/src/config/access.ts.
const ENGINEER_WRITE_PREFIXES = [
  '/outsource',            // Outsource work entry
  '/equipment-entries',    // Rental equipment work entry
  '/accessories',          // Rental accessories
  '/accessory-invoices',   // accessory invoice scan (used by the Accessories page)
  '/purchase-rfq',         // RFQ creation
  '/service-orders',       // material sent for service: request, send, follow up, receive (approval stays with Manager / Deputy)
  '/pending-jobs',         // Job Tracker: jobs
  '/followup-jobs',        // Job Tracker: follow-ups
  '/reminders',            // Job Tracker: reminders
  '/material-requests',    // Material Request: raise / edit / cancel own (approval is manager-only in the route)
  '/tools',                // Tools log: register (delete is manager-only in the route)
  '/tool-loans',           // Tools log: issue / return / extend
  '/tool-damage',          // Tool custody: raise damage slips (approval is manager-only in the route)
  '/tool-self-audits',     // Tool custody: self-audit of own tools (approval is manager-only in the route)
  '/ppe/individual',       // Safety PPE: raise own additional PPE request (approval / hand-over manager-only in the route)
  '/safety-stock/slips',   // Safety stock: raise own issue slip, withdraw, return (approval / cancel manager-only in the route)
  '/tasks',                // Task list: engineer tasks (manager tasks / routines are checked in the route)
  '/hv/readings',          // HV load card: enter readings (layout is manager-only in the route)
  '/lv/readings',          // LV load card: enter readings (layout is manager-only in the route)
  '/spare-parts',          // Spare inventory: add / edit (delete is manager-only in the route)
  '/spare-issues',         // Spare issue slips / consumption, returns (an engineer's slip waits for Manager / Deputy approval in the route)
  '/signature',            // e-Signature: own signature image + signing log (any login)
  '/handovers',            // shift handover: any engineer hands over / accepts (the route checks who may do what)
  '/notifications',        // own notifications: read / acknowledge (sending, reminding is manager-only in the route)
];
export function engineerWriteScope(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;
  if ((req as any).accessGranted || user?.role !== 'shift_engineer' || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const allowed = ENGINEER_WRITE_PREFIXES.some(p => req.path === p || req.path.startsWith(p + '/'));
  if (!allowed) return res.status(403).json({ message: 'Engineers can view this, but not change it.' });
  next();
}

// ── Per-login module access (set by the Super Admin) ──────────────────────────
// Runs before the role rules. When a login has its own level for the module of the request:
//  • lower than needed → refused (also for Manager / Deputy, except the Super Admin);
//  • enough → allowed, and from "Edit" up the request runs with Deputy Manager rights inside that module,
//    so the module's own approve / change checks pass. Without a per-login level the role rules apply as before.
const accessCache = new Map<string, { grants: Grant[]; superAdmin: boolean; at: number }>();
export const forgetUserAccess = (id: string) => accessCache.delete(String(id));
export const forgetAllUserAccess = () => accessCache.clear();   // access levels changed
async function accessOf(id: string) {
  const c = accessCache.get(id);
  if (c && Date.now() - c.at < 30000) return c;
  let v = { grants: [] as Grant[], superAdmin: false, at: Date.now() };
  try {
    const { default: User } = await import('../models/User');
    const u: any = await User.findById(id);
    // the login's own special cases + its access level (User Logins → Access level)
    if (u) { const { effectiveAccess } = await import('../services/accessLevels'); v = { grants: (await effectiveAccess(u)).access, superAdmin: !!u.isSuperAdmin, at: Date.now() }; }
  } catch { /* database hiccup — fall back to the role rules */ }
  accessCache.set(id, v);
  return v;
}
export async function moduleAccess(req: Request, res: Response, next: NextFunction) {
  const user = (req as any).user;
  const mod = moduleOfApi(req.path);
  if (!user?.id || !mod) return next();
  const need = levelFor(req.method, req.path);
  if (need <= 1) return next();                        // reading: page visibility is handled in the app
  const a = await accessOf(String(user.id));
  if (a.superAdmin) return next();
  const g = activeGrants(a.grants).find(x => x.module === mod.key);
  if (!g) return next();                               // no per-login level → role rules
  const have = Number(g.level) || 0;
  // own requests any login with at least Read may raise (the route checks they are their own)
  const ownRequest = isOwnRequest(req) || (req.method === 'POST' && req.path === '/ppe/individual');
  if (have < need && !(ownRequest && have >= 1)) {
    return res.status(403).json({ message: `Your access to ${mod.label} is "${LEVELS[have] || 'No access'}" — this needs "${LEVELS[need]}". Ask the Super Admin.` });
  }
  (req as any).accessGranted = mod.key;                // skip the role write rules for this request
  if (have >= 3 && !['manager', 'deputy_manager'].includes(user.role)) {
    (req as any).user = { ...user, role: 'deputy_manager', baseRole: user.role, grantedModule: mod.key };
  }
  if (roleDefault(user.role, mod.key) > have) (req as any).accessRestricted = mod.key;
  next();
}
